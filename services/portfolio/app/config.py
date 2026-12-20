from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="", case_sensitive=False)

    database_url: str
    jwt_secret: str
    jwt_issuer: str = "erebor-auth"
    jwt_audience: str = "erebor"
    cookie_name: str = "erebor_session"
    internal_api_key: str


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
