from __future__ import annotations

from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from app.core.config import WebSettings
from app.db.database import SQLiteDatabase
from app.db.storage import LocalPdfStorage
from app.main import create_app
from app.services.autopilot_service import is_safe_academic_pdf_url


class FakeLLMClient:
    model_name = "fake-gpt"

    def complete(self, system_prompt: str, user_prompt: str, *, json_mode: bool = False, temperature: float = 0.2) -> str:
        # Deliberately include one real citation key and one fabricated key to verify stripping
        if "IMRaD" in system_prompt:
            return (
                "# Grounded AI Draft\n\n"
                "## Abstract\nGrounded summary [@lovelace2024autonomy] and hallucinated [@fake2099ghost].\n\n"
                "## 1. Introduction\nRemote work autonomy matters [@lovelace2024autonomy].\n\n"
                "## 2. Literature Review\nPrior work confirms this pattern [@lovelace2024autonomy].\n\n"
                "## 3. Methods\nSurvey design.\n\n"
                "## 4. Results\n[AUTHOR: INSERT YOUR EMPIRICAL DATA HERE]\n\n"
                "## 5. Discussion\nImplications follow.\n\n"
                "## 6. Limitations & Ethics\nIRB approval ID pending.\n\n"
                "## References\n- [@lovelace2024autonomy]\n"
            )
        return "{}"


def _make_mock_autopilot_http() -> httpx.Client:
    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)

        if request.method == "GET" and "api.openalex.org/works" in url:
            return httpx.Response(
                200,
                json={
                    "results": [
                        {
                            "id": "https://openalex.org/W1",
                            "title": "Remote Work Autonomy and Engagement",
                            "doi": "https://doi.org/10.1000/rw-1",
                            "publication_year": 2024,
                            "cited_by_count": 65,
                            "abstract_inverted_index": {"Remote": [0], "work": [1], "autonomy": [2], "improves": [3], "engagement": [4]},
                            "authorships": [{"author": {"display_name": "Ada Lovelace"}}],
                            "open_access": {"is_oa": True, "oa_url": "https://arxiv.org/pdf/2401.12345.pdf"},
                            "best_oa_location": {"pdf_url": "https://arxiv.org/pdf/2401.12345.pdf"},
                            "primary_location": {
                                "source": {
                                    "id": "https://openalex.org/S1",
                                    "display_name": "Open Remote Work Journal",
                                    "type": "journal",
                                    "is_oa": True,
                                }
                            },
                        }
                    ]
                },
            )

        if request.method == "GET" and "export.arxiv.org/api/query" in url:
            xml = (
                '<?xml version="1.0" encoding="UTF-8"?>'
                '<feed xmlns="http://www.w3.org/2005/Atom">'
                "<entry>"
                "<id>http://arxiv.org/abs/2401.12345v1</id>"
                "<title>Remote Work Autonomy and Engagement</title>"
                "<summary>Study of remote work autonomy.</summary>"
                "<published>2024-02-01T00:00:00Z</published>"
                "<author><name>Ada Lovelace</name></author>"
                "</entry></feed>"
            )
            return httpx.Response(200, text=xml, headers={"content-type": "application/atom+xml"})

        if request.method == "GET" and "api.semanticscholar.org/graph/v1/paper/search" in url:
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "title": "Hybrid Teams and Burnout Prevention",
                            "authors": [{"name": "Grace Hopper"}],
                            "year": 2023,
                            "venue": "Journal of Tech Psych",
                            "abstract": "Autonomy lowers burnout in hybrid teams.",
                            "citationCount": 24,
                            "isOpenAccess": False,
                            "externalIds": {"DOI": "10.1000/ht-2"},
                            "url": "https://www.semanticscholar.org/paper/ht2",
                        }
                    ]
                },
            )

        if request.method == "GET" and "ebi.ac.uk/europepmc" in url:
            return httpx.Response(
                200,
                json={"resultList": {"result": []}},
            )

        if request.method == "GET" and "arxiv.org/pdf/2401.12345.pdf" in url:
            return httpx.Response(200, content=b"%PDF-1.4 mock academic pdf bytes")

        if request.method == "GET" and "api.openalex.org/sources" in url:
            return httpx.Response(
                200,
                json={
                    "results": [
                        {
                            "id": "https://openalex.org/S10",
                            "display_name": "Diamond Psychology Review",
                            "issn_l": "1234-5678",
                            "host_organization_name": "Open University Press",
                            "is_oa": True,
                            "apc_usd": 0,
                            "works_count": 450,
                            "homepage_url": "https://example.org/diamond",
                            "summary_stats": {"2yr_mean_citedness": 3.4},
                        }
                    ]
                },
            )

        return httpx.Response(404, json={"error": f"unmocked {request.method} {url}"})

    return httpx.Client(transport=httpx.MockTransport(handler))


def test_ssrf_academic_pdf_url_guard() -> None:
    assert is_safe_academic_pdf_url("https://arxiv.org/pdf/2401.12345.pdf") is True
    assert is_safe_academic_pdf_url("https://europepmc.org/backend/ptpmcrender.fcgi?accid=PMC1&blobtype=pdf") is True
    assert is_safe_academic_pdf_url("http://arxiv.org/pdf/2401.12345.pdf") is False
    assert is_safe_academic_pdf_url("https://127.0.0.1/secret.pdf") is False
    assert is_safe_academic_pdf_url("https://169.254.169.254/latest/meta-data/") is False
    assert is_safe_academic_pdf_url("https://localhost/secret.pdf") is False
    assert is_safe_academic_pdf_url("https://evil.example.com/payload.pdf") is False


def test_autopilot_phases_1_to_4_end_to_end(tmp_path: Path) -> None:
    db = SQLiteDatabase(tmp_path / "ap_test.db")
    storage = LocalPdfStorage(tmp_path / "pdfs")
    mock_http = _make_mock_autopilot_http()
    settings = WebSettings(
        app_env="development",
        auth_mode="dev",
        sqlite_path=tmp_path / "ap_test.db",
        local_storage_dir=tmp_path / "pdfs",
    )
    app = create_app(
        settings=settings,
        db=db,
        storage=storage,
        chat_client=FakeLLMClient(),
        autopilot_http_client=mock_http,
    )

    with TestClient(app) as client:
        # Phase 1: Harvest
        harvest = client.post(
            "/api/v1/autopilot/harvest",
            json={"topic": "remote work autonomy engagement", "max_results_per_source": 5},
        )
        assert harvest.status_code == 200, harvest.text
        hdata = harvest.json()
        # OpenAlex + arXiv share exact title -> deduplicated from 3 to 2
        assert hdata["total_found"] == 3
        assert hdata["deduplicated_count"] == 2
        cands = hdata["candidates"]
        assert cands[0]["prisma_decision"] == "included"
        assert cands[0]["oa_pdf_url"] == "https://arxiv.org/pdf/2401.12345.pdf"

        # Phase 1: Import (creates project, saves refs, blocks evil URL, downloads valid OA PDF)
        cands[0]["citation_key"] = "lovelace2024autonomy"
        imp = client.post(
            "/api/v1/autopilot/import",
            json={
                "candidates": cands,
                "new_project_name": "Autopilot Remote Study",
                "download_oa_pdfs": True,
                "max_pdf_downloads": 2,
            },
        )
        assert imp.status_code == 200, imp.text
        idata = imp.json()
        assert idata["project_id"] is not None
        assert idata["references_saved"] == 2
        assert idata["pdfs_enqueued"] == 1
        project_id = idata["project_id"]

        # Phase 2: Synthesize
        synth = client.post(
            "/api/v1/autopilot/synthesize",
            json={"project_id": project_id, "topic": "remote work autonomy", "use_llm": False},
        )
        assert synth.status_code == 200, synth.text
        sdata = synth.json()
        assert sdata["reference_count"] == 2
        assert len(sdata["hypotheses"]) >= 1

        # Phase 3: Grounded IMRaD Draft (strips hallucinated [@fake2099ghost])
        draft_res = client.post(
            "/api/v1/autopilot/generate-draft",
            json={
                "title": "Autonomy in Remote Teams",
                "project_id": project_id,
                "research_question": "How does autonomy predict engagement?",
                "save_as_draft": True,
                "use_llm": True,
            },
        )
        assert draft_res.status_code == 200, draft_res.text
        ddata = draft_res.json()
        assert ddata["draft_id"] is not None
        assert "lovelace2024autonomy" in ddata["verified_citations"]
        assert "fake2099ghost" in ddata["stripped_hallucinated_citations"]
        assert "[@fake2099ghost]" not in ddata["content_markdown"]
        assert "[CITATION_REMOVED:fake2099ghost]" in ddata["content_markdown"]

        # Phase 4: Match Journals
        jm = client.post(
            "/api/v1/autopilot/match-journals",
            json={"topic": "remote work psychology", "prefer_open_access": True, "limit": 5},
        )
        assert jm.status_code == 200, jm.text
        jdata = jm.json()
        assert len(jdata["journals"]) >= 1
        assert jdata["journals"][0]["is_diamond_oa"] is True
        assert jdata["journals"][0]["apc_usd"] == 0

        # Phase 4: Simulated Reviewer #2 Pre-Submission Audit
        rev = client.post(
            "/api/v1/autopilot/pre-review",
            json={
                "draft_id": ddata["draft_id"],
                "target_journal": "Diamond Psychology Review",
                "authors": ["Ada Lovelace"],
                "use_llm": False,
            },
        )
        assert rev.status_code == 200, rev.text
        rdata = rev.json()
        assert 10 <= rdata["readiness_score"] <= 100
        assert "Abstract" in rdata["sections_present"]
        assert "Diamond Psychology Review" in rdata["cover_letter"]
        assert len(rdata["highlights"]) >= 3
        assert len(rdata["ethics_checklist"]) >= 3
        assert any(i["category"] == "Unfilled Placeholder" for i in rdata["major_issues"])

    mock_http.close()
