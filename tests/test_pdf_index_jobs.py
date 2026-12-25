"""Real SQLite queue, worker extraction and restart behavior on disposable PDFs."""
import asyncio
import threading
from secrets import token_hex
from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from core.pdf import assistant, index_jobs as jobs, runner, store
from db.models import User, database
from db.models.pdf import PdfIndex
from main import app
from test_pdf_workspace import PDF, sample, upload


@pytest.fixture
def headers(tmp_path, monkeypatch):
    monkeypatch.setenv('PDF_STORAGE_DIR', str(tmp_path / 'storage'))
    token = token_hex(24)
    monkeypatch.setenv('UNIVERSAL_PDF_TOKEN', token)
    return {'Authorization': 'Bearer ' + token}


def test_ready_index_reused_and_removed_on_new_revision(headers, monkeypatch):
    done = threading.Event()
    save = jobs._save

    def checkpoint(*args):
        save(*args)
        done.set()

    monkeypatch.setattr(jobs, '_save', checkpoint)
    with TestClient(app, headers=headers) as c:
        doc, content = upload(c)
        path = doc + '/index'
        assert c.get(path).json() is None
        for pages in ([], [1, 1], [0], list(range(1, 66))):
            assert c.post(path, json=dict(expected_version=1, pages=pages)).status_code == 422
        body = dict(expected_version=1, pages=[2, 1])
        response = c.post(path, json=body)
        assert response.status_code == 202, response.text
        job_id = response.json()['id']
        params = dict(job_id=job_id, expected_version=1)
        assert done.wait(20)
        status = c.get(path).json()
        assert status['completed'] == 2 and status['status'] == 'ready'
        assert 'Machine' not in str(status)
        assert c.post(path, json=body).json()['id'] == job_id
        assert c.post(path, json=dict(body, pages=[1])).status_code == 409
        assert c.delete(path, params=dict(params, job_id=str(uuid4()))).status_code == 404
        text = c.get(path + '/text', params=params).json()['text']
        assert text.index('Page two') < text.index('Machine learning')

    with TestClient(app, headers=headers) as c:
        assert c.get(path).json() == status
        monkeypatch.setattr(assistant, 'available', lambda: True)

        async def ask(owner, question, pages, *args):
            assert list(pages) == [1] and 'Machine learning' in pages[1]
            return dict(answer='ok', citations=[1], proposals=[])

        monkeypatch.setattr(assistant, 'ask', ask)
        with monkeypatch.context() as patch:
            patch.setattr(runner, '_invoke', lambda *a: pytest.fail('unexpected worker'))
            assert c.post(doc + '/ask', json=dict(expected_version=1, pages=[1], question='Topic?')).status_code == 200
        assert c.put(doc, params=dict(expected_version=1, command_id=str(uuid4())), content=content, headers=PDF).status_code == 200
        assert c.get(path).json() is None
        assert c.get(path + '/text', params=params).status_code == 409
        assert c.post(path, json=body).status_code == 409


def test_checkpoint_restart_cancellation_and_isolation(headers):
    with database() as engine, Session(engine) as db:
        db.add(User(id=2))
        db.commit()
        doc = store.create(db, 1, sample())['id']
        body = jobs.IndexRequest(expected_version=1, pages=[1, 2])
        job = jobs.enqueue(db, 1, doc, body)
        with pytest.raises(HTTPException) as exc:
            jobs.lookup(db, 2, doc, 1, job['id'])
        assert exc.value.status_code == 404
        args = jobs._next(engine)
        jobs._save(engine, *args, [dict(page=1, chunks=[], source='native', signed=False)])
    with database() as engine, Session(engine) as db:
        args = jobs._next(engine)
        assert args[2]['completed'] == 1
        asyncio.run(jobs.Queue(engine).process(*args))
        assert 'Page two' in str(jobs.evidence(db, 1, doc, 1, job['id']))
        jobs.remove(db, 1, doc, 1, job['id'])
        jobs.enqueue(db, 1, doc, body)
        cancelled = jobs._next(engine)
        jobs.remove(db, 1, doc, 1, cancelled[2]['id'])
        jobs._save(engine, *cancelled, [dict(page=1)])
        assert db.get(PdfIndex, doc) is None
        assert jobs._next(engine) is None


def test_failure_is_bounded_and_retriable(headers):
    with database() as engine, Session(engine) as db:
        docs = [store.create(db, 1, sample())['id'] for _ in range(5)]
        body = jobs.IndexRequest(expected_version=1, pages=[1])
        for doc in docs[:4]:
            jobs.enqueue(db, 1, doc, body)
        with pytest.raises(HTTPException) as exc:
            jobs.enqueue(db, 1, docs[4], body)
        assert exc.value.status_code == 429
        args = jobs._next(engine)
        jobs._save(engine, *args, [{'oversize': 'x' * (4 << 20)}])
        doc = args[1]
        assert jobs.lookup(db, 1, doc, 1).status == 'failed'
        assert jobs.enqueue(db, 1, doc, body)['id'] != args[2]['id']
        store.delete(db, 1, doc, 1)
        assert db.get(PdfIndex, doc) is None


def test_total_owner_quota(headers, monkeypatch):
    monkeypatch.setattr(jobs, 'OWNER_LIMIT', 16)
    with database() as engine, Session(engine) as db:
        body = jobs.IndexRequest(expected_version=1, pages=[1])
        for status in ['ready', 'failed']:
            doc = store.create(db, 1, sample())['id']
            jobs.enqueue(db, 1, doc, body)
            jobs._save(engine, *jobs._next(engine), [{'page': 1}])
            assert jobs.lookup(db, 1, doc, 1).status == status
