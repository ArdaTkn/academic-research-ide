from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.core.config import WebSettings
from app.db.vector_store import LocalHashEmbedder
from app.main import create_app
from tests.conftest import StubLLMExtractor, make_text_pdf_bytes, wait_for_job_sync


def test_desktop_only_endpoints_and_local_paths_blocked(web_client: TestClient) -> None:
    headers = {"X-Dev-User-Id": "sec-user", "X-LLM-Api-Key": "sk-test", "X-LLM-Provider": "openai"}

    # Desktop-only endpoints do not exist (404)
    for path in (
        "/api/v1/system/ollama-status",
        "/api/v1/system/watch-status",
        "/api/v1/system/backup",
        "/api/v1/system/backup/summary",
        "/api/v1/system/update-check",
    ):
        assert web_client.get(path, headers=headers).status_code == 404

    assert web_client.post("/api/v1/papers/scan-watch-folder", headers=headers, json={}).status_code in (404, 405)
    assert web_client.post("/api/v1/system/ollama-pull", headers=headers, json={"model": "qwen2.5"}).status_code == 404

    # Local file_paths ingestion rejected
    ingest_json = web_client.post(
        "/api/v1/papers/ingest",
        headers=headers,
        json={"file_paths": ["/etc/passwd"]},
    )
    assert ingest_json.status_code == 400
    assert ingest_json.json()["error_code"] == "WEB_LOCAL_PATHS_DISABLED"

    # Style extract with local file_paths rejected
    style_paths = web_client.post(
        "/api/v1/style-profiles/extract",
        headers=headers,
        json={"name": "Bad Style", "file_paths": ["/etc/passwd"], "raw_texts": []},
    )
    assert style_paths.status_code == 400
    assert style_paths.json()["error_code"] == "WEB_LOCAL_PATHS_DISABLED"


def test_byok_provider_allowlist_and_zero_storage(web_client: TestClient) -> None:
    headers = {"X-Dev-User-Id": "byok-user"}

    # Ollama / custom base_url rejected
    bad_prov = web_client.get(
        "/api/v1/config",
        headers={**headers, "X-LLM-Provider": "ollama"},
    )
    # GET /config reads user prefs; BYOK provider validation triggers on BYOK-dependent endpoints
    assert bad_prov.status_code == 200

    bad_test = web_client.post(
        "/api/v1/config/test",
        headers=headers,
        json={"llm_provider": "ollama", "llm_api_key": "x"},
    )
    assert bad_test.status_code == 400
    assert bad_test.json()["error_code"] == "BYOK_PROVIDER_NOT_ALLOWED"

    bad_patch = web_client.patch(
        "/api/v1/config",
        headers=headers,
        json={"llm_provider": "lm_studio"},
    )
    assert bad_patch.status_code == 400
    assert bad_patch.json()["error_code"] == "BYOK_PROVIDER_NOT_ALLOWED"

    # API key is NEVER persisted or returned by /config
    patch_ok = web_client.patch(
        "/api/v1/config",
        headers={**headers, "X-LLM-Api-Key": "sk-secret-never-store"},
        json={"llm_provider": "gemini", "llm_model": "gemini-2.5-flash", "onboarding_completed": True},
    )
    assert patch_ok.status_code == 200
    cfg = patch_ok.json()
    assert "llm_api_key" not in cfg
    assert "has_api_key" not in cfg
    assert cfg["llm_base_url"] == "https://generativelanguage.googleapis.com/v1beta/openai"

    # AI mode upload without API key fails with BYOK_API_KEY_REQUIRED
    pdf_bytes = make_text_pdf_bytes(["Page 1: enough sample text to pass character threshold."])
    missing_key = web_client.post(
        "/api/v1/papers/ingest",
        headers={**headers, "X-AI-Mode": "ai", "X-LLM-Provider": "gemini"},
        files={"files": ("test.pdf", pdf_bytes, "application/pdf")},
    )
    assert missing_key.status_code == 400
    assert missing_key.json()["error_code"] == "BYOK_API_KEY_REQUIRED"

    # Library-Only mode upload succeeds WITHOUT an API key
    lib_only = web_client.post(
        "/api/v1/papers/ingest",
        headers={**headers, "X-AI-Mode": "library_only"},
        files={"files": ("library_only.pdf", pdf_bytes, "application/pdf")},
    )
    assert lib_only.status_code == 202
    job = wait_for_job_sync(web_client, lib_only.json()[0]["id"], headers=headers)
    assert job["status"] == "completed"


def test_pdf_size_and_paper_count_quotas(tmp_path: Path) -> None:
    settings = WebSettings(
        app_env="development",
        auth_mode="dev",
        sqlite_path=tmp_path / "quota.db",
        local_storage_dir=tmp_path / "pdfs",
        max_pdf_upload_mb=1,
        max_papers_per_user=1,
        max_user_storage_mb=5,
    )
    app = create_app(
        settings=settings,
        llm_extractor=StubLLMExtractor(),
        embedder=LocalHashEmbedder(dim=384),
    )
    headers = {"X-Dev-User-Id": "quota-user", "X-AI-Mode": "library_only"}
    with TestClient(app) as client:
        # 1) Oversized upload (> 1 MB) -> 413
        oversized = b"%PDF-1.4\n" + (b"0" * (1024 * 1024 + 50))
        res_big = client.post(
            "/api/v1/papers/ingest",
            headers=headers,
            files={"files": ("big.pdf", oversized, "application/pdf")},
        )
        assert res_big.status_code == 413
        assert res_big.json()["error_code"] == "PDF_TOO_LARGE"

        # 2) First valid upload succeeds
        pdf1 = make_text_pdf_bytes(["Paper one content with more than fifty non whitespace characters here."])
        res1 = client.post(
            "/api/v1/papers/ingest",
            headers=headers,
            files={"files": ("p1.pdf", pdf1, "application/pdf")},
        )
        assert res1.status_code == 202
        wait_for_job_sync(client, res1.json()[0]["id"], headers=headers)

        # Usage reflects 1 paper
        usage = client.get("/api/v1/system/usage", headers=headers).json()
        assert usage["paper_count"] == 1
        assert usage["max_papers"] == 1
        assert usage["storage_used_bytes"] > 0

        # 3) Second upload hits max_papers_per_user = 1 -> 403 QUOTA_PAPERS_EXCEEDED
        pdf2 = make_text_pdf_bytes(["Paper two content with more than fifty non whitespace characters here."])
        res2 = client.post(
            "/api/v1/papers/ingest",
            headers=headers,
            files={"files": ("p2.pdf", pdf2, "application/pdf")},
        )
        assert res2.status_code == 403
        assert res2.json()["error_code"] == "QUOTA_PAPERS_EXCEEDED"
