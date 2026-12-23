from __future__ import annotations

import json
import re
from typing import Any, Literal

from app.core.i18n import Locale, resolve_locale, t
from app.db.repository import WebResearchRepository as ResearchRepository
from app.db.vector_store import EmbeddingProvider, WebVectorStore as VectorStore
from app.models.schemas import (
    GroundingStatus,
    QAAnswerResponse,
    QAAskRequest,
    QACitation,
)
from app.services.chat_client import ChatLLMClient

_QA_STOPWORDS = {
    "the",
    "and",
    "for",
    "with",
    "from",
    "that",
    "this",
    "what",
    "which",
    "how",
    "does",
    "between",
    "about",
    "are",
    "were",
    "was",
    "have",
    "has",
    "into",
    "ile",
    "için",
    "nedir",
    "nasıl",
    "hangi",
    "olan",
    "arasında",
    "ve",
    "bu",
    "bir",
}


def _query_tokens(text: str) -> set[str]:
    tokens = set(re.findall(r"[a-zçğıöşü0-9]{3,}", text.lower()))
    return {tok for tok in tokens if tok not in _QA_STOPWORDS}


class QAService:
    """Hybrid FTS5 + SQLite + LanceDB grounded literature Q&A engine."""

    def __init__(
        self,
        repo: ResearchRepository,
        vector_store: VectorStore,
        embedder: EmbeddingProvider,
        chat_client: ChatLLMClient | None = None,
    ) -> None:
        self.repo = repo
        self.vector_store = vector_store
        self.embedder = embedder
        self.chat_client = chat_client

    def answer_question(self, req: QAAskRequest, *, locale: Locale = "en") -> QAAnswerResponse:
        active_locale = resolve_locale(explicit=req.locale, default=locale)
        allowed_ids = self.repo.list_allowed_paper_ids(req.project_id)
        snapshot = self.repo.fetch_critic_evidence_snapshot()

        papers_by_id: dict[str, dict[str, Any]] = {
            pid: p
            for pid, p in snapshot.papers_by_id.items()
            if allowed_ids is None or pid in allowed_ids
        }
        q_tokens = _query_tokens(req.question)

        if not papers_by_id:
            return QAAnswerResponse(
                question=req.question,
                answer_markdown=t(active_locale, "qa.no_evidence"),
                citations=[],
                mode_used="extractive",
                model_used="hybrid-fts-lancedb",
                project_id=req.project_id,
            )

        candidates: list[dict[str, Any]] = []

        # 1. SQLite claims_fts araması
        for row in self.repo.search_claims_fts(req.question, project_id=req.project_id, limit=8):
            pid = str(row["paper_id"])
            if pid not in papers_by_id:
                continue
            snippet = (row.get("quote_snippet") or row.get("claim_text") or "").strip()
            c_tokens = _query_tokens(f"{row.get('claim_text', '')} {snippet}")
            overlap = len(q_tokens & c_tokens) / max(1, len(q_tokens)) if q_tokens else 0.5
            score = min(1.0, 0.55 + overlap * 0.45)
            candidates.append(
                {
                    "paper_id": pid,
                    "page_number": int(row["page_number"]),
                    "source_type": "claim",
                    "quote_snippet": snippet[:280],
                    "grounding_status": row.get("grounding_status") or "unverified",
                    "relevance_score": round(score, 3),
                }
            )

        # 2. İlişkiler (causal/statistical sorgular)
        var_labels = {v["id"]: v["display_label"] for v in snapshot.variables}
        for rel in snapshot.relationships:
            pid = str(rel["paper_id"])
            if pid not in papers_by_id:
                continue
            s_lbl = var_labels.get(rel["source_variable_id"], "")
            t_lbl = var_labels.get(rel["target_variable_id"], "")
            rel_text = f"{s_lbl} {t_lbl} {rel['direction']} {rel.get('statistical_method') or ''} {rel.get('quote_snippet') or ''}"
            r_tokens = _query_tokens(rel_text)
            overlap_cnt = len(q_tokens & r_tokens)
            if overlap_cnt == 0:
                continue
            eff = f", {rel.get('effect_metric') or 'effect'}={rel['effect_size']}" if rel.get("effect_size") is not None else ""
            summary = f"{s_lbl} -> {t_lbl} ({rel['direction']}{eff})"
            quote = (rel.get("quote_snippet") or summary).strip()
            score = min(1.0, 0.5 + (overlap_cnt / max(1, len(q_tokens))) * 0.5)
            candidates.append(
                {
                    "paper_id": pid,
                    "page_number": int(rel["page_number"]),
                    "source_type": "relationship",
                    "quote_snippet": quote[:280],
                    "grounding_status": rel.get("grounding_status") or "unverified",
                    "relevance_score": round(score, 3),
                }
            )

        # 3. LanceDB tam metin parça araması
        try:
            q_vec = self.embedder.embed_texts([req.question])[0]
            vec_hits = self.vector_store.search_paper_chunks(q_vec, limit=12)
        except Exception:
            vec_hits = []

        for hit in vec_hits:
            pid = str(hit.get("paper_id") or "")
            if pid not in papers_by_id:
                continue
            text_val = str(hit.get("text") or "").strip()
            if not text_val:
                continue
            h_tokens = _query_tokens(text_val)
            overlap = len(q_tokens & h_tokens) / max(1, len(q_tokens)) if q_tokens else 0.25
            dist = float(hit.get("_distance") or 0.0)
            sim = 1.0 / (1.0 + max(0.0, dist))
            score = round(min(1.0, sim * 0.55 + overlap * 0.45), 3)
            if q_tokens and overlap == 0 and sim < 0.55:
                continue
            candidates.append(
                {
                    "paper_id": pid,
                    "page_number": max(1, int(hit.get("page_number") or 1)),
                    "source_type": "chunk",
                    "quote_snippet": text_val[:280],
                    "grounding_status": "verified",
                    "relevance_score": score,
                }
            )

        # Tekilleştir & sırala
        candidates.sort(key=lambda c: (-c["relevance_score"], c["source_type"]))
        deduped: list[QACitation] = []
        seen: set[tuple[str, int, str]] = set()
        for item in candidates:
            key = (item["paper_id"], item["page_number"], item["source_type"])
            if key in seen:
                continue
            seen.add(key)
            paper = papers_by_id[item["paper_id"]]
            authors = json.loads(paper.get("authors_json") or "[]")
            deduped.append(
                QACitation(
                    citation_index=len(deduped) + 1,
                    paper_id=item["paper_id"],
                    paper_title=paper["title"],
                    authors=authors if isinstance(authors, list) else [],
                    year=paper.get("year"),
                    citation_key=paper.get("citation_key"),
                    page_number=item["page_number"],
                    quote_snippet=item["quote_snippet"],
                    source_type=item["source_type"],
                    grounding_status=GroundingStatus(item["grounding_status"]),
                    relevance_score=item["relevance_score"],
                )
            )
            if len(deduped) >= req.max_sources:
                break

        if not deduped:
            return QAAnswerResponse(
                question=req.question,
                answer_markdown=t(active_locale, "qa.no_evidence"),
                citations=[],
                mode_used="extractive",
                model_used="hybrid-fts-lancedb",
                project_id=req.project_id,
            )

        mode_used: Literal["llm", "extractive", "extractive_fallback"] = "extractive"
        model_used = "hybrid-fts-lancedb"
        answer_markdown: str | None = None

        if req.use_llm and self.chat_client is not None:
            try:
                answer_markdown = self._ask_llm(req, deduped, active_locale)
                mode_used = "llm"
                model_used = self.chat_client.model_name
            except Exception:
                mode_used = "extractive_fallback"

        if not answer_markdown:
            answer_markdown = self._build_extractive_answer(deduped, active_locale)

        return QAAnswerResponse(
            question=req.question,
            answer_markdown=answer_markdown,
            citations=deduped,
            mode_used=mode_used,
            model_used=model_used,
            project_id=req.project_id,
        )

    def _ask_llm(
        self, req: QAAskRequest, citations: list[QACitation], locale: Locale
    ) -> str:
        assert self.chat_client is not None
        lang_instr = "Respond in Turkish." if locale == "tr" else "Respond in English."
        evidence_lines = []
        for c in citations:
            cite_tag = f"@{c.citation_key}" if c.citation_key else c.paper_title[:32]
            evidence_lines.append(
                f"[{c.citation_index}] ({cite_tag}, p. {c.page_number}, {c.source_type}): \"{c.quote_snippet}\""
            )
        history_block = ""
        if req.history:
            turns = [f"{turn.role.upper()}: {turn.content}" for turn in req.history[-4:]]
            history_block = "\n\nRecent conversation:\n" + "\n".join(turns)

        system_prompt = (
            "You are a grounded academic research assistant. "
            f"{lang_instr} "
            "Answer strictly using ONLY the numbered evidence passages below. "
            "Cite inline using [1], [2], etc. NEVER invent external studies, statistics, or page numbers."
        )
        user_prompt = (
            f"Question: {req.question}{history_block}\n\n"
            "Evidence Passages:\n" + "\n".join(evidence_lines)
        )
        return self.chat_client.complete(system_prompt, user_prompt, json_mode=False, temperature=0.2)

    @staticmethod
    def _build_extractive_answer(citations: list[QACitation], locale: Locale) -> str:
        header = t(locale, "qa.extractive_intro", count=len(citations))
        bullets: list[str] = []
        page_prefix = "s." if locale == "tr" else "p."
        for c in citations:
            author_label = c.authors[0].split()[-1] if c.authors else (c.citation_key or c.paper_title[:28])
            yr = str(c.year) if c.year else ("t.y." if locale == "tr" else "n.d.")
            bullets.append(
                f"- **[{c.citation_index}] {author_label} ({yr}, {page_prefix} {c.page_number})**: {c.quote_snippet}"
            )
        return f"{header}\n\n" + "\n".join(bullets)
