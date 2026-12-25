"""Exercise the store with real transactions and isolated local files."""

from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from threading import Barrier

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from core.pdf import store
from db.models import Base, PdfDocument, PdfRevision, User

ORIGINAL = b"%PDF-1.7\noriginal"


@pytest.fixture
def workspace(tmp_path, monkeypatch):
    monkeypatch.setenv("PDF_STORAGE_DIR", str(tmp_path / "private"))
    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    with Session(engine, autoflush=False) as session:
        session.add_all([User(id=1), User(id=2)])
        session.commit()
        yield session
    engine.dispose()


def error(status, fn, *args):
    with pytest.raises(HTTPException) as exc:
        fn(*args)
    assert exc.value.status_code == status


def test_isolation_and_immutable_versions(workspace):
    db = workspace
    original = store.create(db, 1, ORIGINAL)
    key = original["id"]
    assert original["sha256"] == sha256(ORIGINAL).hexdigest()
    for fn, args in [
        (store.history, ()),
        (store.load, (1,)),
        (store.delete, (1,)),
        (store.commit, (1, "edit", "rotate", b"other")),
    ]:
        error(404, fn, db, 2, key, *args)
    error(404, store.load, db, 1, "../" + key)
    args = db, 1, key, 1, "edit", "rotate", b"new"
    receipt = store.commit(*args)
    assert store.commit(*args) == receipt
    error(409, store.commit, *args[:-1], b"different")
    error(409, store.commit, db, 1, key, 1, "next", "rotate", b"other")
    error(409, store.delete, db, 1, key, 1)
    assert [r["version"] for r in store.history(db, 1, key)] == [1, 2]
    assert store.load(db, 1, key, 1)[1] == ORIGINAL
    assert store.load(db, 1, key) == (receipt, b"new")
    error(404, store.load, db, 1, key, 0)
    store.delete(db, 1, key, 2)
    assert not list(store._root().rglob("*.pdf"))
    error(404, store.history, db, 1, key)


def test_request_replay(workspace):
    db = workspace
    key = store.create(db, 1, ORIGINAL)["id"]
    args = db, 1, key, 1, "edit", "rotate"
    digest = "a" * 64
    assert store.replay(*args, digest) is None
    receipt = store.commit(*args, b"one", request_hash=digest)
    assert store.replay(*args, digest) == receipt
    assert store.commit(*args, b"two", request_hash=digest) == receipt
    error(409, store.replay, *args, "b" * 64)
    assert store.load(db, 1, key)[1] == b"one"


def test_expiry_sweep_and_integrity(workspace):
    db = workspace
    key = store.create(db, 1, ORIGINAL)["id"]
    live = store.create(db, 2, ORIGINAL)["id"]
    folder = store._root() / "1"
    next(folder.glob("*.pdf")).write_bytes(b"damaged")
    error(503, store.load, db, 1, key)
    (folder / ("a" * 32 + ".pdf")).write_bytes(b"orphan")
    db.get(PdfDocument, key).expires_at = store.utcnow()
    db.commit()
    error(404, store.load, db, 1, key)
    error(404, store.commit, db, 1, key, 1, "edit", "rotate", b"new")
    assert store.cleanup(db) == 1
    assert store.cleanup(db) == 0
    assert not list(folder.glob("*.pdf"))
    assert store.load(db, 2, live)[1] == ORIGINAL


def test_limits_and_write_failure(workspace, monkeypatch):
    db = workspace
    key = store.create(db, 1, ORIGINAL)["id"]
    with monkeypatch.context() as m:
        m.setattr(store, "USER_BYTES", len(ORIGINAL))
        error(413, store.commit, db, 1, key, 1, "edit", "rotate", b"new")
        store.create(db, 2, ORIGINAL)
        m.setattr(store, "MAX_BYTES", 3)
        error(413, store.create, db, 1, ORIGINAL)

    def fail(fd):
        raise OSError("disk full")

    monkeypatch.setattr(store.os, "fsync", fail)
    error(503, store.commit, db, 1, key, 1, "edit", "rotate", b"new")
    assert store.load(db, 1, key)[1] == ORIGINAL
    assert len(list((store._root() / "1").glob("*.pdf"))) == 1


@pytest.mark.parametrize("same", [True, False])
def test_concurrent_writes(workspace, same):
    key = store.create(workspace, 1, ORIGINAL)["id"]
    barrier = Barrier(2)
    engine = workspace.get_bind()

    def write(command):
        with Session(engine) as db:
            barrier.wait(timeout=5)
            try:
                return store.commit(db, 1, key, 1, command, "rotate", b"new")["version"]
            except HTTPException as exc:
                return exc.status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = sorted(pool.map(write, ["a", "a" if same else "b"]))
    assert results == ([2, 2] if same else [2, 409])
    assert len(store.history(workspace, 1, key)) == 2
    assert len(list(store._root().rglob("*.pdf"))) == 2


def test_migration_preserves_existing_users(tmp_path, monkeypatch):
    from pathlib import Path

    from alembic.config import Config
    from alembic.operations import Operations
    from alembic.runtime.migration import MigrationContext
    from alembic.script import ScriptDirectory
    from sqlalchemy import inspect, select

    config = Config()
    config.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "alembic"))
    migration = ScriptDirectory.from_config(config).get_revision("0022_pdf_workspace").module
    engine = create_engine(f"sqlite:///{tmp_path / 'migration.db'}")
    with engine.begin() as connection:
        User.__table__.create(connection)
        connection.execute(User.__table__.insert().values(id=7))
        monkeypatch.setattr(migration, "op", Operations(MigrationContext.configure(connection)))
        migration.upgrade()
        migration.upgrade()
        assert set(inspect(connection).get_table_names()) == {"users", "pdf_documents", "pdf_revisions"}
        from datetime import datetime
        from db.models.pdf import PdfDocument
        connection.execute(PdfDocument.__table__.insert().values(id='old', user_id=7, version=3, expires_at=datetime.now()))
        indexes = ScriptDirectory.from_config(config).get_revision('0023_pdf_indexes').module
        monkeypatch.setattr(indexes, 'op', migration.op)
        indexes.upgrade()
        indexes.upgrade()
        assert 'pdf_indexes' in inspect(connection).get_table_names()
        indexes.downgrade()
        indexes.downgrade()
        assert 'pdf_indexes' not in inspect(connection).get_table_names()
        assert connection.scalar(select(PdfDocument.version)) == 3
        migration.downgrade()
        assert inspect(connection).get_table_names() == ["users"]
        assert connection.scalar(select(User.id)) == 7
    engine.dispose()
