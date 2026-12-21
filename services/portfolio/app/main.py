import uuid

from fastapi import Depends, FastAPI, status
from sqlalchemy import delete

from .deps import DB, internal_only
from .models import Buy, Dividend, Instrument, Sell
from .routers import excel, operations, reports

app = FastAPI(title="EREBOR portfolio", docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(operations.router)
app.include_router(reports.router)
app.include_router(excel.router)


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}


@app.delete("/internal/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(internal_only)])
def purge_user(user_id: uuid.UUID, db: DB) -> None:
    """Called by the auth service when an administrator deletes a user."""
    for model in (Dividend, Sell, Buy, Instrument):
        db.execute(delete(model).where(model.user_id == user_id))
    db.commit()
