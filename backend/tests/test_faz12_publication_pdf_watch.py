from __future__ import annotations

import io
import zipfile
from pathlib import Path

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.db.vector_store import LocalHashEmbedder
from app.main import create_app
from app.models.schemas import (
    ExtractedClaim,
    ExtractedMetadata,
    ExtractedRelationship,
    ExtractedSampleProfile,
    ExtractedScale,
    ExtractedVariable,
    PaperExtractionPayload,
    RelationshipDirection,
    VariableRole,
    ClaimType,
)
from app.pipeline.llm_extractor import merge_extraction_payloads, split_document_into_windows
from app.pipeline.pdf_extractor import ExtractedDocument, ExtractedPage
from tests.conftest import StubLLMExtractor, build_sample_payload, make_text_pdf, wait_for_job_sync


def test_faz12_multistyle_bibliography_and_docx_latex_export(
    temp_settings: Settings,
    local_embedder: LocalHashEmbedder,
    tmp_path: Path,
) -> None:
    extractor = StubLLMExtractor()
    app = create_app(settings=temp_settings, llm_extractor=extractor, embedder=local_embedder)

    with TestClient(app) as client:
        p1 = make_text_pdf(
            tmp_path / "zeta.pdf",
            ["Intro on psychological safety.", "Transformational Leadership predicted Engagement."],
        )
        pay1 = build_sample_payload(title="Zeta Study on Leadership", year=2024)
        pay1.metadata.authors = ["Zeta, Clara", "Aaron, Bob"]
        pay1.metadata.doi = "10.1000/zeta.2024"
        extractor.register("zeta.pdf", pay1)

        p2 = make_text_pdf(
            tmp_path / "alpha.pdf",
            ["Intro on autonomy.", "Transformational Leadership predicted Engagement."],
        )
        pay2 = build_sample_payload(title="Alpha Study on Autonomy", year=2022)
        pay2.metadata.authors = ["Alpha, Dana"]
        pay2.metadata.doi = "10.1000/alpha.2022"
        extractor.register("alpha.pdf", pay2)

        for path in (p1, p2):
            res = client.post("/api/v1/papers/ingest", json={"file_paths": [str(path)]})
            assert res.status_code == 202
            job = wait_for_job_sync(client, res.json()[0]["id"])
            assert job["status"] == "completed"

        papers = client.get("/api/v1/papers").json()["items"]
        keys_by_title = {p["title"]: p["citation_key"] for p in papers}
        k_zeta = keys_by_title["Zeta Study on Leadership"]
        k_alpha = keys_by_title["Alpha Study on Autonomy"]

        draft = client.post(
            "/api/v1/drafts",
            json={
                "title": "Leadership Synthesis Manuscript",
                "content_markdown": (
                    f"# Introduction\n\nRecent evidence highlights teamwork [@{k_zeta}; @{k_alpha}, p. 2].\n\n"
                    f"- Empirical finding supports autonomy [@{k_alpha}].\n"
                ),
            },
        ).json()

        # IEEE: gecis sirasina gore numarali ([1] Zeta, [2] Alpha)
        bib_ieee = client.post(
            f"/api/v1/drafts/{draft['id']}/bibliography",
            json={"citation_style": "ieee"},
        )
        assert bib_ieee.status_code == 200
        ieee_json = bib_ieee.json()
        assert ieee_json["citation_style"] == "IEEE"
        assert ieee_json["entries"][0]["citation_key"] == k_zeta
        assert ieee_json["entries"][0]["formatted_reference"].startswith("[1]")
        assert ieee_json["entries"][1]["formatted_reference"].startswith("[2]")

        # Vancouver: 1. Zeta ..., 2. Alpha ...
        bib_van = client.post(
            f"/api/v1/drafts/{draft['id']}/bibliography",
            json={"citation_style": "vancouver"},
        ).json()
        assert bib_van["citation_style"] == "Vancouver"
        assert bib_van["entries"][0]["formatted_reference"].startswith("1. ")

        # Chicago / MLA / APA7: alfabetik (Alpha once)
        for style_key, expected_label in (("apa7", "APA 7"), ("chicago", "Chicago"), ("mla", "MLA")):
            bib_alpha = client.post(
                f"/api/v1/drafts/{draft['id']}/bibliography",
                json={"citation_style": style_key},
            ).json()
            assert bib_alpha["citation_style"] == expected_label
            assert bib_alpha["entries"][0]["citation_key"] == k_alpha

        # DOCX export: gecerli OOXML ZIP, IEEE inline [1] ve References basligi
        docx_res = client.get(
            f"/api/v1/drafts/{draft['id']}/export",
            params={"format": "docx", "style": "ieee"},
        )
        assert docx_res.status_code == 200
        assert "wordprocessingml" in docx_res.headers["content-type"]
        with zipfile.ZipFile(io.BytesIO(docx_res.content), "r") as zf:
            names = set(zf.namelist())
            assert {"[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml"}.issubset(names)
            doc_xml = zf.read("word/document.xml").decode("utf-8")
            assert "Leadership Synthesis Manuscript" in doc_xml
            assert "[1]" in doc_xml
            assert "References" in doc_xml

        # LaTeX .tex export
        tex_res = client.get(
            f"/api/v1/drafts/{draft['id']}/export",
            params={"format": "latex", "style": "apa7"},
        )
        assert tex_res.status_code == 200
        assert r"\documentclass" in tex_res.text
        assert r"\bibliographystyle{apalike}" in tex_res.text
        assert rf"\cite{{{k_zeta},{k_alpha}}}" in tex_res.text

        # LaTeX .zip bundle (.tex + references.bib)
        zip_res = client.get(
            f"/api/v1/drafts/{draft['id']}/export",
            params={"format": "latex_zip", "style": "ieee"},
        )
        assert zip_res.status_code == 200
        with zipfile.ZipFile(io.BytesIO(zip_res.content), "r") as zf:
            names = set(zf.namelist())
            assert any(n.endswith(".tex") for n in names)
            assert "references.bib" in names
            bib_text = zf.read("references.bib").decode("utf-8")
            assert k_zeta in bib_text
            assert k_alpha in bib_text


def test_faz12_pdf_search_persistent_notes_and_watch_folder(
    temp_settings: Settings,
    local_embedder: LocalHashEmbedder,
    tmp_path: Path,
) -> None:
    watch_dir = tmp_path / "watch"
    watch_dir.mkdir(parents=True, exist_ok=True)

    pdf1 = make_text_pdf(
        watch_dir / "watch_one.pdf",
        [
            "Page one covers Transformational Leadership and team climate.",
            "Page two reports psychological safety as a key mediator.",
        ],
    )
    pdf2 = make_text_pdf(
        watch_dir / "watch_two.pdf",
        [
            "Introduction to psychological empowerment in clinics.",
            "Path coefficient was significant on page two.",
        ],
    )
    (watch_dir / "ignore_me.txt").write_text("not a pdf", encoding="utf-8")

    extractor = StubLLMExtractor()
    extractor.register(pdf1.name, build_sample_payload(title="Watch Study One", year=2023))
    extractor.register(pdf2.name, build_sample_payload(title="Watch Study Two", year=2024))
    extractor._by_filename[pdf2.name].metadata.doi = "10.1000/watch.2"

    app = create_app(settings=temp_settings, llm_extractor=extractor, embedder=local_embedder)
    with TestClient(app) as client:
        # Watch folder ayarlarini kaydet
        cfg = client.patch(
            "/api/v1/config",
            json={"watch_folder_path": str(watch_dir), "watch_folder_enabled": True},
        )
        assert cfg.status_code == 200
        assert cfg.json()["watch_folder_enabled"] is True

        # Ilk tarama 2 PDF kuyruga almali
        scan1 = client.post("/api/v1/papers/scan-watch-folder", json={})
        assert scan1.status_code == 200
        s1 = scan1.json()
        assert s1["scanned_files"] == 2
        assert s1["enqueued_count"] == 2
        assert s1["skipped_existing_count"] == 0

        completed_ids = []
        for j in s1["jobs"]:
            done = wait_for_job_sync(client, j["id"])
            assert done["status"] == "completed"
            completed_ids.append(done["paper_id"])

        # Ikinci tarama ikisini de SHA-256 ile atlamali
        scan2 = client.post("/api/v1/papers/scan-watch-folder", json={})
        assert scan2.status_code == 200
        s2 = scan2.json()
        assert s2["scanned_files"] == 2
        assert s2["enqueued_count"] == 0
        assert s2["skipped_existing_count"] == 2

        target_paper = completed_ids[0]

        # PDF tam metin arama
        search_res = client.get(f"/api/v1/papers/{target_paper}/search", params={"q": "mediator"})
        assert search_res.status_code == 200
        sr = search_res.json()
        assert sr["total_matches"] >= 1
        assert sr["matches"][0]["page_number"] == 2
        assert "mediator" in sr["matches"][0]["snippet"].lower()
        assert len(sr["matches"][0]["highlights"]) >= 1

        # Kalici sayfa notlari CRUD
        created = client.post(
            f"/api/v1/papers/{target_paper}/notes",
            json={
                "page_number": 2,
                "note_text": "Strong mediation claim on safety.",
                "quote_text": "psychological safety as a key mediator",
                "color": "sage",
            },
        )
        assert created.status_code == 201
        note = created.json()
        assert note["color"] == "sage"

        listed = client.get(f"/api/v1/papers/{target_paper}/notes").json()
        assert len(listed) == 1
        assert listed[0]["id"] == note["id"]

        patched = client.patch(
            f"/api/v1/notes/{note['id']}",
            json={"note_text": "Updated mediation critique.", "color": "amber"},
        )
        assert patched.status_code == 200
        assert patched.json()["note_text"] == "Updated mediation critique."
        assert patched.json()["color"] == "amber"

        deleted = client.delete(f"/api/v1/notes/{note['id']}")
        assert deleted.status_code == 200
        assert deleted.json()["deleted"] is True
        assert client.get(f"/api/v1/papers/{target_paper}/notes").json() == []


def test_faz12_chunked_long_pdf_windowing_and_payload_merge(tmp_path: Path) -> None:
    pages = [
        ExtractedPage(page_number=i, text=f"Page {i} discusses variable construct {i}. " * 40, section_name="Body", has_tables=False)
        for i in range(1, 9)
    ]
    doc = ExtractedDocument(
        file_path=tmp_path / "long_monograph.pdf",
        file_hash_sha256="abc123",
        page_count=len(pages),
        pages=pages,
    )

    windows = split_document_into_windows(doc, max_chars=3600, overlap_pages=1)
    assert len(windows) >= 3
    # Ortusen sinir sayfasi korunmali
    assert windows[0][-1].page_number == windows[1][0].page_number

    p1 = PaperExtractionPayload(
        metadata=ExtractedMetadata(title="Long Monograph", authors=["Doe, Jane"]),
        sample_profile=ExtractedSampleProfile(statistical_methods=["SEM"]),
        variables=[ExtractedVariable(name="Autonomy", role=VariableRole.INDEPENDENT, page_number=1)],
        relationships=[
            ExtractedRelationship(
                source_variable="Autonomy",
                target_variable="Performance",
                direction=RelationshipDirection.POSITIVE,
                page_number=2,
            )
        ],
        scales=[ExtractedScale(name="Work Autonomy Scale", page_number=2, cronbach_alpha=0.87)],
        claims=[ExtractedClaim(claim_text="Autonomy boosts performance.", claim_type=ClaimType.MAIN_FINDING, page_number=2)],
    )
    p2 = PaperExtractionPayload(
        metadata=ExtractedMetadata(title="Long Monograph", year=2025, doi="10.1000/mono.2025"),
        sample_profile=ExtractedSampleProfile(sample_size=510, statistical_methods=["SEM", "HLM"]),
        variables=[
            ExtractedVariable(name="autonomy", role=VariableRole.INDEPENDENT, page_number=2),
            ExtractedVariable(name="Performance", role=VariableRole.DEPENDENT, page_number=6),
        ],
        relationships=[
            ExtractedRelationship(
                source_variable="Autonomy",
                target_variable="Performance",
                direction=RelationshipDirection.POSITIVE,
                page_number=2,
            )
        ],
        scales=[ExtractedScale(name="Work Autonomy Scale", page_number=2)],
        claims=[ExtractedClaim(claim_text="Autonomy boosts performance.", claim_type=ClaimType.MAIN_FINDING, page_number=2)],
    )

    merged = merge_extraction_payloads([p1, p2])
    assert merged.metadata.year == 2025
    assert merged.metadata.doi == "10.1000/mono.2025"
    assert merged.sample_profile.sample_size == 510
    assert merged.sample_profile.statistical_methods == ["SEM", "HLM"]
    assert len(merged.variables) == 2
    assert len(merged.relationships) == 1
    assert len(merged.scales) == 1
    assert len(merged.claims) == 1
