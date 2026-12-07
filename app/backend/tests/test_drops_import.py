"""DROPS protocol, offline rendering and import lifecycle regression tests."""
import asyncio
import io
from pathlib import Path
import unittest
from unittest.mock import patch

import httpx
from PIL import Image

from app.core import foundation as f
from app.drops_import import service as drops
import subscription_scenarios as fixtures

URL='https://www.garnstudio.com/pattern.php?id=9001&cid=1'
MAIN='''<html lang="no"><head><title>Test pattern / DROPS Children 50-43</title><link rel="canonical" href="'''+URL+'''"><meta name="description" content="Test description"></head><body><h1>Test pattern</h1><ol class="breadcrumb"><li><a href="/">Free patterns</a></li><li><a href="/search.php">Children</a></li></ol><a href="/search.php?action=search&amp;k=5">Lace</a></body></html>'''
PRINT='<html><head><title>Test pattern</title></head><body><h1>Test pattern</h1>'+''.join('<p>Rad '+str(i)+': Strikk 24 (28) 32 masker, øk 2 masker.</p>' for i in range(20))+'''<img src="https://images.garnstudio.com/photo.png" onerror="alert(1)"><img src="https://images.garnstudio.com/chart.png"><script>alert('bad')</script><a href="http://127.0.0.1/private">unsafe</a><p>© DROPS Design</p></body></html>'''

class DropsImportTests(unittest.TestCase):
    setUpBase=fixtures.SubscriptionScenarios.setUp
    save_settings=fixtures.SubscriptionScenarios.save_settings
    def setUp(self):
        self.setUpBase()
        self.stack.enter_context(patch.object(drops,'ensure_processor',lambda:None))
        image=io.BytesIO();Image.new('RGB',(80,100),'white').save(image,'PNG');self.image=image.getvalue()
    def create(self,client=None):
        response=(client or self.owner).post('/api/import/drops',json={'url':URL})
        self.assertEqual(response.status_code,200,response.text)
        return response.json()['job']
    async def fake_fetch(self,client,url,image=False):
        if image:return self.image,'image/png'
        return (PRINT if 'pattern-print' in url else MAIN).encode(),'text/html'

    def test_link_validation_and_copied_language(self):
        self.assertEqual(drops.parse_link('garnstudio.com/pattern.php?id=123','no'),(123,1,'https://www.garnstudio.com/pattern.php?id=123&cid=1'))
        self.assertEqual(drops.parse_link('https://www.garnstudio.com/includes/pattern-print.php?id=123&cid=8')[1],8)
        for value in ['https://evil.test/pattern.php?id=1','https://garnstudio.com.evil.test/pattern.php?id=1','https://images.garnstudio.com/pattern.php?id=1','https://user:password@garnstudio.com/pattern.php?id=1','https://garnstudio.com:8443/pattern.php?id=1','https://garnstudio.com/search.php','file:///pattern.php?id=1','https://garnstudio.com/pattern.php?id=-1','https://garnstudio.com/pattern.php?id=1&id=2','https://garnstudio.com/pattern.php?id=1&cid=999']:
            with self.subTest(value=value),self.assertRaises(drops.ImportFailure):drops.parse_link(value)

    def test_authentication_ownership_and_active_deduplication(self):
        job=self.create()
        self.assertEqual(self.create()['id'],job['id'])
        self.assertEqual(self.other.get('/api/import/drops/'+job['id']).status_code,403)
        self.assertEqual(self.other.post('/api/import/drops/'+job['id']+'/cancel').status_code,403)
        self.assertEqual(self.other.post('/api/import/drops',json={'url':URL}).status_code,409)
        self.assertEqual(self.owner.post('/api/import/drops/'+job['id']+'/cancel').json()['job']['status'],'cancelled')
        from fastapi.testclient import TestClient
        from app.main import app
        self.assertIn(TestClient(app).post('/api/import/drops',json={'url':URL}).status_code,(401,403))

    def test_complete_import_and_slug_rename_preserve_text_assets_and_tags(self):
        if not drops.shutil.which('chromium') and not drops.shutil.which('chromium-browser'):self.skipTest('Chromium required')
        job=self.create()
        with patch.object(drops,'fetch_resource',self.fake_fetch):asyncio.run(drops.run_job(job))
        ready=self.owner.get('/api/import/drops/'+job['id']).json()['job']
        self.assertEqual(ready['status'],'ready',ready)
        old_id=ready['recipe_id']
        self.assertFalse(self.owner.get('/api/recipes/'+old_id+'/text-version').json()['exists'])
        queue=self.owner.get('/api/import/queue').json()
        staged=next(i['recipe'] for i in queue['items'] if i['recipe_id']==old_id)
        self.assertIn('DROPS',staged['tags'])
        self.assertIn('Lace',staged['tags'])
        self.assertIn('DROPS Children 50-43',staged['title'])
        # Before confirmation, another click reuses the staged draft.
        self.assertEqual(self.owner.post('/api/import/drops',json={'url':URL}).json()['existing_staged'],old_id)
        result=self.owner.post('/api/import/confirm/'+old_id,json={'title':'My reviewed DROPS pattern','categories':'Children','tags':'DROPS,Lace','description':'Checked'})
        self.assertEqual(result.status_code,200,result.text)
        new_id=result.json()['recipe_id']
        version=self.owner.get('/api/recipes/'+new_id+'/text-version').json()
        self.assertTrue(version['exists'])
        self.assertIn('24 (28) 32 masker',version['content_markdown'])
        self.assertNotIn(old_id,version['content_markdown'])
        self.assertEqual(version['provider'],'drops')
        self.assertEqual(self.owner.get('/api/recipes/'+new_id+'/drops-assets/image-001.png').status_code,200)
        self.assertEqual(self.owner.post('/api/import/drops',json={'url':URL}).status_code,409)
        self.assertEqual(self.owner.delete('/api/recipes/'+new_id).status_code,200)
        self.assertEqual(self.owner.post('/api/import/drops',json={'url':URL}).status_code,200)

    def test_blocked_fetch_leaves_no_partial_recipe_and_can_be_retried(self):
        job=self.create()
        before=set(p.name for p in f.DATA_DIR.iterdir())
        async def blocked(*a,**kw):raise drops.ImportFailure('blocked')
        with patch.object(drops,'fetch_resource',blocked):asyncio.run(drops.run_job(job))
        failed=self.owner.get('/api/import/drops/'+job['id']).json()['job']
        self.assertEqual((failed['status'],failed['error_code']),('failed','blocked'))
        self.assertEqual(set(p.name for p in f.DATA_DIR.iterdir()),before)
        self.assertEqual(self.owner.get('/api/import/queue').json()['count'],0)
        newer=self.create()
        self.assertNotEqual(newer['id'],job['id'])
        self.assertEqual(self.owner.get('/api/import/drops/'+job['id']).json()['job']['status'],'cancelled')

    def test_failed_confirmation_restores_folder_and_keeps_reviewable_draft(self):
        job=self.create()
        # A staged draft with metadata is enough to exercise the commit failure.
        recipe_id='review-rollback'
        directory=f.DATA_DIR/recipe_id;directory.mkdir();(directory/'recipe.pdf').write_bytes(b'%PDF fixture')
        conn=f.get_db()
        conn.execute("INSERT INTO recipes (id,title,description,file_type,thumbnail_path,created_date) VALUES (?,'Draft','','pdf','','now')",(recipe_id,))
        conn.execute("INSERT INTO import_queue (recipe_id,group_name,status) VALUES (?,'Draft','staged')",(recipe_id,))
        f._save_cats_tags(conn,recipe_id,'Children','DROPS')
        conn.commit();conn.close()
        from app.recipes.repository import import_confirm
        with patch.object(drops,'finalize',side_effect=RuntimeError('Synthetic write failure')):
            with self.assertRaises(RuntimeError):import_confirm(recipe_id,{'title':'New reviewed name','tags':'DROPS'},{'id':self.owner_id,'username':'owner','is_admin':True})
        self.assertTrue((directory/'recipe.pdf').is_file())
        queued=self.owner.get('/api/import/queue').json()['items']
        self.assertTrue(any(i['recipe_id']==recipe_id and i['recipe']['title']=='Draft' for i in queued))

    def test_restart_marks_interrupted_work_and_removes_only_unpublished_files(self):
        job=self.create()
        identifier='12345678-1234-1234-1234-123456789abc'
        directory=f.DATA_DIR/identifier;directory.mkdir();(directory/'partial').write_text('incomplete')
        drops._update(job['id'],status='running',recipe_id=identifier)
        asyncio.run(drops.resume())
        interrupted=self.owner.get('/api/import/drops/'+job['id']).json()['job']
        self.assertEqual((interrupted['status'],interrupted['error_code']),('failed','interrupted'))
        self.assertFalse(directory.exists())

    def test_offline_document_sanitizes_active_content_and_preserves_symbols(self):
        job=self.create()
        target=f.DATA_DIR/'sanitize-test';target.mkdir()
        async def prepare():
            with patch.object(drops,'fetch_resource',self.fake_fetch):
                return await drops.prepare_document(None,PRINT,drops.parse_main_page(MAIN),URL,'sanitize-test',target,job['id'])
        document,markdown=asyncio.run(prepare())
        self.assertNotIn('<script',document)
        self.assertNotIn('onerror',document)
        self.assertNotIn('http://127.0.0.1',document)
        self.assertIn("default-src",document)
        self.assertIn('data:image/png;base64,',document)
        self.assertIn('© DROPS Design',document)
        self.assertEqual(markdown.count('/drops-assets/'),2)

    def test_fetcher_rejects_challenges_private_redirects_and_reuses_cache(self):
        calls=[]
        def handler(request):
            calls.append(str(request.url))
            if request.url.path=='/blocked':return httpx.Response(200,headers={'content-type':'text/html','cf-mitigated':'challenge'},text='Human check')
            if request.url.path=='/redirect':return httpx.Response(302,headers={'location':'https://127.0.0.1/private'})
            return httpx.Response(200,headers={'content-type':'text/html'},text=MAIN)
        async def run():
            with patch.object(f,'_validate_public_url',side_effect=lambda url:url),patch.object(drops,'_last_request',-999999999):
                async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as c:
                    for suffix in ['/blocked','/redirect']:
                        with self.assertRaises(drops.ImportFailure):await drops.fetch_resource(c,'https://www.garnstudio.com'+suffix)
                    first=await drops.fetch_resource(c,URL)
                    count=len(calls)
                    self.assertEqual(await drops.fetch_resource(c,URL),first)
                    self.assertEqual(len(calls),count)
        asyncio.run(run())
