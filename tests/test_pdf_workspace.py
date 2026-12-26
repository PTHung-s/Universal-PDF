"""HTTP contract through the actual sandboxed interpreter and an isolated database."""
from io import BytesIO
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from fpdf import FPDF
from pypdf import PdfReader
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from api.pdf_workspace import get_current_active_user, get_db, router
from core.pdf import assistant, runner
from db.models import Base, PdfDocument, PdfRevision, User


@pytest.fixture
def client(tmp_path, monkeypatch):
    from core.ratelimit import SlidingWindowLimiter
    monkeypatch.setattr('api.pdf_workspace.limiter', SlidingWindowLimiter())
    monkeypatch.setenv('PDF_STORAGE_DIR', str(tmp_path / 'private'))
    monkeypatch.delenv('PDF_AI_ENABLED', raising=False)
    engine = create_engine(f"sqlite:///{tmp_path / 'workspace.db'}")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add_all([User(id=101), User(id=102)])
        db.commit()

    def database():
        with Session(engine) as db:
            yield db

    app = FastAPI()
    app.include_router(router)
    person = SimpleNamespace(id=101)
    app.dependency_overrides[get_current_active_user] = lambda: person
    app.dependency_overrides[get_db] = database
    with TestClient(app) as c:
        c.person = person
        yield c
    engine.dispose()


def sample():
    doc = FPDF()
    doc.set_font('Helvetica', size=12)
    for text in ('Machine learning', 'Page two'):
        doc.add_page()
        doc.cell(text=text)
    return bytes(doc.output())


ROOT = '/api/pdf/documents'
PDF = {'content-type': 'application/pdf'}


def upload(client):
    data = sample()
    result = client.post(ROOT, content=data, headers=PDF)
    assert result.status_code == 201, result.text
    assert result.json()['page_count'] == 2
    return ROOT + '/' + result.json()['id'], data


def test_review_then_commit_and_restore(client):
    doc, data = upload(client)
    capabilities = client.get(doc + '/tools').json()
    assert not capabilities['ai']
    assert 'pdf.read_page' in {item['name'] for item in capabilities['tools']}
    read = dict(expected_version=1, operation='pdf.read_page', params={'page': 1})
    result = client.post(doc + '/run', json=read)
    assert result.status_code == 200, result.text
    assert 'Machine learning' in result.json()['text']
    assert client.post(doc + '/run', json=read).json() == result.json()
    command = dict(operation='pdf.rotate_pages', params={'pages': [1], 'degrees': 90})
    assert client.post(doc + '/run', json=dict(expected_version=1, **command)).status_code == 422
    preview = client.post(doc + '/preview', json=dict(expected_version=1, commands=[command]))
    assert preview.status_code == 200, preview.content[:100]
    assert PdfReader(BytesIO(preview.content)).pages[0].rotation == 90
    assert client.get(doc + '/file').content == data
    args = dict(expected_version=1, command_id=str(uuid4()))
    for _ in range(2):
        saved = client.put(doc, params=args, content=preview.content, headers=PDF)
        assert saved.status_code == 200, saved.text
        assert saved.json()['version'] == 2
    assert client.post(doc + '/run', json=read).status_code == 409
    comparison = dict(version=1, expected_version=2, page=1)
    result = client.get(doc + '/compare', params=comparison)
    assert result.status_code == 200, result.text[:120]
    assert result.json()['geometry_changed'] and result.json()['diff']['data_base64'].startswith('iVBOR')
    client.person.id = 102
    assert client.get(doc + '/compare', params=comparison).status_code == 404
    client.person.id = 101
    assert client.get(doc + '/compare', params={**comparison, 'expected_version': 1}).status_code == 409
    restore = client.post(doc + '/restore', params=dict(version=1, expected_version=2, command_id=str(uuid4())))
    assert restore.status_code == 200, restore.text
    assert client.get(doc + '/file').content == data
    assert len(client.get(doc + '/history').json()) == 3
    assert client.delete(doc, params={'expected_version': 3}).status_code == 204
    assert client.get(doc + '/file').status_code == 404


def test_owner_isolation_and_no_secret_echo(client):
    doc, data = upload(client)
    client.person.id = 102
    for path in ('/history', '/tools', '/file'):
        assert client.get(doc + path).status_code == 404
    assert client.put(doc, params={'expected_version': 1, 'command_id': str(uuid4())}, content=data, headers=PDF).status_code == 404
    assert client.post(doc + '/run', json={'expected_version':1, 'operation':'pdf.get_info'}).status_code == 404
    client.person.id = 101
    bad = dict(expected_version=1, commands=[dict(operation='pdf.rotate_pages', params={'password':'secret-value'})])
    failure = client.post(doc + '/preview', json=bad)
    assert failure.status_code == 422 and 'secret-value' not in failure.text
    assert client.get(doc + '/file').headers['cache-control'] == 'private, no-store'


def test_upload_and_worker_limits(client):
    assert client.post(ROOT, content=sample(), headers={'content-type':'text/plain'}).status_code == 415
    assert client.post(ROOT, content=b'not PDF', headers=PDF).status_code == 422
    assert client.post(ROOT, content=b'%PDF-1.7 truncated', headers=PDF).status_code == 422
    assert client.post(ROOT, content=b'%PDF-', headers={**PDF,'content-length':str(33<<20)}).status_code == 413
    import threading
    from fastapi import HTTPException
    with pytest.raises(HTTPException) as timeout:
        runner._invoke(b'{}', sample(), threading.Event(), 0)
    assert timeout.value.status_code == 504


def test_transient_prepare(client, tmp_path, caplog):
    import pikepdf

    caplog.set_level('INFO')
    data = sample()
    broken = data.split(b'startxref')[0]
    assert client.post(ROOT, content=broken, headers=PDF).status_code == 422
    repaired = client.post(ROOT + '/prepare/repair', content=broken, headers=PDF)
    assert repaired.status_code == 200 and len(PdfReader(BytesIO(repaired.content), strict=True).pages) == 2
    assert repaired.headers['cache-control'] == 'private, no-store'

    encrypted = BytesIO()
    owner = 'owner-đặc-biệt'
    with pikepdf.open(BytesIO(data)) as pdf:
        pdf.save(encrypted, encryption=pikepdf.Encryption(owner=owner, user='reader-only'))
    assert client.post(ROOT + '/prepare/repair', content=encrypted.getvalue(), headers=PDF).status_code == 422

    def decrypt(password, source=encrypted.getvalue()):
        raw = password.encode()
        return client.post(ROOT + '/prepare/decrypt', content=bytes([len(raw)]) + raw + source,
                           headers={'content-type': 'application/octet-stream'})

    for password in ('', 'reader-only', 'wrong-secret', 'a' * 128, 'bad\x00value'):
        denied = decrypt(password)
        assert denied.status_code == 422
        if password:
            assert password not in denied.text and password not in caplog.text
    assert decrypt(owner, data).status_code == 422
    opened = decrypt(owner)
    assert opened.status_code == 200 and owner not in caplog.text
    assert opened.headers['cache-control'] == 'private, no-store'
    reader = PdfReader(BytesIO(opened.content), strict=True)
    assert not reader.is_encrypted and 'Machine learning' in reader.pages[0].extract_text()
    assert not (tmp_path / 'private').exists()
    with Session(create_engine(f"sqlite:///{tmp_path / 'workspace.db'}")) as db:
        assert db.query(PdfDocument).count() == db.query(PdfRevision).count() == 0


def test_prepare_requires_auth_and_limits(client):
    from fastapi import HTTPException

    path = ROOT + '/prepare/decrypt'
    binary = {'content-type': 'application/octet-stream'}
    assert client.post(path, content=sample(), headers=PDF).status_code == 415
    assert client.post(path, content=b'\x01\xff', headers=binary).status_code == 422
    assert client.post(path, content=b'x', headers={**binary, 'content-length': str(33 << 20)}).status_code == 413

    def unauthorized():
        raise HTTPException(401)

    client.app.dependency_overrides[get_current_active_user] = unauthorized
    assert client.post(path, content=b'x', headers=binary).status_code == 401
    assert client.post(ROOT + '/prepare/repair', content=sample(), headers=PDF).status_code == 401


def test_model_cannot_write(client, monkeypatch):
    doc, data = upload(client)
    body = {'question':'Rotate first page','pages':[1], 'expected_version':1}
    assert client.post(doc + '/ask', json=body).status_code == 503
    monkeypatch.setattr(assistant, 'available', lambda: True)

    async def propose(user_id, question, pages, selection, schemas, lang):
        assert user_id == 101 and 'Machine learning' in pages[1] and len(pages)==1
        assert 'pdf.encrypt' not in schemas
        return {'answer':'Review this', 'citations':[1], 'proposals':[
            {'operation':'pdf.rotate_pages','params':{'pages':[1],'degrees':90},'label':'Turn'}]}

    monkeypatch.setattr(assistant, 'ask', propose)
    result = client.post(doc + '/ask', json=body)
    assert result.status_code == 200, result.text
    assert result.json()['citations'] == [1]
    assert client.get(doc + '/file').content == data


def test_blank_preparation_and_document_catalog(client):
    response = client.post(ROOT + '/prepare/create', json={'count': 2, 'width': 320, 'height': 480})
    assert response.status_code == 200
    pages = PdfReader(BytesIO(response.content)).pages
    assert len(pages) == 2 and pages[0].mediabox.width == 320
    assert client.post(ROOT + '/prepare/create', json={'count': 0}).status_code == 422
    doc, _ = upload(client)
    names = {tool['name'] for tool in client.get(doc + '/tools').json()['tools']}
    assert not names.intersection({'pdf.create', 'pdf.decrypt', 'pdf.repair'})
    assert 'pdf.encrypt' in names
    body = {'expected_version': 1, 'commands': [{'operation': 'pdf.repair'}]}
    assert client.post(doc + '/preview', json=body).status_code == 422


def test_quota_per_owner(client):
    for _ in range(60):
        assert client.get(ROOT).status_code == 200
    response = client.get(ROOT)
    assert response.status_code == 429 and response.json()['detail'] == 'pdf_rate_limit'
    client.person.id = 102
    assert client.get(ROOT).status_code == 200


def test_private_recent_documents(client):
    doc, data = upload(client)
    response = client.get(ROOT)
    assert response.headers['cache-control'] == 'private, no-store'
    assert len(response.json()) == 1
    head = response.json()[0]
    assert doc == ROOT + '/' + head['id']
    assert not {'blob', 'user_id', 'path', 'filename'}.intersection(head)
    client.person.id = 102
    assert client.get(ROOT).json() == []
    client.person.id = 101
    params = {'expected_version': 1, 'command_id': str(uuid4())}
    assert client.put(doc, params=params, content=data, headers=PDF).status_code == 200
    assert [row['version'] for row in client.get(ROOT).json()] == [2]
    assert client.get(doc + '/tools').json()['page_count'] == 2
    assert client.delete(doc, params={'expected_version': 2}).status_code == 204
    assert client.get(ROOT).json() == []


def test_highlight_requires_supplied_page_geometry(client, monkeypatch):
    import json
    doc, data = upload(client)
    monkeypatch.setattr(assistant, 'available', lambda: True)

    async def propose(user_id, question, pages, selection, schemas, lang):
        box, _ = json.JSONDecoder().raw_decode(pages[1].split(' ', 1)[1])
        if question == 'wrong box':
            box[0] += 1
        params = {'page': 2 if question == 'wrong page' else 1, 'bbox': box}
        return {'answer': 'Review', 'citations': [1],
                'evidence_ids': ['invented' if question == 'wrong id' else pages[1].split(' ', 1)[0]], 'proposals': [
            {'operation': 'pdf.highlight', 'params': params, 'label': 'Mark'}]}

    monkeypatch.setattr(assistant, 'ask', propose)
    for question in ('wrong box', 'wrong page', 'wrong id', 'exact'):
        response = client.post(doc + '/ask', json=dict(question=question, pages=[1], expected_version=1))
        if question != 'exact':
            assert response.status_code == 502, response.text
            assert ('ungrounded_citation' if question == 'wrong id' else 'ungrounded_highlight') in response.text
    assert response.status_code == 200, response.text
    assert response.json()['sources'] == {'1': 'native'}
    command = response.json()['proposals'][0]
    assert response.json()['version'] == 1
    evidence, = response.json()['evidence']
    assert evidence['page'] == 1 and evidence['element_id'].startswith('p1-')
    assert evidence['bbox'] == command['params']['bbox']
    command.pop('label')
    preview = client.post(doc + '/preview', json=dict(expected_version=1, commands=[command]))
    assert preview.status_code == 200, preview.content[:100]
    page = PdfReader(BytesIO(preview.content)).pages[0]
    assert page.annotations[0].get_object()['/Subtype'] == '/Highlight'
    assert client.get(doc + '/file').content == data

    approved = dict(expected_version=1, command_id=str(uuid4()))
    saved = client.put(doc, params=approved, content=preview.content, headers=PDF)
    assert saved.status_code == 200 and saved.json()['version'] == 2
    reopened = client.get(doc + '/file').content
    assert reopened == preview.content
    assert PdfReader(BytesIO(reopened)).pages[0].annotations[0].get_object()['/Subtype'] == '/Highlight'
    restore = client.post(doc + '/restore', params=dict(version=1, expected_version=2, command_id=str(uuid4())))
    assert restore.status_code == 200 and restore.json()['version'] == 3
    stale = dict(expected_version=1, command_id=str(uuid4()))
    assert client.put(doc, params=stale, content=preview.content, headers=PDF).status_code == 409
    assert client.get(doc + '/file').content == data


def test_signed_marker_blocks_catalog_and_direct_preview(client):
    import pikepdf
    output = BytesIO()
    with pikepdf.open(BytesIO(sample())) as pdf:
        pdf.Root.TestSignature = pdf.make_indirect(pikepdf.Dictionary(ByteRange=[0, 5, 10, 20]))
        pdf.save(output)
    uploaded = client.post(ROOT, content=output.getvalue(), headers=PDF)
    doc = ROOT + '/' + uploaded.json()['id']
    catalog = client.get(doc + '/tools').json()
    assert catalog['signed'] and catalog['tools'] and all(not tool['mutating'] for tool in catalog['tools'])
    command = dict(operation='pdf.rotate_pages', params={'pages': [1], 'degrees': 90})
    response = client.post(doc + '/preview', json=dict(expected_version=1, commands=[command]))
    assert response.status_code == 422 and 'signed_document' in response.text


def test_registered_edits_and_inspection(client):
    doc, original = upload(client)
    tools = {tool['name']: tool for tool in client.get(doc + '/tools').json()['tools']}
    assert all(tool['output_schema'] != {'type': 'object'} for tool in tools.values())
    assert {'pdf.list_elements', 'pdf.move_element', 'pdf.resize_element', 'pdf.remove_content'} <= tools.keys()
    response = client.post(doc + '/run', json=dict(expected_version=1, operation='pdf.audit_accessibility'))
    assert response.status_code == 200, response.text[:200]
    assert response.json()['conformance_verified'] is False
    commands = [dict(operation='pdf.add_form_field', params=dict(page=1, bbox=[40, 40, 160, 70],
                                                               kind='dropdown', name='city', options=['A', 'B'], default='B')),
                dict(operation='pdf.reset_form', params={}),
                dict(operation='pdf.set_bookmarks', params={'bookmarks': [{'page': 2, 'level': 1, 'title': 'Next'}]})]
    response = client.post(doc + '/preview', json=dict(expected_version=1, commands=commands))
    assert response.status_code == 200, response.content[:100]
    reader = PdfReader(BytesIO(response.content))
    assert reader.get_fields()['city']['/V'] == 'B' and reader.outline[0].title == 'Next'
    assert client.get(doc + '/file').content == original


def test_document_changed_during_inference(client, monkeypatch):
    import asyncio
    doc, data = upload(client)
    monkeypatch.setattr(assistant, 'available', lambda: True)

    async def propose(*args):
        response = await asyncio.to_thread(client.put, doc, content=data, headers=PDF,
                                           params=dict(expected_version=1, command_id=str(uuid4())))
        assert response.status_code == 200
        return {'answer': 'Old head', 'citations': [1], 'proposals': []}

    monkeypatch.setattr(assistant, 'ask', propose)
    response = client.post(doc + '/ask', json=dict(question='Title?', pages=[1], expected_version=1))
    assert response.status_code == 409 and 'Old head' not in response.text


def test_history_tools_preview_and_branch(client):
    doc, original = upload(client)
    def actions():
        return {item['name'] for item in client.get(doc + '/tools').json()['tools']} & {
            'pdf.undo', 'pdf.redo', 'pdf.restore_version'}

    def save(version, content, **options):
        return client.put(doc, content=content, headers=PDF,
                          params=dict(expected_version=version, command_id=str(uuid4()), **options))

    assert not actions()
    blank = client.post(ROOT + '/prepare/create', json={}).content
    assert save(1, blank).status_code == 200
    assert actions() == {'pdf.undo', 'pdf.restore_version'}
    assert save(2, blank, history_action='pdf.undo').status_code == 422
    for version, name, expected in [(2, 'pdf.undo', original), (3, 'pdf.redo', blank),
                                    (4, 'pdf.undo', original), (5, 'pdf.restore_version', blank)]:
        restore = name == 'pdf.restore_version'
        params = {'version': 2} if restore else {}
        command = dict(operation=name, params=params)
        response = client.post(doc + '/preview', json=dict(expected_version=version, commands=[command]))
        assert response.content == expected, response.content[:100]
        assert client.get(doc + '/file').content != expected
        options = {'target_version': 2} if restore else {}
        saved = save(version, expected, history_action=name, **options)
        assert saved.status_code == 200 and saved.json()['version'] == version + 1
        if name == 'pdf.undo':
            assert 'pdf.redo' in actions()
    assert 'pdf.redo' not in actions()
    assert save(6, original, history_action='pdf.redo').status_code == 422


def test_review_measure_and_exchange(client):
    from jsonschema import Draft202012Validator
    doc, original = upload(client)
    tools = {tool['name']: tool for tool in client.get(doc + '/tools').json()['tools']}
    measurement = dict(page=1, kind='distance', points=[[60, 100], [240, 100]])
    commands = [dict(operation='pdf.add_form_field', params=dict(page=1, bbox=[40, 40, 160, 70], kind='text', name='city')),
                dict(operation='pdf.set_tab_order', params=dict(page=1, fields=['city'])),
                dict(operation='pdf.mark_measurement', params=measurement)]
    preview = client.post(doc + '/preview', json=dict(expected_version=1, commands=commands))
    assert preview.status_code == 200, preview.content[:100]
    assert client.get(doc + '/file').content == original
    saved = client.put(doc, params=dict(expected_version=1, command_id=str(uuid4())), content=preview.content, headers=PDF)
    assert saved.status_code == 200
    for name, params in [('pdf.measure', measurement), ('pdf.review_summary', {}), ('pdf.export_form_data', {'format': 'xfdf'})]:
        response = client.post(doc + '/run', json=dict(expected_version=2, operation=name, params=params))
        assert response.status_code == 200, response.text[:100]
        Draft202012Validator(tools[name]['output_schema']).validate(response.json())
    assert response.json()['mime_type'] == 'application/vnd.adobe.xfdf'


def test_incremental_page_cache(client, monkeypatch):
    import json
    doc, _ = upload(client)
    seen = []
    original = runner._invoke

    def record(header, *args):
        job = json.loads(header)
        if job['kind'] == 'index':
            seen.append([cmd['params']['page'] for cmd in job['commands']])
        return original(header, *args)

    async def answer(owner, question, pages, *args):
        assert 'Machine learning' in pages[1]
        return {'answer': 'Machine learning', 'citations': [1], 'proposals': []}

    monkeypatch.setattr(runner, '_invoke', record)
    monkeypatch.setattr(assistant, 'available', lambda: True)
    monkeypatch.setattr(assistant, 'ask', answer)
    for pages in ([1], [2, 1], [1, 2]):
        response = client.post(doc + '/ask', json=dict(question='Topic?', pages=pages, expected_version=1))
        assert response.status_code == 200, response.text
    assert seen == [[1], [2]]
    runner.forget(101, doc.split('/')[-1])
    assert client.post(doc + '/ask', json=dict(question='Topic?', pages=[1], expected_version=1)).status_code == 200
    assert seen[-1] == [1] and len(seen) == 3


def test_long_page_evidence():
    from core.pdf.retrieval import chunks, select
    blocks = [dict(element_id=str(i), text='other ' * 120, bbox=[0, i, 20, i+1]) for i in range(30)]
    blocks[-1]['text'] = 'Điện trường'
    row = dict(page=1, source='native', chunks=chunks(blocks))
    assert 'Điện' not in select([row])[0]['text']
    chosen = select([row], 'dien truong')[0]
    assert 'Điện trường' in chosen['text'] and chosen['boxes'][-1] == [0, 29, 20, 30]
    assert len(chosen['text']) <= 6000 and len(chosen['boxes']) == len(chosen['text'].splitlines())


def test_region_question_filters_cached_page_before_model(client, monkeypatch):
    pdf = FPDF(unit='pt', format=(400, 600))
    pdf.add_page()
    pdf.set_font('Helvetica', size=12)
    pdf.text(50, 80, 'Public topic')
    pdf.text(50, 480, 'Private appendix')
    doc = ROOT + '/' + client.post(ROOT, content=bytes(pdf.output()), headers=PDF).json()['id']
    seen = []

    async def answer(owner, question, pages, selection, schemas, lang):
        seen.append((pages[1], set(schemas)))
        return dict(answer='Topic', citations=[1], proposals=[])

    monkeypatch.setattr(assistant, 'available', lambda: True)
    monkeypatch.setattr(assistant, 'ask', answer)
    body = dict(expected_version=1, pages=[1], question='Private appendix?')
    region = [0, 400, 400, 600]
    for extra in ({}, {'region': region}, {}):
        response = client.post(doc + '/ask', json=body | extra)
        assert response.status_code == 200, response.text
    assert 'Private appendix' in seen[0][0] and seen[0] == seen[2]
    assert 'Public topic' in seen[1][0] and 'Private' not in seen[1][0]
    assert seen[1][1] == {'pdf.highlight'}
    for extra in [dict(pages=[1, 2]), dict(selection='extra'), dict(region=[1, 1, 0, 2]),
                  dict(region=[0, 200, 400, 300]), dict(region=[0, 400, 55, 600])]:
        response = client.post(doc + '/ask', json=dict(body, region=region) | extra)
        assert response.status_code == 422
    assert len(seen) == 3
