from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

import jwt
from fastapi.testclient import TestClient

from app.core.config import WebSettings
from app.db.database import translate_qmark_to_percent
from app.db.vector_store import LocalHashEmbedder
from app.main import create_app
from tests.conftest import StubLLMExtractor, make_text_pdf_bytes, wait_for_job_sync


def test_qmark_to_percent_translator_preserves_quoted_literals() -> None:
    sql = "SELECT * FROM papers WHERE title LIKE '?' AND user_id = ? AND note = '100% done'"
    converted = translate_qmark_to_percent(sql)
    assert converted == "SELECT * FROM papers WHERE title LIKE '?' AND user_id = %s AND note = '100% done'"
    # Check ? outside quotes is translated while ? inside single quotes stays intact
    assert "'?'" in converted
    assert "user_id = %s" in converted


def test_supabase_jwt_auth_enforcement(tmp_path: Path) -> None:
    secret = "test-super-secret-jwt-key-with-at-least-32-bytes"
    settings = WebSettings(
        app_env="production",
        auth_mode="supabase",
        sqlite_path=tmp_path / "auth.db",
        local_storage_dir=tmp_path / "pdfs",
        supabase_jwt_secret=secret,
    )
    app = create_app(settings=settings, embedder=LocalHashEmbedder(dim=384))
    with TestClient(app) as client:
        # Public endpoints remain accessible
        assert client.get("/api/v1/health").status_code == 200
        cap = client.get("/api/v1/system/capabilities")
        assert cap.status_code == 200
        assert cap.json()["runtime_mode"] == "web"
        assert cap.json()["supports_local_ai"] is False

        # Protected endpoint without token fails closed with 401
        assert client.get("/api/v1/papers").status_code == 401
        assert client.get("/api/v1/config").status_code == 401

        # Invalid token -> 401
        assert (
            client.get(
                "/api/v1/papers",
                headers={"Authorization": "Bearer invalid.jwt.token"},
            ).status_code
            == 401
        )

        # Expired token -> 401
        expired = jwt.encode(
            {
                "sub": "user-123",
                "aud": "authenticated",
                "exp": int((datetime.now(timezone.utc) - timedelta(minutes=5)).timestamp()),
            },
            secret,
            algorithm="HS256",
        )
        assert (
            client.get("/api/v1/papers", headers={"Authorization": f"Bearer {expired}"}).status_code
            == 401
        )

        # Valid HS256 token -> 200
        valid = jwt.encode(
            {
                "sub": "user-123",
                "email": "researcher@uni.edu",
                "aud": "authenticated",
                "exp": int((datetime.now(timezone.utc) + timedelta(minutes=30)).timestamp()),
            },
            secret,
            algorithm="HS256",
        )
        res = client.get("/api/v1/papers", headers={"Authorization": f"Bearer {valid}"})
        assert res.status_code == 200
        assert res.json()["total"] == 0


def test_multi_user_isolation_across_resources(
    web_client: TestClient,
    stub_extractor: StubLLMExtractor,
) -> None:
    user_a = {"X-Dev-User-Id": "user-a", "X-LLM-Api-Key": "sk-test-a", "X-LLM-Provider": "openai"}
    user_b = {"X-Dev-User-Id": "user-b", "X-LLM-Api-Key": "sk-test-b", "X-LLM-Provider": "gemini"}

    pdf_bytes = make_text_pdf_bytes(
        [
            "Page 1: Transformational Leadership and Employee Engagement study introduction.",
            "Page 2: Transformational Leadership significantly predicted Employee Engagement (beta = 0.45).",
        ]
    )

    # Both users can upload the exact same PDF without SHA-256 or citation_key collisions
    up_a = web_client.post(
        "/api/v1/papers/ingest",
        headers=user_a,
        files={"files": ("same_paper.pdf", pdf_bytes, "application/pdf")},
    )
    assert up_a.status_code == 202
    job_a_id = up_a.json()[0]["id"]
    job_a = wait_for_job_sync(web_client, job_a_id, headers=user_a)
    assert job_a["status"] == "completed"
    paper_a_id = job_a["paper_id"]

    up_b = web_client.post(
        "/api/v1/papers/ingest",
        headers=user_b,
        files={"files": ("same_paper.pdf", pdf_bytes, "application/pdf")},
    )
    assert up_b.status_code == 202
    job_b_id = up_b.json()[0]["id"]
    job_b = wait_for_job_sync(web_client, job_b_id, headers=user_b)
    assert job_b["status"] == "completed"
    paper_b_id = job_b["paper_id"]
    assert paper_a_id != paper_b_id

    # User A creates project, draft, note, external reference
    proj_a = web_client.post("/api/v1/projects", headers=user_a, json={"name": "A Project"}).json()
    draft_a = web_client.post("/api/v1/drafts", headers=user_a, json={"title": "A Draft"}).json()
    note_a = web_client.post(
        f"/api/v1/papers/{paper_a_id}/notes",
        headers=user_a,
        json={"page_number": 1, "note_text": "Private note A"},
    ).json()

    # User B cannot see A's project, draft, or access A's paper/job/note
    assert web_client.get("/api/v1/projects", headers=user_b).json() == []
    assert web_client.get("/api/v1/drafts", headers=user_b).json() == []
    assert web_client.get(f"/api/v1/papers/{paper_a_id}", headers=user_b).status_code == 404
    assert web_client.get(f"/api/v1/papers/{paper_a_id}/file", headers=user_b).status_code == 404
    assert web_client.get(f"/api/v1/papers/{paper_a_id}/notes", headers=user_b).status_code == 404
    assert web_client.patch(
        f"/api/v1/notes/{note_a['id']}", headers=user_b, json={"note_text": "hack"}
    ).status_code == 404
    assert web_client.get(f"/api/v1/jobs/{job_a_id}", headers=user_b).status_code == 404
    assert web_client.get(f"/api/v1/jobs/{job_a_id}/stream", headers=user_b).status_code == 404
    assert web_client.get(f"/api/v1/drafts/{draft_a['id']}", headers=user_b).status_code == 404
    assert web_client.delete(f"/api/v1/projects/{proj_a['id']}", headers=user_b).status_code == 404
    assert web_client.delete(f"/api/v1/papers/{paper_a_id}", headers=user_b).status_code == 404

    # User A's paper is still intact
    assert web_client.get(f"/api/v1/papers/{paper_a_id}", headers=user_a).status_code == 200
