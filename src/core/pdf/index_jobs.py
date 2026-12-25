"""Durable, single-service queue. Only explicit indexing stores extracted PDF content."""
import asyncio
import json
import logging
from uuid import uuid4

from fastapi import HTTPException
from pydantic import Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session, defer

from db.models.pdf import PdfDocument, PdfIndex
from . import registry, runner, store
from .engine_models import Pages, PageNumber


OWNER_LIMIT = 32 << 20


class IndexRequest(Pages):
    expected_version: int = Field(gt=0)
    pages: list[PageNumber] = Field(min_length=1, max_length=64)


def public(job):
    if job is not None:
        return {k: getattr(job, k) for k in ('id', 'version', 'pages', 'ocr', 'completed', 'status')}


def enqueue(db, owner, doc, body):
    with store._writer(db, owner):
        store.replay_check(db, owner, doc, body.expected_version)
        job = db.get(PdfIndex, doc, options=[defer(PdfIndex.payload)])
        ocr = 'pdf.ocr' in registry.tools()
        if job and job.status != 'failed':
            if job.pages == body.pages and job.ocr == ocr:
                return public(job)
            raise HTTPException(409, 'remove_existing_index')
        active = select(func.count()).select_from(PdfIndex).join(PdfDocument).where(
            PdfDocument.user_id == owner, PdfDocument.expires_at > store.utcnow(),
            PdfIndex.status.in_(['queued', 'running']))
        if db.scalar(active) >= 4:
            raise HTTPException(429, 'index_queue_full')
        job = db.merge(PdfIndex(document_id=doc, id=str(uuid4()), version=body.expected_version,
                                pages=body.pages, ocr=ocr, status='queued', completed=0, payload=b'[]',
                                created_at=store.utcnow()))
        return public(job)


def lookup(db, owner, doc, version, job_id=None):
    store.replay_check(db, owner, doc, version)
    job = db.get(PdfIndex, doc, options=[defer(PdfIndex.payload)])
    if job and job.version != version:
        raise HTTPException(409, 'stale_index')
    if job_id and (not job or job.id != job_id):
        raise HTTPException(404, 'index_not_found')
    return job


def remove(db, owner, doc, version, job_id):
    with store._writer(db, owner):
        db.delete(lookup(db, owner, doc, version, job_id))


def evidence(db, owner, doc, version, job_id=None):
    job = lookup(db, owner, doc, version, job_id)
    if job and job.version == version and job.status == 'ready':
        return json.loads(job.payload)
    if job_id:
        raise HTTPException(409, 'index_not_ready')
    return []


def _next(engine):
    with Session(engine) as db, db.begin():
        row = db.execute(select(PdfIndex, PdfDocument.user_id).options(defer(PdfIndex.payload)).join(PdfDocument).where(
            PdfDocument.expires_at > store.utcnow(), PdfIndex.version == PdfDocument.version,
            PdfIndex.status.in_(['running', 'queued'])).order_by(PdfIndex.created_at).limit(1)).first()
        if not row:
            return None
        job, owner = row
        job.status = 'running'
        return owner, job.document_id, public(job)


def _current(db, doc, job):
    return db.scalar(select(PdfIndex).options(defer(PdfIndex.payload)).join(PdfDocument).where(
        PdfIndex.document_id == doc, PdfIndex.id == job['id'], PdfIndex.status == 'running',
        PdfIndex.version == PdfDocument.version, PdfDocument.expires_at > store.utcnow()))


def _save(engine, owner, doc, job, rows):
    with Session(engine) as db, store._writer(db, owner):
        entry = _current(db, doc, job)
        if entry is None or entry.completed != job['completed']:
            return
        if rows is not None:
            payload = json.dumps(json.loads(entry.payload) + rows, ensure_ascii=False, separators=(',', ':')).encode()
            used = db.scalar(select(func.sum(func.length(PdfIndex.payload))).join(PdfDocument).where(
                PdfDocument.user_id == owner, PdfIndex.document_id != doc, PdfDocument.expires_at > store.utcnow())) or 0
            if len(payload) <= 4 << 20 and used + len(payload) <= OWNER_LIMIT:
                entry.payload = payload
                entry.completed += len(rows)
                if entry.completed == len(entry.pages):
                    entry.status = 'ready'
                return
        entry.completed, entry.payload, entry.status = 0, b'[]', 'failed'


class Queue:
    def __init__(self, engine):
        self.engine = engine
        self.wake = asyncio.Event()
        self.wake.set()  # resume an interrupted checkpoint on startup
        self.stopping = False

    async def serve(self):
        while not self.stopping:
            await self.wake.wait()
            self.wake.clear()
            try:
                while not self.stopping:
                    args = await asyncio.to_thread(_next, self.engine)
                    if not args:
                        break
                    await self.process(*args)
            except Exception:
                logging.getLogger(__name__).error('PDF index queue storage unavailable')
                await asyncio.sleep(2)
                self.wake.set()

    async def process(self, owner, doc, job):
        def present():
            with Session(self.engine) as db:
                return _current(db, doc, job) is not None

        def snapshot():
            with Session(self.engine) as db:
                store.replay_check(db, owner, doc, job['version'])
                return store.load(db, owner, doc, job['version'])[1]

        queue = self

        class Cancellation:
            async def is_disconnected(self):
                return queue.stopping or not await asyncio.to_thread(present)

        pages = job['pages'][job['completed']:job['completed'] + 4]
        commands = [{'operation': 'pdf.get_text_blocks', 'params': {'page': p}} for p in pages]
        rows = None
        try:
            if job['ocr'] != ('pdf.ocr' in registry.tools()):
                raise ValueError('OCR configuration changed')
            data = await asyncio.to_thread(snapshot)
            for attempt in range(3):
                if await Cancellation().is_disconnected():
                    return
                try:
                    result = await runner.run(Cancellation(), owner, data, 'index', commands, doc=doc, background=True)
                    break
                except HTTPException as exc:
                    if exc.status_code == 429:
                        await asyncio.sleep(.5)
                        return  # foreground work owns the slot, keep the checkpoint
                    if exc.status_code not in (503, 504) or attempt == 2:
                        raise
                    await asyncio.sleep(.5 * (attempt + 1))
            if [r['page'] for r in result['pages']] != pages:
                raise ValueError('unexpected index pages')
            rows = [dict(row, signed=result['signed']) for row in result['pages']]
        except Exception:
            logging.getLogger(__name__).info('PDF index interrupted or failed job=%s', job['id'])
        if not self.stopping:
            await asyncio.to_thread(_save, self.engine, owner, doc, job, rows)
