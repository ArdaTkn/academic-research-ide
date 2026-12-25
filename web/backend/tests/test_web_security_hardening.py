from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

import jwt
import pytest
from fastapi.testclient import TestClient

from app.core.auth import SupabaseJWTVerifier
from app.core.config import WebSettings
from app.core.errors import UnauthorizedError
from app.core.security import fail_stale_jobs, sanitize_csv_cell, sanitize_download_filename
from app.db.database import SQLiteDatabase
from app.db.repository import WebResearchRepository
from app.db.vector_store import LocalHashEmbedder
from app.main import create_app
from tests.conftest import StubLLMExtractor, make_text_pdf_bytes, wait_for_job_sync


def test_security_headers_and_pdf_sandbox(tmp_path: Path) -> None:
    settings = WebSettings(
        app_env="development",
        auth_mode="dev",
        sqlite_path=tmp_path / "sec.db",
        local_storage_dir=tmp_path / "pdfs",
        max_pdf_upload_mb=1,
    )
    app = create_app(
        settings=settings,
        llm_extractor=StubLLMExtractor(),
        embedder=LocalHashEmbedder(dim=384),
    )
    headers = {"X-Dev-User-Id": "sec-u1", "X-AI-Mode": "library_only"}
    with TestClient(app) as client:
        h = client.get("/api/v1/health")
        assert h.status_code == 200
        assert h.headers["x-content-type-options"] == "nosniff"
        assert h.headers["x-frame-options"] == "DENY"
        assert h.headers["referrer-policy"] == "strict-origin-when-cross-origin"
        assert "camera=()" in h.headers["permissions-policy"]
        assert h.headers["cache-control"] == "no-store"

        # Non-PDF bytes rejected before queueing
        bad_pdf = client.post(
            "/api/v1/papers/ingest",
            headers=headers,
            files={"files": ("fake.pdf", b"<html><script>alert(1)</script></html>", "application/pdf")},
        )
        assert bad_pdf.status_code == 422
        assert bad_pdf.json()["error_code"] == "PAPER_PARSE_FAILED"

        # Valid PDF served with sandbox CSP, nosniff, and attachment disposition
        pdf_bytes = make_text_pdf_bytes(["Sample paper text with more than fifty non whitespace characters."])
        up = client.post(
            "/api/v1/papers/ingest",
            headers=headers,
            files={"files": ("valid.pdf", pdf_bytes, "application/pdf")},
        )
        assert up.status_code == 202
        job = wait_for_job_sync(client, up.json()[0]["id"], headers=headers)
        paper_id = job["paper_id"]

        dl = client.get(f"/api/v1/papers/{paper_id}/file", headers=headers)
        assert dl.status_code == 200
        assert dl.headers["x-content-type-options"] == "nosniff"
        assert "sandbox" in dl.headers["content-security-policy"]
        assert dl.headers["content-disposition"].startswith("attachment;")


def test_deposit_upload_bounds_and_filename_sanitization(tmp_path: Path) -> None:
    assert sanitize_download_filename("../../evil\r\n\"name.pdf") == "evil_name.pdf"
    assert sanitize_download_filename("   ") == "download"

    settings = WebSettings(
        app_env="development",
        auth_mode="dev",
        sqlite_path=tmp_path / "dep.db",
        local_storage_dir=tmp_path / "pdfs",
        max_pdf_upload_mb=1,
    )
    app = create_app(settings=settings, embedder=LocalHashEmbedder(dim=384))
    oversized = b"%PDF-1.4" + (b"X" * (1024 * 1024 + 16))
    with TestClient(app) as client:
        z = client.post(
            "/api/v1/publishing/deposit/zenodo",
            headers={"X-Dev-User-Id": "u1", "X-Zenodo-Token": "tok"},
            data={"title": "Big File"},
            files={"file": ("big.pdf", oversized, "application/pdf")},
        )
        assert z.status_code == 413
        assert z.json()["error_code"] == "PDF_TOO_LARGE"

        o = client.post(
            "/api/v1/publishing/deposit/osf",
            headers={"X-Dev-User-Id": "u1", "X-OSF-Token": "tok"},
            data={"title": "Big File"},
            files={"file": ("big.pdf", oversized, "application/pdf")},
        )
        assert o.status_code == 413
        assert o.json()["error_code"] == "PDF_TOO_LARGE"


def test_rate_limiter_enforces_heavy_bucket(tmp_path: Path) -> None:
    settings = WebSettings(
        app_env="development",
        auth_mode="dev",
        sqlite_path=tmp_path / "rl.db",
        local_storage_dir=tmp_path / "pdfs",
        rate_limit_enabled=True,
    )
    app = create_app(settings=settings, embedder=LocalHashEmbedder(dim=384))
    headers = {"X-Dev-User-Id": "rl-attacker"}
    with TestClient(app) as client:
        # Health stays exempt
        assert client.get("/api/v1/health").status_code == 200
        statuses = [
            client.post("/api/v1/config/test", headers=headers, json={"llm_provider": "gemini", "llm_api_key": ""}).status_code
            for _ in range(21)
        ]
        assert statuses[:20] == [200] * 20
        assert statuses[20] == 429


def test_csv_formula_injection_sanitized() -> None:
    assert sanitize_csv_cell("=CMD|' /C calc'!A0") == "'=CMD|' /C calc'!A0"
    assert sanitize_csv_cell("+1+1") == "'+1+1"
    assert sanitize_csv_cell("-2+3") == "'-2+3"
    assert sanitize_csv_cell("@SUM(A1:A2)") == "'@SUM(A1:A2)"
    assert sanitize_csv_cell("Normal Title") == "Normal Title"
    assert sanitize_csv_cell(42) == 42


def test_production_500_hides_internal_exception_details(tmp_path: Path) -> None:
    secret = "test-super-secret-jwt-key-with-at-least-32-bytes"
    settings = WebSettings(
        app_env="production",
        auth_mode="supabase",
        supabase_jwt_secret=secret,
        sqlite_path=tmp_path / "err.db",
        local_storage_dir=tmp_path / "pdfs",
    )
    app = create_app(settings=settings, embedder=LocalHashEmbedder(dim=384))

    @app.get("/api/v1/_boom")
    def boom() -> dict[str, str]:
        raise RuntimeError("SECRET_INTERNAL_DB_PATH=/var/secrets/db.sqlite")

    with TestClient(app, raise_server_exceptions=False) as client:
        resp = client.get("/api/v1/_boom")
        assert resp.status_code == 500
        body = resp.json()
        assert body["error_code"] == "INTERNAL_SERVER_ERROR"
        assert body["details"] == {}
        assert "SECRET_INTERNAL_DB_PATH" not in resp.text


def test_jwt_strict_alg_and_issuer() -> None:
    secret = "test-super-secret-jwt-key-with-at-least-32-bytes"
    verifier = SupabaseJWTVerifier(
        supabase_url="https://proj.supabase.co",
        jwt_secret=secret,
    )
    exp = int((datetime.now(timezone.utc) + timedelta(minutes=10)).timestamp())

    # Rejects HS384 even if signed with the same secret
    hs384_tok = jwt.encode(
        {"sub": "u1", "aud": "authenticated", "iss": "https://proj.supabase.co/auth/v1", "exp": exp},
        secret,
        algorithm="HS384",
    )
    with pytest.raises(UnauthorizedError):
        verifier.verify(hs384_tok)

    # Rejects mismatched issuer
    bad_iss = jwt.encode(
        {"sub": "u1", "aud": "authenticated", "iss": "https://evil.example/auth/v1", "exp": exp},
        secret,
        algorithm="HS256",
    )
    with pytest.raises(UnauthorizedError):
        verifier.verify(bad_iss)

    # Accepts valid HS256 with matching issuer
    ok_tok = jwt.encode(
        {"sub": "u1", "aud": "authenticated", "iss": "https://proj.supabase.co/auth/v1", "exp": exp},
        secret,
        algorithm="HS256",
    )
    user = verifier.verify(ok_tok)
    assert user.user_id == "u1"


def test_fail_stale_jobs_on_startup(tmp_path: Path) -> None:
    db = SQLiteDatabase(tmp_path / "stale.db")
    db.initialize()
    repo = WebResearchRepository(db, "user-1")
    job = repo.create_job("stuck.pdf")
    updated_count = fail_stale_jobs(db)
    assert updated_count == 1
    assert repo.get_job(job.id).status.value == "failed"
    db.close()
