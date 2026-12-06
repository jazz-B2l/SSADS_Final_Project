"""Environment configuration. Secrets come from the process environment, not from code."""

from functools import lru_cache

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env", "../../.env"),
        extra="ignore",
    )

    app_env: str = "development"
    app_name: str = "SSADS Bank API"
    api_host: str = "127.0.0.1"
    api_port: int = 8000
    log_level: str = "INFO"
    database_url: str
    db_ssl: bool = False
    db_ssl_ca: str | None = None
    db_ssl_cert: str | None = None
    db_ssl_key: str | None = None
    jwt_secret: str
    jwt_issuer: str = "ssads-bank"
    jwt_audience: str = "ssads-clients"
    access_token_minutes: int = 15
    refresh_token_hours: int = 8
    pii_key: str
    cors_origins: str = (
        "http://127.0.0.1:5173,http://localhost:5173,"
        "http://127.0.0.1:3000,http://localhost:3000"
    )
    allow_electron_file_origin: bool = True
    auth_rate_limit: int = 10
    auth_rate_window_seconds: int = 60
    expected_db_role: str = "api_login"
    statement_timeout_ms: int = Field(default=5000, ge=100, le=60000)
    lock_timeout_ms: int = Field(default=2000, ge=100, le=60000)

    @field_validator("jwt_secret")
    @classmethod
    def jwt_secret_length(cls, value: str) -> str:
        if len(value) < 32:
            raise ValueError("JWT_SECRET must be at least 32 characters")
        return value

    @field_validator("pii_key")
    @classmethod
    def pii_key_length(cls, value: str) -> str:
        if len(value) < 16:
            raise ValueError("PII_KEY must be at least 16 characters")
        return value

    @property
    def cors_origin_list(self) -> list[str]:
        origins = [item.strip() for item in self.cors_origins.split(",") if item.strip()]
        if "*" in origins:
            raise ValueError("Wildcard CORS origin '*' is prohibited")
        return origins

    @property
    def docs_enabled(self) -> bool:
        return self.app_env != "production"


@lru_cache
def get_settings() -> Settings:
    return Settings()
