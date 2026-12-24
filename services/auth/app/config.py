from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="", case_sensitive=False)

    database_url: str
    jwt_secret: str
    jwt_ttl_hours: int = 12
    jwt_issuer: str = "erebor-auth"
    jwt_audience: str = "erebor"
    cookie_name: str = "erebor_session"
    cookie_secure: bool = False

    admin_username: str = "admin"
    admin_password: str | None = None

    internal_api_key: str
    portfolio_internal_url: str = "http://portfolio:8000"

    # Without a heartbeat for this long, the backup service is considered down.
    backup_silence_seconds: int = 60

    login_max_failures: int = 5
    login_lockout_seconds: int = 300


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
