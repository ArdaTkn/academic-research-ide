from __future__ import annotations

from typing import Literal

from app.core.i18n import Locale, resolve_locale, t
from app.db.repository import WebResearchRepository as ResearchRepository
from app.models.schemas import (
    GapProposalRequest,
    GapProposalResponse,
    ProposedHypothesis,
    RecommendedScaleItem,
)
from app.services.chat_client import ChatLLMClient, extract_json_object


class HypothesisService:
    """Generates research questions, testable hypotheses, and validated scale recommendations for a graph gap."""

    def __init__(
        self,
        repo: ResearchRepository,
        chat_client: ChatLLMClient | None = None,
    ) -> None:
        self.repo = repo
        self.chat_client = chat_client

    def propose_for_gap(
        self, req: GapProposalRequest, *, locale: Locale = "en"
    ) -> GapProposalResponse:
        active_locale = resolve_locale(explicit=req.locale, default=locale)
        ctx = self.repo.fetch_gap_context(
            req.source_variable_id,
            req.target_variable_id,
            project_id=req.project_id,
        )
        src = ctx["source"]
        tgt = ctx["target"]
        direct_count: int = ctx["direct_count"]
        bridging_labels: list[str] = ctx["bridging_labels"]
        top_methods: list[str] = ctx["top_methods"]

        recommended_scales = [
            RecommendedScaleItem(
                scale_id=str(s["id"]),
                scale_name=str(s["name"]),
                variable_label=str(s.get("variable_label") or src.display_label),
                paper_id=str(s["paper_id"]),
                paper_title=str(s["paper_title"]),
                citation_key=s.get("citation_key"),
                cronbach_alpha=s.get("cronbach_alpha"),
                item_count=s.get("item_count"),
                page_number=int(s["page_number"]),
            )
            for s in ctx["scales"]
        ]

        mode_used: Literal["llm", "deterministic"] = "deterministic"
        model_used = "gap-hypothesis-deterministic"
        rqs: list[str] = []
        hyps: list[ProposedHypothesis] = []
        method_suggestion = ""

        if req.use_llm and self.chat_client is not None:
            try:
                raw = self._ask_llm(
                    src_label=src.display_label,
                    tgt_label=tgt.display_label,
                    bridging=bridging_labels,
                    top_methods=top_methods,
                    scales=recommended_scales,
                    locale=active_locale,
                )
                parsed = extract_json_object(raw)
                if parsed:
                    raw_rqs = [str(x).strip() for x in parsed.get("research_questions", []) if str(x).strip()]
                    raw_hyps = []
                    for idx, item in enumerate(parsed.get("hypotheses", []), start=1):
                        if not isinstance(item, dict) or not str(item.get("statement") or "").strip():
                            continue
                        raw_hyps.append(
                            ProposedHypothesis(
                                code=str(item.get("code") or f"H{idx}"),
                                statement=str(item["statement"]).strip(),
                                rationale=str(item.get("rationale") or "").strip() or "-",
                                mediator_or_moderator=(
                                    str(item["mediator_or_moderator"]).strip()
                                    if item.get("mediator_or_moderator")
                                    else None
                                ),
                            )
                        )
                    raw_method = str(parsed.get("suggested_methodology") or "").strip()
                    if raw_rqs and raw_hyps:
                        rqs = raw_rqs[:4]
                        hyps = raw_hyps[:4]
                        method_suggestion = raw_method
                        mode_used = "llm"
                        model_used = self.chat_client.model_name
            except Exception:
                pass

        if not rqs or not hyps:
            rqs = [
                t(active_locale, "gap_propose.rq1", src=src.display_label, tgt=tgt.display_label),
                t(active_locale, "gap_propose.rq2", src=src.display_label, tgt=tgt.display_label),
            ]
            hyps = [
                ProposedHypothesis(
                    code="H1",
                    statement=t(active_locale, "gap_propose.h1", src=src.display_label, tgt=tgt.display_label),
                    rationale=t(
                        active_locale,
                        "gap_propose.h1_rat",
                        direct=direct_count,
                        neighbors=len(bridging_labels),
                    ),
                ),
                ProposedHypothesis(
                    code="H2",
                    statement=t(active_locale, "gap_propose.h2", src=src.display_label, tgt=tgt.display_label),
                    rationale=t(active_locale, "gap_propose.h2_rat"),
                ),
            ]
            if bridging_labels:
                bridge = bridging_labels[0]
                hyps.append(
                    ProposedHypothesis(
                        code="H3",
                        statement=t(
                            active_locale,
                            "gap_propose.h_med",
                            src=src.display_label,
                            tgt=tgt.display_label,
                            bridge=bridge,
                        ),
                        rationale=t(active_locale, "gap_propose.h_med_rat", bridge=bridge),
                        mediator_or_moderator=bridge,
                    )
                )

        if not method_suggestion:
            default_methods = "SEM / multi-wave survey" if active_locale == "en" else "YEM (SEM) / çok zamanlı anket tasarımı"
            methods_text = ", ".join(top_methods) if top_methods else default_methods
            method_suggestion = t(active_locale, "gap_propose.method", methods_text=methods_text)

        return GapProposalResponse(
            source_variable_id=src.id,
            source_label=src.display_label,
            target_variable_id=tgt.id,
            target_label=tgt.display_label,
            research_questions=rqs,
            hypotheses=hyps,
            bridging_variables=bridging_labels,
            recommended_scales=recommended_scales,
            suggested_methodology=method_suggestion,
            mode_used=mode_used,
            model_used=model_used,
        )

    def _ask_llm(
        self,
        *,
        src_label: str,
        tgt_label: str,
        bridging: list[str],
        top_methods: list[str],
        scales: list[RecommendedScaleItem],
        locale: Locale,
    ) -> str:
        assert self.chat_client is not None
        lang = "Turkish" if locale == "tr" else "English"
        scale_summary = ", ".join(
            f"{s.scale_name} (alpha={s.cronbach_alpha if s.cronbach_alpha is not None else 'n/a'})"
            for s in scales[:4]
        ) or "none recorded"
        system_prompt = (
            f"You are a research methodology advisor. Respond ONLY in JSON in {lang}. "
            'Return {"research_questions": ["..."], "hypotheses": [{"code": "H1", "statement": "...", "rationale": "...", "mediator_or_moderator": null}], "suggested_methodology": "..."}.'
        )
        user_prompt = (
            f"Construct A: {src_label}\n"
            f"Construct B: {tgt_label}\n"
            f"Bridging neighbor concepts in graph: {', '.join(bridging) or 'none'}\n"
            f"Statistical methods in local pool: {', '.join(top_methods) or 'none'}\n"
            f"Validated scales in pool: {scale_summary}"
        )
        return self.chat_client.complete(system_prompt, user_prompt, json_mode=True, temperature=0.3)
