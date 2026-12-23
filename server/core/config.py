import re
from typing import Annotated, Literal

from pydantic import AfterValidator, Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

APP_KEY_PATTERN = re.compile(r"^[A-Za-z0-9_-]{32,}$")


def validate_app_key(secret: SecretStr) -> SecretStr:
    raw = secret.get_secret_value()
    if not APP_KEY_PATTERN.fullmatch(raw):
        raise ValueError(
            "APP_KEY must be at least 32 URL-safe characters ([A-Za-z0-9_-])."
        )
    return secret


SecretAppKey = Annotated[SecretStr, AfterValidator(validate_app_key)]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=True,
        env_ignore_empty=True,
    )

    # Application
    APP_NAME: str = "AD. Sentry"
    DASHBOARD_WORKSPACE_SLUG: str = "ad-sentry"
    APP_VERSION: str = "0.1.0"
    APP_ENV: Literal["local", "staging", "production"] = "local"
    APP_DEBUG: bool = True
    APP_KEY: SecretAppKey

    APP_HOST: str = "localhost"
    APP_PORT: int = 8000

    FRONTEND_URL: str = "http://localhost:3000"
    ALLOWED_ORIGINS: str = "http://localhost:3000"

    @property
    def cors_origins(self) -> list[str]:
        return [origin.strip() for origin in self.ALLOWED_ORIGINS.split(",")]

    SMTP_HOST: str | None = None
    SMTP_PORT: int = Field(default=587, ge=1, le=65535)
    SMTP_FROM: str | None = None
    SMTP_USERNAME: str | None = None
    SMTP_PASSWORD: SecretStr | None = None

    ARCHIVE_BUCKET: str | None = None
    ARCHIVE_ENDPOINT: str | None = None
    ARCHIVE_DAYS: int = Field(default=90, ge=30, le=3650)
    OUTBOX_RETENTION_DAYS: int | None = Field(default=None, ge=1)

    # Redis
    REDIS_HOST: str = "redis"
    REDIS_PORT: int = Field(default=6379, ge=1, le=65535)

    EVENT_STREAM_CAPACITY: int = Field(default=100000, ge=100)
    INGEST_REQUESTS_PER_SECOND: int = Field(default=200, ge=1)
    ERROR_FREE_TARGET: float = Field(default=99.9, ge=0, le=100)
    ISSUE_EMBEDDING_MODEL: str | None = None
    ISSUE_EMBEDDING_BASE_URL: str | None = None
    ISSUE_EMBEDDING_API_KEY: SecretStr | None = None

    ISSUE_AI_MODEL: str | None = None
    HISTORY_AI_MODEL: str | None = None
    ISSUE_AI_BASE_URL: str = "https://api.openai.com/v1"
    ISSUE_AI_API_KEY: SecretStr | None = None

    # Database
    DB_CONNECTION: str = "postgresql+asyncpg"
    DB_HOST: str = "localhost"
    DB_PORT: int = Field(default=5432, ge=1, le=65535)
    DB_DATABASE: str
    DB_USERNAME: str
    DB_PASSWORD: SecretStr

    @property
    def database_url(self) -> str:
        """Derives the async database URL securely without exposing plaintext in serialization."""
        return (
            f"{self.DB_CONNECTION}://{self.DB_USERNAME}:{self.DB_PASSWORD.get_secret_value()}"
            f"@{self.DB_HOST}:{self.DB_PORT}/{self.DB_DATABASE}"
        )

    ACCESS_TOKEN_EXPIRE_MINUTES: int = Field(default=1440, ge=1)
    REFRESH_TOKEN_EXPIRE_DAYS: int = Field(default=7, ge=1)
    JWT_ALGORITHM: str = "HS256"

    # Alerts / Twilio (optional; falls back to structured log alerts when unset)
    TWILIO_ACCOUNT_SID: str | None = None
    TWILIO_AUTH_TOKEN: SecretStr | None = None
    TWILIO_FROM_NUMBER: str | None = None
    TWILIO_TO_NUMBER: str | None = None


settings = Settings()
