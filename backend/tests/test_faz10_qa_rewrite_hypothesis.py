from __future__ import annotations

import json
from pathlib import Path

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.errors import ServiceUnavailableError
from app.db.vector_store import LocalHashEmbedder
from app.main import create_app
from app.models.schemas import RelationshipDirection
from tests.conftest import StubLLMExtractor, build_sample_payload, make_text_pdf, wait_for_job_sync


class StubChatClient:
    def __init__(self, responses: dict[str, str] | None = None, *, fail: bool = False) -> None:
        self.model_name = "stub-chat-model"
        self.responses = responses or {}
        self.fail = fail
        self.calls: list[tuple[str, str, bool]] = []

    def complete(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        json_mode: bool = False,
        temperature: float = 0.2,
    ) -> str:
        self.calls.append((system_prompt, user_prompt, json_mode))
        if self.fail:
            raise ServiceUnavailableError(error_code="LLM_SERVICE_UNAVAILABLE", message="Offline stub")
        for needle, reply in self.responses.items():
            if needle in user_prompt or needle in system_prompt:
                return reply
        return "Grounded response [1]."


def _ingest_paper(
    client: TestClient,
    pdf_path: Path,
    stub: StubLLMExtractor,
    *,
    title: str,
    vars_pair: tuple[str, str],
    direction: RelationshipDirection = RelationshipDirection.POSITIVE,
    project_id: str | None = None,
) -> str:
    make_text_pdf(
        pdf_path,
        [
            f"Introduction to {title}.",
            f"{vars_pair[0]} significantly predicted {vars_pair[1]} in our survey sample.",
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
    return str(job["paper_id"])


def test_grounded_qa_hybrid_scoping_llm_and_extractive_fallback(
    temp_settings: Settings,
    local_embedder: LocalHashEmbedder,
    tmp_path: Path,
) -> None:
    llm_stub = StubChatClient(
        responses={
            "Autonomy": "Psychological empowerment strongly boosts employee creativity [1]."
        }
    )
    extractor = StubLLMExtractor()
    app = create_app(
        settings=temp_settings,
        llm_extractor=extractor,
        embedder=local_embedder,
        chat_client=llm_stub,
    )

    with TestClient(app) as client:
        # Boş havuzda dürüst yanıt
        empty_res = client.post("/api/v1/qa/ask", json={"question": "What about autonomy?"})
        assert empty_res.status_code == 200
        assert empty_res.json()["citations"] == []
        assert empty_res.json()["mode_used"] == "extractive"

        proj_id = client.post("/api/v1/projects", json={"name": "Autonomy Review"}).json()["id"]
        p1_id = _ingest_paper(
            client,
            tmp_path / "p1.pdf",
            extractor,
            title="Autonomy Empowerment Study",
            vars_pair=("Psychological Empowerment", "Employee Creativity"),
            project_id=proj_id,
        )
        p2_id = _ingest_paper(
            client,
            tmp_path / "p2.pdf",
            extractor,
            title="Burnout Exhaustion Study",
            vars_pair=("Role Overload", "Emotional Exhaustion"),
            project_id=proj_id,
        )
        # p2'yi projeden dışla
        client.patch(
            f"/api/v1/projects/{proj_id}/papers/{p2_id}/screening",
            json={"screening_status": "excluded", "screening_note": "Off topic"},
        )

        # LLM modu + proje kapsamlı soru
        qa_llm = client.post(
            "/api/v1/qa/ask",
            json={"question": "How does Psychological Empowerment affect Creativity?", "project_id": proj_id, "use_llm": True},
        )
        assert qa_llm.status_code == 200
        body = qa_llm.json()
        assert body["mode_used"] == "llm"
        assert body["model_used"] == "stub-chat-model"
        assert "[1]" in body["answer_markdown"]
        assert len(body["citations"]) >= 1
        assert all(c["paper_id"] == p1_id for c in body["citations"])

        # Dışlanan p2 sorulduğunda proje içinde asla dönmemeli
        excluded_q = client.post(
            "/api/v1/qa/ask",
            json={"question": "Role Overload Emotional Exhaustion", "project_id": proj_id, "use_llm": False},
        ).json()
        assert all(c["paper_id"] != p2_id for c in excluded_q["citations"])

        # LLM arızalandığında extractive_fallback'e zarif düşüş
        llm_stub.fail = True
        qa_fb = client.post(
            "/api/v1/qa/ask",
            json={"question": "Psychological Empowerment", "project_id": proj_id, "use_llm": True},
        )
        assert qa_fb.status_code == 200
        fb_body = qa_fb.json()
        assert fb_body["mode_used"] == "extractive_fallback"
        assert len(fb_body["citations"]) >= 1


def test_deep_critic_filters_hallucinated_ids_and_style_rewrite_preserves_citations(
    temp_settings: Settings,
    local_embedder: LocalHashEmbedder,
    tmp_path: Path,
) -> None:
    extractor = StubLLMExtractor()
    # Hem geçerli hem uydurma paper_id döndüren LLM stub
    deep_and_rewrite_stub = StubChatClient(
        responses={
            "academic peer reviewer": json.dumps(
                {
                    "extra_findings": [
                        {
                            "finding_type": "style_deviation",
                            "severity": "warning",
                            "excerpt": "always improves outcomes",
                            "explanation": "Avoid overstating causality from cross-sectional data.",
                            "suggestion": "Frame as a positive association.",
                            "related_paper_id": "FAKE_HALLUCINATED_ID",
                        }
                    ]
                }
            ),
            "Target Style Profile": json.dumps(
                {
                    "rewritten_text": "Transformational leadership may foster engagement [@lovelace2024].",
                    "rationale": "Softened absolutist claim to match cautious tone.",
                    "changes_summary": ["Replaced 'always' with 'may'"],
                }
            ),
        }
    )
    app = create_app(
        settings=temp_settings,
        llm_extractor=extractor,
        embedder=local_embedder,
        chat_client=deep_and_rewrite_stub,
    )

    with TestClient(app) as client:
        _ingest_paper(
            client,
            tmp_path / "lead.pdf",
            extractor,
            title="Leadership Engagement Study",
            vars_pair=("Transformational Leadership", "Employee Engagement"),
        )
        sp_res = client.post(
            "/api/v1/style-profiles/extract",
            json={
                "name": "My Journal Style",
                "raw_texts": [
                    "Empirical evidence suggests that leadership practices may cultivate sustained engagement across teams."
                ],
                "set_active": True,
            },
        )
        assert sp_res.status_code == 201

        draft = client.post(
            "/api/v1/drafts",
            json={
                "title": "Deep Audit Draft",
                "content_markdown": "Transformational leadership always improves outcomes [@lovelace2024].",
            },
        ).json()

        # 1. Derin denetim modu
        audit = client.post(
            f"/api/v1/drafts/{draft['id']}/audit",
            json={
                "paragraph_index": 0,
                "paragraph_text": "Transformational leadership always improves outcomes [@lovelace2024].",
                "mode": "deep",
                "force_refresh": True,
            },
        )
        assert audit.status_code == 200
        a_body = audit.json()
        assert a_body["model_used"] == "deep:stub-chat-model"
        # Halüsinasyon paper_id temizlenmiş olmalı (related_paper_id == None)
        deep_findings = [f for f in a_body["findings"] if "cross-sectional data" in f["explanation"]]
        assert len(deep_findings) == 1
        assert deep_findings[0]["related_paper_id"] is None

        # 2. Stil uyumlu yeniden yazım (LLM modu + style_chunks çekimi)
        rew_llm = client.post(
            f"/api/v1/drafts/{draft['id']}/rewrite",
            json={
                "paragraph_text": "Transformational leadership always proves outcomes [@lovelace2024].",
                "goal": "style_match",
                "use_llm": True,
            },
        )
        assert rew_llm.status_code == 200
        rw_body = rew_llm.json()
        assert rw_body["mode_used"] == "llm"
        assert "[@lovelace2024]" in rw_body["rewritten_text"]
        assert len(rw_body["style_examples_used"]) >= 1

        # 3. Kural tabanlı deterministik yeniden yazım yedeği
        rew_rule = client.post(
            f"/api/v1/drafts/{draft['id']}/rewrite",
            json={
                "paragraph_text": "Leadership always proves higher engagement [@lovelace2024].",
                "goal": "hedging",
                "use_llm": False,
            },
        )
        assert rew_rule.status_code == 200
        rr_body = rew_rule.json()
        assert rr_body["mode_used"] == "rule_fallback"
        assert "frequently" in rr_body["rewritten_text"]
        assert "indicates" in rr_body["rewritten_text"]
        assert "[@lovelace2024]" in rr_body["rewritten_text"]


def test_gap_hypothesis_and_scale_proposal_with_bridging_neighbor(
    temp_settings: Settings,
    local_embedder: LocalHashEmbedder,
    tmp_path: Path,
) -> None:
    extractor = StubLLMExtractor()
    app = create_app(
        settings=temp_settings,
        llm_extractor=extractor,
        embedder=local_embedder,
        chat_client=StubChatClient(fail=True),
    )

    with TestClient(app) as client:
        # A <-> B ve B <-> C yükle -> (A, C) boşluğunda B aracı olmalı
        _ingest_paper(
            client,
            tmp_path / "ab.pdf",
            extractor,
            title="Autonomy to Engagement",
            vars_pair=("Job Autonomy", "Work Engagement"),
        )
        _ingest_paper(
            client,
            tmp_path / "bc.pdf",
            extractor,
            title="Engagement to Retention",
            vars_pair=("Work Engagement", "Employee Retention"),
        )
        graph = client.get("/api/v1/graph").json()
        vars_by_name = {n["display_label"]: n["variable_id"] for n in graph["nodes"]}
        src_id = vars_by_name["Job Autonomy"]
        tgt_id = vars_by_name["Employee Retention"]

        prop = client.post(
            "/api/v1/graph/gaps/propose",
            json={
                "source_variable_id": src_id,
                "target_variable_id": tgt_id,
                "use_llm": False,
            },
        )
        assert prop.status_code == 200
        body = prop.json()
        assert body["mode_used"] == "deterministic"
        assert body["bridging_variables"] == ["Work Engagement"]
        assert len(body["research_questions"]) >= 2
        assert any(h["mediator_or_moderator"] == "Work Engagement" for h in body["hypotheses"])
        assert len(body["recommended_scales"]) >= 1
        assert body["recommended_scales"][0]["cronbach_alpha"] == 0.89
