import json

from fastapi import APIRouter, Body, Depends, HTTPException
from starlette.concurrency import run_in_threadpool

from app.ai import endpoints
from app.auth.service import get_current_user, require_admin
from app.guided import jobs

router = APIRouter()


@router.get('/api/guided/status')
def status(user=Depends(get_current_user)):
    cfg = endpoints.resolve('guide')
    configured = bool(cfg['model'] and (cfg['base_url'] or cfg['provider'] == 'chatgpt_subscription'))
    saved = jobs.query('SELECT 1 FROM guides LIMIT 1', one=True)
    return {'enabled': jobs.enabled(), 'has_saved_guides': bool(saved), 'configured': configured,
            'model': cfg['model'], 'can_change_settings': bool(user.get('is_admin'))}


@router.get('/api/guided/recipes/{recipe_id}')
def recipe_guide(recipe_id: str, user=Depends(get_current_user)):
    return jobs.recipe_guide(recipe_id, user)


@router.post('/api/guided/recipes/{recipe_id}/build')
def build(recipe_id: str, user=Depends(get_current_user)):
    return jobs.start(recipe_id, user)


@router.post('/api/guided/jobs/{job_id}/{action}')
def action(job_id: str, action: str, user=Depends(get_current_user)):
    import sqlite3
    try:
        return jobs.action(job_id, action, user)
    except sqlite3.IntegrityError:
        raise HTTPException(409, 'Another guide build is already active for this pattern') from None


@router.get('/api/guided/recipes/{recipe_id}/preferences')
def preferences(recipe_id: str, user=Depends(get_current_user)):
    jobs.recipe_sources(recipe_id)
    row = jobs.query('SELECT data FROM guide_preferences WHERE recipe_id=? AND user_id=?', (recipe_id, user['id']), True)
    return json.loads(row['data']) if row else {}


@router.put('/api/guided/recipes/{recipe_id}/preferences')
def save_preferences(recipe_id: str, data: dict = Body(...), user=Depends(get_current_user)):
    jobs.recipe_sources(recipe_id)
    if len(json.dumps(data)) > 10000 or set(data) - {'size', 'choices', 'scroll', 'metric'}:
        raise HTTPException(400, 'Invalid guide preferences')
    import math
    if ('scroll' in data and (not isinstance(data['scroll'], (int, float)) or not math.isfinite(data['scroll']) or not 0 <= data['scroll'] <= 100000000)) or \
       ('size' in data and data['size'] is not None and not isinstance(data['size'], str)) or \
       ('choices' in data and (not isinstance(data['choices'], dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in data['choices'].items()))) or \
       ('metric' in data and not isinstance(data['metric'], bool)):
        raise HTTPException(400, 'Invalid guide preferences')
    from app.core.foundation import get_db
    conn = get_db()
    try:
        conn.execute('BEGIN IMMEDIATE')
        row = conn.execute('SELECT data FROM guide_preferences WHERE recipe_id=? AND user_id=?', (recipe_id, user['id'])).fetchone()
        data = {**(json.loads(row['data']) if row else {}), **data}
        conn.execute('INSERT INTO guide_preferences(recipe_id,user_id,data) VALUES (?,?,?) ON CONFLICT(recipe_id,user_id) DO UPDATE SET data=excluded.data',
                     (recipe_id, user['id'], json.dumps(data)))
        conn.commit()
    finally:
        conn.close()
    return data


@router.get('/api/admin/ai/tasks')
def settings(user=Depends(require_admin)):
    return endpoints.public_settings()


@router.put('/api/admin/ai/tasks')
def save_settings(data: dict = Body(...), user=Depends(require_admin)):
    try:
        return endpoints.save_settings(data)
    except (ValueError, TypeError, OverflowError):
        raise HTTPException(400, 'Invalid task settings. Check endpoint URLs, numeric limits and supported options.') from None


@router.post('/api/admin/ai/tasks/test')
async def test_settings(data: dict = Body(...), user=Depends(require_admin)):
    task = data.get('task', 'guide')
    if task not in endpoints.TASKS:
        raise HTTPException(400, 'Unknown task')
    cfg = endpoints.resolve(task)
    info = await run_in_threadpool(endpoints.capabilities, cfg) if cfg['provider'] != 'chatgpt_subscription' else {}
    if data.get('test', 'capabilities') == 'capabilities':
        return {'capabilities': info, 'effective': {k: cfg[k] for k in ('provider', 'kind', 'base_url', 'model')}}
    subscription = None
    if cfg['provider'] == 'chatgpt_subscription':
        from app.ai import chatgpt_connection
        conn = chatgpt_connection.status()
        if conn.get('owner_id') != user['id'] or not conn.get('connected'):
            raise HTTPException(403, 'Subscription owner connection required')
        def subscription(system, content):
            return chatgpt_connection.request(cfg['model'], system + '\n' + '\n'.join(p.get('text', '') for p in content),
                [p['image_url']['url'] for p in content if p.get('type') == 'image_url'] or None,
                connection_id=conn['connection_id'], timeout=cfg['timeout'])
    client = endpoints.Endpoint(cfg, subscription=subscription)
    content = [{'type': 'text', 'text': 'Reply with OK.'}]
    schema = None
    if data['test'] == 'json':
        content[0]['text'] = 'Return an object with ok equal to true.'
        schema = {'type': 'object', 'properties': {'ok': {'const': True}}, 'required': ['ok'], 'additionalProperties': False}
    elif data['test'] == 'vision':
        import base64, io
        from PIL import Image
        image = Image.new('RGB', (96, 96), 'red'); buffer = io.BytesIO(); image.save(buffer, 'PNG')
        content = [{'type': 'text', 'text': 'What colour fills this image?'}, {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,' + base64.b64encode(buffer.getvalue()).decode()}}]
    try:
        result = await run_in_threadpool(client.ask, 'Follow the requested output format.', content, schema)
        return {'capabilities': info, 'response': result.text[:2000], 'mode': result.mode, 'seconds': result.seconds}
    except Exception as exc:
        from app.ai.chatgpt_protocol import ChatGPTError
        if isinstance(exc, (endpoints.InferenceError, ChatGPTError)):
            raise HTTPException(400, str(exc)) from None
        raise
