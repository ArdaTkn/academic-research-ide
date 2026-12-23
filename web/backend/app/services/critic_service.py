from __future__ import annotations

import hashlib
import json
import re
import uuid
from dataclasses import dataclass
from typing import Any, Literal

from app.core.i18n import Locale, resolve_locale, t
from app.db.repository import WebResearchRepository as ResearchRepository, utc_now_iso
from app.db.vector_store import EmbeddingProvider, WebVectorStore as VectorStore
from app.models.schemas import (
    AuditFinding,
    AuditFindingType,
    AuditOverallStatus,
    AuditParagraphRequest,
    AuditResult,
    RelationshipDirection,
    RewriteParagraphRequest,
    RewriteParagraphResponse,
    Severity,
    StyleProfile,
)
from app.pipeline.normalizer import normalize_variable_key
from app.services.chat_client import ChatLLMClient, extract_json_object

POSITIVE_MARKERS = (
    "increase",
    "increases",
    "increased",
    "positively",
    "positive",
    "boost",
    "boosts",
    "boosted",
    "elevate",
    "elevated",
    "enhance",
    "enhances",
    "enhanced",
    "improve",
    "improves",
    "improved",
    "higher",
    "artır",
    "arttır",
    "pozitif",
    "olumlu",
    "yükselt",
    "güçlendir",
)
NEGATIVE_MARKERS = (
    "decrease",
    "decreases",
    "decreased",
    "negatively",
    "negative",
    "reduce",
    "reduces",
    "reduced",
    "lower",
    "lowers",
    "lowered",
    "harm",
    "harms",
    "inhibit",
    "diminish",
    "azalt",
    "negatif",
    "olumsuz",
    "düşür",
    "zayıflat",
)
INSIGNIFICANT_MARKERS = (
    "no significant",
    "not significant",
    "insignificant",
    "no effect",
    "unrelated",
    "anlamlı değil",
    "anlamsız",
    "etkisi yok",
    "ilişkisiz",
)

EMPIRICAL_ASSERTION_MARKERS = (
    *POSITIVE_MARKERS,
    *NEGATIVE_MARKERS,
    *INSIGNIFICANT_MARKERS,
    "predict",
    "predicts",
    "predicted",
    "associate",
    "associated",
    "correlate",
    "correlated",
    "cause",
    "causes",
    "caused",
    "mediate",
    "mediates",
    "moderate",
    "moderates",
    "show",
    "shows",
    "found",
    "demonstrate",
    "etkile",
    "yordar",
    "yordamaktadır",
    "ilişkili",
    "bulunmuştur",
    "göstermektedir",
    "kanıtla",
)

ABSOLUTIST_MARKERS = (
    "always",
    "never",
    "definitely",
    "undoubtedly",
    "proves",
    "proven",
    "100%",
    "kesinlikle",
    "şüphesiz",
    "her zaman",
    "asla",
    "kanıtlamaktadır",
)

CITATION_INLINE_RE = re.compile(
    r"\([A-ZÇĞİÖŞÜ][^()]*\d{4}[^()]*\)"
    r"|\[\d+(?:\s*[-–,]\s*\d+)*\]"
    r"|\[@[A-Za-z0-9_.:-]+(?:\s*,\s*[^;\]]+)?(?:\s*;\s*@[A-Za-z0-9_.:-]+(?:\s*,\s*[^;\]]+)?)*\]"
)

STOPWORDS = {
    "the",
    "and",
    "for",
    "that",
    "with",
    "from",
    "this",
    "these",
    "those",
    "have",
    "has",
    "are",
    "was",
    "were",
    "been",
    "into",
    "across",
    "between",
    "study",
    "studies",
    "paper",
    "ve",
    "ile",
    "için",
    "olan",
    "olarak",
    "üzerinde",
    "arasında",
    "bir",
    "bu",
}


@dataclass(slots=True)
class CriticEvidenceSnapshot:
    papers_by_id: dict[str, dict[str, Any]]
    variables: list[dict[str, Any]]
    relationships: list[dict[str, Any]]
    claims: list[dict[str, Any]]


def _tokenize_content(text: str) -> set[str]:
    tokens = set(re.findall(r"[a-zçğıöşü0-9]{3,}", text.lower()))
    return {t for t in tokens if t not in STOPWORDS}


def _detect_direction(sentence_lower: str) -> RelationshipDirection | None:
    if any(m in sentence_lower for m in INSIGNIFICANT_MARKERS):
        return RelationshipDirection.INSIGNIFICANT
    has_pos = any(re.search(rf"\b{re.escape(m)}", sentence_lower) for m in POSITIVE_MARKERS)
    has_neg = any(re.search(rf"\b{re.escape(m)}", sentence_lower) for m in NEGATIVE_MARKERS)
    if has_pos and not has_neg:
        return RelationshipDirection.POSITIVE
    if has_neg and not has_pos:
        return RelationshipDirection.NEGATIVE
    if has_pos and has_neg:
        return RelationshipDirection.MIXED
    return None


def _is_empirical_sentence(sentence_lower: str) -> bool:
    return any(m in sentence_lower for m in EMPIRICAL_ASSERTION_MARKERS)


def _directions_oppose(claimed: RelationshipDirection, observed: RelationshipDirection) -> bool:
    if claimed == RelationshipDirection.POSITIVE and observed in (
        RelationshipDirection.NEGATIVE,
        RelationshipDirection.INSIGNIFICANT,
    ):
        return True
    if claimed == RelationshipDirection.NEGATIVE and observed in (
        RelationshipDirection.POSITIVE,
        RelationshipDirection.INSIGNIFICANT,
    ):
        return True
    if claimed == RelationshipDirection.INSIGNIFICANT and observed in (
        RelationshipDirection.POSITIVE,
        RelationshipDirection.NEGATIVE,
    ):
        return True
    return False


def _format_citation_suggestion(paper: dict[str, Any], page_number: int | None, locale: Locale = "en") -> str:
    authors = json.loads(paper.get("authors_json") or "[]")
    first_author = authors[0].split()[-1] if authors and isinstance(authors[0], str) and authors[0].strip() else paper["title"][:24]
    year = paper.get("year") or ("t.y." if locale == "tr" else "n.d.")
    page_part = t(locale, "critic.page_part", page=page_number) if page_number else ""
    return t(locale, "critic.citation_suggestion", author=first_author, year=year, page_part=page_part)


class CriticService:
    """Cross-checks draft paragraphs against SQLite evidence, LanceDB chunks, and active style."""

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

    def audit_paragraph(self, draft_id: str, req: AuditParagraphRequest, *, locale: Locale = "en") -> AuditResult:
        active_locale = resolve_locale(explicit=req.locale, default=locale)
        draft = self.repo.get_draft(draft_id)
        style_profile = self._resolve_style_profile(req.style_profile_id or draft.style_profile_id)
        pool_fp = self.repo.get_pool_fingerprint()

        normalized_text = req.paragraph_text.strip()
        cache_key_raw = f"{normalized_text}|{style_profile.id if style_profile else 'none'}|{pool_fp}|{active_locale}|{req.mode}"
        paragraph_hash = hashlib.sha256(cache_key_raw.encode("utf-8")).hexdigest()

        if not req.force_refresh:
            cached = self.repo.get_cached_audit_result(draft_id, paragraph_hash)
            if cached is not None:
                return cached

        snapshot = self.repo.fetch_critic_evidence_snapshot()
        sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", normalized_text) if s.strip()]
        if not sentences:
            sentences = [normalized_text]

        audit_result_id = str(uuid.uuid4())
        now = utc_now_iso()
        findings: list[AuditFinding] = []

        # Değişken eşleştirme kalıplarını hazırla
        var_patterns: list[tuple[str, str, list[str]]] = []
        for var in snapshot.variables:
            aliases = json.loads(var.get("aliases_json") or "[]")
            terms = [var["canonical_name"], var["display_label"], *aliases]
            cleaned_terms = sorted({t.strip() for t in terms if isinstance(t, str) and len(t.strip()) >= 2}, key=len, reverse=True)
            var_patterns.append((var["id"], var["display_label"], cleaned_terms))

        empirical_sentences = 0
        supported_sentences = 0
        contradicted_sentences = 0
        has_inline_citation = bool(CITATION_INLINE_RE.search(normalized_text))

        for sentence in sentences:
            sent_lower = sentence.lower()
            sent_norm = normalize_variable_key(sentence)
            matched_var_ids: list[str] = []
            for vid, _label, terms in var_patterns:
                for term in terms:
                    t_norm = normalize_variable_key(term)
                    if t_norm and re.search(rf"\b{re.escape(t_norm)}\b", sent_norm):
                        matched_var_ids.append(vid)
                        break

            claimed_dir = _detect_direction(sent_lower)
            is_empirical = _is_empirical_sentence(sent_lower) or claimed_dir is not None or len(matched_var_ids) >= 2
            if not is_empirical:
                continue

            empirical_sentences += 1
            sent_has_support = False
            sent_has_contradiction = False
            matched_var_set = set(matched_var_ids)

            # 1. SQLite Relationships Çapraz Kontrolü
            if len(matched_var_set) >= 2:
                matching_rels = [
                    r
                    for r in snapshot.relationships
                    if r["source_variable_id"] in matched_var_set
                    and r["target_variable_id"] in matched_var_set
                    and r["source_variable_id"] != r["target_variable_id"]
                ]
                for rel in matching_rels:
                    obs_dir = RelationshipDirection(rel["direction"])
                    paper = snapshot.papers_by_id.get(rel["paper_id"])
                    paper_title = paper["title"] if paper else t(active_locale, "critic.unknown_paper")

                    if claimed_dir is not None and _directions_oppose(claimed_dir, obs_dir):
                        sent_has_contradiction = True
                        findings.append(
                            AuditFinding(
                                id=str(uuid.uuid4()),
                                audit_result_id=audit_result_id,
                                finding_type=AuditFindingType.CONTRADICTION,
                                severity=Severity.ERROR,
                                excerpt=sentence,
                                explanation=t(
                                    active_locale,
                                    "critic.contradiction",
                                    claimed=claimed_dir.value,
                                    paper=paper_title,
                                    observed=obs_dir.value,
                                    page=rel["page_number"],
                                ),
                                suggestion=t(active_locale, "critic.contradiction_suggestion"),
                                related_paper_id=rel["paper_id"],
                                related_claim_id=None,
                                related_relationship_id=rel["id"],
                                page_number=rel["page_number"],
                                quote_snippet=rel["quote_snippet"],
                                is_dismissed=False,
                                created_at=now,
                            )
                        )
                    else:
                        sent_has_support = True
                        findings.append(
                            AuditFinding(
                                id=str(uuid.uuid4()),
                                audit_result_id=audit_result_id,
                                finding_type=AuditFindingType.SUPPORTING_EVIDENCE,
                                severity=Severity.INFO,
                                excerpt=sentence,
                                explanation=t(
                                    active_locale,
                                    "critic.support_rel",
                                    paper=paper_title,
                                    page=rel["page_number"],
                                    observed=obs_dir.value,
                                ),
                                suggestion=(
                                    _format_citation_suggestion(paper, rel["page_number"], active_locale)
                                    if paper
                                    else None
                                ),
                                related_paper_id=rel["paper_id"],
                                related_claim_id=None,
                                related_relationship_id=rel["id"],
                                page_number=rel["page_number"],
                                quote_snippet=rel["quote_snippet"],
                                is_dismissed=False,
                                created_at=now,
                            )
                        )
                        if not has_inline_citation and paper:
                            findings.append(
                                AuditFinding(
                                    id=str(uuid.uuid4()),
                                    audit_result_id=audit_result_id,
                                    finding_type=AuditFindingType.MISSING_CITATION,
                                    severity=Severity.WARNING,
                                    excerpt=sentence,
                                    explanation=t(
                                        active_locale,
                                        "critic.missing_cite_rel",
                                        paper=paper_title,
                                        page=rel["page_number"],
                                    ),
                                    suggestion=_format_citation_suggestion(paper, rel["page_number"], active_locale),
                                    related_paper_id=rel["paper_id"],
                                    related_claim_id=None,
                                    related_relationship_id=rel["id"],
                                    page_number=rel["page_number"],
                                    quote_snippet=rel["quote_snippet"],
                                    is_dismissed=False,
                                    created_at=now,
                                )
                            )

            # 2. İlişki eşleşmesi yoksa SQLite Claims + LanceDB hibrit kontrolü
            if not sent_has_support and not sent_has_contradiction:
                sent_tokens = _tokenize_content(sentence)
                best_claim: dict[str, Any] | None = None
                best_overlap = 0.0
                for claim in snapshot.claims:
                    c_tokens = _tokenize_content(claim["claim_text"])
                    if not sent_tokens or not c_tokens:
                        continue
                    overlap = len(sent_tokens & c_tokens) / max(1, min(len(sent_tokens), len(c_tokens)))
                    if overlap >= 0.45 and len(sent_tokens & c_tokens) >= 2 and overlap > best_overlap:
                        best_overlap = overlap
                        best_claim = claim

                if best_claim is not None:
                    paper = snapshot.papers_by_id.get(best_claim["paper_id"])
                    paper_title = paper["title"] if paper else t(active_locale, "critic.unknown_paper")
                    sent_has_support = True
                    findings.append(
                        AuditFinding(
                            id=str(uuid.uuid4()),
                            audit_result_id=audit_result_id,
                            finding_type=AuditFindingType.SUPPORTING_EVIDENCE,
                            severity=Severity.INFO,
                            excerpt=sentence,
                            explanation=t(
                                active_locale,
                                "critic.support_claim",
                                paper=paper_title,
                                page=best_claim["page_number"],
                            ),
                            suggestion=(
                                _format_citation_suggestion(paper, best_claim["page_number"], active_locale)
                                if paper
                                else None
                            ),
                            related_paper_id=best_claim["paper_id"],
                            related_claim_id=best_claim["id"],
                            related_relationship_id=None,
                            page_number=best_claim["page_number"],
                            quote_snippet=best_claim["quote_snippet"] or best_claim["claim_text"],
                            is_dismissed=False,
                            created_at=now,
                        )
                    )
                    if not has_inline_citation and paper:
                        findings.append(
                            AuditFinding(
                                id=str(uuid.uuid4()),
                                audit_result_id=audit_result_id,
                                finding_type=AuditFindingType.MISSING_CITATION,
                                severity=Severity.WARNING,
                                excerpt=sentence,
                                explanation=t(
                                    active_locale,
                                    "critic.missing_cite_claim",
                                    paper=paper_title,
                                    page=best_claim["page_number"],
                                ),
                                suggestion=_format_citation_suggestion(paper, best_claim["page_number"], active_locale),
                                related_paper_id=best_claim["paper_id"],
                                related_claim_id=best_claim["id"],
                                related_relationship_id=None,
                                page_number=best_claim["page_number"],
                                quote_snippet=best_claim["quote_snippet"] or best_claim["claim_text"],
                                is_dismissed=False,
                                created_at=now,
                            )
                        )
                elif snapshot.papers_by_id:
                    # LanceDB chunk araması — sadece gerçek yüksek token örtüşmesi varsa kabul et
                    vec_hits = self._search_verified_chunks(sentence, sent_tokens, snapshot.papers_by_id)
                    if vec_hits:
                        top_hit = vec_hits[0]
                        paper = snapshot.papers_by_id[top_hit["paper_id"]]
                        sent_has_support = True
                        findings.append(
                            AuditFinding(
                                id=str(uuid.uuid4()),
                                audit_result_id=audit_result_id,
                                finding_type=AuditFindingType.SUPPORTING_EVIDENCE,
                                severity=Severity.INFO,
                                excerpt=sentence,
                                explanation=t(
                                    active_locale,
                                    "critic.support_chunk",
                                    paper=paper["title"],
                                    page=int(top_hit["page_number"]),
                                ),
                                suggestion=_format_citation_suggestion(
                                    paper, int(top_hit["page_number"]), active_locale
                                ),
                                related_paper_id=str(top_hit["paper_id"]),
                                related_claim_id=None,
                                related_relationship_id=None,
                                page_number=int(top_hit["page_number"]),
                                quote_snippet=str(top_hit["text"])[:240],
                                is_dismissed=False,
                                created_at=now,
                            )
                        )

            if sent_has_contradiction:
                contradicted_sentences += 1
            elif sent_has_support:
                supported_sentences += 1
            else:
                # Havuzda destekleyici kayıt yoksa ASLA uydurma kaynak/sayfa üretme
                findings.append(
                    AuditFinding(
                        id=str(uuid.uuid4()),
                        audit_result_id=audit_result_id,
                        finding_type=AuditFindingType.UNSUPPORTED_CLAIM,
                        severity=Severity.WARNING,
                        excerpt=sentence,
                        explanation=t(active_locale, "critic.unsupported"),
                        suggestion=t(active_locale, "critic.unsupported_suggestion"),
                        related_paper_id=None,
                        related_claim_id=None,
                        related_relationship_id=None,
                        page_number=None,
                        quote_snippet=None,
                        is_dismissed=False,
                        created_at=now,
                    )
                )

        # 3. Stil Profili Uyumu Denetimi
        style_score, style_findings = self._evaluate_style(
            sentences=sentences,
            style_profile=style_profile,
            audit_result_id=audit_result_id,
            now=now,
            locale=active_locale,
        )
        findings.extend(style_findings)

        # 4. İki Kademeli Derin LLM Denetçi (req.mode == "deep")
        model_used = "hybrid-sqlite-lancedb-critic"
        if req.mode == "deep":
            if self.chat_client is not None:
                try:
                    deep_findings = self._run_deep_llm_critique(
                        paragraph=normalized_text,
                        snapshot=snapshot,
                        style_profile=style_profile,
                        audit_result_id=audit_result_id,
                        now=now,
                        locale=active_locale,
                    )
                    findings.extend(deep_findings)
                    model_used = f"deep:{self.chat_client.model_name}"
                except Exception:
                    model_used = "hybrid-heuristic-v1 (deep-fallback)"
            else:
                model_used = "hybrid-heuristic-v1 (deep-fallback)"

        if empirical_sentences == 0:
            evidence_score = 1.0
        else:
            evidence_score = round(supported_sentences / empirical_sentences, 3)

        if contradicted_sentences > 0 or any(f.finding_type == AuditFindingType.CONTRADICTION for f in findings):
            overall_status = AuditOverallStatus.CONTRADICTED
        elif empirical_sentences > 0 and supported_sentences == 0:
            overall_status = AuditOverallStatus.UNSUPPORTED
        elif any(f.finding_type in (AuditFindingType.UNSUPPORTED_CLAIM, AuditFindingType.MISSING_CITATION, AuditFindingType.STYLE_DEVIATION) for f in findings):
            overall_status = AuditOverallStatus.WARNING
        else:
            overall_status = AuditOverallStatus.SUPPORTED

        summary = t(
            active_locale,
            "critic.summary",
            empirical=empirical_sentences,
            supported=supported_sentences,
            contradicted=contradicted_sentences,
            unsupported=sum(1 for f in findings if f.finding_type == AuditFindingType.UNSUPPORTED_CLAIM),
        )

        result = AuditResult(
            id=audit_result_id,
            draft_id=draft_id,
            paragraph_index=req.paragraph_index,
            paragraph_hash=paragraph_hash,
            paragraph_text=normalized_text,
            overall_status=overall_status,
            style_alignment_score=style_score,
            evidence_coverage_score=evidence_score,
            summary=summary,
            model_used=model_used,
            findings=findings,
            created_at=now,
        )
        return self.repo.save_audit_result(result)

    def _run_deep_llm_critique(
        self,
        *,
        paragraph: str,
        snapshot: CriticEvidenceSnapshot,
        style_profile: StyleProfile | None,
        audit_result_id: str,
        now: str,
        locale: Locale,
    ) -> list[AuditFinding]:
        assert self.chat_client is not None
        evidence_brief = [
            f"paper_id={c['paper_id']} (p.{c['page_number']}): {c['claim_text']}"
            for c in snapshot.claims[:8]
        ]
        style_note = style_profile.system_prompt_summary if style_profile else "Standard academic prose"
        lang_hint = "Turkish" if locale == "tr" else "English"
        system_prompt = (
            f"You are an academic peer reviewer. Respond strictly in JSON ({lang_hint}). "
            'Return {"extra_findings": [{"finding_type": "unsupported_claim|contradiction|style_deviation|missing_citation|supporting_evidence", '
            '"severity": "info|warning|error", "excerpt": "...", "explanation": "...", "suggestion": "...", "related_paper_id": null}]}. '
            "Only reference a related_paper_id from the provided evidence list or set null."
        )
        user_prompt = (
            f"Paragraph:\n{paragraph}\n\n"
            f"Style baseline: {style_note}\n\n"
            "Pool evidence:\n" + ("\n".join(evidence_brief) or "No pool evidence")
        )
        raw = self.chat_client.complete(system_prompt, user_prompt, json_mode=True, temperature=0.15)
        parsed = extract_json_object(raw)
        if not parsed:
            return []

        valid_types = {e.value for e in AuditFindingType}
        valid_severities = {e.value for e in Severity}
        out: list[AuditFinding] = []
        for item in parsed.get("extra_findings", [])[:4]:
            if not isinstance(item, dict):
                continue
            ftype = str(item.get("finding_type") or "").strip()
            sev = str(item.get("severity") or "warning").strip()
            explanation = str(item.get("explanation") or "").strip()
            if ftype not in valid_types or sev not in valid_severities or not explanation:
                continue
            raw_pid = item.get("related_paper_id")
            safe_pid = str(raw_pid) if isinstance(raw_pid, str) and raw_pid in snapshot.papers_by_id else None
            out.append(
                AuditFinding(
                    id=str(uuid.uuid4()),
                    audit_result_id=audit_result_id,
                    finding_type=AuditFindingType(ftype),
                    severity=Severity(sev),
                    excerpt=str(item.get("excerpt") or paragraph[:140]).strip(),
                    explanation=explanation,
                    suggestion=str(item.get("suggestion")).strip() if item.get("suggestion") else None,
                    related_paper_id=safe_pid,
                    related_claim_id=None,
                    related_relationship_id=None,
                    page_number=None,
                    quote_snippet=None,
                    is_dismissed=False,
                    created_at=now,
                )
            )
        return out

    _HEDGING_REWRITES: tuple[tuple[str, str], ...] = (
        ("undoubtedly", "appears to"),
        ("definitely", "likely"),
        ("proves", "indicates"),
        ("proven", "supported"),
        ("always", "frequently"),
        ("never", "rarely"),
        ("100%", "largely"),
        ("kesinlikle", "büyük ölçüde"),
        ("kanıtlamaktadır", "işaret etmektedir"),
        ("her zaman", "çoğunlukla"),
        ("şüphesiz", "muhtemelen"),
        ("asla", "nadiren"),
    )

    def rewrite_paragraph(
        self,
        draft_id: str,
        req: RewriteParagraphRequest,
        *,
        locale: Locale = "en",
    ) -> RewriteParagraphResponse:
        active_locale = resolve_locale(explicit=req.locale, default=locale)
        draft = self.repo.get_draft(draft_id)
        style_profile = self._resolve_style_profile(req.style_profile_id or draft.style_profile_id)
        original = req.paragraph_text.strip()

        style_examples: list[str] = []
        if style_profile is not None:
            try:
                q_vec = self.embedder.embed_texts([original])[0]
                style_hits = self.vector_store.search_style_chunks(
                    q_vec, style_profile_id=style_profile.id, limit=3
                )
                style_examples = [
                    str(h.get("text") or "").strip()[:220]
                    for h in style_hits
                    if str(h.get("text") or "").strip()
                ]
            except Exception:
                style_examples = []

        if req.use_llm and self.chat_client is not None:
            try:
                lang_name = "Turkish" if active_locale == "tr" else "English"
                profile_desc = (
                    style_profile.system_prompt_summary
                    if style_profile
                    else "Academic peer-reviewed prose"
                )
                examples_block = (
                    "\n".join(f"- {ex}" for ex in style_examples)
                    if style_examples
                    else "No style chunks indexed"
                )
                system_prompt = (
                    f"You are an academic prose editor writing in {lang_name}. "
                    f"Rewrite goal: {req.goal}. Preserve ALL citation tokens like [@key] verbatim. "
                    'Respond ONLY in JSON: {"rewritten_text": "...", "rationale": "...", "changes_summary": ["..."]}.'
                )
                user_prompt = (
                    f"Target Style Profile:\n{profile_desc}\n\n"
                    f"Author's Past Style Excerpts:\n{examples_block}\n\n"
                    f"Paragraph to Rewrite:\n{original}"
                )
                raw = self.chat_client.complete(system_prompt, user_prompt, json_mode=True, temperature=0.25)
                parsed = extract_json_object(raw)
                if parsed and str(parsed.get("rewritten_text") or "").strip():
                    rewritten = str(parsed["rewritten_text"]).strip()
                    rationale = str(parsed.get("rationale") or t(active_locale, "rewrite.rule_rationale")).strip()
                    changes = [
                        str(c).strip()
                        for c in (parsed.get("changes_summary") or [])
                        if str(c).strip()
                    ]
                    return RewriteParagraphResponse(
                        draft_id=draft_id,
                        original_text=original,
                        rewritten_text=rewritten,
                        rationale=rationale,
                        changes_summary=changes,
                        style_examples_used=style_examples,
                        mode_used="llm",
                        model_used=self.chat_client.model_name,
                    )
            except Exception:
                pass

        # Kural tabanlı deterministik stil & hedging yedeği
        rewritten = original
        changes_summary: list[str] = []
        for bad, good in self._HEDGING_REWRITES:
            pattern = re.compile(rf"\b{re.escape(bad)}\b", re.IGNORECASE)
            if pattern.search(rewritten):
                rewritten = pattern.sub(good, rewritten)
                changes_summary.append(f"'{bad}' → '{good}'")

        if not changes_summary:
            changes_summary.append(t(active_locale, "rewrite.no_changes"))

        return RewriteParagraphResponse(
            draft_id=draft_id,
            original_text=original,
            rewritten_text=rewritten,
            rationale=t(active_locale, "rewrite.rule_rationale"),
            changes_summary=changes_summary,
            style_examples_used=style_examples,
            mode_used="rule_fallback",
            model_used="style-rule-fallback",
        )

    def _resolve_style_profile(self, style_profile_id: str | None) -> StyleProfile | None:
        if style_profile_id:
            return self.repo.get_style_profile(style_profile_id)
        return self.repo.get_active_style_profile()

    def _search_verified_chunks(
        self,
        sentence: str,
        sent_tokens: set[str],
        papers_by_id: dict[str, dict[str, Any]],
    ) -> list[dict[str, Any]]:
        if not sent_tokens:
            return []
        try:
            query_vec = self.embedder.embed_texts([sentence])[0]
            raw_hits = self.vector_store.search_paper_chunks(query_vec, limit=5)
        except Exception:
            return []

        verified: list[dict[str, Any]] = []
        for hit in raw_hits:
            pid = str(hit.get("paper_id") or "")
            if pid not in papers_by_id:
                continue
            chunk_tokens = _tokenize_content(str(hit.get("text") or ""))
            overlap_tokens = sent_tokens & chunk_tokens
            ratio = len(overlap_tokens) / max(1, len(sent_tokens))
            if len(overlap_tokens) >= 3 and ratio >= 0.45:
                verified.append(hit)
        return verified

    @staticmethod
    def _evaluate_style(
        *,
        sentences: list[str],
        style_profile: StyleProfile | None,
        audit_result_id: str,
        now: str,
        locale: Locale = "en",
    ) -> tuple[float, list[AuditFinding]]:
        findings: list[AuditFinding] = []
        penalty = 0.0

        word_counts = [len(re.findall(r"\b\w+\b", s)) for s in sentences]
        para_avg_len = sum(word_counts) / max(1, len(sentences))

        for s in sentences:
            s_lower = s.lower()
            hit_abs = next((m for m in ABSOLUTIST_MARKERS if re.search(rf"\b{re.escape(m)}\b", s_lower)), None)
            if hit_abs:
                penalty += 0.2
                findings.append(
                    AuditFinding(
                        id=str(uuid.uuid4()),
                        audit_result_id=audit_result_id,
                        finding_type=AuditFindingType.STYLE_DEVIATION,
                        severity=Severity.WARNING,
                        excerpt=s,
                        explanation=t(locale, "critic.style_absolutist", marker=hit_abs),
                        suggestion=(
                            t(locale, "critic.style_hedge_with_list", phrases=", ".join(style_profile.hedging_phrases[:3]))
                            if style_profile and style_profile.hedging_phrases
                            else t(locale, "critic.style_hedge_default")
                        ),
                        related_paper_id=None,
                        related_claim_id=None,
                        related_relationship_id=None,
                        page_number=None,
                        quote_snippet=None,
                        is_dismissed=False,
                        created_at=now,
                    )
                )

        if style_profile and style_profile.avg_sentence_length > 0:
            diff_ratio = abs(para_avg_len - style_profile.avg_sentence_length) / max(8.0, style_profile.avg_sentence_length)
            if diff_ratio > 0.55:
                penalty += 0.15
                findings.append(
                    AuditFinding(
                        id=str(uuid.uuid4()),
                        audit_result_id=audit_result_id,
                        finding_type=AuditFindingType.STYLE_DEVIATION,
                        severity=Severity.INFO,
                        excerpt=sentences[0],
                        explanation=t(
                            locale,
                            "critic.style_sentence_len",
                            para_avg=para_avg_len,
                            profile=style_profile.name,
                            prof_avg=style_profile.avg_sentence_length,
                        ),
                        suggestion=t(locale, "critic.style_sentence_len_suggestion"),
                        related_paper_id=None,
                        related_claim_id=None,
                        related_relationship_id=None,
                        page_number=None,
                        quote_snippet=None,
                        is_dismissed=False,
                        created_at=now,
                    )
                )

        score = round(max(0.0, min(1.0, 1.0 - penalty)), 3)
        return score, findings
