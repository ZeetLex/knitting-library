"""Synthetic, isolated API, persistence, approval and cancellation acceptance checks."""
import json
from pathlib import Path
import threading
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.main import app
from app.ai import endpoints
from app.guided import jobs
from app.core.foundation import get_db, DATA_DIR
from app.auth.service import get_current_user, require_admin
from test_guide_builder_pipeline import tiny_pdf, LINES, FakeClient

user = {'id': 'guide-user', 'username': 'qa', 'is_admin': True, 'language': 'en'}
other = {'id': 'other-user', 'username': 'other', 'is_admin': False}
app.dependency_overrides[get_current_user] = lambda: user
app.dependency_overrides[require_admin] = lambda: user
client = TestClient(app)
conn = get_db()
conn.execute("INSERT INTO recipes(id,title,file_type,created_date) VALUES ('guide-qa','Example Hat','pdf','2026-12-07')")
conn.commit(); conn.close()
directory = DATA_DIR / 'guide-qa'; directory.mkdir(parents=True)
(directory / 'recipe.pdf').write_bytes(tiny_pdf(LINES))
conn = get_db()
for key, value in {'ai_enabled':'true','ai_guided_enabled':'true','ai_model':'synthetic','ai_base_url':'http://local.test/v1'}.items():
    conn.execute('INSERT OR REPLACE INTO app_settings(key,value) VALUES (?,?)', (key,value))
conn.commit(); conn.close()

assert client.get('/api/guided/status').json()['configured']
with patch.object(jobs, 'submit'):
    response = client.post('/api/guided/recipes/guide-qa/build')
    assert response.status_code == 200, response.text
    first = response.json()['job']['id']
    assert client.post('/api/guided/recipes/guide-qa/build').status_code == 409
    try:
        jobs.action(first, 'cancel', other)
        raise AssertionError('other user cancelled')
    except HTTPException as exc:
        assert exc.status_code == 403

class Client(FakeClient):
    def __init__(self, *args):
        super().__init__()

with patch.object(jobs.ai, 'Client', Client):
    jobs.run(first)
saved = client.get('/api/guided/recipes/guide-qa').json()
assert saved['job']['status'] == 'done', saved
assert saved['guide']['version'] == 1
assert saved['guide']['guide']['sections'][0]['steps'][0]['slots'][0]['value']['by_size'] == ['96','104','112']
assert not saved['guide']['is_outdated']
assert client.put('/api/guided/recipes/guide-qa/preferences', json={'size':'m'}).status_code == 200
client.put('/api/guided/recipes/guide-qa/preferences', json={'scroll':100})
assert client.get('/api/guided/recipes/guide-qa/preferences').json() == {'size':'m','scroll':100}

with patch.object(jobs, 'submit'):
    second = client.post('/api/guided/recipes/guide-qa/build').json()['job']['id']
    assert client.post(f'/api/guided/jobs/{second}/cancel').status_code == 200
    jobs.resume()
    assert jobs.query('SELECT status FROM guide_jobs WHERE id=?', (second,), True)['status'] == 'cancelled'
    third = client.post('/api/guided/recipes/guide-qa/build').json()['job']['id']
(directory / 'recipe.pdf').write_bytes(tiny_pdf(LINES + ['changed']))
with patch.object(jobs.ai, 'Client', Client):
    jobs.run(third)
saved = client.get('/api/guided/recipes/guide-qa').json()
assert saved['job']['status'] == 'failed'
assert saved['guide']['version'] == 1 and saved['guide']['is_outdated']

# Secret masking and task validation.
settings = endpoints.save_settings({'tasks': {'guide': {'api_key':'private-token', 'kind':'ollama'}}})
assert settings['tasks']['guide']['api_key'] == endpoints.MASK
assert 'private-token' not in client.get('/api/admin/ai').text
assert client.put('/api/admin/ai/tasks', json={'tasks': {'guide': {'concurrency':0}}}).status_code == 400

# Subscription builds never start without their owner's explicit approval.
endpoints.save_settings({'tasks': {'guide': {'provider':'chatgpt_subscription','model':'synthetic'}}})
connection = {'connected':True,'owner_id':'owner','connection_id':'test-connection'}
with patch.object(jobs.chatgpt_connection, 'status', return_value=connection), patch.object(jobs, 'submit') as submit:
    fourth = client.post('/api/guided/recipes/guide-qa/build').json()['job']
    assert fourth['status'] == 'awaiting_approval'
    assert not submit.called
    assert client.post(f"/api/guided/jobs/{fourth['id']}/approve").status_code == 403
    owner = {**other, 'id':'owner'}
    with patch.object(jobs.chatgpt_connection, 'unblock'):
        approved = jobs.action(fourth['id'], 'approve', owner)['job']
    assert approved['status'] == 'queued'
    jobs.resume()
    assert jobs.query('SELECT status FROM guide_jobs WHERE id=?', (fourth['id'],), True)['status'] == 'interrupted'
    jobs.action(fourth['id'], 'cancel', user)

# Ordered standalone images use the vision task, then the same guide checks.
from PIL import Image, ImageDraw
endpoints.save_settings({'tasks': {}})
image_dir = DATA_DIR / 'image-qa'; image_dir.mkdir()
image = Image.new('RGB', (595,842), 'white')
draw = ImageDraw.Draw(image)
for index, line in enumerate(LINES):
    draw.text((30, 40+index*30), line, fill='black')
image.save(image_dir / 'first.png')
conn = get_db(); conn.execute("INSERT INTO recipes(id,title,file_type,created_date) VALUES ('image-qa','Image Hat','images','2026-12-07')"); conn.commit(); conn.close()
class VisionClient(Client):
    def text(self, *args, **kwargs):
        from app.guide_builder.ai import Answer
        return Answer({'text':'\n'.join(LINES)}, 'text')
with patch.object(jobs, 'submit'):
    image_job = client.post('/api/guided/recipes/image-qa/build').json()['job']['id']
with patch.object(jobs.ai, 'Client', VisionClient):
    jobs.run(image_job)
image_guide = client.get('/api/guided/recipes/image-qa').json()
assert image_guide['job']['status'] == 'done', image_guide
assert image_guide['guide']['guide']['sections'][0]['steps'][0]['slots'][0]['value']['by_size'] == ['96','104','112']

# Durable API jobs resume from their persisted checkpoints; no automatic subscription replay.
with patch.object(jobs, 'submit'):
    pending = client.post('/api/guided/recipes/image-qa/build').json()['job']['id']
jobs.query("UPDATE guide_jobs SET status='running',checkpoints=? WHERE id=?", ('{"synthetic":{"data":{}}}', pending))
with patch.object(jobs, 'submit') as submit:
    jobs.resume()
    assert any(call.args == (pending,) for call in submit.call_args_list)
assert jobs.query('SELECT checkpoints,status FROM guide_jobs WHERE id=?',(pending,),True)['checkpoints'] == '{"synthetic":{"data":{}}}'
jobs.action(pending, 'cancel', user)
conn = get_db(); jobs.forget(conn, 'image-qa'); conn.commit(); conn.close()

conn = get_db(); jobs.forget(conn, 'guide-qa'); conn.commit(); conn.close()
assert not jobs.query('SELECT * FROM guides')
assert not jobs.query('SELECT * FROM guide_jobs')
print('Guided API, fidelity, lifecycle, permissions, secrets and approval scenarios passed')
