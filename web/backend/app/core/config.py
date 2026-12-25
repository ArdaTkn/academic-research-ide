from __future__ import annotations

from pathlib import Path
from typing import Literal

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class WebSettings(BaseSettings):
    """Runtime settings for the isolated multi-user BYOK Web Backend."""

    model_config = SettingsConfigDict(
        env_prefix="WEB_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_version: str = "1.2.1-web"
    app_env: Literal["development", "production"] = "development"
    auth_mode: Literal["supabase", "dev"] = "dev"

    database_url: str = ""
    sqlite_path: Path = Path("data/web_dev.db")
    local_storage_dir: Path = Path("data/pdfs")

    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_jwt_secret: str = ""
    supabase_service_role_key: str = ""
    supabase_storage_bucket: str = "papers"

    blob_read_write_token: str = Field(
        default="",
        validation_alias=AliasChoices(
            "blob_read_write_token",
            "WEB_BLOB_READ_WRITE_TOKEN",
            "BLOB_READ_WRITE_TOKEN",
        ),
    )

    static_dir: str = ""
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    ui_locale: Literal["en", "tr"] = "en"
    embedding_dim: int = 384

    max_pdf_upload_mb: int = 20
    max_papers_per_user: int = 100
    max_user_storage_mb: int = 150
    rate_limit_enabled: bool = True

    @property
    def uses_postgres(self) -> bool:
        url = self.database_url.strip().lower()
        return url.startswith("postgres://") or url.startswith("postgresql://")

    @property
    def uses_supabase_storage(self) -> bool:
        return bool(self.supabase_url.strip() and self.supabase_service_role_key.strip())

    @property
    def uses_vercel_blob_storage(self) -> bool:
        return bool(self.blob_read_write_token.strip())

    @property
    def cors_origin_list(self) -> list[str]:
        items = [origin.strip().rstrip("/") for origin in self.cors_origins.split(",") if origin.strip()]
        return items or ["http://localhost:5173"]

    @property
    def max_pdf_upload_bytes(self) -> int:
        return max(1, self.max_pdf_upload_mb) * 1024 * 1024

    @property
    def max_user_storage_bytes(self) -> int:
        return max(1, self.max_user_storage_mb) * 1024 * 1024
