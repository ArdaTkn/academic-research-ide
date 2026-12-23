from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.core.config import WebSettings
from app.core.errors import NotFoundError, ServiceUnavailableError
from app.db.storage import LocalPdfStorage, SupabasePdfStorage, VercelBlobPdfStorage
from app.main import _build_storage, create_app


def test_settings_reads_blob_read_write_token(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("WEB_BLOB_READ_WRITE_TOKEN", raising=False)
    monkeypatch.setenv("BLOB_READ_WRITE_TOKEN", "vercel_blob_rw_test_token")
    settings = WebSettings()
    assert settings.uses_vercel_blob_storage is True
    assert settings.blob_read_write_token == "vercel_blob_rw_test_token"

    explicit_empty = WebSettings(blob_read_write_token="")
    assert explicit_empty.uses_vercel_blob_storage is False


def test_build_storage_priority(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("BLOB_READ_WRITE_TOKEN", raising=False)
    monkeypatch.delenv("WEB_BLOB_READ_WRITE_TOKEN", raising=False)

    local_settings = WebSettings(
        local_storage_dir=tmp_path / "pdfs",
        supabase_url="",
        supabase_service_role_key="",
        blob_read_write_token="",
    )
    assert isinstance(_build_storage(local_settings), LocalPdfStorage)

    blob_settings = WebSettings(
        local_storage_dir=tmp_path / "pdfs",
        supabase_url="https://example.supabase.co",
        supabase_service_role_key="",
        blob_read_write_token="vercel_blob_rw_test_token",
    )
    assert isinstance(_build_storage(blob_settings), VercelBlobPdfStorage)

    supa_settings = WebSettings(
        local_storage_dir=tmp_path / "pdfs",
        supabase_url="https://example.supabase.co",
        supabase_service_role_key="service-role-test",
        blob_read_write_token="vercel_blob_rw_test_token",
    )
    assert isinstance(_build_storage(supa_settings), SupabasePdfStorage)


def test_vercel_blob_storage_crud(monkeypatch: pytest.MonkeyPatch) -> None:
    from vercel.blob import BlobNotFoundError
    from vercel.blob import sync as blob_sync

    store: dict[str, bytes] = {}
    recorded_calls: list[tuple[str, dict[str, object]]] = []

    def fake_put_blob(
        pathname: str,
        body: bytes,
        *,
        access: str,
        content_type: str | None = None,
        add_random_suffix: bool = False,
        allow_overwrite: bool = False,
    ) -> SimpleNamespace:
        recorded_calls.append(
            (
                "put",
                {
                    "pathname": pathname,
                    "access": access,
                    "content_type": content_type,
                    "add_random_suffix": add_random_suffix,
                    "allow_overwrite": allow_overwrite,
                },
            )
        )
        url = f"https://store.private.blob.vercel-storage.com/{pathname}"
        store[url] = bytes(body)
        return SimpleNamespace(url=url, pathname=pathname)

    def fake_get_blob(url_or_pathname: str, *, access: str) -> SimpleNamespace:
        recorded_calls.append(("get", {"target": url_or_pathname, "access": access}))
        if url_or_pathname not in store:
            raise BlobNotFoundError("not found")
        return SimpleNamespace(body=store[url_or_pathname])

    def fake_delete_blob(url_or_pathname: str) -> None:
        recorded_calls.append(("delete", {"target": url_or_pathname}))
        store.pop(url_or_pathname, None)

    monkeypatch.setattr(blob_sync, "put_blob", fake_put_blob)
    monkeypatch.setattr(blob_sync, "get_blob", fake_get_blob)
    monkeypatch.setattr(blob_sync, "delete_blob", fake_delete_blob)

    storage = VercelBlobPdfStorage(token="vercel_blob_rw_unit_test")
    sample_pdf = b"%PDF-1.4 sample payload"
    key = storage.save_pdf("user-1", "paper-1", sample_pdf)
    assert key.endswith("/papers/user-1/paper-1.pdf")
    assert storage.read_pdf(key) == sample_pdf

    put_meta = recorded_calls[0][1]
    assert put_meta["access"] == "private"
    assert put_meta["content_type"] == "application/pdf"
    assert put_meta["add_random_suffix"] is False
    assert put_meta["allow_overwrite"] is True

    get_meta = recorded_calls[1][1]
    assert get_meta["access"] == "private"

    storage.delete_pdf(key)
    with pytest.raises(NotFoundError) as exc_info:
        storage.read_pdf(key)
    assert exc_info.value.error_code == "PDF_FILE_MISSING"


def test_vercel_blob_storage_upload_error(monkeypatch: pytest.MonkeyPatch) -> None:
    from vercel.blob import sync as blob_sync

    def failing_put(*args, **kwargs):
        raise RuntimeError("network boom")

    monkeypatch.setattr(blob_sync, "put_blob", failing_put)
    storage = VercelBlobPdfStorage(token="vercel_blob_rw_unit_test")
    with pytest.raises(ServiceUnavailableError):
        storage.save_pdf("u1", "p1", b"%PDF-1.4")


def test_health_reports_storage_and_db_backends(tmp_path: Path) -> None:
    settings = WebSettings(
        sqlite_path=tmp_path / "health.db",
        local_storage_dir=tmp_path / "pdfs",
        blob_read_write_token="vercel_blob_rw_health_test",
        supabase_service_role_key="",
        database_url="",
    )
    app = create_app(settings=settings)
    with TestClient(app) as client:
        resp = client.get("/api/v1/health")
        assert resp.status_code == 200
        payload = resp.json()
        assert payload["status"] == "ok"
        assert payload["database_backend"] == "sqlite"
        assert payload["storage_backend"] == "vercel_blob"
