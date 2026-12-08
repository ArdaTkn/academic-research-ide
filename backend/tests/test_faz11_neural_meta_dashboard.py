from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.db.vector_store import LocalHashEmbedder
from app.main import create_app
from app.models.schemas import RelationshipDirection
from tests.conftest import StubLLMExtractor, build_sample_payload, make_text_pdf, wait_for_job_sync


def test_faz11_neural_map_meta_analysis_and_overview(
    temp_settings: Settings,
    local_embedder: LocalHashEmbedder,
    tmp_path: Path,
) -> None:
    extractor = StubLLMExtractor()
    app = create_app(
        settings=temp_settings,
        llm_extractor=extractor,
        embedder=local_embedder,
    )

    with TestClient(app) as client:
        # 1. Bos havuzda uc noktalar sifir veriyle temiz donmeli
        empty_neural = client.get("/api/v1/graph/neural-map")
        assert empty_neural.status_code == 200
        assert empty_neural.json()["nodes"] == []
        assert empty_neural.json()["stats"]["concept_count"] == 0

        empty_overview = client.get("/api/v1/analytics/overview")
        assert empty_overview.status_code == 200
        assert empty_overview.json()["total_papers"] == 0

        # 2. Proje olustur ve 3 makale iceri al (ikisi ayni kenarda farkli metriklerle, biri excluded)
        proj_id = client.post("/api/v1/projects", json={"name": "Neuro Synthesis"}).json()["id"]

        shared_text = (
            "Transformational leadership empowers employee engagement and psychological safety "
            "across distributed engineering teams."
        )

        p1_pdf = make_text_pdf(
            tmp_path / "p1.pdf",
            [f"Intro {shared_text}", f"Results {shared_text} Path coefficient beta = 0.45."],
        )
        payload1 = build_sample_payload(
            title="Leadership Engagement Study One",
            year=2023,
            sample_size=240,
            alpha=0.88,
            extra_vars=("Transformational Leadership", "Employee Engagement"),
            direction=RelationshipDirection.POSITIVE,
        )
        payload1.relationships[0].effect_size = 0.45
        payload1.relationships[0].effect_metric = "beta"
        extractor.register("p1.pdf", payload1)

        p2_pdf = make_text_pdf(
            tmp_path / "p2.pdf",
            [f"Intro {shared_text}", f"Results {shared_text} Correlation r = 0.25."],
        )
        payload2 = build_sample_payload(
            title="Leadership Engagement Study Two",
            year=2025,
            sample_size=180,
            alpha=0.91,
            extra_vars=("Transformational Leadership", "Employee Engagement"),
            direction=RelationshipDirection.POSITIVE,
        )
        payload2.metadata.doi = "10.1000/test.2025.002"
        payload2.relationships[0].effect_size = 0.25
        payload2.relationships[0].effect_metric = "r"
        payload2.sample_profile.statistical_methods = ["SEM", "Hierarchical Regression"]
        extractor.register("p2.pdf", payload2)

        p3_pdf = make_text_pdf(
            tmp_path / "p3.pdf",
            [
                "Intro: Unrelated clinical burnout trial in hospital nurses.",
                "Shift Workload significantly predicted Nurse Burnout.",
            ],
        )
        payload3 = build_sample_payload(
            title="Excluded Hospital Burnout Paper",
            year=2022,
            sample_size=120,
            extra_vars=("Shift Workload", "Nurse Burnout"),
            direction=RelationshipDirection.POSITIVE,
        )
        payload3.metadata.doi = "10.1000/test.2022.003"
        extractor.register("p3.pdf", payload3)

        ingest_res = client.post(
            "/api/v1/papers/ingest",
            json={"file_paths": [str(p1_pdf), str(p2_pdf), str(p3_pdf)], "project_id": proj_id},
        )
        assert ingest_res.status_code == 202
        jobs = ingest_res.json()
        completed_ids = []
        for j in jobs:
            job = wait_for_job_sync(client, j["id"])
            assert job["status"] == "completed", job
            completed_ids.append(job["paper_id"])
        excluded_paper_id = completed_ids[2]

        # p3'u projede excluded isaretle
        patch_screen = client.patch(
            f"/api/v1/projects/{proj_id}/papers/{excluded_paper_id}/screening",
            json={"screening_status": "excluded", "screening_note": "Out of scope"},
        )
        assert patch_screen.status_code == 200

        # 3. Noron Haritasi: proje kapsamli + semantic_bridge + claim filtreleme
        neural_res = client.get(
            "/api/v1/graph/neural-map",
            params={"project_id": proj_id, "include_claims": True, "semantic_threshold": 0.05},
        )
        assert neural_res.status_code == 200
        neural = neural_res.json()
        kinds = {n["kind"] for n in neural["nodes"]}
        syn_kinds = {s["kind"] for s in neural["synapses"]}
        assert {"concept", "paper", "claim"}.issubset(kinds)
        assert {"causal", "mentions", "supports_claim", "semantic_bridge"}.issubset(syn_kinds)
        assert neural["stats"]["paper_count"] == 2
        assert all(n["paper_id"] != excluded_paper_id for n in neural["nodes"])

        neural_no_claims = client.get(
            "/api/v1/graph/neural-map",
            params={"project_id": proj_id, "include_claims": False, "semantic_threshold": 0.05},
        )
        assert neural_no_claims.status_code == 200
        assert neural_no_claims.json()["stats"]["claim_count"] == 0
        assert all(n["kind"] != "claim" for n in neural_no_claims.json()["nodes"])

        # 4. Edge Forest Plot Meta-Analiz
        graph_edges = client.get("/api/v1/graph", params={"project_id": proj_id}).json()["edges"]
        assert len(graph_edges) == 1
        edge_key = graph_edges[0]["edge_key"]

        meta_res = client.get(
            "/api/v1/graph/meta-analysis",
            params={"edge_key": edge_key, "project_id": proj_id},
        )
        assert meta_res.status_code == 200
        meta = meta_res.json()
        assert meta["study_count"] == 2
        assert meta["total_sample_size"] == 420
        assert 0.25 <= meta["pooled_effect"] <= 0.45
        assert meta["ci_low"] < meta["pooled_effect"] < meta["ci_high"]
        assert meta["heterogeneity_q"] is not None and meta["heterogeneity_q"] >= 0
        assert meta["heterogeneity_i2"] is not None and 0.0 <= meta["heterogeneity_i2"] <= 100.0
        assert meta["mixed_metrics_warning"] is True
        assert set(meta["metrics_seen"]) == {"beta", "r"}
        assert abs(sum(st["weight_pct"] for st in meta["studies"]) - 100.0) <= 0.5

        # 5. Genel Bakis Dashboard Analitigi
        ov_res = client.get("/api/v1/analytics/overview", params={"project_id": proj_id})
        assert ov_res.status_code == 200
        ov = ov_res.json()
        assert ov["project_id"] == proj_id
        assert ov["total_papers"] == 2
        assert ov["completed_papers"] == 2
        assert ov["total_variables"] == 2
        assert ov["total_relationships"] == 2
        assert ov["total_scales"] == 2
        assert ov["total_claims"] == 2
        assert [y["year"] for y in ov["papers_by_year"]] == [2023, 2025]
        assert any(m["method"] == "SEM" for m in ov["top_methods"])
        assert len(ov["top_variables"]) == 2
        assert ov["prisma_summary"] is not None
        assert ov["prisma_summary"]["excluded"] == 1
