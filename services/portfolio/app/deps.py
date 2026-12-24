import secrets
import uuid
from dataclasses import dataclass
from typing import Annotated

import jwt
from fastapi import Depends, Header, HTTPException, Request, status
from sqlalchemy.orm import Session

from .config import get_settings
from .db import get_db


@dataclass(frozen=True)
class Principal:
    id: uuid.UUID
    role: str


def current_principal(request: Request) -> Principal:
    """Trusts any token the auth service signed: this service never sees passwords."""
    settings = get_settings()
    token = request.cookies.get(settings.cookie_name)
    if not token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Inicia sesión para continuar.")
    try:
        claims = jwt.decode(
            token,
            settings.jwt_secret,
            algorithms=["HS256"],
            audience=settings.jwt_audience,
            issuer=settings.jwt_issuer,
            options={"require": ["exp", "iat", "sub"]},
        )
        return Principal(uuid.UUID(claims["sub"]), claims.get("role", "user"))
    except (jwt.PyJWTError, ValueError) as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Tu sesión ha caducado. Vuelve a iniciar sesión.") from exc


def internal_only(x_internal_key: Annotated[str | None, Header()] = None) -> None:
    expected = get_settings().internal_api_key.encode()
    if not x_internal_key or not secrets.compare_digest(x_internal_key.encode(), expected):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Forbidden")


DB = Annotated[Session, Depends(get_db)]
User = Annotated[Principal, Depends(current_principal)]
