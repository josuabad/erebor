"""Password hashing, JWT issuing and a small in-memory login throttle."""

import threading
import time
import uuid
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

from .config import get_settings

_hasher = PasswordHasher()
# Used to spend the same time verifying when the username does not exist.
_DUMMY_HASH = _hasher.hash("erebor-timing-equaliser")


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str | None, password: str) -> bool:
    try:
        return _hasher.verify(password_hash or _DUMMY_HASH, password) and password_hash is not None
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def needs_rehash(password_hash: str) -> bool:
    return _hasher.check_needs_rehash(password_hash)


def create_token(user_id: uuid.UUID, role: str, name: str) -> tuple[str, int]:
    settings = get_settings()
    now = datetime.now(UTC)
    ttl = timedelta(hours=settings.jwt_ttl_hours)
    payload = {
        "sub": str(user_id),
        "role": role,
        "name": name,
        "iss": settings.jwt_issuer,
        "aud": settings.jwt_audience,
        "iat": now,
        "exp": now + ttl,
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm="HS256"), int(ttl.total_seconds())


def decode_token(token: str) -> dict:
    settings = get_settings()
    return jwt.decode(
        token,
        settings.jwt_secret,
        algorithms=["HS256"],
        audience=settings.jwt_audience,
        issuer=settings.jwt_issuer,
        options={"require": ["exp", "iat", "sub"]},
    )


class LoginThrottle:
    """Locks a (client, username) pair after repeated failures. Good enough for one instance."""

    def __init__(self, max_failures: int, lockout_seconds: int) -> None:
        self.max_failures = max_failures
        self.lockout_seconds = lockout_seconds
        self._state: dict[tuple[str, str], tuple[int, float]] = {}
        self._lock = threading.Lock()

    def seconds_locked(self, key: tuple[str, str]) -> int:
        with self._lock:
            failures, until = self._state.get(key, (0, 0.0))
            remaining = until - time.monotonic()
            return int(remaining) + 1 if remaining > 0 else 0

    def fail(self, key: tuple[str, str]) -> None:
        with self._lock:
            failures, _ = self._state.get(key, (0, 0.0))
            failures += 1
            until = 0.0
            if failures >= self.max_failures:
                # Doubles with every extra failure past the limit, capped at one hour.
                factor = 2 ** (failures - self.max_failures)
                until = time.monotonic() + min(self.lockout_seconds * factor, 3600)
            self._state[key] = (failures, until)

    def reset(self, key: tuple[str, str]) -> None:
        with self._lock:
            self._state.pop(key, None)
