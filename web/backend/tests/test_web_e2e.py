from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from tests.conftest import make_text_pdf_bytes, wait_for_job_sync


def test_full_web_research_workflow_e2e(web_client: TestClient, tmp_path: Path) -> None:
    headers = {"X-Dev-User-Id": "e2e-user", "X-LLM-Api-Key": "sk-e2e", "X-LLM-Provider": "openai"}

    # 1. Seed demo workspace
    seed_res = web_client.post("/api/v1/system/seed-demo", headers=headers)
    assert seed_res.status_code == 200
    seed_data = seed_res.json()
    assert seed_data["papers_created"] == 3
    project_id = seed_data["project_id"]
    draft_id = seed_data["draft_id"]
    assert draft_id is not None

    # 2. List papers & inspect one + PDF render & search
    papers_res = web_client.get(f"/api/v1/papers?project_id={project_id}", headers=headers)
    assert papers_res.status_code == 200
    papers = papers_res.json()["items"]
    assert len(papers) == 3
    first_paper = papers[0]
    storage_key = first_paper["file_path"]

    render_res = web_client.get(
        f"/api/v1/papers/{first_paper['id']}/page-render?page=1",
        headers=headers,
    )
    assert render_res.status_code == 200
    assert render_res.json()["image_data_url"].startswith("data:image/png;base64,")

    file_res = web_client.get(f"/api/v1/papers/{first_paper['id']}/file", headers=headers)
    assert file_res.status_code == 200
    assert file_res.headers["content-type"] == "application/pdf"

    search_res = web_client.get(
        f"/api/v1/papers/{first_paper['id']}/search?q=Engagement",
        headers=headers,
    )
    assert search_res.status_code == 200

    # 3. Matrix, Graph, Contradictions, Overview, Q&A
    matrix_res = web_client.get(f"/api/v1/matrix/scales?project_id={project_id}", headers=headers)
    assert matrix_res.status_code == 200
    assert matrix_res.json()["total"] >= 3

    graph_res = web_client.get(f"/api/v1/graph?project_id={project_id}", headers=headers)
    assert graph_res.status_code == 200
    assert len(graph_res.json()["contradictions"]) >= 1

    overview_res = web_client.get(f"/api/v1/analytics/overview?project_id={project_id}", headers=headers)
    assert overview_res.status_code == 200
    assert overview_res.json()["total_papers"] == 3

    qa_res = web_client.post(
        "/api/v1/qa/ask",
        headers=headers,
        json={"question": "How does remote work affect engagement?", "project_id": project_id, "use_llm": False},
    )
    assert qa_res.status_code == 200
    assert len(qa_res.json()["citations"]) >= 1

    # 4. Style profile upload (multipart) + Audit + DOCX export
    style_res = web_client.post(
        "/api/v1/style-profiles/extract",
        headers=headers,
        data={"name": "Academic Tone", "raw_text": "These results suggest that autonomy may improve engagement. However, boundary conditions remain."},
    )
    assert style_res.status_code == 201
    assert style_res.json()["is_active"] is True

    audit_res = web_client.post(
        f"/api/v1/drafts/{draft_id}/audit",
        headers=headers,
        json={
            "paragraph_index": 0,
            "paragraph_text": "Remote work increases work engagement across hybrid teams.",
            "mode": "fast",
        },
    )
    assert audit_res.status_code == 200

    export_res = web_client.get(f"/api/v1/drafts/{draft_id}/export?format=docx", headers=headers)
    assert export_res.status_code == 200
    assert len(export_res.content) > 500

    # 5. Upload custom PDF, then delete it and verify storage file is deleted
    custom_pdf = make_text_pdf_bytes(
        [
            "Custom Study on Burnout and Recovery in Nurses.",
            "Burnout significantly reduced job satisfaction across 120 nurses (r = -0.52, p < 0.001).",
        ]
    )
    up_res = web_client.post(
        "/api/v1/papers/ingest",
        headers={**headers, "X-AI-Mode": "library_only"},
        files={"files": ("custom_study.pdf", custom_pdf, "application/pdf")},
    )
    assert up_res.status_code == 202
    job = wait_for_job_sync(web_client, up_res.json()[0]["id"], headers=headers)
    assert job["status"] == "completed"
    custom_id = job["paper_id"]
    custom_detail = web_client.get(f"/api/v1/papers/{custom_id}", headers=headers).json()
    custom_key = custom_detail["paper"]["file_path"]
    assert (tmp_path / "pdfs" / custom_key).exists()

    del_res = web_client.delete(f"/api/v1/papers/{custom_id}", headers=headers)
    assert del_res.status_code == 200
    assert not (tmp_path / "pdfs" / custom_key).exists()
    assert web_client.get(f"/api/v1/papers/{first_paper['id']}/file", headers=headers).status_code == 200
    assert storage_key  # sanity
