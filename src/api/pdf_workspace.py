"""Owner-scoped document snapshots. Tool execution only produces proposals."""
from __future__ import annotations

import asyncio
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy.orm import Session

from core.auth import get_current_active_user
from core.pdf import MAX_BYTES, MAX_PAGES, assistant, history_tools, index_jobs, registry, runner, store
from core.pdf.engine_models import Box, Create
from core.ratelimit import limiter
from db.models import User, get_db

Db = Annotated[Session, Depends(get_db)]
Owner = Annotated[User, Depends(get_current_active_user)]
Version = Annotated[int, Field(gt=0)]
PDF_HEADERS = {'Content-Disposition': 'attachment; filename="document.pdf"',
               'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store'}


class PrivateRoute(APIRoute):
    def get_route_handler(self):
        handle = super().get_route_handler()

        async def bounded(request: Request):
            if request.method in {'POST', 'PUT'}:
                is_upload = self.name in {'upload', 'sync', 'repair'}
                mime = request.headers.get('content-type', '').split(';')[0].strip().lower()
                expected, limit = ('application/pdf', MAX_BYTES) if is_upload else ('application/json', 4 << 20)
                if self.name == 'decrypt':
                    expected, limit = 'application/octet-stream', MAX_BYTES + 128
                if self.name == 'restore':
                    limit = 0
                elif mime != expected:
                    raise HTTPException(415, 'invalid_media_type')
                length = request.headers.get('content-length', '')
                if not length.isdecimal() or len(length) > 10:
                    raise HTTPException(411, 'length_required')
                if int(length) > limit:
                    raise HTTPException(413, 'pdf_limit')
            try:
                response = await handle(request)
            except RequestValidationError as exc:
                # Default FastAPI errors echo caller-supplied inputs including passwords.
                raise HTTPException(422, 'invalid_pdf_request') from exc
            response.headers['Cache-Control'] = 'private, no-store'
            return response
        return bounded


def quota(user: Owner):
    if not limiter.allow(('pdf', user.id), 60, 60):
        raise HTTPException(429, 'pdf_rate_limit')


router = APIRouter(prefix='/api/pdf/documents', tags=['pdf'], route_class=PrivateRoute,
                   dependencies=[Depends(quota)])


class Command(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    operation: str = Field(pattern=r'^pdf\.[a-z_]{1,64}$')
    params: dict = Field(default_factory=dict, max_length=60)


class Read(Command):
    expected_version: Version


class Preview(BaseModel):
    model_config = ConfigDict(extra='forbid')
    expected_version: Version
    commands: list[Command] = Field(min_length=1, max_length=12)


class Question(BaseModel):
    model_config = ConfigDict(extra='forbid')
    expected_version: Version
    pages: list[Annotated[int, Field(ge=1, le=MAX_PAGES)]] = Field(min_length=1, max_length=12)
    region: Box | None = None
    selection: str = Field(default='', max_length=3000)
    question: str = Field(min_length=1, max_length=2000)
    lang: Literal['vi', 'en'] = 'vi'

    @model_validator(mode='after')
    def check_region(self):
        if self.region is not None and (len(self.pages) != 1 or self.selection):
            raise ValueError('Region requires one page without extra selected text')
        return self


async def read_body(request: Request, limit: int) -> bytearray:
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > limit:
            raise HTTPException(413, 'pdf_limit')
        data.extend(chunk)
    if len(data) != int(request.headers['content-length']):
        raise HTTPException(422, 'invalid_pdf')
    return data


def pdf_bytes(data: bytearray) -> bytes:
    if len(data) > MAX_BYTES:
        raise HTTPException(413, 'pdf_limit')
    if not data.startswith(b'%PDF-'):
        raise HTTPException(422, 'invalid_pdf')
    return bytes(data)


async def incoming(request: Request, owner: int):
    content = pdf_bytes(await read_body(request, MAX_BYTES))
    return content, await runner.run(request, owner, content, 'inspect', [])


async def current(db, owner, doc, expected):
    meta, data = await run_in_threadpool(store.load, db, owner, doc)
    if meta['version'] != expected:
        raise HTTPException(409, 'version_conflict')
    # Never hold a database checkout while waiting on native or LLM work.
    await run_in_threadpool(db.rollback)
    return meta, data


def checked(command: Command, write: bool) -> dict:
    try:
        registry.validate(command.operation, command.params, write=write)
    except (ValueError, TypeError, OverflowError) as exc:
        raise HTTPException(422, 'invalid_operation_or_parameters') from exc
    return {'operation': command.operation, 'params': command.params}


@router.post('/prepare/create')
async def create_blank(request: Request, user: Owner, params: Create):
    command = checked(Command(operation='pdf.create', params=params.model_dump()), True)
    result = await runner.run(request, user.id, b'', 'preview', [command])
    return Response(result, media_type='application/pdf', headers=PDF_HEADERS)


@router.post('/prepare/repair')
async def repair(request: Request, user: Owner):
    data = pdf_bytes(await read_body(request, MAX_BYTES))
    command = checked(Command(operation='pdf.repair'), True)
    result = await runner.run(request, user.id, data, 'preview', [command])
    return Response(result, media_type='application/pdf', headers=PDF_HEADERS)


@router.post('/prepare/decrypt')
async def decrypt(request: Request, user: Owner):
    # One length byte, UTF-8 owner password, then PDF. Never place credentials
    # in URLs, headers or spooled multipart files. The engine verifies ownership.
    body = await read_body(request, MAX_BYTES + 128)
    if not body or not 1 <= body[0] <= 127:
        raise HTTPException(422, 'invalid_pdf_request')
    end = 1 + body[0]
    try:
        password = body[1:end].decode('utf-8')
    except UnicodeDecodeError:
        raise HTTPException(422, 'invalid_pdf_request') from None
    del body[:end]
    command = checked(Command(operation='pdf.decrypt', params={'password': password}), True)
    result = await runner.run(request, user.id, pdf_bytes(body), 'preview', [command])
    return Response(result, media_type='application/pdf', headers=PDF_HEADERS)


@router.get('')
def recent(user: Owner, db: Db):
    return store.recent(db, user.id)


@router.post('', status_code=201)
async def upload(request: Request, user: Owner, db: Db):
    owner = user.id
    data, info = await incoming(request, owner)
    return {**await run_in_threadpool(store.create, db, owner, data), **info}


@router.put('/{doc_id}')
async def sync(doc_id: UUID, request: Request, user: Owner, db: Db,
               expected_version: Annotated[int, Query(gt=0)], command_id: UUID,
               history_action: Literal['pdf.undo', 'pdf.redo', 'pdf.restore_version'] | None = None,
               target_version: Version | None = None):
    owner, doc = user.id, str(doc_id)
    rows = await run_in_threadpool(store.history, db, owner, doc)
    operation = 'sync'
    if history_action or target_version:
        params = {'version': target_version} if target_version else {}
        target = history_tools.resolve(rows, expected_version, history_action, params)
        _, original = await run_in_threadpool(store.load, db, owner, doc, target)
        operation = f'restore:{target}' if target_version else history_action
    await run_in_threadpool(db.rollback)
    data, info = await incoming(request, owner)
    if history_action and data != original:
        raise HTTPException(422, 'history_bytes_mismatch')
    meta = await run_in_threadpool(store.commit, db, owner, doc, expected_version,
                                   str(command_id), operation, data)
    runner.forget(owner, str(doc_id))
    return {**meta, **info}


@router.delete('/{doc_id}', status_code=204)
def discard(doc_id: UUID, user: Owner, db: Db, expected_version: Annotated[int, Query(gt=0)]):
    owner = user.id
    store.delete(db, owner, str(doc_id), expected_version)
    runner.forget(owner, str(doc_id))


@router.get('/{doc_id}/history')
def history(doc_id: UUID, user: Owner, db: Db):
    return store.history(db, user.id, str(doc_id))


@router.get('/{doc_id}/file')
def download(doc_id: UUID, user: Owner, db: Db, version: Annotated[int | None, Query(gt=0)] = None):
    _, data = store.load(db, user.id, str(doc_id), version)
    return Response(data, media_type='application/pdf', headers=PDF_HEADERS)


@router.post('/{doc_id}/restore')
def restore(doc_id: UUID, user: Owner, db: Db, version: Annotated[int, Query(gt=0)],
            expected_version: Annotated[int, Query(gt=0)], command_id: UUID):
    owner, doc = user.id, str(doc_id)
    _, data = store.load(db, owner, doc, version)
    receipt = store.commit(db, owner, doc, expected_version, str(command_id), f'restore:{version}', data)
    runner.forget(owner, doc)
    return receipt


@router.get('/{doc_id}/tools')
async def capabilities(doc_id: UUID, request: Request, db: Db, user: Owner):
    doc = str(doc_id)
    latest, data = await run_in_threadpool(store.load, db, user.id, doc)
    owner = user.id
    await run_in_threadpool(db.rollback)
    info = await runner.run(request, owner, data, 'inspect', [], doc=doc)
    await run_in_threadpool(store.replay_check, db, owner, doc, latest['version'])
    rows = await run_in_threadpool(store.history, db, owner, doc)
    actions = [] if info['signed'] else history_tools.catalog(rows[:latest['version']])
    return {'ai': assistant.available(), 'version': latest['version'], **info,
            'tools': actions + [tool.describe(name) for name, tool in sorted(registry.tools().items())
                      if name not in {'pdf.create', 'pdf.decrypt', 'pdf.repair'}
                      and not (info['signed'] and tool.mutating)]}


@router.post('/{doc_id}/run')
async def read(doc_id: UUID, request: Request, body: Read, user: Owner, db: Db):
    owner, doc = user.id, str(doc_id)
    meta, data = await current(db, owner, doc, body.expected_version)
    result = await runner.run(request, owner, data, 'read', [checked(body, False)],
                              doc=doc, digest=meta['sha256'])
    await run_in_threadpool(store.replay_check, db, owner, doc, body.expected_version)
    return result


@router.get('/{doc_id}/compare')
async def compare(doc_id: UUID, request: Request, user: Owner, db: Db, version: Version,
                  expected_version: Version, page: Annotated[int, Query(ge=1, le=MAX_PAGES)]):
    owner, doc = user.id, str(doc_id)
    _, after = await current(db, owner, doc, expected_version)
    _, before = await run_in_threadpool(store.load, db, owner, doc, version)
    await run_in_threadpool(db.rollback)
    commands = [{'operation': 'pdf.visual_diff', 'params': {'offset': len(before), 'page': page}}]
    result = await runner.run(request, owner, before + after, 'compare', commands, doc=doc)
    await run_in_threadpool(store.replay_check, db, owner, doc, expected_version)
    return result['changes'][0]


@router.post('/{doc_id}/preview')
async def preview(doc_id: UUID, request: Request, body: Preview, user: Owner, db: Db):
    owner, doc = user.id, str(doc_id)
    _, data = await current(db, owner, doc, body.expected_version)
    if any(c.operation in history_tools.MODELS for c in body.commands):
        if len(body.commands) != 1:
            raise HTTPException(422, 'history_command_only')
        command = body.commands[0]
        info = await runner.run(request, owner, data, 'inspect', [], doc=doc)
        if info['signed']:
            raise HTTPException(422, 'signed_document')
        rows = await run_in_threadpool(store.history, db, owner, doc)
        target = history_tools.resolve(rows, body.expected_version, command.operation, command.params)
        _, result = await run_in_threadpool(store.load, db, owner, doc, target)
        await run_in_threadpool(store.replay_check, db, owner, doc, body.expected_version)
        return Response(result, media_type='application/pdf', headers=PDF_HEADERS)
    commands = [checked(c, True) for c in body.commands]
    for item in commands:
        if item['operation'] in {'pdf.create', 'pdf.decrypt', 'pdf.repair'}:
            raise HTTPException(422, 'use_prepare_endpoint')
        if item['operation'] == 'pdf.encrypt' and len(commands) != 1:
            raise HTTPException(422, 'encrypt_export_only')
    result = await runner.run(request, owner, data, 'preview', commands, doc=doc)
    await run_in_threadpool(store.replay_check, db, owner, doc, body.expected_version)
    return Response(result, media_type='application/pdf', headers=PDF_HEADERS)


@router.post('/{doc_id}/index', status_code=202)
async def build_index(doc_id: UUID, request: Request, body: index_jobs.IndexRequest, user: Owner, db: Db):
    job = await run_in_threadpool(index_jobs.enqueue, db, user.id, str(doc_id), body)
    request.app.state.index_queue.wake.set()
    return job


@router.get('/{doc_id}/index')
def index_status(doc_id: UUID, user: Owner, db: Db):
    doc = store._document(db, user.id, str(doc_id))
    return index_jobs.public(index_jobs.lookup(db, user.id, doc.id, doc.version))


@router.delete('/{doc_id}/index')
def clear_index(doc_id: UUID, user: Owner, db: Db, job_id: UUID, expected_version: Version):
    index_jobs.remove(db, user.id, str(doc_id), expected_version, str(job_id))


@router.get('/{doc_id}/index/text')
def index_text(doc_id: UUID, user: Owner, db: Db, job_id: UUID, expected_version: Version):
    rows = index_jobs.evidence(db, user.id, str(doc_id), expected_version, str(job_id))
    return {'text': '\n\f\n'.join('\n'.join(chunk[2] for chunk in row['chunks']) for row in rows)}


@router.post('/{doc_id}/ask')
async def ask(doc_id: UUID, request: Request, body: Question, user: Owner, db: Db):
    owner, doc = user.id, str(doc_id)
    meta, data = await current(db, owner, doc, body.expected_version)
    if not assistant.available():
        raise HTTPException(503, 'assistant_unavailable')
    if not limiter.allow(('pdf-ai', owner), 6, 60):
        raise HTTPException(429, 'assistant_rate_limit')
    pages = list(dict.fromkeys(body.pages))
    indexed = await run_in_threadpool(index_jobs.evidence, db, owner, doc, body.expected_version)
    await run_in_threadpool(db.rollback)
    context = await runner.evidence(request, owner, data, doc, meta['sha256'], pages, body.question,
                                    body.selection, body.region, indexed)
    texts = {row['page']: row['text'] for row in context['pages']}
    if body.region is not None and not any(texts.values()):
        raise HTTPException(422, 'empty_region')
    bounds = {row['page']: row['boxes'] for row in context['pages']}
    allowed = {'pdf.highlight', 'pdf.add_annotation', 'pdf.rotate_pages', 'pdf.insert_text',
               'pdf.add_watermark', 'pdf.add_page_numbers', 'pdf.crop_pages', 'pdf.add_page'}
    if body.region is not None:
        allowed.intersection_update({'pdf.highlight'})
    if context['signed']:
        allowed.clear()
    schemas = {n: t.model.model_json_schema() for n, t in registry.tools().items() if n in allowed and t.mutating}
    task = asyncio.create_task(assistant.ask(owner, body.question, texts, body.selection, schemas, body.lang))
    try:
        while not task.done():
            await asyncio.wait([task], timeout=0.5)
            if await request.is_disconnected():
                raise HTTPException(499, 'assistant_cancelled')
        result = task.result()
        for change in result['proposals']:
            if change['operation'] not in schemas:
                raise HTTPException(502, 'invalid_proposal')
            params = change['params']
            checked(Command(operation=change['operation'], params=params), True)
            if change['operation'] == 'pdf.highlight' or (
                change['operation'] == 'pdf.add_annotation' and params.get('kind') == 'highlight'
            ):
                if params['bbox'] not in bounds.get(params['page'], []):
                    raise HTTPException(502, 'ungrounded_highlight')
        await run_in_threadpool(store.replay_check, db, owner, doc, body.expected_version)
        # Resolve IDs only against the selected chunks, never against model-supplied coordinates.
        cited = {identifier: dict(page=row['page'], element_id=identifier, bbox=box)
                 for row in context['pages'] if row['page'] in result['citations']
                 for identifier, box in zip(row['ids'], row['boxes'], strict=True)}
        ids = result.pop('evidence_ids', [])
        if any(identifier not in cited for identifier in ids):
            raise HTTPException(502, 'ungrounded_citation')
        return {**result, 'version': body.expected_version, 'evidence': [cited[key] for key in ids],
                'sources': {row['page']: row['source'] for row in context['pages']}}
    except assistant.AssistantError as exc:
        raise HTTPException(502, 'assistant_failed') from exc
    finally:
        if not task.done():
            task.cancel()
