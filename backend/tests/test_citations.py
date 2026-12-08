from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import create_app
from app.core.config import Settings
from app.db.vector_store import LocalHashEmbedder
from app.pipeline.citation_utils import (
    base_citation_key,
    disambiguate_citation_key,
    extract_citation_keys,
    format_apa_reference,
    inline_label,
)
from app.services.citation_service import parse_bibtex, parse_ris

from tests.conftest import StubLLMExtractor, build_sample_payload, make_text_pdf, wait_for_job_sync


_LONG_PAGE = (
    "This study investigates the relationships between key organizational variables "
    "using a cross-sectional survey design with validated psychometric instruments. "
    "Participants completed measures of the focal constructs, and hypotheses were tested "
    "with structural equation modeling. All procedures followed institutional ethics guidelines."
)


def _build_client(
    temp_settings: Settings,
    local_embedder: LocalHashEmbedder,
    stub_llm: StubLLMExtractor,
) -> TestClient:
    app = create_app(settings=temp_settings, llm_extractor=stub_llm, embedder=local_embedder)
    return TestClient(app)


def _ingest_paper(client: TestClient, tmp_path, name: str, title: str, year: int = 2024) -> str:
    pdf = make_text_pdf(tmp_path / name, [f"{title}\n\n{_LONG_PAGE}", f"Results. {_LONG_PAGE}"])
    res = client.post("/api/v1/papers/ingest", json={"file_paths": [str(pdf)]})
    assert res.status_code == 202
    job = res.json()[0]
    final = wait_for_job_sync(client, job["id"])
    assert final["status"] == "completed"
    return final["paper_id"]


# --- Pure citation utilities ---


def test_citation_key_generation_and_disambiguation() -> None:
    assert base_citation_key(["Ada Lovelace"], 2024, "Any Title") == "lovelace2024"
    assert base_citation_key(["Lovelace, Ada"], None, "Any Title") == "lovelacend"
    assert base_citation_key([], 2020, "The Transformation of Work") == "transformation2020"
    assert base_citation_key(["Çağlar Öztürk"], 2021, "Türkçe Başlık") == "ozturk2021"
    taken = {"lovelace2024", "lovelace2024a"}
    assert disambiguate_citation_key("lovelace2024", taken) == "lovelace2024b"


def test_extract_citation_keys_variants() -> None:
    md = "Text [@smith2020] and [@smith2020; @doe2021, p. 45] plus plain @mention and [@smith2020, s. 12]."
    assert extract_citation_keys(md) == ["smith2020", "doe2021"]


def test_inline_label_and_apa_formatting() -> None:
    assert inline_label(["Ada Lovelace"], 2024) == "(Lovelace, 2024)"
    assert inline_label(["Ada Lovelace", "Alan Turing"], 2024) == "(Lovelace & Turing, 2024)"
    assert inline_label(["A B", "C D", "E F"], None) == "(B et al., n.d.)"
    ref = format_apa_reference(
        authors=["Ada Lovelace", "Alan Mathison Turing"],
        year=2024,
        title="Computing Machinery and Intelligence",
        journal="Mind",
        doi="10.1093/mind/lix.236.433",
        url=None,
        entry_type="article",
    )
    assert ref.startswith("Lovelace, A., & Turing, A. M. (2024).")
    assert "Mind." in ref
    assert "https://doi.org/10.1093/mind/lix.236.433" in ref


# --- BibTeX / RIS parsing ---


def test_parse_bibtex_entries() -> None:
    content = """
@article{smith2020,
  author = {Smith, John and Doe, Jane},
  title = {Effects of {Remote} Work on Productivity},
  year = {2020},
  journal = {Journal of Work},
  doi = {10.1000/rw.001},
}
@book{kahneman2011,
  author = {Kahneman, Daniel},
  title = {Thinking, Fast and Slow},
  year = {2011},
  publisher = {FSG},
}
"""
    entries = parse_bibtex(content)
    assert len(entries) == 2
    assert entries[0].key == "smith2020"
    assert entries[0].entry_type == "article"
    assert entries[0].authors == ["Smith, John", "Doe, Jane"]
    assert entries[0].title == "Effects of Remote Work on Productivity"
    assert entries[0].year == 2020
    assert entries[0].doi == "10.1000/rw.001"
    assert entries[1].entry_type == "book"
    assert entries[1].journal == "FSG"


def test_parse_ris_entries() -> None:
    content = """TY  - JOUR
AU  - Smith, John
AU  - Doe, Jane
TI  - Remote Work and Productivity
PY  - 2020
JO  - Journal of Work
DO  - 10.1000/rw.001
ER  -
TY  - BOOK
AU  - Kahneman, Daniel
TI  - Thinking, Fast and Slow
PY  - 2011
ER  -
"""
    entries = parse_ris(content)
    assert len(entries) == 2
    assert entries[0].entry_type == "article"
    assert entries[0].authors == ["Smith, John", "Doe, Jane"]
    assert entries[0].year == 2020
    assert entries[1].entry_type == "book"
    assert entries[1].title == "Thinking, Fast and Slow"


# --- API end-to-end ---


def test_citation_search_export_import_bibliography_e2e(
    temp_settings: Settings,
    local_embedder: LocalHashEmbedder,
    tmp_path,
) -> None:
    payload_a = build_sample_payload(title="Leadership and Engagement Study", year=2024)
    stub = StubLLMExtractor(payload_a)
    app = create_app(settings=temp_settings, llm_extractor=stub, embedder=local_embedder)
    with TestClient(app) as client:
        pdf = make_text_pdf(tmp_path / "paper_a.pdf", [f"Leadership and Engagement Study\n\n{_LONG_PAGE}", f"Results. {_LONG_PAGE}"])
        res = client.post("/api/v1/papers/ingest", json={"file_paths": [str(pdf)]})
        assert res.status_code == 202
        job = wait_for_job_sync(client, res.json()[0]["id"])
        assert job["status"] == "completed"

        papers = client.get("/api/v1/papers").json()["items"]
        assert len(papers) == 1
        paper = papers[0]
        assert paper["citation_key"] == "lovelace2024"

        # --- @ autocomplete search ---
        res = client.get("/api/v1/citations/search", params={"q": "lovelace"})
        assert res.status_code == 200
        suggestions = res.json()
        assert len(suggestions) == 1
        assert suggestions[0]["citation_key"] == "lovelace2024"
        assert suggestions[0]["inline_label"] == "(Lovelace & Turing, 2024)"

        # --- BibTeX export ---
        res = client.get("/api/v1/citations/export", params={"format": "bibtex"})
        assert res.status_code == 200
        assert "@article{lovelace2024," in res.text
        assert "author = {Lovelace, Ada and Turing, Alan}" in res.text

        # --- RIS export ---
        res = client.get("/api/v1/citations/export", params={"format": "ris"})
        assert res.status_code == 200
        assert "TY  - JOUR" in res.text
        assert "ID  - lovelace2024" in res.text

        # --- BibTeX import: one matches the pool paper by DOI, one is external ---
        bib = """
@article{lovelace2024dup,
  author = {Lovelace, Ada and Turing, Alan},
  title = {Leadership and Engagement Study},
  year = {2024},
  journal = {Journal of Applied Research},
  doi = {10.1000/test.2024.001},
}
@article{external2020,
  author = {External, Eve},
  title = {An External Meta Analysis},
  year = {2020},
  journal = {Meta Journal},
  doi = {10.5555/ext.001},
}
"""
        res = client.post("/api/v1/citations/import", json={"content": bib, "format": "bibtex"})
        assert res.status_code == 201
        result = res.json()
        assert result["total_entries"] == 2
        assert result["matched"] == 1
        assert result["imported"] == 1

        # Re-import is skipped as duplicate
        res = client.post("/api/v1/citations/import", json={"content": bib, "format": "bibtex"})
        assert res.status_code == 201
        result2 = res.json()
        assert result2["skipped"] + result2["matched"] == 2
        assert result2["imported"] == 0

        refs = client.get("/api/v1/references").json()
        assert len(refs) == 2

        # --- Unmatched external references appear in @ search and export without duplicating matched ones ---
        ext_search = client.get("/api/v1/citations/search", params={"q": "External"}).json()
        assert len(ext_search) == 1
        assert ext_search[0]["citation_key"] == "external2020"
        assert ext_search[0]["source"] == "external_reference"
        assert ext_search[0]["paper_id"] is None
        assert ext_search[0]["external_reference_id"] is not None

        all_search = client.get("/api/v1/citations/search").json()
        assert [item["citation_key"] for item in all_search].count("lovelace2024") == 1
        assert any(item["citation_key"] == "external2020" for item in all_search)

        bib_all = client.get("/api/v1/citations/export", params={"format": "bibtex"}).text
        assert "@article{lovelace2024," in bib_all
        assert "@article{external2020," in bib_all
        assert "@article{lovelace2024dup," not in bib_all

        ris_all = client.get("/api/v1/citations/export", params={"format": "ris"}).text
        assert "ID  - lovelace2024" in ris_all
        assert "ID  - external2020" in ris_all

        # --- Bibliography generation from draft tokens ---
        draft = client.post("/api/v1/drafts", json={"title": "Lit Review"}).json()
        md = "Leadership matters [@lovelace2024]. Meta findings [@external2020]. Missing [@ghost1999]."
        client.put(f"/api/v1/drafts/{draft['id']}", json={"content_markdown": md})
        res = client.post(f"/api/v1/drafts/{draft['id']}/bibliography", json={})
        assert res.status_code == 200
        biblio = res.json()
        assert biblio["draft_id"] == draft["id"]
        assert len(biblio["entries"]) == 2
        assert biblio["unresolved_keys"] == ["ghost1999"]
        # alphabetical by surname: External before Lovelace
        assert biblio["entries"][0]["citation_key"] == "external2020"
        assert biblio["entries"][1]["citation_key"] == "lovelace2024"
        assert biblio["entries"][1]["source"] == "paper"
        assert "Lovelace, A., & Turing, A. (2024)." in biblio["entries"][1]["formatted_reference"]


def test_citation_import_invalid_format(temp_settings: Settings, local_embedder: LocalHashEmbedder) -> None:
    stub = StubLLMExtractor()
    with _build_client(temp_settings, local_embedder, stub) as client:
        res = client.post("/api/v1/citations/import", json={"content": "plain text without entries", "format": None})
        assert res.status_code == 400
        assert res.json()["error_code"] == "CITATION_IMPORT_INVALID"

        res = client.delete("/api/v1/references/nonexistent")
        assert res.status_code == 404
        assert res.json()["error_code"] == "REFERENCE_NOT_FOUND"
