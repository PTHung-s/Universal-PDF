"""Local Universal PDF API."""
from contextlib import asynccontextmanager

from fastapi import FastAPI

from api.pdf_workspace import router
from core.auth import operator_token
from db.models import database


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.token = operator_token()
    with database() as engine:
        app.state.engine = engine
        yield


app = FastAPI(title='Universal PDF', lifespan=lifespan)
app.include_router(router)


if __name__ == '__main__':
    import uvicorn

    uvicorn.run(app, host='127.0.0.1', port=8000)
