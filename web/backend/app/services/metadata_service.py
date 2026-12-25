from __future__ import annotations

import re
from dataclasses import dataclass, field
from difflib import SequenceMatcher
from html import unescape
from typing import Any, Literal
from urllib.parse import quote

import httpx

from app.core.errors import BadRequestError, NotFoundError
from app.core.i18n import Locale, t
from app.db.repository import WebResearchRepository as ResearchRepository
from app.models.schemas import (
    DoiLookupResponse,
    MetadataEnrichResponse,
    PaperUpdateRequest,
)
from app.pipeline.citation_utils import (
    base_citation_key,
    disambiguate_citation_key,
    normalize_doi,
    normalize_title,
)

_DOI_PREFIX_RE = re.compile(r"^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)", re.IGNORECASE)
_DOI_VALID_RE = re.compile(r"^10\.\d{4,9}/[-._;()/:A-Za-z0-9]+$")
_XML_TAG_RE = re.compile(r"<[^>]+>")


def clean_doi(raw: str | None) -> str | None:
    if not raw:
        return None
    stripped = _DOI_PREFIX_RE.sub("", raw.strip()).strip().rstrip(".")
    if not stripped or not _DOI_VALID_RE.match(stripped):
        return None
    return stripped


def _strip_markup(text: str | None) -> str | None:
    if not text:
        return None
    cleaned = unescape(_XML_TAG_RE.sub(" ", text))
    cleaned = " ".join(cleaned.split()).strip()
    return cleaned or None


def _reconstruct_openalex_abstract(inverted_index: dict[str, list[int]] | None) -> str | None:
    if not inverted_index or not isinstance(inverted_index, dict):
        return None
    positions: dict[int, str] = {}
    for word, indices in inverted_index.items():
        if not isinstance(indices, list):
            continue
        for idx in indices:
            if isinstance(idx, int) and idx >= 0:
                positions[idx] = word
    if not positions:
        return None
    max_idx = max(positions)
    words = [positions.get(i, "") for i in range(max_idx + 1)]
    text = " ".join(w for w in words if w).strip()
    return text or None


@dataclass(slots=True)
class ResolvedMetadata:
    source: Literal["crossref", "openalex"]
    title: str
    authors: list[str] = field(default_factory=list)
    year: int | None = None
    journal: str | None = None
    doi: str | None = None
    url: str | None = None
    abstract: str | None = None
    citation_count: int | None = None
    open_access_url: str | None = None


class MetadataService:
    """Enriches paper metadata and resolves DOIs via CrossRef & OpenAlex with graceful offline fallback."""

    _CROSSREF_BASE = "https://api.crossref.org/works"
    _OPENALEX_BASE = "https://api.openalex.org/works"
    _USER_AGENT = "AcademicResearchIDE/0.3.0 (mailto:local@academic-research-ide.app)"

    def __init__(
        self,
        repo: ResearchRepository,
        *,
        http_client: httpx.Client | None = None,
        timeout: float = 8.0,
    ) -> None:
        self.repo = repo
        self._http_client = http_client
        self._timeout = timeout

    def _get_json(self, url: str, *, params: dict[str, Any] | None = None) -> dict[str, Any] | None:
        headers = {"User-Agent": self._USER_AGENT, "Accept": "application/json"}
        try:
            if self._http_client is not None:
                resp = self._http_client.get(url, params=params, headers=headers, timeout=self._timeout)
                if resp.status_code != 200:
                    return None
                data = resp.json()
                return data if isinstance(data, dict) else None
            with httpx.Client(timeout=self._timeout, follow_redirects=True, max_redirects=3) as client:
                resp = client.get(url, params=params, headers=headers)
                if resp.status_code != 200:
                    return None
                data = resp.json()
                return data if isinstance(data, dict) else None
        except Exception:
            return None

    @staticmethod
    def _parse_crossref_work(item: dict[str, Any]) -> ResolvedMetadata | None:
        raw_titles = item.get("title")
        title = ""
        if isinstance(raw_titles, list) and raw_titles:
            title = str(raw_titles[0]).strip()
        elif isinstance(raw_titles, str):
            title = raw_titles.strip()
        if not title:
            return None

        authors: list[str] = []
        for author in item.get("author") or []:
            if not isinstance(author, dict):
                continue
            family = str(author.get("family") or "").strip()
            given = str(author.get("given") or "").strip()
            if given and family:
                authors.append(f"{given} {family}")
            elif family or given:
                authors.append(family or given)
            elif author.get("name"):
                authors.append(str(author["name"]).strip())

        year: int | None = None
        for key in ("published-print", "published-online", "issued", "created"):
            part = item.get(key)
            if isinstance(part, dict):
                date_parts = part.get("date-parts")
                if (
                    isinstance(date_parts, list)
                    and date_parts
                    and isinstance(date_parts[0], list)
                    and date_parts[0]
                ):
                    try:
                        cand_year = int(date_parts[0][0])
                        if 1800 <= cand_year <= 2100:
                            year = cand_year
                            break
                    except (TypeError, ValueError):
                        pass

        container = item.get("container-title")
        journal: str | None = None
        if isinstance(container, list) and container:
            journal = str(container[0]).strip() or None
        elif isinstance(container, str) and container.strip():
            journal = container.strip()

        doi = clean_doi(str(item.get("DOI") or "")) or normalize_doi(str(item.get("DOI") or "")) or None
        url = str(item.get("URL") or "").strip() or (f"https://doi.org/{doi}" if doi else None)
        abstract = _strip_markup(item.get("abstract") if isinstance(item.get("abstract"), str) else None)
        ref_count_raw = item.get("is-referenced-by-count")
        citation_count = int(ref_count_raw) if isinstance(ref_count_raw, int) and ref_count_raw >= 0 else None

        oa_url: str | None = None
        for link in item.get("link") or []:
            if isinstance(link, dict) and link.get("URL") and "pdf" in str(link.get("content-type", "")).lower():
                oa_url = str(link["URL"]).strip()
                break

        return ResolvedMetadata(
            source="crossref",
            title=title,
            authors=authors,
            year=year,
            journal=journal,
            doi=doi,
            url=url,
            abstract=abstract,
            citation_count=citation_count,
            open_access_url=oa_url,
        )

    @staticmethod
    def _parse_openalex_work(item: dict[str, Any]) -> ResolvedMetadata | None:
        title = str(item.get("display_name") or item.get("title") or "").strip()
        if not title:
            return None

        authors: list[str] = []
        for authorship in item.get("authorships") or []:
            if not isinstance(authorship, dict):
                continue
            author_obj = authorship.get("author")
            if isinstance(author_obj, dict) and author_obj.get("display_name"):
                authors.append(str(author_obj["display_name"]).strip())

        raw_year = item.get("publication_year")
        year = int(raw_year) if isinstance(raw_year, int) and 1800 <= raw_year <= 2100 else None

        journal: str | None = None
        primary_loc = item.get("primary_location")
        if isinstance(primary_loc, dict):
            source_obj = primary_loc.get("source")
            if isinstance(source_obj, dict) and source_obj.get("display_name"):
                journal = str(source_obj["display_name"]).strip() or None

        doi = clean_doi(str(item.get("doi") or "")) or normalize_doi(str(item.get("doi") or "")) or None
        url = f"https://doi.org/{doi}" if doi else (str(item.get("id") or "").strip() or None)
        abstract = _reconstruct_openalex_abstract(item.get("abstract_inverted_index"))
        cited_raw = item.get("cited_by_count")
        citation_count = int(cited_raw) if isinstance(cited_raw, int) and cited_raw >= 0 else None

        oa_url: str | None = None
        oa = item.get("open_access")
        if isinstance(oa, dict) and oa.get("oa_url"):
            oa_url = str(oa["oa_url"]).strip() or None

        return ResolvedMetadata(
            source="openalex",
            title=title,
            authors=authors,
            year=year,
            journal=journal,
            doi=doi,
            url=url,
            abstract=abstract,
            citation_count=citation_count,
            open_access_url=oa_url,
        )

    def _query_crossref_doi(self, doi: str) -> ResolvedMetadata | None:
        data = self._get_json(f"{self._CROSSREF_BASE}/{quote(doi, safe='')}")
        if not data:
            return None
        msg = data.get("message")
        if not isinstance(msg, dict):
            return None
        return self._parse_crossref_work(msg)

    def _query_openalex_doi(self, doi: str) -> ResolvedMetadata | None:
        data = self._get_json(f"{self._OPENALEX_BASE}/https://doi.org/{quote(doi, safe='')}")
        if not data:
            return None
        return self._parse_openalex_work(data)

    def _query_by_title(self, title: str) -> ResolvedMetadata | None:
        target_norm = normalize_title(title)
        if not target_norm:
            return None

        cr_data = self._get_json(self._CROSSREF_BASE, params={"query.title": title, "rows": 3})
        if cr_data and isinstance(cr_data.get("message"), dict):
            for item in cr_data["message"].get("items") or []:
                if not isinstance(item, dict):
                    continue
                cand = self._parse_crossref_work(item)
                if cand and SequenceMatcher(None, target_norm, normalize_title(cand.title)).ratio() >= 0.80:
                    return cand

        oa_data = self._get_json(self._OPENALEX_BASE, params={"search": title, "per-page": 3})
        if oa_data:
            for item in oa_data.get("results") or []:
                if not isinstance(item, dict):
                    continue
                cand = self._parse_openalex_work(item)
                if cand and SequenceMatcher(None, target_norm, normalize_title(cand.title)).ratio() >= 0.80:
                    return cand

        return None

    def resolve_by_doi(self, doi: str) -> ResolvedMetadata | None:
        cr = self._query_crossref_doi(doi)
        if cr is not None:
            return cr
        return self._query_openalex_doi(doi)

    def enrich_paper(self, paper_id: str, *, locale: Locale = "en") -> MetadataEnrichResponse:
        paper = self.repo.get_paper(paper_id)
        resolved: ResolvedMetadata | None = None
        cleaned = clean_doi(paper.doi)
        if cleaned:
            resolved = self.resolve_by_doi(cleaned)
        if resolved is None and paper.title:
            resolved = self._query_by_title(paper.title)

        if resolved is None:
            return MetadataEnrichResponse(
                paper=paper,
                source="none",
                updated_fields=[],
                citation_count=None,
                open_access_url=None,
                message=t(locale, "metadata.not_found"),
            )

        patch_kwargs: dict[str, Any] = {}
        updated_fields: list[str] = []

        if (not paper.doi or not paper.doi.strip()) and resolved.doi:
            patch_kwargs["doi"] = resolved.doi
            updated_fields.append("doi")
        if (not paper.journal or not paper.journal.strip()) and resolved.journal:
            patch_kwargs["journal"] = resolved.journal
            updated_fields.append("journal")
        if paper.year is None and resolved.year is not None:
            patch_kwargs["year"] = resolved.year
            updated_fields.append("year")
        if not paper.authors and resolved.authors:
            patch_kwargs["authors"] = resolved.authors
            updated_fields.append("authors")
        if (not paper.abstract or not paper.abstract.strip()) and resolved.abstract:
            patch_kwargs["abstract"] = resolved.abstract
            updated_fields.append("abstract")

        updated_paper = (
            self.repo.update_paper(paper.id, PaperUpdateRequest(**patch_kwargs))
            if patch_kwargs
            else paper
        )
        source_label = "CrossRef" if resolved.source == "crossref" else "OpenAlex"
        msg = (
            t(locale, "metadata.enriched", count=len(updated_fields), source=source_label)
            if updated_fields
            else t(locale, "metadata.up_to_date", source=source_label)
        )
        return MetadataEnrichResponse(
            paper=updated_paper,
            source=resolved.source,
            updated_fields=updated_fields,
            citation_count=resolved.citation_count,
            open_access_url=resolved.open_access_url,
            message=msg,
        )

    def lookup_doi_and_save_reference(self, raw_doi: str, *, locale: Locale = "en") -> DoiLookupResponse:
        cleaned = clean_doi(raw_doi)
        if not cleaned:
            raise BadRequestError(
                error_code="DOI_INVALID",
                message=t(locale, "err.doi_invalid"),
                details={"doi": raw_doi},
            )

        resolved = self.resolve_by_doi(cleaned)
        if resolved is None:
            raise NotFoundError(
                error_code="DOI_NOT_FOUND",
                message=t(locale, "err.doi_not_found"),
                details={"doi": cleaned},
            )

        existing_ref = self.repo.find_external_reference(doi=resolved.doi or cleaned, title=resolved.title)
        if existing_ref is not None:
            return DoiLookupResponse(
                reference=existing_ref,
                source=resolved.source,
                citation_count=resolved.citation_count,
                open_access_url=resolved.open_access_url,
                already_existed=True,
            )

        matched_paper = self.repo.get_paper_by_doi(resolved.doi or cleaned)
        if matched_paper is None:
            matched_paper = self.repo.find_paper_by_title(resolved.title)

        taken = self.repo.taken_citation_keys()
        base = base_citation_key(resolved.authors, resolved.year, resolved.title)
        citation_key = disambiguate_citation_key(base, taken)

        saved = self.repo.upsert_external_reference(
            citation_key=citation_key,
            entry_type="article",
            title=resolved.title,
            authors=resolved.authors,
            year=resolved.year,
            journal=resolved.journal,
            doi=resolved.doi or cleaned,
            url=resolved.open_access_url or resolved.url,
            source_format="manual",
            raw_entry=None,
            matched_paper_id=matched_paper.id if matched_paper else None,
        )
        return DoiLookupResponse(
            reference=saved,
            source=resolved.source,
            citation_count=resolved.citation_count,
            open_access_url=resolved.open_access_url,
            already_existed=False,
        )
