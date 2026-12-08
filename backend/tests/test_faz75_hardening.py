from __future__ import annotations

import asyncio
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.db.sqlite import ResearchRepository, SQLiteDatabase
from app.db.vector_store import LocalHashEmbedder, OpenAICompatibleEmbedder, VectorStore
from app.main import create_app
from app.models.schemas import JobStatus, PaperExtractionPayload
from app.pipeline.pdf_extractor import ExtractedDocument
from app.pipeline.worker import IngestionManager
from tests.conftest import build_sample_payload, make_text_pdf


def test_persisted_config_applied_on_startup_and_local_hash_patch(tmp_path: Path) -> None:
    data_dir = tmp_path / "app_data"
    seed_settings = Settings(data_dir=data_dir)
    seed_settings.save_persisted_overrides(
        {
            "llm_provider": "lm_studio",
            "llm_base_url": "http://127.0.0.1:1234/v1",
            "llm_model": "qwen2.5-coder:7b",
            "llm_api_key": "secret-key-123",
            "embedding_provider": "openai_compatible",
            "embedding_model": "nomic-embed-text",
            "embedding_dim": 384,
        }
    )

    boot_settings = Settings(data_dir=data_dir)
    app = create_app(settings=boot_settings)
    with TestClient(app) as client:
        assert app.state.ingestion_manager.llm_extractor.model == "qwen2.5-coder:7b"
        assert app.state.ingestion_manager.llm_extractor.base_url == "http://127.0.0.1:1234/v1"
        assert isinstance(app.state.embedder, OpenAICompatibleEmbedder)
        assert app.state.embedder.model == "nomic-embed-text"

        # Switching to local_hash via PATCH /config must update runtime embedder
        res = client.patch("/api/v1/config", json={"embedding_provider": "local_hash"})
        assert res.status_code == 200
        assert res.json()["embedding_provider"] == "local_hash"
        assert isinstance(app.state.embedder, LocalHashEmbedder)
        assert isinstance(app.state.ingestion_manager.embedder, LocalHashEmbedder)
        assert isinstance(app.state.style_service.embedder, LocalHashEmbedder)
        assert isinstance(app.state.critic_service.embedder, LocalHashEmbedder)


def test_config_test_endpoint_reachable_and_unreachable(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    settings = Settings(data_dir=tmp_path / "data")
    app = create_app(settings=settings)

    class _MockClientOk:
        def __init__(self, *args, **kwargs) -> None:
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb) -> None:
            return None

        async def get(self, url: str, headers=None):
            req = httpx.Request("GET", url)
            if url.endswith("/models"):
                return httpx.Response(200, json={"data": [{"id": "qwen2.5:14b"}]}, request=req)
            if url.endswith("/api/tags"):
                return httpx.Response(
                    200,
                    json={"models": [{"name": "qwen2.5:14b"}, {"name": "llama3.1:8b"}]},
                    request=req,
                )
            return httpx.Response(404, request=req)

    monkeypatch.setattr("app.api.system.httpx.AsyncClient", _MockClientOk)
    with TestClient(app) as client:
        ok_res = client.post(
            "/api/v1/config/test",
            json={
                "llm_provider": "ollama",
                "llm_base_url": "http://127.0.0.1:11434/v1",
                "llm_model": "qwen2.5:14b",
            },
        )
        assert ok_res.status_code == 200
        body = ok_res.json()
        assert body["ok"] is True
        assert body["model_found"] is True
        assert "qwen2.5:14b" in body["available_models"]

    class _MockClientFail:
        def __init__(self, *args, **kwargs) -> None:
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb) -> None:
            return None

        async def get(self, url: str, headers=None):
            raise httpx.ConnectError("Connection refused", request=httpx.Request("GET", url))

    monkeypatch.setattr("app.api.system.httpx.AsyncClient", _MockClientFail)
    with TestClient(app) as client:
        fail_res = client.post(
            "/api/v1/config/test",
            json={
                "llm_provider": "ollama",
                "llm_base_url": "http://127.0.0.1:11434/v1",
                "llm_model": "qwen2.5:14b",
            },
        )
        assert fail_res.status_code == 200
        fail_body = fail_res.json()
        assert fail_body["ok"] is False
        assert fail_body["available_models"] == []
        assert fail_body["model_found"] is None


async def test_ingestion_manager_semaphore_limits_concurrency(tmp_path: Path) -> None:
    settings = Settings(data_dir=tmp_path / "sem_data")
    settings.ensure_data_dirs()
    db = SQLiteDatabase(settings.sqlite_path)
    db.initialize()
    repo = ResearchRepository(db)
    vs = VectorStore(settings.lancedb_dir, embedding_dim=384)
    vs.initialize()
    embedder = LocalHashEmbedder(dim=384)

    active = 0
    max_active = 0

    class _ConcurrencyTrackingExtractor:
        def __init__(self, suffix: str) -> None:
            self.suffix = suffix

        async def extract(self, doc: ExtractedDocument) -> PaperExtractionPayload:
            nonlocal active, max_active
            active += 1
            max_active = max(max_active, active)
            try:
                await asyncio.sleep(0.05)
                return build_sample_payload(title=f"Study {doc.file_path.stem}")
            finally:
                active -= 1

    manager = IngestionManager(
        repo=repo,
        vector_store=vs,
        llm_extractor=_ConcurrencyTrackingExtractor("s"),
        embedder=embedder,
        pdfs_dir=settings.pdfs_dir,
        max_concurrency=1,
    )

    body = (
        "This empirical study tests organizational variables with validated scales "
        "and structural equation modeling across a large multi-wave sample."
    )
    pdf1 = make_text_pdf(tmp_path / "p1.pdf", [f"Paper One\n\n{body}", f"Results.\n{body}"])
    pdf2 = make_text_pdf(tmp_path / "p2.pdf", [f"Paper Two\n\n{body}", f"Results.\n{body}"])
    pdf3 = make_text_pdf(tmp_path / "p3.pdf", [f"Paper Three\n\n{body}", f"Results.\n{body}"])

    jobs = [
        manager.enqueue_path(pdf1),
        manager.enqueue_path(pdf2),
        manager.enqueue_path(pdf3),
    ]
    await asyncio.gather(*list(manager._tasks))

    assert max_active == 1
    for job in jobs:
        done = repo.get_job(job.id)
        assert done.status == JobStatus.COMPLETED
