"""Who is calling, checked against the database on every request, and the login throttle."""

import uuid
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from .config import get_settings
from .db import get_db
from .models import User
from .security import LoginThrottle, decode_token

settings = get_settings()
throttle = LoginThrottle(settings.login_max_failures, settings.login_lockout_seconds)
DB = Annotated[Session, Depends(get_db)]


def client_key(request: Request, username: str) -> tuple[str, str]:
    return (request.client.host if request.client else "?", username)


def check_throttle(key: tuple[str, str]) -> None:
    locked = throttle.seconds_locked(key)
    if locked:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            f"Demasiados intentos fallidos. Espera {max(1, locked // 60)} min y vuelve a intentarlo.",
            headers={"Retry-After": str(locked)},
        )


def current_user(request: Request, db: DB) -> User:
    token = request.cookies.get(settings.cookie_name)
    if not token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Inicia sesión para continuar.")
    try:
        claims = decode_token(token)
        user = db.get(User, uuid.UUID(claims["sub"]))
    except (jwt.PyJWTError, ValueError):
        user = None
    if user is None or not user.is_active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Tu sesión ha caducado. Vuelve a iniciar sesión.")
    return user


CurrentUser = Annotated[User, Depends(current_user)]


def admin_user(user: CurrentUser) -> User:
    if user.role != "admin":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Solo un administrador puede hacer esto.")
    return user


AdminUser = Annotated[User, Depends(admin_user)]
