from __future__ import annotations

import time
from pathlib import Path

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.db.vector_store import LocalHashEmbedder
from app.main import create_app
from app.services.citation_service import extract_linked_pdf_paths
from tests.conftest import StubLLMExtractor, make_blank_pdf, make_text_pdf, wait_for_job_sync

_BODY_TEXT = (
    "\nJob autonomy and transformational leadership substantially mitigate emotional exhaustion "
    "among remote engineering teams across longitudinal waves. Empirical regression coefficients "
    "and psychometric Cronbach alpha reliability indices remained robust across subsamples."
)


def test_scanned_pdf_rejected_by_default_but_succeeds_with_allow_scanned_or_library_mode(
    temp_settings: Settings,
    local_embedder: LocalHashEmbedder,
    tmp_path: Path,
) -> None:
    app = create_app(
        settings=temp_settings,
        llm_extractor=StubLLMExtractor(),
        embedder=local_embedder,
    )
    with TestClient(app) as client:
        scan1 = make_blank_pdf(tmp_path / "scanned_default.pdf", num_pages=2)
        r_fail = client.post(
            "/api/v1/papers/ingest",
            json={"file_paths": [str(scan1)]},
        )
        assert r_fail.status_code == 202
        j_fail = wait_for_job_sync(client, r_fail.json()[0]["id"])
        assert j_fail["status"] == "failed"
        assert "PDF_NO_TEXT_SCANNED" in (j_fail["error_detail"] or "")

        # Now save scanned PDF explicitly using allow_scanned=True
        scan2 = make_blank_pdf(tmp_path / "scanned_allowed.pdf", num_pages=2)
        r_ok = client.post(
            "/api/v1/papers/ingest",
            json={"file_paths": [str(scan2)], "allow_scanned": True},
        )
        assert r_ok.status_code == 202
        j_ok = wait_for_job_sync(client, r_ok.json()[0]["id"])
        assert j_ok["status"] == "completed"
        paper_id = j_ok["paper_id"]
        assert paper_id
        detail = client.get(f"/api/v1/papers/{paper_id}").json()
        assert detail["paper"]["ingestion_status"] == "partial"
        assert detail["paper"]["citation_key"]

        # Library-only mode accepts scanned PDFs automatically too
        client.patch("/api/v1/config", json={"ai_mode": "library_only"})
        scan3 = make_blank_pdf(tmp_path / "scanned_library_mode.pdf", num_pages=2)
        r_lib = client.post(
            "/api/v1/papers/ingest",
            json={"file_paths": [str(scan3)]},
        )
        assert r_lib.status_code == 202
        j_lib = wait_for_job_sync(client, r_lib.json()[0]["id"])
        assert j_lib["status"] == "completed"


def test_zotero_bibtex_import_extracts_and_enqueues_linked_local_pdfs(
    temp_settings: Settings,
    local_embedder: LocalHashEmbedder,
    tmp_path: Path,
) -> None:
    assert extract_linked_pdf_paths(
        r"Full Text PDF:C\:\Users\Ada\paper.pdf:application/pdf;Snapshot:/tmp/snap.html:text/html"
    ) == [r"C:\Users\Ada\paper.pdf"]

    pdf_path = make_text_pdf(
        tmp_path / "zotero_autonomy_2025.pdf",
        [
            "Remote Autonomy & Burnout Prevention\nAda Lovelace, Alan Turing" + _BODY_TEXT,
            "Results & Psychometrics" + _BODY_TEXT,
        ],
    )

    bib_content = (
        "@article{lovelace2025autonomy,\n"
        "  author = {Lovelace, Ada and Turing, Alan},\n"
        "  title = {Remote Autonomy and Burnout Prevention},\n"
        "  year = {2025},\n"
        "  journal = {Journal of Distributed Work},\n"
        "  doi = {10.1000/zotero.2025.99},\n"
        f"  file = {{Full Text PDF:{pdf_path}:application/pdf}}\n"
        "}\n"
    )

    app = create_app(
        settings=temp_settings,
        llm_extractor=StubLLMExtractor(),
        embedder=local_embedder,
    )
    with TestClient(app) as client:
        client.patch("/api/v1/config", json={"ai_mode": "library_only"})
        resp = client.post(
            "/api/v1/citations/import",
            json={
                "content": bib_content,
                "format": "bibtex",
                "ingest_linked_pdfs": True,
            },
        )
        assert resp.status_code == 201
        data = resp.json()
        assert data["imported"] == 1
        assert data["linked_pdf_paths_found"] == 1
        assert data["linked_pdfs_enqueued"] == 1

        # Wait briefly for the background ingestion task to finish
        found_total = 0
        for _ in range(40):
            papers_resp = client.get("/api/v1/papers")
            assert papers_resp.status_code == 200
            found_total = papers_resp.json()["total"]
            if found_total >= 1:
                break
            time.sleep(0.05)
        assert found_total == 1
