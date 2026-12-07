"""Authenticated, durable link imports. No AI or remote browser is involved."""
import asyncio
import base64
import hashlib
import html
import io
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import tempfile
import time
from urllib.parse import parse_qs, urljoin, urlparse
import uuid

import httpx
from bs4 import BeautifulSoup
from PIL import Image

from app.core import foundation as f
from .parser import parse_main_page, parse_print_page

HOSTS = {'www.garnstudio.com', 'garnstudio.com', 'images.garnstudio.com'}
STAGES = ('queued', 'page', 'print', 'pictures', 'pdf', 'preview', 'ready')
_processor = None
_request_lock = asyncio.Lock()
_last_request = 0.0


class ImportFailure(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def parse_link(value, language='en'):
    raw = str(value or '').strip()
    if len(raw) > 2000:
        raise ImportFailure('invalid_link')
    if '://' not in raw:
        raw = 'https://' + raw
    try:
        u = urlparse(raw)
        if (u.scheme not in {'http', 'https'} or u.hostname not in {'garnstudio.com', 'www.garnstudio.com'}
                or u.username or u.password or u.port not in {None, 80, 443}
                or u.path not in {'/pattern.php', '/includes/pattern-print.php'}):
            raise ValueError()
        q = parse_qs(u.query)
        if len(q.get('id', [])) != 1 or len(q.get('cid', [''])) != 1:
            raise ValueError()
        number = int(q['id'][0])
        cid = int(q['cid'][0]) if q.get('cid') else (1 if language == 'no' else 19)
        if not 0 < number < 100000000 or not 1 <= cid <= 99:
            raise ValueError()
    except (ValueError, KeyError):
        raise ImportFailure('invalid_link') from None
    return number, cid, f'https://www.garnstudio.com/pattern.php?id={number}&cid={cid}'


def _public(row):
    return dict(row) if row else None


def get_job(job_id, user):
    conn = f.get_db()
    row = conn.execute('SELECT * FROM drops_import_jobs WHERE id=?', (job_id,)).fetchone()
    conn.close()
    if not row:
        raise f.HTTPException(404, 'Import not found')
    if row['requester_id'] != user['id'] and not user.get('is_admin'):
        raise f.HTTPException(403, 'Import belongs to another user')
    return _public(row)


def latest_job(user):
    conn = f.get_db()
    row = conn.execute("SELECT * FROM drops_import_jobs WHERE requester_id=? AND status IN ('queued','running','failed') ORDER BY created_at DESC LIMIT 1", (user['id'],)).fetchone()
    conn.close()
    return _public(row)


def work_queue(user):
    conn = f.get_db()
    rows = conn.execute("SELECT * FROM drops_import_jobs WHERE requester_id=? AND status IN ('queued','running','failed') ORDER BY created_at", (user['id'],)).fetchall()
    conn.close()
    return [_public(row) for row in rows]


def _update(job_id, **values):
    assert set(values) <= {'status', 'stage', 'error_code', 'recipe_id', 'completed_assets', 'total_assets'}
    conn = f.get_db()
    conn.execute('UPDATE drops_import_jobs SET '+','.join(k+'=?' for k in values)+",updated_at=? WHERE id=? AND status!='cancelled'", (*values.values(), f.datetime.utcnow().isoformat(), job_id))
    conn.commit()
    conn.close()


def _check(job_id):
    conn = f.get_db()
    row = conn.execute('SELECT status FROM drops_import_jobs WHERE id=?', (job_id,)).fetchone()
    conn.close()
    if not row or row['status'] == 'cancelled':
        raise ImportFailure('cancelled')


def create_job(value, user):
    number, cid, canonical = parse_link(value, user.get('language', 'en'))
    conn = f.get_db()
    conn.execute('BEGIN IMMEDIATE')
    existing = conn.execute("SELECT s.recipe_id,r.title,q.status FROM recipe_sources s JOIN recipes r ON r.id=s.recipe_id LEFT JOIN import_queue q ON q.recipe_id=r.id WHERE s.provider='drops' AND s.external_id=? AND s.cid=?", (str(number), cid)).fetchone()
    if existing:
        conn.close()
        if existing['status'] == 'staged':
            return {'existing_staged': existing['recipe_id']}
        raise f.HTTPException(409, {'code': 'duplicate', 'title': existing['title'], 'recipe_id': existing['recipe_id']})
    job = conn.execute("SELECT * FROM drops_import_jobs WHERE pattern_id=? AND cid=? AND status IN ('queued','running') LIMIT 1", (number, cid)).fetchone()
    if job:
        conn.close()
        if job['requester_id'] != user['id'] and not user.get('is_admin'):
            raise f.HTTPException(409, {'code': 'already_running'})
        return {'job': _public(job)}
    job_id = str(uuid.uuid4())
    now = f.datetime.utcnow().isoformat()
    conn.execute("UPDATE drops_import_jobs SET status='cancelled',stage='cancelled' WHERE requester_id=? AND pattern_id=? AND cid=? AND status='failed'", (user['id'],number,cid))
    conn.execute("INSERT INTO drops_import_jobs (id,requester_id,source_url,pattern_id,cid,status,stage,created_at,updated_at) VALUES (?,?,?,?,?,'queued','queued',?,?)", (job_id, user['id'], canonical, number, cid, now, now))
    conn.commit()
    row = conn.execute('SELECT * FROM drops_import_jobs WHERE id=?', (job_id,)).fetchone()
    conn.close()
    ensure_processor()
    return {'job': _public(row)}


def cancel_job(job_id, user):
    get_job(job_id, user)
    conn = f.get_db()
    conn.execute("UPDATE drops_import_jobs SET status='cancelled',stage='cancelled',updated_at=? WHERE id=? AND status IN ('queued','running','failed')", (f.datetime.utcnow().isoformat(), job_id))
    conn.commit()
    conn.close()
    return get_job(job_id, user)


def _validate_fetch_url(url):
    u = urlparse(url)
    if u.scheme != 'https' or u.hostname not in HOSTS or u.username or u.password or u.port not in {None, 443}:
        raise ImportFailure('unsafe_resource')
    try:
        f._validate_public_url(url)
    except f.HTTPException:
        raise ImportFailure('unsafe_resource') from None
    return url


async def fetch_resource(client, url, image=False):
    """Bounded responses, validated redirects, shared pacing and a 24-hour cache."""
    global _last_request
    _validate_fetch_url(url)
    cache = f.DATA_DIR.parent / 'drops-cache'
    cache.mkdir(parents=True, exist_ok=True)
    key = hashlib.sha256(url.encode()).hexdigest()
    body, meta = cache/(key+'.bin'), cache/(key+'.json')
    if body.exists() and meta.exists() and time.time()-body.stat().st_mtime < 86400:
        return body.read_bytes(), json.loads(meta.read_text())['type']
    # This cache only contains public DROPS resources; limit both age and size.
    cached = sorted(cache.glob('*.bin'), key=lambda p: p.stat().st_mtime)
    size = sum(p.stat().st_size for p in cached)
    for p in cached:
        if time.time()-p.stat().st_mtime > 86400 or size > 128*1024*1024:
            size -= p.stat().st_size
            p.unlink(missing_ok=True)
            p.with_suffix('.json').unlink(missing_ok=True)
    current = url
    for _ in range(4):
        _validate_fetch_url(current)
        async with _request_lock:
            await asyncio.sleep(max(0, 3-(time.monotonic()-_last_request)))
            _last_request = time.monotonic()
            async with client.stream('GET', current) as r:
                if r.is_redirect:
                    current = urljoin(current, r.headers.get('location', ''))
                    continue
                if r.status_code == 404:
                    raise ImportFailure('not_found')
                if r.status_code == 429:
                    raise ImportFailure('rate_limited')
                if r.status_code in {401, 403} or r.headers.get('cf-mitigated') == 'challenge':
                    raise ImportFailure('blocked')
                if r.status_code != 200:
                    raise ImportFailure('unavailable')
                ctype = r.headers.get('content-type', '').split(';')[0].lower()
                if (image and not ctype.startswith('image/')) or (not image and ctype not in {'text/html','application/xhtml+xml'}):
                    raise ImportFailure('invalid_response')
                data = bytearray()
                async for chunk in r.aiter_bytes():
                    data.extend(chunk)
                    if len(data) > (12 if image else 8)*1024*1024:
                        raise ImportFailure('too_large')
                raw = bytes(data)
        if not image and re.search(rb'(?i)<title>\s*(?:just a moment|attention required)|cf-chl-|verify you are human', raw[:12000]):
            raise ImportFailure('blocked')
        temporary=body.with_suffix('.tmp')
        temporary.write_bytes(raw)
        temporary.replace(body)
        temporary=meta.with_suffix('.meta-tmp')
        temporary.write_text(json.dumps({'type':ctype}))
        temporary.replace(meta)
        return raw, ctype
    raise ImportFailure('unsafe_resource')


def render_pdf(document, output):
    """Print sanitized, self-contained local HTML; never navigate Chromium to DROPS."""
    executable = shutil.which('chromium') or shutil.which('chromium-browser')
    if not executable:
        raise ImportFailure('renderer_unavailable')
    with tempfile.TemporaryDirectory(prefix='drops-render-') as directory:
        root = Path(directory)
        source = root/'pattern.html'
        source.write_text(document, encoding='utf-8')
        args = [executable,'--headless','--no-sandbox','--disable-gpu','--disable-dev-shm-usage',
                '--disable-extensions','--disable-background-networking','--disable-component-update',
                '--disable-sync','--no-first-run','--no-default-browser-check','--disable-javascript',
                '--host-resolver-rules=MAP * ~NOTFOUND','--no-pdf-header-footer',
                '--user-data-dir='+str(root/'profile'),'--print-to-pdf='+str(output),source.as_uri()]
        env = {**os.environ,'HOME':directory,'XDG_CONFIG_HOME':str(root/'config'),'XDG_CACHE_HOME':str(root/'cache')}
        process = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, env=env, start_new_session=True)
        try:
            _, error = process.communicate(timeout=90)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.communicate()
            raise ImportFailure('renderer_failed') from None
        if process.returncode or not output.exists() or not output.read_bytes().startswith(b'%PDF'):
            raise ImportFailure('renderer_failed')
        if output.stat().st_size > f.MAX_PDF_BYTES:
            raise ImportFailure('too_large')


async def prepare_document(client, printed_html, main, source_url, recipe_id, recipe_dir, job_id):
    soup = BeautifulSoup(printed_html, 'html.parser')
    parsed = parse_print_page(printed_html, 'https://www.garnstudio.com/includes/')
    if not parsed.usable:
        raise ImportFailure('invalid_pattern')
    body = soup.body or soup
    for tag in list(body.find_all(['script','style','link','iframe','object','embed','form','input','button','base','meta','noscript'])):
        tag.decompose()
    # The print logo is branding, not a chart; retain its text without requiring SVG execution.
    for image in list(body.find_all('img')):
        src = urljoin('https://www.garnstudio.com/includes/', image.get('src',''))
        if urlparse(src).path == '/img/drops-design_print.svg':
            image.replace_with('DROPS Design')
    images = list(body.find_all('img'))
    urls = list(dict.fromkeys(urljoin('https://www.garnstudio.com/includes/', i.get('src','')) for i in images))
    if not urls or len(urls) > 40:
        raise ImportFailure('invalid_pattern' if not urls else 'too_large')
    _update(job_id, stage='pictures', total_assets=len(urls))
    assets = recipe_dir/'drops_assets'
    assets.mkdir()
    records = {}
    total = 0
    for index, url in enumerate(urls, 1):
        _check(job_id)
        raw, _ = await fetch_resource(client, url, image=True)
        total += len(raw)
        if total > 40*1024*1024:
            raise ImportFailure('too_large')
        try:
            image = Image.open(io.BytesIO(raw))
            if image.width*image.height > 40000000 or image.format not in {'JPEG','PNG','GIF','WEBP'}:
                raise ValueError()
            image.verify()
            fmt = image.format
        except Exception:
            raise ImportFailure('invalid_image') from None
        ext, mime = {'JPEG':('jpg','image/jpeg'),'PNG':('png','image/png'),'GIF':('gif','image/gif'),'WEBP':('webp','image/webp')}[fmt]
        name = f'image-{index:03d}.{ext}'
        (assets/name).write_bytes(raw)
        records[url] = (name, f'data:{mime};base64,'+base64.b64encode(raw).decode())
        _update(job_id, completed_assets=index)
    for element in list(body.find_all(True)):
        if element.name not in {'p','div','span','br','hr','table','tbody','thead','tfoot','tr','td','th','b','strong','i','em','u','h1','h2','h3','h4','h5','h6','ul','ol','li','a','img','small','sup','sub'}:
            element.unwrap()
            continue
        old = dict(element.attrs)
        element.attrs.clear()
        if element.name == 'img':
            src = urljoin('https://www.garnstudio.com/includes/',old.get('src',''))
            element['src'] = records[src][1]
            element['alt'] = str(old.get('alt',''))[:250]
        elif element.name == 'a':
            target = urljoin(source_url,old.get('href',''))
            if urlparse(target).scheme == 'https' and urlparse(target).hostname in HOSTS:
                element['href'] = target
        elif element.name in {'td','th'}:
            for attr in ('colspan','rowspan'):
                if str(old.get(attr,'')).isdigit() and 0 < int(old[attr]) < 20:
                    element[attr] = old[attr]
    csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src 'none'; base-uri 'none'; form-action 'none'"
    document = '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+html.escape(csp,quote=True)+'"><style>@page{size:A4;margin:12mm}body{font-family:Arial,sans-serif;font-size:11pt;line-height:1.4;color:#111}table{width:100%;border-collapse:collapse}td,th{vertical-align:top}img{max-width:100%;height:auto}h1,h2,h3{break-after:avoid}a{color:#222;overflow-wrap:anywhere}</style></head><body>'+str(body)+'</body></html>'
    # Preserve original wording/numbers in every language instead of interpreting English-only headings.
    lines = [re.sub(r'^([#>!*_`])', r'\\\1', line) for line in parsed.lines]
    markdown = '# '+main.title+'\n\n['+main.number+' · DROPS Design]('+source_url+')\n\n'+'\n\n'.join(lines)
    for i, (url,(name,_)) in enumerate(records.items(),1):
        markdown += f'\n\n![DROPS {i}](/api/recipes/{recipe_id}/drops-assets/{name})'
    if main.videos or main.lessons:
        markdown += '\n\n## DROPS\n'
        for entry in [*main.videos,*main.lessons]:
            target = urljoin(source_url,entry.url)
            if urlparse(target).scheme == 'https' and urlparse(target).hostname in HOSTS:
                label = entry.title.replace('[','').replace(']','')
                markdown += f'\n- [{label}]({target})'
    return document, markdown


async def run_job(job):
    job_id = job['id']
    recipe_id = str(uuid.uuid4())
    recipe_dir = f.DATA_DIR/recipe_id
    staged = False
    try:
        _check(job_id)
        _update(job_id,status='running',stage='page',recipe_id=recipe_id)
        recipe_dir.mkdir(parents=True)
        async with httpx.AsyncClient(timeout=30, follow_redirects=False, headers={'User-Agent':'KnittingLibrary-DROPS-Import/1.0 (+https://github.com/ZeetLex/knitting-library)'}) as client:
            raw, _ = await fetch_resource(client, job['source_url'])
            main = parse_main_page(raw.decode('utf-8',errors='replace'))
            if not main.usable or (main.site_id is not None and main.site_id != job['pattern_id']):
                raise ImportFailure('invalid_pattern')
            _check(job_id)
            _update(job_id,stage='print')
            raw, _ = await fetch_resource(client, f"https://www.garnstudio.com/includes/pattern-print.php?id={job['pattern_id']}&cid={job['cid']}")
            document, markdown = await prepare_document(client,raw.decode('utf-8',errors='replace'),main,job['source_url'],recipe_id,recipe_dir,job_id)
        _check(job_id)
        _update(job_id,stage='pdf')
        await asyncio.to_thread(render_pdf,document,recipe_dir/'recipe.pdf')
        _check(job_id)
        _update(job_id,stage='preview')
        await asyncio.to_thread(f._convert_pdf_to_pages,recipe_dir)
        thumb = await asyncio.to_thread(f._generate_thumbnail,recipe_dir,'pdf')
        if not f._discover_pdf_pages(recipe_dir):
            raise ImportFailure('renderer_failed')
        metadata = {'markdown':markdown,'language':main.language,'title':main.title,'number':main.number,'source_url':job['source_url']}
        (recipe_dir/'.drops-source.json').write_text(json.dumps(metadata,ensure_ascii=False),encoding='utf-8')
        conn = f.get_db()
        try:
            conn.execute('BEGIN IMMEDIATE')
            current = conn.execute('SELECT status FROM drops_import_jobs WHERE id=?',(job_id,)).fetchone()
            if not current or current['status']=='cancelled':
                raise ImportFailure('cancelled')
            title = main.title + (' / '+main.number if main.number else '')
            now = f.datetime.utcnow().isoformat()
            description = main.description+'\n\n'+job['source_url']
            conn.execute('INSERT INTO recipes (id,title,description,file_type,thumbnail_path,created_date) VALUES (?,?,?,?,?,?)',(recipe_id,title,description,'pdf',thumb,now))
            conn.execute("INSERT INTO import_queue (recipe_id,group_name,status) VALUES (?,?,'staged')",(recipe_id,title))
            conn.execute("INSERT INTO recipe_sources (recipe_id,provider,external_id,cid,source_url) VALUES (?,'drops',?,?,?)",(recipe_id,str(job['pattern_id']),job['cid'],job['source_url']))
            categories = [label for label,href in main.breadcrumb if label and 'search.php' in urlparse(href).path][-3:]
            f._save_cats_tags(conn,recipe_id,','.join(categories),','.join(dict.fromkeys(['DROPS',*main.tags])))
            conn.execute("UPDATE drops_import_jobs SET status='ready',stage='ready',recipe_id=?,updated_at=? WHERE id=?",(recipe_id,now,job_id))
            conn.commit()
            staged = True
        finally:
            conn.close()
    except ImportFailure as exc:
        if exc.code != 'cancelled':
            _update(job_id,status='failed',error_code=exc.code)
    except httpx.HTTPError:
        _update(job_id,status='failed',error_code='unavailable')
    except Exception:
        f.logging.getLogger(__name__).exception('DROPS import failed: %s',job_id)
        _update(job_id,status='failed',error_code='import_failed')
    finally:
        if not staged and recipe_dir.exists():
            shutil.rmtree(recipe_dir)


async def _process():
    while True:
        conn=f.get_db()
        row=conn.execute("SELECT * FROM drops_import_jobs WHERE status='queued' ORDER BY created_at LIMIT 1").fetchone()
        conn.close()
        if not row: return
        await run_job(dict(row))


def ensure_processor():
    global _processor
    if _processor is None or _processor.done():
        _processor=asyncio.create_task(_process())


async def resume():
    conn=f.get_db()
    interrupted=conn.execute("SELECT recipe_id FROM drops_import_jobs WHERE status='running'").fetchall()
    conn.execute("UPDATE drops_import_jobs SET status='failed',error_code='interrupted' WHERE status='running'")
    conn.commit()
    for row in interrupted:
        identifier=row['recipe_id']
        if not re.fullmatch(r'[0-9a-f-]{36}',identifier): continue
        if conn.execute('SELECT id FROM recipes WHERE id=?',(identifier,)).fetchone(): continue
        path=(f.DATA_DIR/identifier).resolve()
        if path.parent==f.DATA_DIR.resolve() and path.is_dir(): shutil.rmtree(path)
    conn.close()
    ensure_processor()


def finalize(conn, old_id, new_id, user):
    source=conn.execute("SELECT * FROM recipe_sources WHERE recipe_id=? AND provider='drops'",(old_id,)).fetchone()
    if not source: return
    meta=json.loads((f.DATA_DIR/new_id/'.drops-source.json').read_text(encoding='utf-8'))
    content=meta['markdown'].replace('/api/recipes/'+old_id+'/', '/api/recipes/'+new_id+'/')
    now=f.datetime.utcnow().isoformat()
    fingerprint=f._source_fingerprint(new_id,conn)
    conn.execute("INSERT INTO recipe_text_versions (recipe_id,content_markdown,status,language,prompt,provider,model,source_fingerprint,generated_by,created_at,updated_at,format_version) VALUES (?,?,'ready',?,?,'drops','',?,?,?,?,'gfm-v1')",(new_id,content,meta['language'],source['source_url'],fingerprint,user['username'],now,now))
    conn.execute('UPDATE recipe_sources SET recipe_id=? WHERE recipe_id=?',(new_id,old_id))
    conn.execute('UPDATE drops_import_jobs SET recipe_id=? WHERE recipe_id=?',(new_id,old_id))
