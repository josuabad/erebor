import uuid
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Response, status
from sqlalchemy import delete

from .deps import DB, internal_only
from .models import Buy, Dividend, Instrument, Sell
from .restart import STARTED_WITH, watch_restores
from .routers import excel, operations, reports


@asynccontextmanager
async def lifespan(_: FastAPI):
    watch_restores()
    yield


app = FastAPI(title="EREBOR portfolio", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(operations.router)
app.include_router(reports.router)
app.include_router(excel.router)


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "restored": STARTED_WITH}


@app.get("/internal/export/{user_id}", dependencies=[Depends(internal_only)])
def export_user(user_id: uuid.UUID, db: DB) -> Response:
    """Called by the backup service for the monthly Excel files."""
    return excel.export_response(db, user_id)


@app.delete("/internal/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(internal_only)])
def purge_user(user_id: uuid.UUID, db: DB) -> None:
    """Called by the auth service when an administrator deletes a user."""
    for model in (Dividend, Sell, Buy, Instrument):
        db.execute(delete(model).where(model.user_id == user_id))
    db.commit()
