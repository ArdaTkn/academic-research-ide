from __future__ import annotations

import sqlite3
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.db.sqlite import ResearchRepository, SQLiteDatabase
from app.db.vector_store import LocalHashEmbedder
from app.main import create_app
from app.models.schemas import RelationshipDirection
from app.services.metadata_service import MetadataService
from tests.conftest import build_sample_payload, make_text_pdf, StubLLMExtractor, wait_for_job_sync


def _ingest_paper(
    client: TestClient,
    pdf_path: Path,
    stub: StubLLMExtractor,
    *,
    title: str,
    vars_pair: tuple[str, str],
    direction: RelationshipDirection = RelationshipDirection.POSITIVE,
    project_id: str | None = None,
) -> dict:
    make_text_pdf(
        pdf_path,
        [
            f"Introduction to {title}.",
            f"{vars_pair[0]} significantly predicted {vars_pair[1]}.",
        ],
    )
    stub.register(
        pdf_path.name,
        build_sample_payload(title=title, extra_vars=vars_pair, direction=direction),
    )
    res = client.post(
        "/api/v1/papers/ingest",
        json={"file_paths": [str(pdf_path)], "project_id": project_id},
    )
    assert res.status_code == 202
    job = wait_for_job_sync(client, res.json()[0]["id"])
    assert job["status"] == "completed"
    return job["paper_id"]  # type: ignore[return-value]


def test_projects_scoping_prisma_and_inline_editing(
    temp_settings: Settings,
    local_embedder: LocalHashEmbedder,
    tmp_path: Path,
) -> None:
    stub = StubLLMExtractor()
    app = create_app(settings=temp_settings, llm_extractor=stub, embedder=local_embedder)

    with TestClient(app) as client:
        # 1. İki makale yükle (biri doğrudan projeye, biri havuza)
        proj_res = client.post(
            "/api/v1/projects",
            json={"name": "Leadership Systematic Review", "description": "Phase 9 scope", "color": "#2f6842"},
        )
        assert proj_res.status_code == 201
        project = proj_res.json()
        project_id = project["id"]

        p1_id = _ingest_paper(
            client,
            tmp_path / "paper1.pdf",
            stub,
            title="Leader Autonomy Study",
            vars_pair=("Leader Autonomy", "Employee Trust"),
            project_id=project_id,
        )
        p2_id = _ingest_paper(
            client,
            tmp_path / "paper2.pdf",
            stub,
            title="Remote Burnout Study",
            vars_pair=("Workload Stress", "Emotional Exhaustion"),
        )
        # p2'yi sonradan projeye ekle ve dışla
        add_res = client.post(f"/api/v1/projects/{project_id}/papers/{p2_id}")
        assert add_res.status_code == 201
        assert add_res.json()["screening_status"] == "unscreened"

        # PRISMA eleme: p1 -> included, p2 -> excluded (notla)
        s1 = client.patch(
            f"/api/v1/projects/{project_id}/papers/{p1_id}/screening",
            json={"screening_status": "included"},
        )
        assert s1.status_code == 200
        assert s1.json()["screening_status"] == "included"

        s2 = client.patch(
            f"/api/v1/projects/{project_id}/papers/{p2_id}/screening",
            json={"screening_status": "excluded", "screening_note": "Wrong population"},
        )
        assert s2.status_code == 200
        assert s2.json()["screening_note"] == "Wrong population"

        # PRISMA özeti kontrolü
        prisma = client.get(f"/api/v1/projects/{project_id}/prisma").json()
        assert prisma["identified"] == 2
        assert prisma["screened"] == 2
        assert prisma["included"] == 1
        assert prisma["excluded"] == 1
        assert prisma["unscreened"] == 0
        assert prisma["exclusion_reasons"] == [{"reason": "Wrong population", "count": 1}]

        # Kapsamlı listeleme & Grafik / Matris dışlama filtreleri
        all_papers = client.get("/api/v1/papers").json()
        assert all_papers["total"] == 2

        proj_papers_incl = client.get(
            f"/api/v1/papers?project_id={project_id}&screening_status=included"
        ).json()
        assert proj_papers_incl["total"] == 1
        assert proj_papers_incl["items"][0]["id"] == p1_id

        graph_scoped = client.get(f"/api/v1/graph?project_id={project_id}").json()
        node_names = {n["display_label"] for n in graph_scoped["nodes"]}
        assert "Leader Autonomy" in node_names
        assert "Workload Stress" not in node_names

        matrix_scoped = client.get(f"/api/v1/matrix/scales?project_id={project_id}").json()
        assert matrix_scoped["total"] == 1
        assert matrix_scoped["items"][0]["paper_id"] == p1_id

        # Proje kapsamlı taslak
        d1 = client.post(
            "/api/v1/drafts",
            json={"title": "Review Draft", "content_markdown": "Body", "project_id": project_id},
        ).json()
        assert d1["project_id"] == project_id
        d2 = client.post(
            "/api/v1/drafts",
            json={"title": "Global Draft", "content_markdown": "Body"},
        ).json()
        assert d2["project_id"] is None
        scoped_drafts = client.get(f"/api/v1/drafts?project_id={project_id}").json()
        assert [d["id"] for d in scoped_drafts] == [d1["id"]]

        # Satır içi insan döngülü düzenleme (Paper, Scale, Relationship)
        detail = client.get(f"/api/v1/papers/{p1_id}").json()
        scale_id = detail["scales"][0]["id"]
        rel_id = detail["relationships"][0]["id"]

        patched_paper = client.patch(
            f"/api/v1/papers/{p1_id}",
            json={
                "title": "Curated Autonomy Monograph",
                "sample_size": 500,
                "doi": "10.1037/curated.2025",
            },
        )
        assert patched_paper.status_code == 200
        assert patched_paper.json()["title"] == "Curated Autonomy Monograph"
        assert patched_paper.json()["sample_size"] == 500

        # FTS5 araması güncellenmiş başlığı bulabilmeli
        fts_res = client.get("/api/v1/papers?search=Monograph").json()
        assert fts_res["total"] == 1
        assert fts_res["items"][0]["id"] == p1_id

        patched_scale = client.patch(
            f"/api/v1/scales/{scale_id}",
            json={"cronbach_alpha": 0.94, "mark_verified": True},
        )
        assert patched_scale.status_code == 200
        assert patched_scale.json()["cronbach_alpha"] == 0.94
        assert patched_scale.json()["grounding_status"] == "verified"
        assert patched_scale.json()["grounding_score"] == 1.0

        patched_rel = client.patch(
            f"/api/v1/relationships/{rel_id}",
            json={"direction": "mixed", "effect_size": 0.61, "mark_verified": True},
        )
        assert patched_rel.status_code == 200
        assert patched_rel.json()["direction"] == "mixed"
        assert patched_rel.json()["effect_size"] == 0.61
        assert patched_rel.json()["grounding_status"] == "verified"

        # Proje silme makaleyi havuzdan silmez
        del_proj = client.delete(f"/api/v1/projects/{project_id}")
        assert del_proj.status_code == 200
        assert client.get(f"/api/v1/papers/{p1_id}").status_code == 200


def test_legacy_sqlite_migration_adds_projects_and_draft_project_id(
    temp_settings: Settings,
) -> None:
    schema_path = Path(__file__).resolve().parents[1] / "app" / "db" / "schema.sql"
    full_ddl = schema_path.read_text(encoding="utf-8")
    # Faz 9 öncesi veritabanını taklit et: project_id olmayan drafts, projects ve project_papers yok
    legacy_ddl = (
        full_ddl.replace("    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,\n", "")
        .split("-- 13. Araştırma Projeleri")[0]
    )

    conn = sqlite3.connect(str(temp_settings.sqlite_path))
    conn.executescript(legacy_ddl)
    conn.execute(
        """
        INSERT INTO drafts (id, title, content_markdown, style_profile_id, created_at, updated_at)
        VALUES ('d-legacy', 'Old Draft', 'Hello', NULL, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
        """
    )
    conn.commit()
    conn.close()

    db = SQLiteDatabase(temp_settings.sqlite_path)
    db.initialize()

    repo = ResearchRepository(db)
    proj = repo.create_project(name="Migrated Collection")
    created_draft = repo.create_draft(title="Scoped New Draft", project_id=proj.id)
    assert created_draft.project_id == proj.id
    assert len(repo.list_drafts(project_id=proj.id)) == 1


def test_metadata_enrich_and_doi_lookup_crossref_openalex_and_offline(
    temp_settings: Settings,
    local_embedder: LocalHashEmbedder,
    tmp_path: Path,
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "api.crossref.org/works/10.1037%2Fcr001" in url or "api.crossref.org/works/10.1037/cr001" in url:
            return httpx.Response(
                200,
                json={
                    "message": {
                        "title": ["CrossRef Verified Paper"],
                        "author": [{"given": "Ada", "family": "Lovelace"}],
                        "published-print": {"date-parts": [[2023]]},
                        "container-title": ["Psychological Bulletin"],
                        "DOI": "10.1037/cr001",
                        "is-referenced-by-count": 88,
                        "abstract": "<jats:p>Structured abstract text.</jats:p>",
                    }
                },
            )
        if "api.crossref.org/works/10.1037%2Foa002" in url or "api.crossref.org/works/10.1037/oa002" in url:
            return httpx.Response(404, json={"status": "failed"})
        if "api.openalex.org/works/https://doi.org/10.1037%2Foa002" in url or "api.openalex.org/works/https://doi.org/10.1037/oa002" in url:
            return httpx.Response(
                200,
                json={
                    "display_name": "OpenAlex Fallback Paper",
                    "authorships": [{"author": {"display_name": "Grace Hopper"}}],
                    "publication_year": 2022,
                    "primary_location": {"source": {"display_name": "Management Science"}},
                    "doi": "https://doi.org/10.1037/oa002",
                    "cited_by_count": 42,
                    "open_access": {"oa_url": "https://oa.example.org/oa002.pdf"},
                    "abstract_inverted_index": {"Empirical": [0], "evidence": [1], "shows": [2], "effect.": [3]},
                },
            )
        raise httpx.ConnectError("Simulated offline network", request=request)

    app = create_app(settings=temp_settings, llm_extractor=StubLLMExtractor(), embedder=local_embedder)
    mock_client = httpx.Client(transport=httpx.MockTransport(handler))
    app.state.metadata_service = MetadataService(app.state.repo, http_client=mock_client)

    with TestClient(app) as client:
        # 1. CrossRef üzerinden eksik alanları doldur
        stub = app.state.repo
        paper = stub.create_or_reset_paper_stub(
            file_path=str(tmp_path / "missing.pdf"),
            file_hash_sha256="hash-enrich-1",
            page_count=4,
            title_hint="CrossRef Verified Paper",
        )
        # DOI alanını manuel ver, year/journal/authors boş
        client.patch(f"/api/v1/papers/{paper.id}", json={"doi": "10.1037/cr001"})

        enrich_res = client.post(f"/api/v1/papers/{paper.id}/enrich-metadata")
        assert enrich_res.status_code == 200
        body = enrich_res.json()
        assert body["source"] == "crossref"
        assert body["citation_count"] == 88
        assert set(body["updated_fields"]) == {"journal", "year", "authors", "abstract"}
        assert body["paper"]["journal"] == "Psychological Bulletin"
        assert body["paper"]["year"] == 2023

        # 2. CrossRef 404 -> OpenAlex yedek akışı (/references/lookup-doi)
        doi_res = client.post("/api/v1/references/lookup-doi", json={"doi": "https://doi.org/10.1037/oa002"})
        assert doi_res.status_code == 201
        d_body = doi_res.json()
        assert d_body["source"] == "openalex"
        assert d_body["already_existed"] is False
        assert d_body["citation_count"] == 42
        assert d_body["open_access_url"] == "https://oa.example.org/oa002.pdf"
        assert d_body["reference"]["citation_key"] == "hopper2022"
        assert d_body["reference"]["journal"] == "Management Science"

        # Aynı DOI tekrar sorgulanınca tekilleştirme
        dup_res = client.post("/api/v1/references/lookup-doi", json={"doi": "10.1037/oa002"})
        assert dup_res.status_code == 201
        assert dup_res.json()["already_existed"] is True

        # 3. Ağ kapalıysa zarifçe source="none" döner (500 vermez)
        offline_paper = stub.create_or_reset_paper_stub(
            file_path=str(tmp_path / "offline.pdf"),
            file_hash_sha256="hash-offline-1",
            page_count=2,
            title_hint="Unreachable Offline Title",
        )
        off_res = client.post(f"/api/v1/papers/{offline_paper.id}/enrich-metadata")
        assert off_res.status_code == 200
        assert off_res.json()["source"] == "none"
        assert off_res.json()["updated_fields"] == []
