"""Owner-scoped PDF revision store. Each mutation owns its request session transaction."""

from __future__ import annotations

import logging
import os
import re
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import func, select, update

from db.models import User, storage_dir as _root
from db.models.pdf import PdfDocument as Document, PdfIndex
from db.models.pdf import PdfRevision as Revision

MAX_BYTES = 32 * 1024**2
USER_BYTES = 256 * 1024**2
MAX_DOCUMENTS = 100
MAX_VERSIONS = 250
TTL = timedelta(days=30)
log = logging.getLogger(__name__)


def utcnow():
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _path(user_id, blob):
    return _root() / str(int(user_id)) / f"{blob}.pdf"


def _unlink(path):
    try:
        path.unlink(missing_ok=True)
    except OSError:
        log.warning("PDF removal deferred to cleanup")


@contextmanager
def _writer(db, user_id):
    # Acquire before reading head or quota. SQLite ignores SELECT FOR UPDATE.
    try:
        if db.get_bind().dialect.name == "sqlite":
            db.execute(update(Document).where(False).values(version=0))
        owner = db.scalar(select(User.id).where(User.id == user_id).with_for_update())
        yield owner
        db.commit()
    except BaseException:
        db.rollback()
        raise


def _document(db, user_id, doc_id):
    doc = db.scalar(
        select(Document)
        .where(
            Document.user_id == user_id,
            Document.id == doc_id,
            Document.expires_at > utcnow(),
        )
        .execution_options(populate_existing=True)
    )
    if doc is None:
        raise HTTPException(404, "PDF not found")
    return doc


def _metadata(doc, revision):
    return dict(
        id=doc.id,
        version=revision.version,
        size=revision.size,
        sha256=revision.sha256,
        operation=revision.operation,
        command_id=revision.command_id,
        created_at=revision.created_at.isoformat() + "Z",
        expires_at=doc.expires_at.isoformat() + "Z",
    )


def load(db, user_id: int, doc_id: str, version: int | None = None) -> tuple[dict, bytes]:
    doc = _document(db, user_id, doc_id)
    rev = db.get(Revision, (doc.id, doc.version if version is None else version))
    if rev is None:
        raise HTTPException(404, "PDF revision not found")
    try:
        with _path(user_id, rev.blob).open("rb") as stream:
            data = stream.read(MAX_BYTES + 1)
    except OSError as exc:
        raise HTTPException(503, "PDF unavailable") from exc
    if len(data) != rev.size or sha256(data).hexdigest() != rev.sha256:
        raise HTTPException(503, "PDF integrity check failed")
    return _metadata(doc, rev), data


def recent(db, user_id: int) -> list[dict]:
    """List live heads without reading private blobs or leaking storage keys."""
    rows = (
        select(Document, Revision)
        .join(Revision, (Revision.document_id == Document.id) & (Revision.version == Document.version))
        .where(Document.user_id == user_id, Document.expires_at > utcnow())
        .order_by(Revision.created_at.desc(), Document.id)
        .limit(MAX_DOCUMENTS)
    )
    return [_metadata(doc, rev) for doc, rev in db.execute(rows)]


def history(db, user_id: int, doc_id: str) -> list[dict]:
    doc = _document(db, user_id, doc_id)
    rows = select(Revision).where(Revision.document_id == doc.id).order_by(Revision.version)
    return [_metadata(doc, row) for row in db.scalars(rows)]


def _check_version(doc, expected):
    if doc.version != expected:
        raise HTTPException(409, "PDF version conflict")


def replay_check(db, user_id, doc_id, expected):
    """Check the head again after slow inference without reading the blob twice."""
    _check_version(_document(db, user_id, doc_id), expected)


def replay(db, user_id, doc_id, expected, command_id, operation, request_hash):
    doc = _document(db, user_id, doc_id)
    if not all(
        isinstance(s, str) and s.strip() and len(s) <= 128 and "\x00" not in s for s in (command_id, operation)
    ) or not re.fullmatch("[a-f0-9]{64}", request_hash):
        raise HTTPException(422, "Invalid PDF command")
    prior = db.scalar(select(Revision).where(Revision.document_id == doc.id, Revision.command_id == command_id))
    if prior is not None:
        if (prior.version, prior.operation, prior.request_hash) != (expected + 1, operation, request_hash):
            raise HTTPException(409, "PDF command ID already used")
        return _metadata(doc, prior)
    _check_version(doc, expected)
    return None


def _append(db, doc, data, operation, command_id=None, request_hash=None):
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "PDF exceeds size limit")
    if not data:
        raise HTTPException(422, "Empty PDF")
    now = utcnow()
    if doc.version and doc.expires_at <= now:
        raise HTTPException(404, "PDF not found")
    owned = (Document.user_id == doc.user_id, Document.expires_at > now)
    used = db.scalar(select(func.sum(Revision.size)).join(Document).where(*owned)) or 0
    if used + len(data) > USER_BYTES or doc.version >= MAX_VERSIONS:
        raise HTTPException(413, "PDF quota exceeded")
    if not doc.version:
        if db.scalar(select(func.count()).select_from(Document).where(*owned)) >= MAX_DOCUMENTS:
            raise HTTPException(413, "PDF document limit reached")
        db.add(doc)
    else:
        db.query(PdfIndex).filter_by(document_id=doc.id).delete(synchronize_session=False)
    doc.version += 1
    doc.expires_at = now + TTL
    db.flush()
    rev = Revision(
        document_id=doc.id,
        version=doc.version,
        blob=uuid4().hex,
        size=len(data),
        sha256=sha256(data).hexdigest(),
        operation=operation,
        command_id=command_id,
        request_hash=request_hash,
        created_at=now,
    )
    db.add(rev)
    db.flush()
    # Only the SQL commit publishes the random, immutable file. Leave ambiguous commit
    # failures for reconciliation so a lost DB acknowledgement cannot destroy data.
    path = _path(doc.user_id, rev.blob)
    try:
        path.parent.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
        path.parent.mkdir(mode=0o700, exist_ok=True)
        with path.open("xb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        if os.name == "posix":
            fd = os.open(path.parent, os.O_RDONLY)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)
    except FileExistsError as exc:
        raise HTTPException(503, "PDF storage collision") from exc
    except OSError as exc:
        _unlink(path)
        raise HTTPException(503, "PDF storage unavailable") from exc
    return _metadata(doc, rev)


def create(db, user_id: int, data: bytes) -> dict:
    with _writer(db, user_id) as owner:
        if owner is None:
            raise HTTPException(404, "Owner not found")
        return _append(db, Document(id=str(uuid4()), user_id=owner, version=0), data, "upload")


def commit(
    db,
    user_id: int,
    doc_id: str,
    expected: int,
    command_id: str,
    operation: str,
    data: bytes,
    *,
    request_hash: str | None = None,
) -> dict:
    fingerprint = sha256(data).hexdigest() if request_hash is None else request_hash
    with _writer(db, user_id):
        prior = replay(db, user_id, doc_id, expected, command_id, operation, fingerprint)
        if prior:
            return prior
        return _append(db, _document(db, user_id, doc_id), data, operation, command_id, fingerprint)


def _remove(db, doc):
    db.query(PdfIndex).filter_by(document_id=doc.id).delete(synchronize_session=False)
    revisions = db.query(Revision).filter_by(document_id=doc.id)
    paths = [_path(doc.user_id, blob) for (blob,) in revisions.with_entities(Revision.blob)]
    revisions.delete(synchronize_session=False)
    db.delete(doc)
    return paths


def delete(db, user_id: int, doc_id: str, expected: int) -> None:
    with _writer(db, user_id):
        doc = _document(db, user_id, doc_id)
        _check_version(doc, expected)
        paths = _remove(db, doc)
    for path in paths:
        _unlink(path)


def cleanup(db) -> int:
    """Reap expired documents and files left by crashes or account deletion."""
    owners = set(db.scalars(select(Document.user_id).where(Document.expires_at <= utcnow())))
    owners.update(int(p.name) for p in _root().glob("*") if p.is_dir() and p.name.isdecimal())
    count = 0
    for user_id in owners:
        with _writer(db, user_id):
            expired = select(Document).where(Document.user_id == user_id, Document.expires_at <= utcnow())
            for doc in db.scalars(expired).all():
                _remove(db, doc)
                count += 1
            db.flush()
            live = set(db.scalars(select(Revision.blob).join(Document).where(Document.user_id == user_id)))
            garbage = [
                p
                for p in (_root() / str(user_id)).glob("*.pdf")
                if re.fullmatch("[a-f0-9]{32}", p.stem) and p.stem not in live
            ]
        for path in garbage:
            _unlink(path)
    return count


if __name__ == "__main__":
    from db.models import database
    from sqlalchemy.orm import Session

    with database() as engine, Session(engine) as session:
        print(f"Removed {cleanup(session)} expired PDF documents")
