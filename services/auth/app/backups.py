"""Asks the backup service for copies and restores, and tells the app how they are going.

Both services only share the volume /control: this one leaves a request in `inbox` and reads what the other
publishes. The files are described in services/backup/control.sh. Nothing here is kept in the database: a
restore replaces it.
"""

import json
import logging
import os
import re
import threading
import time
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, Field, field_validator

from .config import get_settings
from .deps import AdminUser, CurrentUser, check_throttle, client_key, throttle
from .security import verify_password

log = logging.getLogger("uvicorn.error")

TAR_NAME = r"erebor-[0-9]{8}T[0-9]{6}Z-(cambio|mensual|manual|antes-de-restaurar)\.tar"
PAIR_NAME = r"[0-9]{8}-[0-9]{6}"
COPY_INTERVAL_SECONDS = 60
PENDING_ALERT = timedelta(hours=1)
ONEDRIVE_ALERT = timedelta(days=14)


class Control:
    def __init__(self, folder: Path, silence_seconds: int) -> None:
        self.folder = folder
        self.silence_seconds = silence_seconds
        self._lock = threading.Lock()
        self._last_copy: float | None = None
        # The heartbeat is not compared with the clock, which jumps when the laptop wakes up: what counts is
        # for how long this process has seen no change.
        self._beat: str | None = None
        self._beat_changed = time.monotonic()
        self._seen_alive = False

    def watch(self) -> None:
        threading.Thread(target=self._watch, name="heartbeat", daemon=True).start()

    def _watch(self) -> None:
        self._beat = self._text("heartbeat")
        while True:
            time.sleep(1)
            beat = self._text("heartbeat")
            if beat and beat != self._beat:
                self._beat, self._beat_changed, self._seen_alive = beat, time.monotonic(), True

    def _text(self, name: str) -> str | None:
        try:
            return (self.folder / name).read_text(encoding="utf-8")
        except (OSError, ValueError):
            return None  # The backup service has not prepared the volume yet.

    def read(self, name: str, kind: type):
        try:
            value = json.loads(self._text(name) or "")
        except ValueError:
            return kind()
        return value if isinstance(value, kind) else kind()

    @property
    def service(self) -> Literal["ok", "starting", "silent"]:
        if time.monotonic() - self._beat_changed > self.silence_seconds:
            return "silent"
        return "ok" if self._seen_alive and (self.folder / "status.json").exists() else "starting"

    @property
    def busy(self) -> bool:
        # In this order: the backup service moves the first one to the second.
        return (self.folder / "inbox" / "request").exists() or (self.folder / "running").exists()

    def request(self, action: str, copy: str | None = None) -> dict:
        with self._lock:
            if self.service != "ok":
                raise HTTPException(
                    status.HTTP_503_SERVICE_UNAVAILABLE,
                    "El servicio de copias no responde. Espera un minuto y vuelve a intentarlo.",
                )
            if self.busy:
                raise HTTPException(
                    status.HTTP_409_CONFLICT, "Ya hay una copia o una restauración en curso. Espera a que termine."
                )
            if action == "copy" and self._last_copy is not None:
                wait = COPY_INTERVAL_SECONDS - (time.monotonic() - self._last_copy)
                if wait > 0:
                    raise HTTPException(
                        status.HTTP_429_TOO_MANY_REQUESTS,
                        f"Se acaba de pedir otra copia. Espera {int(wait) + 1} s.",
                        headers={"Retry-After": str(int(wait) + 1)},
                    )
            request_id = uuid.uuid4().hex
            lines = [f"id: {request_id}", f"action: {action}", *([f"copy: {copy}"] if copy else [])]
            draft = self.folder / "inbox" / "request.tmp"
            try:
                draft.write_text("\n".join(lines) + "\n", encoding="utf-8")
                os.replace(draft, draft.with_suffix(""))
            except OSError as exc:
                log.error("Could not leave the request for the backup service: %s", exc)
                raise HTTPException(
                    status.HTTP_503_SERVICE_UNAVAILABLE, "No se ha podido avisar al servicio de copias."
                ) from exc
            if action == "copy":
                self._last_copy = time.monotonic()
            return {"id": request_id}


settings = get_settings()
control = Control(Path("/control"), settings.backup_silence_seconds)
router = APIRouter(prefix="/api/auth/backups")


def _older_than(value: object, age: timedelta) -> bool:
    try:
        return datetime.now(UTC) - datetime.fromisoformat(str(value)) > age
    except (TypeError, ValueError):
        return False


@router.get("/status")
def backup_status(user: CurrentUser) -> dict:
    """What anyone may know. File names, and details of what an administrator does, are only for administrators."""
    admin = user.role == "admin"
    service = control.service
    data = control.read("status.json", dict)
    last = data.get("last")
    onedrive = data.get("onedrive") or {}

    busy = control.busy
    request = control.read("result.json", dict) or None
    if busy and (request is None or request.get("state") != "running"):
        # Accepted, but the backup service has not started with it.
        request = {"id": None, "action": None, "state": "queued", "message": None, "started": None, "finished": None}
    elif not busy and request and request.get("state") == "running":
        request = {**request, "state": "interrupted"}

    alerts = []
    if service == "silent":
        alerts.append("silent")
    elif service == "ok":
        if data.get("error"):
            alerts.append("failed")
        if _older_than(data.get("pending_since"), PENDING_ALERT):
            alerts.append("pending")
    if admin and service != "starting":
        if _older_than(onedrive.get("pending_since"), ONEDRIVE_ALERT):
            alerts.append("onedrive")
        if data.get("excel_error"):
            alerts.append("excel")

    if not admin:
        if last:
            last = {k: v for k, v in last.items() if k != "name"}
        if request and request["action"] != "copy":
            request = {**request, "message": None}
    return {
        "service": service,
        "last": last,
        "pending_since": data.get("pending_since"),
        "request": request,
        "alerts": alerts,
        **({"onedrive": onedrive} if admin else {}),
    }


@router.get("")
def list_backups(_: AdminUser) -> list[dict]:
    return control.read("copies.json", list)


@router.post("", status_code=status.HTTP_202_ACCEPTED)
def create_backup(_: CurrentUser) -> dict:
    return control.request("copy")


class CopyName(BaseModel):
    name: str = Field(max_length=80)

    @field_validator("name")
    @classmethod
    def known_format(cls, value: str) -> str:
        if not re.fullmatch(f"{TAR_NAME}|{PAIR_NAME}", value):
            raise ValueError("Ese nombre no es el de una copia.")
        return value


class RestoreIn(CopyName):
    password: str = Field(min_length=1, max_length=256)


def _existing(name: str) -> str:
    if not any(copy.get("name") == name for copy in control.read("copies.json", list)):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Esa copia ya no está en la carpeta backups.")
    return name


@router.post("/restore", status_code=status.HTTP_202_ACCEPTED)
def restore_backup(body: RestoreIn, admin: AdminUser, request: Request) -> dict:
    key = client_key(request, admin.username)
    check_throttle(key)
    if not verify_password(admin.password_hash, body.password):
        throttle.fail(key)
        # Not a 401: the session is still valid.
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "La contraseña no es correcta.")
    throttle.reset(key)
    accepted = control.request("restore", _existing(body.name))
    log.warning("Restore of %s requested by '%s'.", body.name, admin.username)
    return accepted


@router.post("/onedrive", status_code=status.HTTP_202_ACCEPTED)
def mark_onedrive(body: CopyName, _: AdminUser) -> dict:
    if not re.fullmatch(TAR_NAME, body.name):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Elige una copia en formato .tar.")
    return control.request("onedrive", _existing(body.name))
