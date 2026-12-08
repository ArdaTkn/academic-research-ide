from __future__ import annotations

import json
import re
from typing import Protocol

from openai import APIConnectionError, APITimeoutError, AsyncOpenAI, OpenAIError
from pydantic import ValidationError

from app.core.errors import ExtractionValidationError, ServiceUnavailableError
from app.models.schemas import (
    ExtractedMetadata,
    ExtractedSampleProfile,
    PaperExtractionPayload,
)
from app.pipeline.pdf_extractor import ExtractedDocument, ExtractedPage


class LLMExtractor(Protocol):
    async def extract(self, doc: ExtractedDocument) -> PaperExtractionPayload:
        ...


SYSTEM_PROMPT = """You are an academic research extraction engine.
Extract structured metadata, sample profile, variables (with roles), empirical relationships, psychometric scales, and page-referenced main claims from the provided academic paper.

STRICT RULES:
1. Return ONLY a valid JSON object matching the exact schema below. Do NOT wrap in prose.
2. Every item in `relationships`, `scales`, and `claims` MUST include an integer `page_number` >= 1 matching the [PAGE N] marker where it appears.
3. NEVER fabricate or guess missing statistics (`cronbach_alpha`, `item_count`, `sample_size`, `effect_size`, `p_value`, `year`, `doi`). If not explicitly reported in the text, set the field to `null`.
4. Allowed `role` values: "independent", "dependent", "mediator", "moderator", "control", "outcome".
5. Allowed `direction` values: "positive", "negative", "insignificant", "mixed", "curvilinear".
6. Allowed `claim_type` values: "main_finding", "hypothesis", "limitation", "theoretical", "methodological".

JSON SCHEMA SHAPE:
{
  "metadata": {
    "title": "string (required)",
    "authors": ["string"],
    "year": 2024 | null,
    "journal": "string | null",
    "doi": "string | null",
    "abstract": "string | null",
    "language": "en"
  },
  "sample_profile": {
    "sample_size": 250 | null,
    "sample_population": "string | null",
    "sampling_method": "string | null",
    "study_context": "string | null",
    "statistical_methods": ["string"],
    "research_design": "string | null"
  },
  "variables": [
    {
      "name": "string",
      "role": "independent | dependent | mediator | moderator | control | outcome",
      "definition": "string | null",
      "page_number": 1 | null
    }
  ],
  "relationships": [
    {
      "source_variable": "string",
      "target_variable": "string",
      "source_role": "independent | ... | null",
      "target_role": "dependent | ... | null",
      "direction": "positive | negative | insignificant | mixed | curvilinear",
      "effect_size": 0.42 | null,
      "effect_metric": "beta | r | OR | d | null",
      "p_value": "< 0.001" | null,
      "statistical_method": "SEM | regression | ... | null",
      "mediator_variable": "string | null",
      "moderator_variable": "string | null",
      "sample_subgroup": "string | null",
      "page_number": 5,
      "quote_snippet": "string | null",
      "confidence_score": 0.85
    }
  ],
  "scales": [
    {
      "variable_name": "string | null",
      "name": "string",
      "original_authors": "string | null",
      "original_year": 2010 | null,
      "item_count": 10 | null,
      "cronbach_alpha": 0.89 | null,
      "composite_reliability": 0.91 | null,
      "ave": 0.64 | null,
      "response_format": "5-point Likert | null",
      "language": "string | null",
      "sample_size_override": null,
      "adaptation_notes": "string | null",
      "page_number": 4,
      "quote_snippet": "string | null"
    }
  ],
  "claims": [
    {
      "claim_text": "string",
      "claim_type": "main_finding | hypothesis | limitation | theoretical | methodological",
      "page_number": 7,
      "section_name": "string | null",
      "quote_snippet": "string | null",
      "confidence_score": 0.9
    }
  ]
}"""


def _strip_code_fences(raw_text: str) -> str:
    cleaned = raw_text.strip()
    fence_match = re.match(r"^```(?:json)?\s*(.*?)\s*```$", cleaned, re.DOTALL | re.IGNORECASE)
    if fence_match:
        return fence_match.group(1).strip()
    return cleaned


def validate_payload_against_document(
    payload: PaperExtractionPayload,
    page_count: int,
) -> PaperExtractionPayload:
    """Enforce document-level invariants (e.g., all page_number references within 1..page_count)."""
    out_of_bounds: list[dict[str, object]] = []

    for idx, var in enumerate(payload.variables):
        if var.page_number is not None and var.page_number > page_count:
            out_of_bounds.append({"section": "variables", "index": idx, "page_number": var.page_number})

    for idx, rel in enumerate(payload.relationships):
        if rel.page_number > page_count:
            out_of_bounds.append({"section": "relationships", "index": idx, "page_number": rel.page_number})

    for idx, scale in enumerate(payload.scales):
        if scale.page_number > page_count:
            out_of_bounds.append({"section": "scales", "index": idx, "page_number": scale.page_number})

    for idx, claim in enumerate(payload.claims):
        if claim.page_number > page_count:
            out_of_bounds.append({"section": "claims", "index": idx, "page_number": claim.page_number})

    if out_of_bounds:
        raise ExtractionValidationError(
            error_code="EXTRACTION_PAGE_OUT_OF_BOUNDS",
            message="LLM çıkarımı belgedeki toplam sayfa sayısını aşan sayfa referansları içeriyor.",
            details={"page_count": page_count, "invalid_references": out_of_bounds},
        )
    return payload


def split_document_into_windows(
    doc: ExtractedDocument,
    max_chars: int = 24_000,
    overlap_pages: int = 1,
) -> list[list[ExtractedPage]]:
    """Split a long ExtractedDocument into overlapping page windows within max_chars."""
    if not doc.pages:
        return []

    windows: list[list[ExtractedPage]] = []
    idx = 0
    total_pages = len(doc.pages)

    while idx < total_pages:
        current: list[ExtractedPage] = []
        char_count = 0
        cursor = idx
        while cursor < total_pages:
            page = doc.pages[cursor]
            page_len = len(page.text) + 32
            if current and char_count + page_len > max_chars:
                break
            current.append(page)
            char_count += page_len
            cursor += 1
        windows.append(current)
        if cursor >= total_pages:
            break
        step_back = min(overlap_pages, max(0, len(current) - 1))
        idx = cursor - step_back

    return windows


def _format_pages_for_llm(pages: list[ExtractedPage]) -> str:
    return "\n".join(f"[PAGE {p.page_number}]\n{p.text.strip()}\n" for p in pages)


def merge_extraction_payloads(payloads: list[PaperExtractionPayload]) -> PaperExtractionPayload:
    """Merge multi-window extraction outputs while deduplicating constructs and findings."""
    if not payloads:
        return PaperExtractionPayload(
            metadata=ExtractedMetadata(title="Untitled Paper"),
            sample_profile=ExtractedSampleProfile(),
        )
    if len(payloads) == 1:
        return payloads[0]

    first_meta = payloads[0].metadata
    merged_meta = first_meta.model_copy(deep=True)
    for extra in payloads[1:]:
        em = extra.metadata
        if not merged_meta.authors and em.authors:
            merged_meta.authors = list(em.authors)
        if merged_meta.year is None and em.year is not None:
            merged_meta.year = em.year
        if not merged_meta.journal and em.journal:
            merged_meta.journal = em.journal
        if not merged_meta.doi and em.doi:
            merged_meta.doi = em.doi
        if not merged_meta.abstract and em.abstract:
            merged_meta.abstract = em.abstract

    merged_sample = payloads[0].sample_profile.model_copy(deep=True)
    seen_methods: set[str] = {m.strip().lower(): m for m in merged_sample.statistical_methods if m.strip()}
    method_list: list[str] = [m for m in merged_sample.statistical_methods if m.strip()]
    for extra in payloads[1:]:
        es = extra.sample_profile
        if merged_sample.sample_size is None and es.sample_size is not None:
            merged_sample.sample_size = es.sample_size
        if not merged_sample.sample_population and es.sample_population:
            merged_sample.sample_population = es.sample_population
        if not merged_sample.sampling_method and es.sampling_method:
            merged_sample.sampling_method = es.sampling_method
        if not merged_sample.study_context and es.study_context:
            merged_sample.study_context = es.study_context
        if not merged_sample.research_design and es.research_design:
            merged_sample.research_design = es.research_design
        for m in es.statistical_methods:
            norm_m = m.strip().lower()
            if norm_m and norm_m not in seen_methods:
                seen_methods[norm_m] = m
                method_list.append(m.strip())
    merged_sample.statistical_methods = method_list

    vars_out = []
    seen_vars: set[str] = set()
    rels_out = []
    seen_rels: set[tuple[str, str, str, int]] = set()
    scales_out = []
    seen_scales: set[tuple[str, int]] = set()
    claims_out = []
    seen_claims: set[tuple[str, int]] = set()

    for p in payloads:
        for v in p.variables:
            vk = v.name.strip().lower()
            if vk and vk not in seen_vars:
                seen_vars.add(vk)
                vars_out.append(v)
        for r in p.relationships:
            rk = (
                r.source_variable.strip().lower(),
                r.target_variable.strip().lower(),
                r.direction.value,
                r.page_number,
            )
            if rk not in seen_rels:
                seen_rels.add(rk)
                rels_out.append(r)
        for s in p.scales:
            sk = (s.name.strip().lower(), s.page_number)
            if sk not in seen_scales:
                seen_scales.add(sk)
                scales_out.append(s)
        for c in p.claims:
            ck = (c.claim_text.strip().lower()[:80], c.page_number)
            if ck not in seen_claims:
                seen_claims.add(ck)
                claims_out.append(c)

    return PaperExtractionPayload(
        metadata=merged_meta,
        sample_profile=merged_sample,
        variables=vars_out,
        relationships=rels_out,
        scales=scales_out,
        claims=claims_out,
    )


class OpenAICompatibleLLMExtractor:
    """Structured PaperExtractionPayload extractor using OpenAI-compatible Chat Completions."""

    def __init__(
        self,
        *,
        base_url: str,
        model: str,
        api_key: str = "",
        max_retries: int = 2,
        timeout_seconds: float = 120.0,
        chunk_char_threshold: int = 24_000,
        chunk_page_threshold: int = 16,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.api_key = api_key or "ollama"
        self.max_retries = max_retries
        self.timeout_seconds = timeout_seconds
        self.chunk_char_threshold = chunk_char_threshold
        self.chunk_page_threshold = chunk_page_threshold

    async def _extract_text_window(
        self,
        client: AsyncOpenAI,
        *,
        filename: str,
        total_pages: int,
        doc_text: str,
        window_label: str | None = None,
    ) -> PaperExtractionPayload:
        window_note = f"\nSegment: {window_label}" if window_label else ""
        messages: list[dict[str, str]] = [
            {"role": "system", "content": SYSTEM_PROMPT},
            {
                "role": "user",
                "content": (
                    f"Document filename: {filename}\n"
                    f"Total pages: {total_pages}{window_note}\n\n"
                    f"{doc_text}"
                ),
            },
        ]

        last_error_details: dict[str, object] = {}
        for attempt in range(self.max_retries + 1):
            try:
                completion = await client.chat.completions.create(
                    model=self.model,
                    messages=messages,  # type: ignore[arg-type]
                    temperature=0.0,
                    response_format={"type": "json_object"},
                )
            except (APIConnectionError, APITimeoutError) as exc:
                raise ServiceUnavailableError(
                    error_code="LLM_SERVICE_UNAVAILABLE",
                    message="LLM çıkarım servisine bağlanılamadı.",
                    details={"base_url": self.base_url, "model": self.model, "error": str(exc)},
                ) from exc
            except OpenAIError as exc:
                raise ServiceUnavailableError(
                    error_code="LLM_PROVIDER_ERROR",
                    message="LLM sağlayıcısı hata döndürdü.",
                    details={"base_url": self.base_url, "model": self.model, "error": str(exc)},
                ) from exc

            raw_content = completion.choices[0].message.content or ""
            cleaned_json = _strip_code_fences(raw_content)

            try:
                parsed = json.loads(cleaned_json)
                payload = PaperExtractionPayload.model_validate(parsed)
                return validate_payload_against_document(payload, total_pages)
            except (json.JSONDecodeError, ValidationError, ExtractionValidationError) as exc:
                err_msg = str(exc)
                last_error_details = {
                    "attempt": attempt + 1,
                    "error": err_msg,
                    "raw_preview": raw_content[:500],
                }
                if attempt < self.max_retries:
                    messages.append({"role": "assistant", "content": raw_content})
                    messages.append(
                        {
                            "role": "user",
                            "content": (
                                "Your previous JSON output failed strict schema validation:\n"
                                f"{err_msg}\n"
                                f"Remember: total pages = {total_pages}, all page_number values must be >= 1 and <= {total_pages}, "
                                "and return ONLY valid JSON."
                            ),
                        }
                    )
                    continue
                raise ExtractionValidationError(
                    error_code="LLM_EXTRACTION_VALIDATION_FAILED",
                    message="LLM yapılandırılmış çıkarım çıktısı şema doğrulamasından geçemedi.",
                    details=last_error_details,
                ) from exc

        raise ExtractionValidationError(
            error_code="LLM_EXTRACTION_VALIDATION_FAILED",
            message="LLM yapılandırılmış çıkarım çıktısı doğrulamadı.",
            details=last_error_details,
        )

    async def extract(self, doc: ExtractedDocument) -> PaperExtractionPayload:
        client = AsyncOpenAI(
            base_url=self.base_url,
            api_key=self.api_key,
            timeout=self.timeout_seconds,
        )
        try:
            full_text = doc.format_for_llm()
            if len(full_text) <= self.chunk_char_threshold and doc.page_count <= self.chunk_page_threshold:
                return await self._extract_text_window(
                    client,
                    filename=doc.file_path.name,
                    total_pages=doc.page_count,
                    doc_text=full_text,
                )

            windows = split_document_into_windows(doc, max_chars=self.chunk_char_threshold)
            window_payloads: list[PaperExtractionPayload] = []
            for idx, pages in enumerate(windows, start=1):
                page_range = f"pages {pages[0].page_number}-{pages[-1].page_number} ({idx}/{len(windows)})"
                win_payload = await self._extract_text_window(
                    client,
                    filename=doc.file_path.name,
                    total_pages=doc.page_count,
                    doc_text=_format_pages_for_llm(pages),
                    window_label=page_range,
                )
                window_payloads.append(win_payload)
            return merge_extraction_payloads(window_payloads)
        finally:
            await client.close()
