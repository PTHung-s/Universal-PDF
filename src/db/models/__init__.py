"""Local SQLite database and the directory shared with the revision store."""
import os
from contextlib import contextmanager
from pathlib import Path

from fastapi import Request
from sqlalchemy import URL, create_engine, event
from sqlalchemy.orm import Session

from ._base import Base, User
from .pdf import PdfDocument, PdfRevision

OWNER_ID = 1


def storage_dir() -> Path:
    return Path(os.environ.get('PDF_STORAGE_DIR') or Path(__file__).resolve().parents[3] / 'data')


@contextmanager
def database():
    root = storage_dir()
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    engine = create_engine(URL.create('sqlite', database=str(root / 'workspace.sqlite3')),
                           connect_args={'check_same_thread': False})

    @event.listens_for(engine, 'connect')
    def enable_foreign_keys(connection, _):
        connection.execute('PRAGMA foreign_keys=ON')

    try:
        Base.metadata.create_all(engine)
        with Session(engine) as session, session.begin():
            if session.get(User, OWNER_ID) is None:
                session.add(User(id=OWNER_ID))
        yield engine
    finally:
        engine.dispose()


def get_db(request: Request):
    with Session(request.app.state.engine) as session:
        yield session
