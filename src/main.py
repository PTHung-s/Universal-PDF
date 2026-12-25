"""Local Universal PDF API."""
import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI

from api.pdf_workspace import router
from core.auth import operator_token
from core.pdf.index_jobs import Queue
from db.models import database


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.token = operator_token()
    with database() as engine:
        app.state.engine = engine
        queue = app.state.index_queue = Queue(engine)
        task = asyncio.create_task(queue.serve())
        try:
            yield
        finally:
            queue.stopping = True
            queue.wake.set()
            await task


app = FastAPI(title='Universal PDF', lifespan=lifespan)
app.include_router(router)


if __name__ == '__main__':
    import uvicorn

    uvicorn.run(app, host='127.0.0.1', port=8000)
