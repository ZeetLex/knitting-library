"""OCR reset and stale-work protection, using a disposable real app database."""
import asyncio
import unittest
from unittest.mock import patch, AsyncMock

from fastapi import HTTPException
from app.core import foundation
from app.recipes import files
from app.review import service as review
from app.ai import jobs
import subscription_scenarios as fixtures


class TextWorkflowTests(unittest.TestCase):
    setUp = fixtures.SubscriptionScenarios.setUp
    save_settings = fixtures.SubscriptionScenarios.save_settings
    enqueue = fixtures.SubscriptionScenarios.enqueue

    def seed_review(self, status='ready_to_review'):
        conn = foundation.get_db()
        conn.execute("INSERT INTO recipe_review_sessions (id,recipe_id,job_id,status,language,source_fingerprint,current_page_order,created_by,created_at,updated_at) VALUES ('review',?,'',?,'en','',1,'owner','now','now')", (self.recipe_id, status))
        conn.execute("INSERT INTO recipe_review_pages (id,session_id,recipe_id,page_key,page_order,status,ocr_text,reviewed_text,created_at,updated_at) VALUES ('page','review',?,'image_1',1,'draft','Cast on 24 stitches','Corrected text','now','now')", (self.recipe_id,))
        conn.commit()
        conn.close()

    def test_reset_removes_shared_text_and_review_but_keeps_originals(self):
        self.seed_review()
        self.assertEqual(self.owner.put(f'/api/recipes/{self.recipe_id}/text-version', json={'content_markdown': 'Saved text'}).status_code, 200)
        source = (foundation.DATA_DIR / self.recipe_id)
        originals = sorted(p.name for p in source.iterdir())
        conn = foundation.get_db()
        conn.execute("INSERT INTO guides (recipe_id,version,guide,built_at,built_by,source_fingerprint) VALUES (?,1,'{}','now','owner','source')", (self.recipe_id,))
        conn.execute("INSERT INTO guide_preferences (recipe_id,user_id,data) VALUES (?,?,'{\"step\":3}')", (self.recipe_id, self.owner_id))
        conn.commit()
        conn.close()
        project = self.owner.post(f'/api/recipes/{self.recipe_id}/start', json={})
        self.assertEqual(project.status_code, 200, project.text)
        before = self.owner.get(f'/api/recipes/{self.recipe_id}').json()['sessions']
        result = self.other.delete(f'/api/recipes/{self.recipe_id}/text-version')
        self.assertEqual(result.status_code, 200, result.text)
        self.assertFalse(self.owner.get(f'/api/recipes/{self.recipe_id}/text-version').json()['exists'])
        self.assertFalse(self.owner.get(f'/api/recipes/{self.recipe_id}/review-session').json()['exists'])
        self.assertEqual(sorted(p.name for p in source.iterdir()), originals)
        self.assertEqual(self.owner.get(f'/api/recipes/{self.recipe_id}').json()['sessions'], before)
        conn = foundation.get_db()
        self.assertEqual(conn.execute("SELECT version FROM guides WHERE recipe_id=?", (self.recipe_id,)).fetchone()['version'], 1)
        self.assertEqual(conn.execute("SELECT data FROM guide_preferences WHERE recipe_id=?", (self.recipe_id,)).fetchone()['data'], '{"step":3}')
        conn.close()
        self.assertEqual(self.owner.post('/api/review-sessions/review/complete').status_code, 404)
        self.assertEqual(self.owner.delete(f'/api/recipes/{self.recipe_id}/text-version').status_code, 200)

    def test_reset_rejects_pending_work_until_authorized_cancellation(self):
        job = self.enqueue(self.other)
        result = self.other.delete(f'/api/recipes/{self.recipe_id}/text-version')
        self.assertEqual(result.status_code, 409, result.text)
        self.assertEqual(self.other.post(f"/api/work-queue/ai/{job['id']}/cancel").status_code, 200)
        self.assertEqual(self.owner.delete(f'/api/recipes/{self.recipe_id}/text-version').status_code, 200)

    def test_cancelled_worker_cannot_create_a_review_session(self):
        job = self.enqueue()
        self.owner.post(f"/api/work-queue/ai/{job['id']}/cancel")
        cfg = {'ai_max_pages': '8', 'ai_timeout': '600'}
        with patch.object(review, '_require_ai_vision_config', return_value=('local', 'model')), \
             patch.object(review, '_scan_recipe_pages_with_ai', new=AsyncMock(return_value=([], {}, ''))):
            with self.assertRaises(HTTPException) as error:
                asyncio.run(review._create_review_session_from_ai_pages(self.recipe_id, 'en', cfg, 'owner', job['id']))
        self.assertEqual(error.exception.status_code, 409)
        self.assertFalse(self.owner.get(f'/api/recipes/{self.recipe_id}/review-session').json()['exists'])
        jobs._update_ai_job(job['id'], status='running')
        jobs._update_ai_job(job['id'], status='ready_to_review')
        jobs._record_generation_audit(self.recipe_id, {'content': 'Late text'}, job['id'])
        conn = foundation.get_db()
        self.assertEqual(conn.execute('SELECT status FROM ai_text_jobs WHERE id=?', (job['id'],)).fetchone()['status'], 'cancelled')
        self.assertIsNone(conn.execute('SELECT recipe_id FROM recipe_text_generation_audits WHERE recipe_id=?', (self.recipe_id,)).fetchone())
        conn.close()

    def test_completed_review_cannot_be_published_again(self):
        self.seed_review('completed')
        with self.assertRaises(HTTPException) as error:
            review._complete_review_session('review', 'owner')
        self.assertEqual(error.exception.status_code, 409)

    def test_review_navigation_saves_the_draft_and_destination(self):
        self.seed_review()
        conn = foundation.get_db()
        conn.execute("INSERT INTO recipe_review_pages (id,session_id,recipe_id,page_key,page_order,status,ocr_text,reviewed_text,created_at,updated_at) VALUES ('page2','review',?,'image_2',2,'draft','Next page','Next page','now','now')", (self.recipe_id,))
        conn.commit()
        conn.close()
        result = self.owner.put('/api/review-sessions/review/pages/page', json={'reviewed_text': 'My correction', 'current_page_order': 2})
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json()['current_page_order'], 2)
        self.assertEqual(result.json()['pages'][0]['reviewed_text'], 'My correction')
        invalid = self.owner.put('/api/review-sessions/review/pages/page', json={'reviewed_text': 'Lost correction', 'current_page_order': 99})
        self.assertEqual(invalid.status_code, 400)
        saved = self.owner.get(f'/api/recipes/{self.recipe_id}/review-session').json()
        self.assertEqual(saved['pages'][0]['reviewed_text'], 'My correction')

    def test_reset_requires_authentication_and_csrf(self):
        from fastapi.testclient import TestClient
        from app.main import app
        self.assertIn(TestClient(app).delete(f'/api/recipes/{self.recipe_id}/text-version').status_code, (401, 403))
        token = self.owner.headers.pop('X-CSRF-Token')
        self.assertEqual(self.owner.delete(f'/api/recipes/{self.recipe_id}/text-version').status_code, 403)
        self.owner.headers['X-CSRF-Token'] = token
