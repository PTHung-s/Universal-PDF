"""Bounded execution, private working directory, cancellation and owner-scoped LRU."""
import asyncio
from collections import OrderedDict
from functools import partial
import hashlib
import json
import logging
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time

from fastapi import HTTPException, Request

from core.pdf import MAX_BYTES

log = logging.getLogger(__name__)
_lock = threading.Lock()
_active = set()
_cache: OrderedDict[tuple, tuple[float, bytes]] = OrderedDict()


def forget(owner: int, doc: str):
    with _lock:
        for key in list(_cache):
            if key[:2] == (owner, doc):
                del _cache[key]


def _invoke(header: bytes, data: bytes, cancel: threading.Event, timeout: float) -> bytes:
    # Do not forward credentials, connection strings, Python paths or proxy settings.
    env = {k: v for k, v in os.environ.items() if k.upper() in {
        'PATH', 'SYSTEMROOT', 'WINDIR', 'JAVA_HOME', 'LANG', 'LC_ALL', 'FONTCONFIG_PATH',
        'PDF_OCR_MODEL_DIR', 'PDF_INTEL_LAYOUT', 'PDF_INTEL_DOCLING', 'PDF_INTEL_ODL',
    }}
    env.update(OMP_NUM_THREADS='1', OPENBLAS_NUM_THREADS='1', MKL_NUM_THREADS='1')
    with tempfile.TemporaryDirectory(prefix='pdf-job-') as directory:
        env.update(TMPDIR=directory, TEMP=directory, TMP=directory, HOME=directory)
        with subprocess.Popen([sys.executable, '-I', str(Path(__file__).with_name('worker.py').resolve())],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              cwd=directory, env=env) as child:
            deadline = time.monotonic() + timeout
            payload = header + b'\n' + data
            try:
                while not cancel.is_set() and time.monotonic() < deadline:
                    try:
                        output, _ = child.communicate(payload, timeout=0.25)
                        if child.returncode or not output or len(output) > MAX_BYTES + 1:
                            raise HTTPException(422, 'pdf_worker_failed')
                        return output
                    except subprocess.TimeoutExpired:
                        payload = None
                raise HTTPException(499 if cancel.is_set() else 504, 'pdf_job_interrupted')
            finally:
                if child.poll() is None:
                    child.kill()
                    child.communicate()


async def run(request: Request, owner: int, data: bytes, kind: str, commands: list[dict], *,
              doc: str = '', digest: str = '', timeout: float = 50, background: bool = False):
    try:
        header = json.dumps({'kind': kind, 'commands': commands}, sort_keys=True, allow_nan=False).encode()
    except (ValueError, RecursionError) as exc:
        raise HTTPException(422, 'invalid_pdf_request') from exc
    if len(header) > 4 << 20 or len(data) > MAX_BYTES * (2 if kind == 'compare' else 1):
        raise HTTPException(413, 'pdf_limit')
    cacheable = bool(kind == 'read' and doc and digest and all(c['operation'] in {
        'pdf.read_page', 'pdf.get_info', 'pdf.get_outline', 'pdf.get_layout', 'pdf.get_text_blocks'
    } for c in commands))
    slot = (owner, background)
    key = (owner, doc, digest, hashlib.sha256(header).digest())
    with _lock:
        now = time.monotonic()
        while _cache and next(iter(_cache.values()))[0] < now:
            _cache.popitem(last=False)
        if cacheable and key in _cache:
            return json.loads(_cache[key][1])
        if slot in _active or len(_active) >= 4:
            raise HTTPException(429, 'pdf_busy', headers={'Retry-After': '2'})
        _active.add(slot)
    cancelled = threading.Event()
    task = asyncio.get_running_loop().run_in_executor(None, partial(_invoke, header, data, cancelled, timeout))
    try:
        while not task.done():
            await asyncio.wait([task], timeout=0.4)
            if not task.done() and await request.is_disconnected():
                cancelled.set()
        output = task.result()
        if output[:1] == b'E':
            raise HTTPException(422, output[1:].decode('ascii', errors='replace')[:64])
        if output[:1] == b'P' and kind == 'preview':
            return output[1:]
        if output[:1] != b'J' or kind == 'preview':
            raise HTTPException(422, 'invalid_worker_response')
        if cacheable and len(output) < 128 * 1024:
            with _lock:
                _cache[key] = (time.monotonic() + 180, output[1:])
                if len(_cache) > 128:
                    _cache.popitem(last=False)
        return json.loads(output[1:])
    finally:
        cancelled.set()
        with _lock:
            _active.discard(slot)
        log.info('pdf_job owner=%s doc=%s kind=%s ops=%s elapsed_ms=%d', owner, doc, kind,
                 [c['operation'] for c in commands], (time.monotonic() - now) * 1000)


async def evidence(request, owner, data, doc, digest, pages, question, selection, region=None, indexed=()):
    """Reuse individual authorized pages and batch all cache misses into one worker."""
    from .retrieval import select
    keys = {page: (owner, doc, digest, 'index', page) for page in pages}
    with _lock:
        now = time.monotonic()
        hits = {page: _cache[key][1] for page, key in keys.items() if key in _cache and _cache[key][0] > now}
    rows = {page: json.loads(value) for page, value in hits.items()}
    rows.update({row['page']: row for row in indexed if row['page'] in keys})
    missing = [{'operation': 'pdf.get_text_blocks', 'params': {'page': page}} for page in pages if page not in rows]
    if missing:
        result = await run(request, owner, data, 'index', missing, doc=doc, digest=digest)
        for row in result['pages']:
            page = row['page']
            rows[page] = dict(row, signed=result['signed'])
            payload = json.dumps(rows[page], ensure_ascii=False).encode()
            if len(payload) < 128 * 1024:
                with _lock:
                    key = keys[page]
                    _cache.pop(key, None)
                    _cache[key] = (time.monotonic() + 180, payload)
                    if len(_cache) > 128:
                        _cache.popitem(last=False)
    excerpts = await asyncio.to_thread(select, [rows[p] for p in pages], question, selection, region)
    return {'signed': any(row['signed'] for row in rows.values()), 'pages': excerpts}
