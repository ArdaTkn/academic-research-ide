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
    from app.core.security import _classify_rate_limit_bucket

    for heavy_path in (
        "/api/v1/autopilot/generate-draft",
        "/api/v1/autopilot/match-journals",
        "/api/v1/publishing/deposit/zenodo",
        "/api/v1/publishing/package",
        "/api/v1/system/seed-demo",
    ):
        assert _classify_rate_limit_bucket(heavy_path) == ("heavy", 20)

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


def test_prod_disables_openapi_and_redacts_secrets(tmp_path: Path) -> None:
    from app.core.errors import AppError
    from app.core.security import redact_secrets

    secret = "test-super-secret-jwt-key-with-at-least-32-bytes"
    settings = WebSettings(
        app_env="production",
        auth_mode="supabase",
        supabase_jwt_secret=secret,
        sqlite_path=tmp_path / "openapi.db",
        local_storage_dir=tmp_path / "pdfs",
    )
    app = create_app(settings=settings, embedder=LocalHashEmbedder(dim=384))

    @app.get("/api/v1/_leak")
    def leak() -> dict[str, str]:
        raise AppError(
            status_code=503,
            error_code="SERVICE_UNAVAILABLE",
            message="Failed with Bearer eyJhbGciOi.abc.def and sk-1234567890abcdef",
            details={
                "error": "raw internal error",
                "url": "https://internal.service.local/secret",
                "base_url": "https://internal.base.local",
                "storage_key": "papers/u1/p1.pdf",
                "safe_hint": "contact admin",
            },
        )

    with TestClient(app) as client:
        for path in ("/docs", "/redoc", "/openapi.json"):
            assert client.get(path).status_code == 404

        r = client.get("/api/v1/_leak")
        assert r.status_code == 503
        body = r.json()
        assert "raw internal error" not in r.text
        assert "internal.service.local" not in r.text
        assert "internal.base.local" not in r.text
        assert "papers/u1/p1.pdf" not in r.text
        assert body["details"] == {"safe_hint": "contact admin"}

    masked = redact_secrets(
        "Authorization: Bearer abc.def.ghi sk-1234567890abcdef "
        "AIzaSyABCDEFGHIJKLMNOPQRSTUV vercel_blob_rw_secret123 "
        "postgresql://user:superpass@db.example.com:5432/postgres?token=xyz"
    )
    assert "abc.def.ghi" not in masked
    assert "sk-1234567890abcdef" not in masked
    assert "AIzaSyABCDEFGHIJKLMNOPQRSTUV" not in masked
    assert "vercel_blob_rw_secret123" not in masked
    assert "superpass" not in masked
    assert "token=xyz" not in masked


def test_latex_injection_prevention_and_export_filename(tmp_path: Path) -> None:
    from app.services.citation_service import CitationService
    from app.services.export_service import ExportService

    db = SQLiteDatabase(tmp_path / "latex.db")
    db.initialize()
    repo = WebResearchRepository(db, "u-latex")
    draft = repo.create_draft(
        title='Evil "../../title"\r\n^~',
        content_markdown=r"Claim [@bad}\write18{id}\cite{x] with caret ^ and tilde ~.",
    )
    repo.upsert_external_reference(
        citation_key="smith2024",
        entry_type="article",
        title="Line1\n\\write18{pwned}",
        authors=["Smith, Alice"],
        year=2024,
        journal="J Test",
        doi=None,
        url=None,
        source_format="manual",
        raw_entry=None,
        matched_paper_id=None,
    )
    draft_with_bib = repo.create_draft(
        title="Bib Comment Test",
        content_markdown="See [@smith2024].",
    )
    svc = ExportService(repo, CitationService(repo))
    tex, _ = svc.export_latex(draft.id)
    assert r"\write18" not in tex
    assert r"\textasciicircum{}" in tex
    assert r"\textasciitilde{}" in tex

    tex_bib, _ = svc.export_latex(draft_with_bib.id)
    for line in tex_bib.splitlines():
        if "pwned" in line:
            assert line.startswith("% ")
    db.close()

    settings = WebSettings(
        app_env="development",
        auth_mode="dev",
        sqlite_path=tmp_path / "exp.db",
        local_storage_dir=tmp_path / "pdfs",
    )
    app = create_app(settings=settings, embedder=LocalHashEmbedder(dim=384))
    headers = {"X-Dev-User-Id": "u-exp"}
    with TestClient(app) as client:
        d = client.post(
            "/api/v1/drafts",
            headers=headers,
            json={"title": '../../evil"name', "content_markdown": "hello"},
        )
        assert d.status_code == 201
        exp = client.get(f"/api/v1/drafts/{d.json()['id']}/export?format=latex", headers=headers)
        assert exp.status_code == 200
        disp = exp.headers["content-disposition"]
        assert ".." not in disp
        assert "\n" not in disp and "\r" not in disp
        assert disp.startswith('attachment; filename="')


def test_pdf_page_limit_and_schema_bounds(tmp_path: Path) -> None:
    import pymupdf
    from app.core.errors import PDFExtractionError
    from app.pipeline.pdf_extractor import MAX_PDF_PAGES, extract_pdf_bytes

    pdf = pymupdf.open()
    for _ in range(MAX_PDF_PAGES + 1):
        pdf.new_page(width=100, height=100)
    big_pdf_bytes = pdf.tobytes()
    pdf.close()

    with pytest.raises(PDFExtractionError) as exc_info:
        extract_pdf_bytes(big_pdf_bytes, "bomb.pdf")
    assert exc_info.value.error_code == "PDF_TOO_MANY_PAGES"

    settings = WebSettings(
        app_env="development",
        auth_mode="dev",
        sqlite_path=tmp_path / "bounds.db",
        local_storage_dir=tmp_path / "pdfs",
    )
    app = create_app(settings=settings, embedder=LocalHashEmbedder(dim=384))
    headers = {"X-Dev-User-Id": "u-bounds"}
    with TestClient(app) as client:
        big_draft = client.post(
            "/api/v1/drafts",
            headers=headers,
            json={"title": "Too Big", "content_markdown": "a" * 500_001},
        )
        assert big_draft.status_code == 422

        too_many_candidates = [
            {"candidate_id": f"c{i}", "title": f"Paper {i}", "source": "openalex"}
            for i in range(51)
        ]
        big_import = client.post(
            "/api/v1/autopilot/import",
            headers=headers,
            json={"candidates": too_many_candidates},
        )
        assert big_import.status_code == 422
