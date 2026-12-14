from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.errors import AppError
from app.db.vector_store import LocalHashEmbedder
from app.main import create_app
from tests.conftest import StubLLMExtractor, make_text_pdf, wait_for_job_sync

_FILLER = (
    "\nThis study examines organisational behaviour in knowledge-intensive teams."
    "\nSurvey and interview data were collected from multiple departments."
    "\nResults are discussed with respect to prior theory and practice."
    "\nLimitations and directions for future research are also reported."
)


class _ExplodingLLMExtractor:
    async def extract_paper_knowledge(self, *_args, **_kwargs):
        raise AssertionError("LLM extractor must NOT be invoked when ai_mode == 'library_only'")


class _FailingEmbedder:
    def __init__(self, dim: int = 384) -> None:
        self.dim = dim

    def embed_texts(self, texts: list[str]) -> list[list[float]]:
        raise AppError(
            status_code=503,
            error_code="EMBEDDING_UNAVAILABLE",
            message="Simulated unreachable embedding endpoint",
        )


def test_default_settings_use_local_hash_and_onboarding_flag(tmp_path: Path) -> None:
    fresh = Settings(data_dir=tmp_path)
    assert fresh.embedding_provider == "local_hash"
    assert fresh.ai_mode == "ai"
    assert fresh.onboarding_completed is False
    assert fresh.app_version == "1.2.0"


def test_library_only_mode_ingests_without_llm_and_sets_partial_citation_key(
    temp_settings: Settings,
    local_embedder: LocalHashEmbedder,
    tmp_path: Path,
) -> None:
    app = create_app(
        settings=temp_settings,
        llm_extractor=_ExplodingLLMExtractor(),
        embedder=local_embedder,
    )
    with TestClient(app) as client:
        patch_resp = client.patch(
            "/api/v1/config",
            json={"ai_mode": "library_only", "onboarding_completed": True},
        )
        assert patch_resp.status_code == 200
        assert patch_resp.json()["ai_mode"] == "library_only"
        assert patch_resp.json()["onboarding_completed"] is True

        pdf_path = make_text_pdf(
            tmp_path / "library_sample.pdf",
            [
                "Psychological Safety in Engineering Teams\nAda Lovelace, Alan Turing" + _FILLER,
                "Qualitative interviews across twelve labs revealed higher learning speed." + _FILLER,
            ],
        )
        with pdf_path.open("rb") as fh:
            ingest_resp = client.post(
                "/api/v1/papers/ingest",
                files={"files": ("library_sample.pdf", fh, "application/pdf")},
            )
        assert ingest_resp.status_code == 202
        job = wait_for_job_sync(client, ingest_resp.json()[0]["id"])
        assert job["status"] == "completed"
        paper_id = job["paper_id"]
        assert paper_id

        paper_resp = client.get(f"/api/v1/papers/{paper_id}")
        assert paper_resp.status_code == 200
        paper_data = paper_resp.json()["paper"]
        assert paper_data["ingestion_status"] == "partial"
        assert paper_data["citation_key"]

        search_resp = client.get(f"/api/v1/papers/{paper_id}/search", params={"q": "learning speed"})
        assert search_resp.status_code == 200
        assert search_resp.json()["total_matches"] >= 1


def test_embedder_error_falls_back_to_local_hash_without_failing_job(
    temp_settings: Settings,
    tmp_path: Path,
) -> None:
    extractor = StubLLMExtractor()
    app = create_app(
        settings=temp_settings,
        llm_extractor=extractor,
        embedder=_FailingEmbedder(dim=temp_settings.embedding_dim),
    )
    with TestClient(app) as client:
        pdf_path = make_text_pdf(
            tmp_path / "fallback_embed.pdf",
            ["Autonomy fosters engagement across hybrid teams." + _FILLER, "Discussion of findings." + _FILLER],
        )
        with pdf_path.open("rb") as fh:
            ingest_resp = client.post(
                "/api/v1/papers/ingest",
                files={"files": ("fallback_embed.pdf", fh, "application/pdf")},
            )
        assert ingest_resp.status_code == 202
        job = wait_for_job_sync(client, ingest_resp.json()[0]["id"])
        assert job["status"] == "completed"
        paper_resp = client.get(f"/api/v1/papers/{job['paper_id']}")
        assert paper_resp.status_code == 200
        assert paper_resp.json()["paper"]["ingestion_status"] == "completed"


def test_seed_demo_workspace_idempotent_and_grounded(
    temp_settings: Settings,
    local_embedder: LocalHashEmbedder,
) -> None:
    app = create_app(
        settings=temp_settings,
        llm_extractor=_ExplodingLLMExtractor(),
        embedder=local_embedder,
    )
    with TestClient(app) as client:
        first = client.post("/api/v1/system/seed-demo")
        assert first.status_code == 200
        first_body = first.json()
        assert first_body["already_existed"] is False
        assert first_body["papers_created"] == 3
        assert first_body["draft_id"]

        graph_resp = client.get("/api/v1/graph", params={"project_id": first_body["project_id"]})
        assert graph_resp.status_code == 200
        graph_data = graph_resp.json()
        assert len(graph_data["nodes"]) >= 3
        assert len(graph_data["contradictions"]) >= 1
        assert len(graph_data["gaps"]) >= 1

        second = client.post("/api/v1/system/seed-demo")
        assert second.status_code == 200
        second_body = second.json()
        assert second_body["already_existed"] is True
        assert second_body["project_id"] == first_body["project_id"]
        assert second_body["draft_id"] == first_body["draft_id"]


def test_ollama_status_unreachable_returns_graceful_false(
    temp_settings: Settings,
    local_embedder: LocalHashEmbedder,
) -> None:
    app = create_app(
        settings=temp_settings,
        llm_extractor=_ExplodingLLMExtractor(),
        embedder=local_embedder,
    )
    with TestClient(app) as client:
        resp = client.get(
            "/api/v1/system/ollama-status",
            params={"base_url": "http://127.0.0.1:1/v1"},
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["running"] is False
        assert len(data["recommended_models"]) >= 3
