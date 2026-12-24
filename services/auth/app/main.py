import logging
import uuid
from contextlib import asynccontextmanager
from datetime import UTC, datetime

import httpx
import jwt
from fastapi import FastAPI, HTTPException, Request, Response, status
from sqlalchemy import func, select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from . import backups
from .config import get_settings
from .db import SessionLocal
from .deps import DB, AdminUser, CurrentUser, check_throttle, client_key, throttle
from .models import User
from .restart import STARTED_WITH, watch_restores
from .schemas import (
    LoginIn,
    PasswordChange,
    ProfileUpdate,
    UserCreate,
    UserOut,
    UserUpdate,
    normalise_username,
)
from .security import (
    create_token,
    decode_token,
    hash_password,
    needs_rehash,
    verify_password,
)

log = logging.getLogger("erebor.auth")
settings = get_settings()


def bootstrap_admin() -> None:
    """Creates the first administrator when the user table is empty."""
    with SessionLocal() as db:
        if db.scalar(select(func.count()).select_from(User)):
            return
        if not settings.admin_password:
            log.warning("No users exist and ADMIN_PASSWORD is empty: nobody can log in yet.")
            return
        username = normalise_username(settings.admin_username)
        db.add(
            User(
                username=username,
                display_name=username.capitalize(),
                password_hash=hash_password(settings.admin_password),
                role="admin",
            )
        )
        db.commit()
        log.warning("Created administrator '%s'. Change its password after the first login.", username)


@asynccontextmanager
async def lifespan(_: FastAPI):
    bootstrap_admin()
    watch_restores()
    backups.control.watch()
    yield


app = FastAPI(title="EREBOR auth", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(backups.router)


def set_session_cookie(response: Response, user: User) -> None:
    token, max_age = create_token(user.id, user.role, user.display_name)
    response.set_cookie(
        settings.cookie_name,
        token,
        max_age=max_age,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="strict",
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(settings.cookie_name, path="/", samesite="strict", httponly=True)


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "restored": STARTED_WITH}


# ---------------------------------------------------------------- session


@app.post("/api/auth/login", response_model=UserOut)
def login(body: LoginIn, request: Request, response: Response, db: DB) -> User:
    username = body.username.strip().lower()
    key = client_key(request, username)
    check_throttle(key)
    user = db.scalar(select(User).where(User.username == username))
    ok = verify_password(user.password_hash if user else None, body.password)
    if not ok or user is None or not user.is_active:
        throttle.fail(key)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Usuario o contraseña incorrectos.")
    throttle.reset(key)
    if needs_rehash(user.password_hash):
        user.password_hash = hash_password(body.password)
    user.last_login_at = datetime.now(UTC)
    db.commit()
    set_session_cookie(response, user)
    return user


@app.post("/api/auth/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(request: Request, response: Response, db: DB) -> None:
    clear_session_cookie(response)
    # Recording the logout is what triggers a backup. It must never keep anyone from logging out.
    try:
        claims = decode_token(request.cookies.get(settings.cookie_name) or "")
        user_id = uuid.UUID(claims["sub"])
        db.execute(update(User).where(User.id == user_id).values(last_logout_at=datetime.now(UTC)))
        db.commit()
    except (jwt.PyJWTError, ValueError):
        pass  # No valid session: nothing to record.
    except SQLAlchemyError as exc:
        log.error("Could not record the logout: %s", exc)


@app.get("/api/auth/me", response_model=UserOut)
def me(user: CurrentUser, response: Response) -> User:
    # Sliding session: every app load extends it.
    set_session_cookie(response, user)
    return user


@app.patch("/api/auth/me", response_model=UserOut)
def update_profile(body: ProfileUpdate, user: CurrentUser, response: Response, db: DB) -> User:
    user.display_name = body.display_name.strip()
    db.commit()
    set_session_cookie(response, user)
    return user


@app.post("/api/auth/me/password", status_code=status.HTTP_204_NO_CONTENT)
def change_password(body: PasswordChange, user: CurrentUser, request: Request, db: DB) -> None:
    key = client_key(request, user.username)
    check_throttle(key)
    if not verify_password(user.password_hash, body.current_password):
        throttle.fail(key)
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "La contraseña actual no es correcta.")
    throttle.reset(key)
    user.password_hash = hash_password(body.new_password)
    db.commit()


# ---------------------------------------------------------------- admin


@app.get("/api/auth/users", response_model=list[UserOut])
def list_users(_: AdminUser, db: DB) -> list[User]:
    return list(db.scalars(select(User).order_by(User.created_at)))


@app.post("/api/auth/users", response_model=UserOut, status_code=status.HTTP_201_CREATED)
def create_user(body: UserCreate, _: AdminUser, db: DB) -> User:
    if db.scalar(select(User).where(User.username == body.username)):
        raise HTTPException(status.HTTP_409_CONFLICT, f"El usuario «{body.username}» ya existe. Elige otro nombre.")
    user = User(
        username=body.username,
        display_name=body.display_name.strip(),
        password_hash=hash_password(body.password),
        role=body.role,
    )
    db.add(user)
    db.commit()
    return user


def _get_user(db: Session, user_id: uuid.UUID) -> User:
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Ese usuario no existe.")
    return user


@app.patch("/api/auth/users/{user_id}", response_model=UserOut)
def update_user(user_id: uuid.UUID, body: UserUpdate, admin: AdminUser, db: DB) -> User:
    user = _get_user(db, user_id)
    if user.id == admin.id and (body.role == "user" or body.is_active is False):
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "No puedes quitarte el rol de administrador ni desactivar tu propia cuenta."
        )
    if user.id == admin.id and body.password is not None:
        # It asks for the current one, which also protects the restore of a copy.
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Para cambiar tu contraseña, usa el apartado Contraseña de Ajustes.")
    if body.display_name is not None:
        user.display_name = body.display_name.strip()
    if body.role is not None:
        user.role = body.role
    if body.is_active is not None:
        user.is_active = body.is_active
    if body.password is not None:
        user.password_hash = hash_password(body.password)
    db.commit()
    return user


@app.delete("/api/auth/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_user(user_id: uuid.UUID, admin: AdminUser, db: DB) -> None:
    user = _get_user(db, user_id)
    if user.id == admin.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "No puedes eliminar tu propia cuenta.")
    # The portfolio service owns the user's operations: purge them first.
    try:
        r = httpx.delete(
            f"{settings.portfolio_internal_url}/internal/users/{user.id}",
            headers={"X-Internal-Key": settings.internal_api_key},
            timeout=10,
        )
        r.raise_for_status()
    except httpx.HTTPError as exc:
        log.error("Could not purge portfolio data for %s: %s", user.id, exc)
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY,
            "No se pudieron borrar las operaciones del usuario. Comprueba que el servicio de cartera está en marcha.",
        ) from exc
    db.delete(user)
    db.commit()
