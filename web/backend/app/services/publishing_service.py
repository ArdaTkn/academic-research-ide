from __future__ import annotations

import difflib
import io
import json
import re
import urllib.parse
import xml.etree.ElementTree as ET
import zipfile
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Literal

import httpx

from app.core.errors import AppError, BadRequestError as ValidationError
from app.core.i18n import Locale
from app.core.security import redact_secrets
from app.db.repository import WebResearchRepository, utc_now_iso
from app.db.storage import PdfStorage
from app.models.schemas import (
    AcademicProfilePayload,
    AcademicProfileResponse,
    AcademicSyncRequest,
    AcademicSyncResponse,
    DepositRecordResponse,
    PlatformStatusItem,
    PublicationStatus,
    PublishingOverviewResponse,
    SubmissionPackageTarget,
    TrackedPublicationResponse,
)

ORCID_RE = re.compile(r"^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$", re.IGNORECASE)
_TITLE_CLEAN_RE = re.compile(r"[^a-z0-9\s]+")
ARXIV_ATOM_NS = {
    "atom": "http://www.w3.org/2005/Atom",
    "arxiv": "http://arxiv.org/schemas/atom",
}
USER_AGENT = "AcademicResearchIDE/1.2 (mailto:research@academic-ide.app)"


def _normalize_title_tokens(raw: str | None) -> list[str]:
    if not raw:
        return []
    cleaned = _TITLE_CLEAN_RE.sub(" ", raw.lower())
    return [tok for tok in cleaned.split() if tok]


def _titles_match(expected: str | None, candidate: str | None) -> bool:
    exp_tokens = _normalize_title_tokens(expected)
    cand_tokens = _normalize_title_tokens(candidate)
    if not exp_tokens or not cand_tokens:
        return False
    exp_str = " ".join(exp_tokens)
    cand_str = " ".join(cand_tokens)
    if exp_str == cand_str:
        return True
    # Short generic titles (e.g. "Deep learning") must match strictly
    if len(exp_tokens) <= 2:
        return False
    exp_set = set(exp_tokens)
    cand_set = set(cand_tokens)
    jaccard = len(exp_set & cand_set) / max(1, len(exp_set | cand_set))
    ratio = difflib.SequenceMatcher(None, exp_str, cand_str).ratio()
    return jaccard >= 0.80 and ratio >= 0.85


def _classify_http_non200(status_code: int) -> tuple[str | None, str | None]:
    if status_code == 429:
        return "rate_limited", "Rate limited (HTTP 429) — retry shortly"
    if 500 <= status_code < 600:
        return "unavailable", f"Upstream HTTP {status_code}"
    return None, None


def _not_found_item(label: str, *, status: str | None = None, error: str | None = None) -> dict[str, Any]:
    item: dict[str, Any] = {"found": False, "label": label}
    if status:
        item["status"] = status
    if error:
        item["error"] = error
    return item


def _timeout_item(label: str) -> dict[str, Any]:
    return _not_found_item(label, status="timeout", error="Request timed out")


def normalize_doi(raw: str | None) -> str | None:
    if not raw:
        return None
    cleaned = raw.strip()
    for prefix in ("https://doi.org/", "http://doi.org/", "https://dx.doi.org/", "doi:", "DOI:"):
        if cleaned.lower().startswith(prefix.lower()):
            cleaned = cleaned[len(prefix) :].strip()
    return cleaned.lower() or None


def validate_orcid(raw: str | None) -> str | None:
    if not raw or not raw.strip():
        return None
    cleaned = raw.strip()
    for prefix in ("https://orcid.org/", "http://orcid.org/", "orcid:"):
        if cleaned.lower().startswith(prefix.lower()):
            cleaned = cleaned[len(prefix) :].strip()
    cleaned = cleaned.upper()
    if not ORCID_RE.match(cleaned):
        raise ValidationError(
            error_code="INVALID_ORCID",
            message="ORCID must match 0000-0000-0000-000X format.",
            details={"orcid": raw},
        )
    return cleaned


def build_manual_verification_links(title: str, doi: str | None) -> dict[str, str]:
    query = urllib.parse.quote_plus(doi or title or "")
    title_q = urllib.parse.quote_plus(title or doi or "")
    return {
        "google_scholar": f"https://scholar.google.com/scholar?q={query}",
        "researchgate": f"https://www.researchgate.net/search/publication?q={title_q}",
        "academia": f"https://www.academia.edu/search?q={title_q}",
    }


def build_copyright_guidance(pub_status: PublicationStatus, is_oa: bool, locale: Locale = "en") -> str:
    if locale == "tr":
        if pub_status == "published_journal" and not is_oa:
            return (
                "Bu çalışma hakemli dergide kapalı erişim görünüyor. Yayıncı PDF'ini (Version of Record) "
                "açık arşivlere yüklemeden önce derginin Sherpa Romeo / ambargo ve Accepted Manuscript "
                "paylaşım politikasını kontrol edin."
            )
        if pub_status == "published_journal" and is_oa:
            return (
                "Bu çalışma Açık Erişim (OA) olarak görünüyor. Lisans koşullarını (ör. CC BY) koruyarak "
                "Zenodo/OSF/ORCID üzerinde kaynak DOI ile bağlantı verebilirsiniz."
            )
        if pub_status == "preprint":
            return (
                "Ön baskı (Preprint) aşamasında görünüyor. Hakemli dergiye gönderirken derginin "
                "preprint politikasını kontrol edin; yayınlanınca ORCID ve Zenodo kaydını nihai DOI ile güncelleyin."
            )
        return (
            "Henüz doğrulanmış dergi kaydı bulunamadı. Yüklemeden önce yazar telif haklarını ve "
            "ortak yazar onaylarını doğrulayın; dilerseniz önce Zenodo Sandbox ile taslak test edin."
        )
    if pub_status == "published_journal" and not is_oa:
        return (
            "Detected as a closed-access journal article. Check the publisher's self-archiving / embargo "
            "policy (Accepted Manuscript vs Version of Record) before uploading the PDF to public archives."
        )
    if pub_status == "published_journal" and is_oa:
        return (
            "Detected as Open Access. Preserve the license (e.g., CC BY) and link the canonical DOI when "
            "archiving or syncing with Zenodo, OSF, or ORCID."
        )
    if pub_status == "preprint":
        return (
            "Detected as a preprint. Verify your target journal's preprint policy and update ORCID/Zenodo "
            "links once the peer-reviewed DOI is issued."
        )
    return (
        "No verified journal record found yet. Confirm co-author consent and target license before "
        "publishing; consider testing with Zenodo Sandbox Draft first."
    )


def _safe_json_loads(raw: Any) -> dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass
    return {}


def _extract_year(val: Any) -> int | None:
    if isinstance(val, int) and 1800 <= val <= 2100:
        return val
    if isinstance(val, str):
        m = re.search(r"\b(19|20)\d{2}\b", val)
        if m:
            return int(m.group(0))
    return None


def _row_to_profile(row: dict[str, Any]) -> AcademicProfileResponse:
    return AcademicProfileResponse(
        orcid_id=row.get("orcid_id"),
        openalex_author_id=row.get("openalex_author_id"),
        semantic_scholar_id=row.get("semantic_scholar_id"),
        display_name=row.get("display_name"),
        affiliation=row.get("affiliation"),
        works_count=int(row.get("works_count") or 0),
        cited_by_count=int(row.get("cited_by_count") or 0),
        h_index=int(row.get("h_index") or 0),
        last_synced_at=row.get("last_synced_at"),
        updated_at=str(row["updated_at"]),
    )


def _row_to_tracked(row: dict[str, Any], locale: Locale = "en") -> TrackedPublicationResponse:
    raw_platforms = _safe_json_loads(row.get("platforms_json"))
    platforms: dict[str, PlatformStatusItem] = {}
    for key, val in raw_platforms.items():
        if isinstance(val, dict):
            platforms[key] = PlatformStatusItem(
                found=bool(val.get("found")),
                label=str(val.get("label") or key),
                url=val.get("url"),
                record_id=val.get("record_id"),
                status=val.get("status"),
                citations=val.get("citations"),
                error=val.get("error"),
            )
    external_links = {
        str(k): str(v) for k, v in _safe_json_loads(row.get("external_links_json")).items() if v
    }
    if not external_links:
        external_links = build_manual_verification_links(str(row.get("title") or ""), row.get("doi"))
    pub_status_raw = str(row.get("publication_status") or "unknown")
    pub_status: PublicationStatus = (
        pub_status_raw
        if pub_status_raw in ("published_journal", "preprint", "repository", "unknown")
        else "unknown"
    )
    is_oa = bool(row.get("is_open_access"))
    return TrackedPublicationResponse(
        id=str(row["id"]),
        paper_id=row.get("paper_id"),
        doi=row.get("doi"),
        title=str(row["title"]),
        year=row.get("year"),
        venue=row.get("venue"),
        work_type=row.get("work_type"),
        citation_count=int(row.get("citation_count") or 0),
        is_open_access=is_oa,
        oa_url=row.get("oa_url"),
        publication_status=pub_status,
        platforms=platforms,
        external_links=external_links,
        copyright_guidance=build_copyright_guidance(pub_status, is_oa, locale),
        last_checked_at=row.get("last_checked_at"),
        created_at=str(row["created_at"]),
        updated_at=str(row["updated_at"]),
    )


def _row_to_deposit(row: dict[str, Any]) -> DepositRecordResponse:
    return DepositRecordResponse(
        id=str(row["id"]),
        paper_id=row.get("paper_id"),
        draft_id=row.get("draft_id"),
        platform=row["platform"],
        title=str(row["title"]),
        status=row["status"],
        remote_id=row.get("remote_id"),
        remote_url=row.get("remote_url"),
        doi=row.get("doi"),
        error_message=row.get("error_message"),
        created_at=str(row["created_at"]),
    )


class PublishingService:
    """Multi-platform academic publication tracker & Zero-Storage BYOK auto-deposit service."""

    def __init__(
        self,
        repo: WebResearchRepository,
        storage: PdfStorage | None = None,
        http_client: httpx.Client | None = None,
        timeout_seconds: float = 6.0,
    ) -> None:
        self.repo = repo
        self.storage = storage
        self._injected_client = http_client
        self.timeout_seconds = timeout_seconds

    def _client(self) -> tuple[httpx.Client, bool]:
        if self._injected_client is not None:
            return self._injected_client, False
        return (
            httpx.Client(
                timeout=self.timeout_seconds,
                headers={"User-Agent": USER_AGENT},
                follow_redirects=True,
                max_redirects=3,
            ),
            True,
        )

    def get_overview(self, locale: Locale = "en") -> PublishingOverviewResponse:
        profile_row = self.repo.get_academic_profile()
        pub_rows = self.repo.list_tracked_publications()
        deposit_rows = self.repo.list_deposit_records()
        return PublishingOverviewResponse(
            profile=_row_to_profile(profile_row) if profile_row else None,
            publications=[_row_to_tracked(r, locale) for r in pub_rows],
            deposits=[_row_to_deposit(r) for r in deposit_rows],
        )

    def save_profile(self, payload: AcademicProfilePayload) -> AcademicProfileResponse:
        orcid = validate_orcid(payload.orcid_id) if payload.orcid_id else None
        openalex_id = (payload.openalex_author_id or "").strip() or None
        if openalex_id and "openalex.org/" in openalex_id.lower():
            openalex_id = openalex_id.rstrip("/").split("/")[-1]
        saved = self.repo.upsert_academic_profile(
            {
                "orcid_id": orcid,
                "openalex_author_id": openalex_id,
                "semantic_scholar_id": (payload.semantic_scholar_id or "").strip() or None,
                "display_name": (payload.display_name or "").strip() or None,
                "affiliation": (payload.affiliation or "").strip() or None,
            }
        )
        return _row_to_profile(saved)

    def sync_profile(self, req: AcademicSyncRequest, locale: Locale = "en") -> AcademicSyncResponse:
        existing = self.repo.get_academic_profile() or {}
        orcid = validate_orcid(req.orcid_id) if req.orcid_id is not None else existing.get("orcid_id")
        openalex_id = (
            req.openalex_author_id.strip() or None
            if req.openalex_author_id is not None
            else existing.get("openalex_author_id")
        )
        if openalex_id and "openalex.org/" in openalex_id.lower():
            openalex_id = openalex_id.rstrip("/").split("/")[-1]
        s2_id = (
            req.semantic_scholar_id.strip() or None
            if req.semantic_scholar_id is not None
            else existing.get("semantic_scholar_id")
        )
        display_name = (
            req.display_name.strip() or None
            if req.display_name is not None
            else existing.get("display_name")
        )

        if not any([orcid, openalex_id, s2_id, display_name]):
            raise ValidationError(
                error_code="ACADEMIC_ID_REQUIRED",
                message="Provide at least one identifier (ORCID, OpenAlex ID, Semantic Scholar ID, or Name).",
            )

        warnings: list[str] = []
        merged_works: dict[str, dict[str, Any]] = {}
        affiliation = existing.get("affiliation")
        works_count = int(existing.get("works_count") or 0)
        cited_by_count = int(existing.get("cited_by_count") or 0)
        h_index = int(existing.get("h_index") or 0)

        def _work_key(doi: str | None, title: str) -> str:
            if doi:
                return f"doi:{doi}"
            return f"title:{title.strip().lower()}"

        def _merge_work(
            *,
            title: str,
            doi: str | None = None,
            year: int | None = None,
            venue: str | None = None,
            work_type: str | None = None,
            citation_count: int = 0,
            is_oa: bool = False,
            oa_url: str | None = None,
            pub_status: PublicationStatus = "unknown",
            platform_key: str,
            platform_item: dict[str, Any],
        ) -> None:
            norm_doi = normalize_doi(doi)
            clean_title = (title or norm_doi or "Untitled").strip()
            key = _work_key(norm_doi, clean_title)
            entry = merged_works.get(key)
            if not entry:
                entry = {
                    "doi": norm_doi,
                    "title": clean_title,
                    "year": year,
                    "venue": venue,
                    "work_type": work_type,
                    "citation_count": citation_count,
                    "is_open_access": is_oa,
                    "oa_url": oa_url,
                    "publication_status": pub_status,
                    "platforms": {},
                    "external_links": build_manual_verification_links(clean_title, norm_doi),
                }
                merged_works[key] = entry
            else:
                if not entry["doi"] and norm_doi:
                    entry["doi"] = norm_doi
                if not entry["year"] and year:
                    entry["year"] = year
                if not entry["venue"] and venue:
                    entry["venue"] = venue
                if not entry["work_type"] and work_type:
                    entry["work_type"] = work_type
                entry["citation_count"] = max(entry["citation_count"], citation_count)
                if is_oa:
                    entry["is_open_access"] = True
                if not entry["oa_url"] and oa_url:
                    entry["oa_url"] = oa_url
                if pub_status == "published_journal" or entry["publication_status"] == "unknown":
                    entry["publication_status"] = pub_status
            entry["platforms"][platform_key] = platform_item

        client, should_close = self._client()
        try:
            # 1) ORCID Works
            if orcid:
                try:
                    resp = client.get(
                        f"https://pub.orcid.org/v3.0/{orcid}/works",
                        headers={"Accept": "application/json"},
                    )
                    if resp.status_code == 200:
                        data = resp.json()
                        groups = data.get("group") or []
                        for grp in groups[:40]:
                            summaries = grp.get("work-summary") or []
                            if not summaries:
                                continue
                            ws = summaries[0]
                            w_title = (
                                ((ws.get("title") or {}).get("title") or {}).get("value")
                                or "Untitled Work"
                            )
                            w_type = ws.get("type")
                            pub_year = _extract_year(((ws.get("publication-date") or {}).get("year") or {}).get("value"))
                            journal_title = ((ws.get("journal-title") or {}).get("value")) or None
                            ext_ids = ((ws.get("external-ids") or {}).get("external-id")) or []
                            w_doi = None
                            for ext in ext_ids:
                                if str(ext.get("external-id-type") or "").lower() == "doi":
                                    w_doi = normalize_doi(ext.get("external-id-value"))
                                    break
                            put_code = ws.get("put-code")
                            url = f"https://orcid.org/{orcid}"
                            if w_doi:
                                url = f"https://doi.org/{w_doi}"
                            status_cls: PublicationStatus = (
                                "preprint"
                                if str(w_type or "").lower() == "preprint"
                                else ("published_journal" if w_type == "journal-article" else "repository")
                            )
                            _merge_work(
                                title=str(w_title),
                                doi=w_doi,
                                year=pub_year,
                                venue=journal_title,
                                work_type=w_type,
                                pub_status=status_cls,
                                platform_key="orcid",
                                platform_item={
                                    "found": True,
                                    "label": "ORCID",
                                    "url": url,
                                    "record_id": str(put_code) if put_code is not None else orcid,
                                    "status": str(w_type or "recorded"),
                                    "citations": None,
                                    "error": None,
                                },
                            )
                    else:
                        warnings.append(f"ORCID returned HTTP {resp.status_code}")
                except Exception as exc:
                    warnings.append(f"ORCID error: {exc}")

            # 2) OpenAlex Author + Works
            resolved_openalex = openalex_id
            try:
                author_data: dict[str, Any] | None = None
                if resolved_openalex:
                    r = client.get(f"https://api.openalex.org/authors/{resolved_openalex}")
                    if r.status_code == 200:
                        author_data = r.json()
                elif orcid:
                    r = client.get(f"https://api.openalex.org/authors/https://orcid.org/{orcid}")
                    if r.status_code == 200:
                        author_data = r.json()
                elif display_name:
                    r = client.get(
                        "https://api.openalex.org/authors",
                        params={"search": display_name, "per-page": 1},
                    )
                    if r.status_code == 200:
                        results = r.json().get("results") or []
                        if results:
                            author_data = results[0]

                if author_data:
                    raw_id = str(author_data.get("id") or "")
                    if raw_id:
                        resolved_openalex = raw_id.rstrip("/").split("/")[-1]
                    display_name = display_name or author_data.get("display_name")
                    insts = author_data.get("last_known_institutions") or []
                    if insts and isinstance(insts[0], dict):
                        affiliation = insts[0].get("display_name") or affiliation
                    works_count = max(works_count, int(author_data.get("works_count") or 0))
                    cited_by_count = max(cited_by_count, int(author_data.get("cited_by_count") or 0))
                    summary_stats = author_data.get("summary_stats") or {}
                    h_index = max(h_index, int(summary_stats.get("h_index") or 0))

                    if resolved_openalex:
                        wr = client.get(
                            "https://api.openalex.org/works",
                            params={
                                "filter": f"author.id:{resolved_openalex}",
                                "per-page": 25,
                                "sort": "publication_year:desc",
                            },
                        )
                        if wr.status_code == 200:
                            for work in (wr.json().get("results") or [])[:25]:
                                w_title = work.get("title") or "Untitled"
                                w_doi = normalize_doi(work.get("doi"))
                                w_year = _extract_year(work.get("publication_year"))
                                w_cites = int(work.get("cited_by_count") or 0)
                                w_type = work.get("type")
                                oa_info = work.get("open_access") or {}
                                w_oa = bool(oa_info.get("is_oa"))
                                w_oa_url = oa_info.get("oa_url")
                                primary_loc = work.get("primary_location") or {}
                                source = primary_loc.get("source") or {}
                                venue = source.get("display_name")
                                pub_status: PublicationStatus = (
                                    "preprint"
                                    if w_type == "preprint"
                                    else ("published_journal" if source.get("type") == "journal" else "repository")
                                )
                                _merge_work(
                                    title=str(w_title),
                                    doi=w_doi,
                                    year=w_year,
                                    venue=venue,
                                    work_type=w_type,
                                    citation_count=w_cites,
                                    is_oa=w_oa,
                                    oa_url=w_oa_url,
                                    pub_status=pub_status,
                                    platform_key="openalex",
                                    platform_item={
                                        "found": True,
                                        "label": "OpenAlex",
                                        "url": work.get("id") or (f"https://doi.org/{w_doi}" if w_doi else None),
                                        "record_id": str(work.get("id") or "").split("/")[-1] or None,
                                        "status": str(w_type or "indexed"),
                                        "citations": w_cites,
                                        "error": None,
                                    },
                                )
                        else:
                            warnings.append(f"OpenAlex works returned HTTP {wr.status_code}")
            except Exception as exc:
                warnings.append(f"OpenAlex error: {exc}")

            # 3) Semantic Scholar Author (optional enrich)
            resolved_s2 = s2_id
            if resolved_s2 or display_name:
                try:
                    s2_author: dict[str, Any] | None = None
                    if resolved_s2:
                        sr = client.get(
                            f"https://api.semanticscholar.org/graph/v1/author/{resolved_s2}",
                            params={"fields": "name,affiliations,paperCount,citationCount,hIndex"},
                        )
                        if sr.status_code == 200:
                            s2_author = sr.json()
                    elif display_name:
                        sr = client.get(
                            "https://api.semanticscholar.org/graph/v1/author/search",
                            params={
                                "query": display_name,
                                "limit": 1,
                                "fields": "name,affiliations,paperCount,citationCount,hIndex",
                            },
                        )
                        if sr.status_code == 200:
                            items = sr.json().get("data") or []
                            if items:
                                s2_author = items[0]
                    if s2_author:
                        resolved_s2 = str(s2_author.get("authorId") or resolved_s2 or "") or None
                        works_count = max(works_count, int(s2_author.get("paperCount") or 0))
                        cited_by_count = max(cited_by_count, int(s2_author.get("citationCount") or 0))
                        h_index = max(h_index, int(s2_author.get("hIndex") or 0))
                        affs = s2_author.get("affiliations") or []
                        if not affiliation and affs:
                            affiliation = str(affs[0])
                except Exception as exc:
                    warnings.append(f"Semantic Scholar error: {exc}")
        finally:
            if should_close:
                client.close()

        now = utc_now_iso()
        saved_profile = self.repo.upsert_academic_profile(
            {
                "orcid_id": orcid,
                "openalex_author_id": resolved_openalex,
                "semantic_scholar_id": resolved_s2,
                "display_name": display_name,
                "affiliation": affiliation,
                "works_count": max(works_count, len(merged_works)),
                "cited_by_count": cited_by_count,
                "h_index": h_index,
                "last_synced_at": now,
            }
        )

        saved_pubs: list[TrackedPublicationResponse] = []
        for entry in merged_works.values():
            entry["last_checked_at"] = now
            row = self.repo.upsert_tracked_publication(entry)
            saved_pubs.append(_row_to_tracked(row, locale))

        return AcademicSyncResponse(
            profile=_row_to_profile(saved_profile),
            synced_count=len(saved_pubs),
            publications=saved_pubs,
            warnings=warnings,
        )

    def check_publication(
        self,
        *,
        doi: str | None = None,
        title: str | None = None,
        paper_id: str | None = None,
        save_to_tracker: bool = True,
        locale: Locale = "en",
    ) -> TrackedPublicationResponse:
        norm_doi = normalize_doi(doi)
        clean_title = (title or "").strip()

        if paper_id and (not norm_doi or not clean_title):
            paper = self.repo.get_paper(paper_id)
            if paper:
                clean_title = clean_title or paper.title
                norm_doi = norm_doi or normalize_doi(paper.doi)

        if not norm_doi and not clean_title:
            raise ValidationError(
                error_code="PUBLICATION_QUERY_REQUIRED",
                message="Provide a DOI, title, or workspace paper to check.",
            )

        def _run_tasks(tasks: dict[str, Any]) -> dict[str, Any]:
            if self._injected_client is not None:
                return {name: fn() for name, fn in tasks.items()}
            with ThreadPoolExecutor(max_workers=len(tasks)) as pool:
                futures = {name: pool.submit(fn) for name, fn in tasks.items()}
                return {name: fut.result() for name, fut in futures.items()}

        def _check_crossref(q_doi: str | None, q_title: str) -> tuple[dict[str, Any], dict[str, Any]]:
            meta: dict[str, Any] = {}
            c, close_c = self._client()
            try:
                if q_doi:
                    r = c.get(f"https://api.crossref.org/works/{urllib.parse.quote(q_doi, safe='')}")
                    if r.status_code == 200:
                        msg = r.json().get("message") or {}
                        titles = msg.get("title") or []
                        if titles:
                            meta["title"] = str(titles[0])
                        meta["type"] = msg.get("type")
                        containers = msg.get("container-title") or []
                        if containers:
                            meta["venue"] = str(containers[0])
                        issued = (msg.get("issued") or {}).get("date-parts") or [[]]
                        if issued and issued[0]:
                            meta["year"] = _extract_year(issued[0][0])
                        c_count = int(msg.get("is-referenced-by-count") or 0)
                        meta["citations"] = c_count
                        if meta["type"] == "journal-article":
                            meta["pub_status"] = "published_journal"
                        elif meta["type"] == "posted-content":
                            meta["pub_status"] = "preprint"
                        return (
                            {
                                "found": True,
                                "label": "CrossRef",
                                "url": msg.get("URL") or f"https://doi.org/{q_doi}",
                                "record_id": q_doi,
                                "status": str(meta["type"] or "registered"),
                                "citations": c_count,
                                "error": None,
                            },
                            meta,
                        )
                    st, err = _classify_http_non200(r.status_code)
                    return _not_found_item("CrossRef", status=st, error=err), meta

                r = c.get(
                    "https://api.crossref.org/works",
                    params={"query.title": q_title, "rows": 5},
                )
                if r.status_code == 200:
                    items = ((r.json().get("message") or {}).get("items")) or []
                    for msg in items:
                        cand_titles = msg.get("title") or []
                        cand_title = str(cand_titles[0]) if cand_titles else ""
                        if not _titles_match(q_title, cand_title):
                            continue
                        found_doi = normalize_doi(msg.get("DOI"))
                        c_count = int(msg.get("is-referenced-by-count") or 0)
                        m_type = msg.get("type")
                        meta["doi"] = found_doi
                        meta["title"] = cand_title
                        meta["citations"] = c_count
                        meta["type"] = m_type
                        containers = msg.get("container-title") or []
                        if containers:
                            meta["venue"] = str(containers[0])
                        issued = (msg.get("issued") or {}).get("date-parts") or [[]]
                        if issued and issued[0]:
                            meta["year"] = _extract_year(issued[0][0])
                        if m_type == "journal-article":
                            meta["pub_status"] = "published_journal"
                        elif m_type == "posted-content":
                            meta["pub_status"] = "preprint"
                        return (
                            {
                                "found": True,
                                "label": "CrossRef",
                                "url": msg.get("URL") or (f"https://doi.org/{found_doi}" if found_doi else None),
                                "record_id": found_doi,
                                "status": str(m_type or "matched"),
                                "citations": c_count,
                                "error": None,
                            },
                            meta,
                        )
                    return _not_found_item("CrossRef"), meta
                st, err = _classify_http_non200(r.status_code)
                return _not_found_item("CrossRef", status=st, error=err), meta
            except httpx.TimeoutException:
                return _timeout_item("CrossRef"), meta
            except Exception as exc:
                return _not_found_item("CrossRef", error=redact_secrets(str(exc))[:120]), meta
            finally:
                if close_c:
                    c.close()

        def _check_openalex(q_doi: str | None, q_title: str) -> tuple[dict[str, Any], dict[str, Any]]:
            meta: dict[str, Any] = {}
            c, close_c = self._client()
            try:
                oa_work: dict[str, Any] | None = None
                last_non200: tuple[str | None, str | None] = (None, None)
                if q_doi:
                    r = c.get(f"https://api.openalex.org/works/https://doi.org/{q_doi}")
                    if r.status_code == 200:
                        oa_work = r.json()
                    else:
                        last_non200 = _classify_http_non200(r.status_code)
                if not oa_work and q_title and last_non200[0] != "rate_limited":
                    r = c.get(
                        "https://api.openalex.org/works",
                        params={"search": q_title, "per-page": 5},
                    )
                    if r.status_code == 200:
                        for cand in r.json().get("results") or []:
                            if _titles_match(q_title, cand.get("title")):
                                oa_work = cand
                                break
                    else:
                        last_non200 = _classify_http_non200(r.status_code)
                if oa_work:
                    c_count = int(oa_work.get("cited_by_count") or 0)
                    meta["citations"] = c_count
                    oa_info = oa_work.get("open_access") or {}
                    if oa_info.get("is_oa"):
                        meta["is_oa"] = True
                        if oa_info.get("oa_url"):
                            meta["oa_url"] = oa_info.get("oa_url")
                    meta["year"] = _extract_year(oa_work.get("publication_year"))
                    if oa_work.get("title"):
                        meta["title"] = str(oa_work.get("title"))
                    if oa_work.get("doi"):
                        meta["doi"] = normalize_doi(oa_work.get("doi"))
                    if oa_work.get("type") == "preprint":
                        meta["pub_status"] = "preprint"
                    elif ((oa_work.get("primary_location") or {}).get("source") or {}).get("type") == "journal":
                        meta["pub_status"] = "published_journal"
                    primary_src = ((oa_work.get("primary_location") or {}).get("source") or {}).get("display_name")
                    if primary_src:
                        meta["venue"] = str(primary_src)
                    return (
                        {
                            "found": True,
                            "label": "OpenAlex",
                            "url": oa_work.get("id"),
                            "record_id": str(oa_work.get("id") or "").split("/")[-1] or None,
                            "status": str(oa_work.get("type") or "indexed"),
                            "citations": c_count,
                            "error": None,
                        },
                        meta,
                    )
                return _not_found_item("OpenAlex", status=last_non200[0], error=last_non200[1]), meta
            except httpx.TimeoutException:
                return _timeout_item("OpenAlex"), meta
            except Exception as exc:
                return _not_found_item("OpenAlex", error=redact_secrets(str(exc))[:120]), meta
            finally:
                if close_c:
                    c.close()

        # Phase 1: Parallel CrossRef + OpenAlex to resolve canonical DOI, title & metadata
        phase1 = _run_tasks(
            {
                "crossref": lambda: _check_crossref(norm_doi, clean_title),
                "openalex": lambda: _check_openalex(norm_doi, clean_title),
            }
        )
        cr_item, cr_meta = phase1["crossref"]
        oa_item, oa_meta = phase1["openalex"]

        resolved_title = cr_meta.get("title") or oa_meta.get("title") or clean_title or norm_doi or "Untitled"
        norm_doi = norm_doi or cr_meta.get("doi") or oa_meta.get("doi")
        resolved_year = cr_meta.get("year") or oa_meta.get("year")
        resolved_venue = cr_meta.get("venue") or oa_meta.get("venue")
        resolved_type = cr_meta.get("type")
        citation_count = max(int(cr_meta.get("citations") or 0), int(oa_meta.get("citations") or 0))
        is_oa = bool(oa_meta.get("is_oa"))
        oa_url: str | None = oa_meta.get("oa_url")
        pub_status: PublicationStatus = "unknown"
        for candidate_status in (cr_meta.get("pub_status"), oa_meta.get("pub_status")):
            if candidate_status == "published_journal":
                pub_status = "published_journal"
                break
            if candidate_status and pub_status == "unknown":
                pub_status = candidate_status

        def _check_semantic_scholar(q_doi: str | None, q_title: str) -> tuple[dict[str, Any], dict[str, Any]]:
            meta: dict[str, Any] = {}
            c, close_c = self._client()
            try:
                s2_paper: dict[str, Any] | None = None
                last_non200: tuple[str | None, str | None] = (None, None)
                fields = "title,year,venue,citationCount,isOpenAccess,openAccessPdf,url,paperId"
                if q_doi:
                    r = c.get(
                        f"https://api.semanticscholar.org/graph/v1/paper/DOI:{q_doi}",
                        params={"fields": fields},
                    )
                    if r.status_code == 200:
                        s2_paper = r.json()
                    else:
                        last_non200 = _classify_http_non200(r.status_code)
                        if last_non200[0] == "rate_limited":
                            return _not_found_item("Semantic Scholar", status=last_non200[0], error=last_non200[1]), meta
                if not s2_paper and q_title:
                    r = c.get(
                        "https://api.semanticscholar.org/graph/v1/paper/search",
                        params={"query": q_title, "limit": 5, "fields": fields},
                    )
                    if r.status_code == 200:
                        for cand in r.json().get("data") or []:
                            if _titles_match(q_title, cand.get("title")):
                                s2_paper = cand
                                break
                    else:
                        last_non200 = _classify_http_non200(r.status_code)
                if s2_paper:
                    c_count = int(s2_paper.get("citationCount") or 0)
                    meta["citations"] = c_count
                    if s2_paper.get("isOpenAccess"):
                        meta["is_oa"] = True
                    pdf_url = (s2_paper.get("openAccessPdf") or {}).get("url")
                    if pdf_url:
                        meta["oa_url"] = str(pdf_url)
                    if s2_paper.get("venue"):
                        meta["venue"] = str(s2_paper.get("venue"))
                    return (
                        {
                            "found": True,
                            "label": "Semantic Scholar",
                            "url": s2_paper.get("url"),
                            "record_id": s2_paper.get("paperId"),
                            "status": "indexed",
                            "citations": c_count,
                            "error": None,
                        },
                        meta,
                    )
                return _not_found_item("Semantic Scholar", status=last_non200[0], error=last_non200[1]), meta
            except httpx.TimeoutException:
                return _timeout_item("Semantic Scholar"), meta
            except Exception as exc:
                return _not_found_item("Semantic Scholar", error=redact_secrets(str(exc))[:120]), meta
            finally:
                if close_c:
                    c.close()

        def _check_arxiv(q_doi: str | None, q_title: str) -> tuple[dict[str, Any], dict[str, Any]]:
            meta: dict[str, Any] = {}
            c, close_c = self._client()
            try:
                q_term = f'ti:"{q_title}"' if q_title else (q_doi or "")
                r = c.get(
                    "https://export.arxiv.org/api/query",
                    params={"search_query": q_term, "max_results": 5},
                )
                if r.status_code == 200 and "<entry>" in r.text:
                    root = ET.fromstring(r.text)
                    for entry in root.findall("atom:entry", ARXIV_ATOM_NS):
                        entry_title = " ".join(
                            (entry.findtext("atom:title", default="", namespaces=ARXIV_ATOM_NS) or "").split()
                        )
                        entry_doi = normalize_doi(
                            entry.findtext("arxiv:doi", default="", namespaces=ARXIV_ATOM_NS)
                        )
                        doi_matches = bool(q_doi and entry_doi and entry_doi == q_doi)
                        if not doi_matches and not _titles_match(q_title, entry_title):
                            continue
                        aid = (entry.findtext("atom:id", default="", namespaces=ARXIV_ATOM_NS) or "").strip()
                        meta["is_oa"] = True
                        if aid:
                            meta["oa_url"] = aid
                        meta["pub_status"] = "preprint"
                        return (
                            {
                                "found": True,
                                "label": "arXiv",
                                "url": aid or None,
                                "record_id": aid.split("/")[-1] if aid else None,
                                "status": "preprint",
                                "citations": None,
                                "error": None,
                            },
                            meta,
                        )
                    return _not_found_item("arXiv"), meta
                st, err = _classify_http_non200(r.status_code)
                return _not_found_item("arXiv", status=st, error=err), meta
            except httpx.TimeoutException:
                return _timeout_item("arXiv"), meta
            except Exception as exc:
                return _not_found_item("arXiv", error=redact_secrets(str(exc))[:120]), meta
            finally:
                if close_c:
                    c.close()

        def _check_biorxiv(q_doi: str | None) -> tuple[dict[str, Any], dict[str, Any]]:
            meta: dict[str, Any] = {}
            if not q_doi or not q_doi.startswith("10.1101/"):
                return _not_found_item("bioRxiv / medRxiv"), meta
            c, close_c = self._client()
            try:
                last_non200: tuple[str | None, str | None] = (None, None)
                for srv in ("biorxiv", "medrxiv"):
                    r = c.get(f"https://api.biorxiv.org/details/{srv}/{q_doi}/na/json")
                    if r.status_code == 200:
                        col = r.json().get("collection") or []
                        if col:
                            meta["is_oa"] = True
                            meta["pub_status"] = "preprint"
                            return (
                                {
                                    "found": True,
                                    "label": "bioRxiv / medRxiv",
                                    "url": f"https://doi.org/{q_doi}",
                                    "record_id": q_doi,
                                    "status": srv,
                                    "citations": None,
                                    "error": None,
                                },
                                meta,
                            )
                    else:
                        last_non200 = _classify_http_non200(r.status_code)
                return _not_found_item("bioRxiv / medRxiv", status=last_non200[0], error=last_non200[1]), meta
            except httpx.TimeoutException:
                return _timeout_item("bioRxiv / medRxiv"), meta
            except Exception as exc:
                return _not_found_item("bioRxiv / medRxiv", error=redact_secrets(str(exc))[:120]), meta
            finally:
                if close_c:
                    c.close()

        def _check_europe_pmc(q_doi: str | None, q_title: str) -> tuple[dict[str, Any], dict[str, Any]]:
            meta: dict[str, Any] = {}
            c, close_c = self._client()
            try:
                q_str = f'DOI:"{q_doi}"' if q_doi else f'TITLE:"{q_title}"'
                r = c.get(
                    "https://www.ebi.ac.uk/europepmc/webservices/rest/search",
                    params={"query": q_str, "format": "json", "pageSize": 1 if q_doi else 5},
                )
                if r.status_code == 200:
                    hits = ((r.json().get("resultList") or {}).get("result")) or []
                    for h in hits:
                        if not q_doi and not _titles_match(q_title, h.get("title")):
                            continue
                        pmid = h.get("pmid")
                        pmcid = h.get("pmcid")
                        epmc_url = (
                            f"https://europepmc.org/article/PMC/{pmcid}"
                            if pmcid
                            else (f"https://pubmed.ncbi.nlm.nih.gov/{pmid}/" if pmid else None)
                        )
                        meta["pub_status"] = "published_journal"
                        return (
                            {
                                "found": True,
                                "label": "Europe PMC / PubMed",
                                "url": epmc_url,
                                "record_id": str(pmcid or pmid or h.get("id") or ""),
                                "status": "indexed",
                                "citations": int(h.get("citedByCount") or 0),
                                "error": None,
                            },
                            meta,
                        )
                    return _not_found_item("Europe PMC / PubMed"), meta
                st, err = _classify_http_non200(r.status_code)
                return _not_found_item("Europe PMC / PubMed", status=st, error=err), meta
            except httpx.TimeoutException:
                return _timeout_item("Europe PMC / PubMed"), meta
            except Exception as exc:
                return _not_found_item("Europe PMC / PubMed", error=redact_secrets(str(exc))[:120]), meta
            finally:
                if close_c:
                    c.close()

        def _check_zenodo(q_doi: str | None, q_title: str) -> tuple[dict[str, Any], dict[str, Any]]:
            meta: dict[str, Any] = {}
            c, close_c = self._client()
            try:
                q_str = f'doi:"{q_doi}"' if q_doi else q_title
                r = c.get(
                    "https://zenodo.org/api/records",
                    params={"q": q_str, "size": 1 if q_doi else 5},
                )
                if r.status_code == 200:
                    hits = ((r.json().get("hits") or {}).get("hits")) or []
                    for z in hits:
                        z_meta = z.get("metadata") or {}
                        if not q_doi and not _titles_match(q_title, z_meta.get("title")):
                            continue
                        z_links = z.get("links") or {}
                        meta["is_oa"] = True
                        if z_links.get("self_html") or z_links.get("html"):
                            meta["oa_url"] = z_links.get("self_html") or z_links.get("html")
                        meta["pub_status"] = "repository"
                        return (
                            {
                                "found": True,
                                "label": "Zenodo",
                                "url": z_links.get("self_html") or z_links.get("html"),
                                "record_id": str(z.get("id") or ""),
                                "status": "archived",
                                "citations": None,
                                "error": None,
                            },
                            meta,
                        )
                    return _not_found_item("Zenodo"), meta
                st, err = _classify_http_non200(r.status_code)
                return _not_found_item("Zenodo", status=st, error=err), meta
            except httpx.TimeoutException:
                return _timeout_item("Zenodo"), meta
            except Exception as exc:
                return _not_found_item("Zenodo", error=redact_secrets(str(exc))[:120]), meta
            finally:
                if close_c:
                    c.close()

        def _check_unpaywall(q_doi: str | None) -> tuple[dict[str, Any], dict[str, Any]]:
            meta: dict[str, Any] = {}
            if not q_doi:
                return _not_found_item("Unpaywall OA", status="doi_required"), meta
            c, close_c = self._client()
            try:
                r = c.get(
                    f"https://api.unpaywall.org/v2/{urllib.parse.quote(q_doi, safe='')}",
                    params={"email": "research@academic-ide.app"},
                )
                if r.status_code == 200:
                    u = r.json()
                    best_oa = u.get("best_oa_location") or {}
                    u_is_oa = bool(u.get("is_oa"))
                    if u_is_oa:
                        meta["is_oa"] = True
                        if best_oa.get("url_for_pdf") or best_oa.get("url"):
                            meta["oa_url"] = best_oa.get("url_for_pdf") or best_oa.get("url")
                    return (
                        {
                            "found": u_is_oa,
                            "label": "Unpaywall OA",
                            "url": best_oa.get("url_for_pdf") or best_oa.get("url"),
                            "record_id": q_doi,
                            "status": str(u.get("oa_status") or ("open" if u_is_oa else "closed")),
                            "citations": None,
                            "error": None,
                        },
                        meta,
                    )
                st, err = _classify_http_non200(r.status_code)
                return _not_found_item("Unpaywall OA", status=st, error=err), meta
            except httpx.TimeoutException:
                return _timeout_item("Unpaywall OA"), meta
            except Exception as exc:
                return _not_found_item("Unpaywall OA", error=redact_secrets(str(exc))[:120]), meta
            finally:
                if close_c:
                    c.close()

        # Phase 2: Query remaining 6 APIs in parallel using resolved DOI & title
        phase2 = _run_tasks(
            {
                "semantic_scholar": lambda: _check_semantic_scholar(norm_doi, resolved_title),
                "arxiv": lambda: _check_arxiv(norm_doi, resolved_title),
                "biorxiv": lambda: _check_biorxiv(norm_doi),
                "europe_pmc": lambda: _check_europe_pmc(norm_doi, resolved_title),
                "zenodo": lambda: _check_zenodo(norm_doi, resolved_title),
                "unpaywall": lambda: _check_unpaywall(norm_doi),
            }
        )

        # Merge Phase 2 metadata
        for key in ("semantic_scholar", "arxiv", "biorxiv", "europe_pmc", "zenodo", "unpaywall"):
            _, p_meta = phase2[key]
            citation_count = max(citation_count, int(p_meta.get("citations") or 0))
            if p_meta.get("is_oa"):
                is_oa = True
            if not oa_url and p_meta.get("oa_url"):
                oa_url = str(p_meta["oa_url"])
            if not resolved_venue and p_meta.get("venue"):
                resolved_venue = str(p_meta["venue"])
            if pub_status == "unknown" and p_meta.get("pub_status"):
                pub_status = p_meta["pub_status"]

        platforms: dict[str, dict[str, Any]] = {
            "crossref": cr_item,
            "openalex": oa_item,
            "semantic_scholar": phase2["semantic_scholar"][0],
            "arxiv": phase2["arxiv"][0],
            "biorxiv": phase2["biorxiv"][0],
            "europe_pmc": phase2["europe_pmc"][0],
            "zenodo": phase2["zenodo"][0],
            "unpaywall": phase2["unpaywall"][0],
        }

        external_links = build_manual_verification_links(resolved_title, norm_doi)
        now = utc_now_iso()
        record = {
            "paper_id": paper_id,
            "doi": norm_doi,
            "title": resolved_title,
            "year": resolved_year,
            "venue": resolved_venue,
            "work_type": resolved_type,
            "citation_count": citation_count,
            "is_open_access": is_oa,
            "oa_url": oa_url,
            "publication_status": pub_status,
            "platforms": platforms,
            "external_links": external_links,
            "last_checked_at": now,
        }

        if save_to_tracker:
            saved = self.repo.upsert_tracked_publication(record)
            return _row_to_tracked(saved, locale)

        return _row_to_tracked(
            {
                **record,
                "id": "preview",
                "platforms_json": json.dumps(platforms),
                "external_links_json": json.dumps(external_links),
                "created_at": now,
                "updated_at": now,
            },
            locale,
        )

    def _resolve_file_payload(
        self,
        *,
        file_bytes: bytes | None,
        filename: str | None,
        paper_id: str | None,
        draft_id: str | None,
    ) -> tuple[bytes | None, str | None]:
        if file_bytes:
            return file_bytes, filename or "manuscript.pdf"
        if paper_id and self.storage is not None:
            paper = self.repo.get_paper(paper_id)
            if paper and paper.file_path:
                data = self.storage.read_pdf(paper.file_path)
                safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "_", paper.title[:60]).strip("_") or "paper"
                return data, f"{safe_name}.pdf"
        if draft_id:
            draft = self.repo.get_draft(draft_id)
            if draft:
                safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "_", draft.title[:60]).strip("_") or "draft"
                return draft.content_markdown.encode("utf-8"), f"{safe_name}.md"
        return None, None

    def deposit_to_zenodo(
        self,
        *,
        token: str,
        sandbox: bool = True,
        title: str,
        description: str,
        authors: list[str],
        keywords: list[str],
        license_id: str = "cc-by-4.0",
        upload_type: str = "publication",
        publication_type: str = "preprint",
        publish_immediately: bool = False,
        file_bytes: bytes | None = None,
        filename: str | None = None,
        paper_id: str | None = None,
        draft_id: str | None = None,
    ) -> DepositRecordResponse:
        clean_token = (token or "").strip()
        if not clean_token:
            raise ValidationError(
                error_code="ZENODO_TOKEN_REQUIRED",
                message="Provide your Zenodo API token via X-Zenodo-Token header.",
            )

        base_url = (
            "https://sandbox.zenodo.org/api/deposit/depositions"
            if sandbox
            else "https://zenodo.org/api/deposit/depositions"
        )
        platform = "zenodo_sandbox" if sandbox else "zenodo"
        headers = {"Authorization": f"Bearer {clean_token}"}
        payload_bytes, payload_name = self._resolve_file_payload(
            file_bytes=file_bytes,
            filename=filename,
            paper_id=paper_id,
            draft_id=draft_id,
        )

        client, should_close = self._client()
        try:
            create_resp = client.post(base_url, headers=headers, json={})
            if create_resp.status_code not in (200, 201):
                raise AppError(
                    status_code=502,
                    error_code="ZENODO_DEPOSIT_FAILED",
                    message=f"Zenodo returned HTTP {create_resp.status_code} while creating deposition.",
                )
            dep = create_resp.json()
            dep_id = str(dep.get("id"))
            bucket_url = ((dep.get("links") or {}).get("bucket")) or ""
            html_url = ((dep.get("links") or {}).get("html")) or ((dep.get("links") or {}).get("latest_draft_html"))
            prereserved_doi = (((dep.get("metadata") or {}).get("prereserve_doi")) or {}).get("doi")

            if payload_bytes and payload_name and bucket_url:
                safe_fname = urllib.parse.quote(payload_name)
                up_resp = client.put(
                    f"{bucket_url}/{safe_fname}",
                    headers=headers,
                    content=payload_bytes,
                )
                if up_resp.status_code not in (200, 201):
                    raise AppError(
                        status_code=502,
                        error_code="ZENODO_UPLOAD_FAILED",
                        message=f"Zenodo file upload returned HTTP {up_resp.status_code}.",
                    )

            creators = [{"name": a.strip()} for a in authors if a.strip()] or [{"name": "Research Author"}]
            meta_payload: dict[str, Any] = {
                "metadata": {
                    "title": title.strip(),
                    "upload_type": upload_type or "publication",
                    "description": description.strip() or title.strip(),
                    "creators": creators,
                    "keywords": [k.strip() for k in keywords if k.strip()],
                    "license": license_id or "cc-by-4.0",
                    "prereserve_doi": True,
                }
            }
            if (upload_type or "publication") == "publication":
                meta_payload["metadata"]["publication_type"] = publication_type or "preprint"

            meta_resp = client.put(f"{base_url}/{dep_id}", headers=headers, json=meta_payload)
            if meta_resp.status_code not in (200, 201):
                raise AppError(
                    status_code=502,
                    error_code="ZENODO_METADATA_FAILED",
                    message=f"Zenodo metadata update returned HTTP {meta_resp.status_code}.",
                )
            dep = meta_resp.json()
            prereserved_doi = (
                dep.get("doi")
                or (((dep.get("metadata") or {}).get("prereserve_doi")) or {}).get("doi")
                or prereserved_doi
            )
            html_url = (
                ((dep.get("links") or {}).get("html"))
                or ((dep.get("links") or {}).get("latest_html"))
                or html_url
            )

            status = "draft"
            if publish_immediately:
                pub_resp = client.post(f"{base_url}/{dep_id}/actions/publish", headers=headers)
                if pub_resp.status_code not in (200, 202):
                    raise AppError(
                        status_code=502,
                        error_code="ZENODO_PUBLISH_FAILED",
                        message=f"Zenodo publish returned HTTP {pub_resp.status_code}. Draft ID: {dep_id}",
                    )
                dep_pub = pub_resp.json()
                status = "published"
                prereserved_doi = dep_pub.get("doi") or prereserved_doi
                html_url = (
                    ((dep_pub.get("links") or {}).get("record_html"))
                    or ((dep_pub.get("links") or {}).get("html"))
                    or html_url
                )
        finally:
            if should_close:
                client.close()

        saved = self.repo.create_deposit_record(
            {
                "paper_id": paper_id,
                "draft_id": draft_id,
                "platform": platform,
                "title": title.strip(),
                "status": status,
                "remote_id": dep_id,
                "remote_url": html_url,
                "doi": prereserved_doi,
                "error_message": None,
            }
        )
        return _row_to_deposit(saved)

    def deposit_to_osf(
        self,
        *,
        token: str,
        title: str,
        description: str,
        public: bool = False,
        file_bytes: bytes | None = None,
        filename: str | None = None,
        paper_id: str | None = None,
        draft_id: str | None = None,
    ) -> DepositRecordResponse:
        clean_token = (token or "").strip()
        if not clean_token:
            raise ValidationError(
                error_code="OSF_TOKEN_REQUIRED",
                message="Provide your OSF Personal Access Token via X-OSF-Token header.",
            )

        headers = {
            "Authorization": f"Bearer {clean_token}",
            "Content-Type": "application/vnd.api+json",
        }
        payload_bytes, payload_name = self._resolve_file_payload(
            file_bytes=file_bytes,
            filename=filename,
            paper_id=paper_id,
            draft_id=draft_id,
        )

        client, should_close = self._client()
        try:
            node_resp = client.post(
                "https://api.osf.io/v2/nodes/",
                headers=headers,
                json={
                    "data": {
                        "type": "nodes",
                        "attributes": {
                            "title": title.strip(),
                            "description": description.strip(),
                            "category": "project",
                            "public": bool(public),
                        },
                    }
                },
            )
            if node_resp.status_code not in (200, 201):
                raise AppError(
                    status_code=502,
                    error_code="OSF_NODE_FAILED",
                    message=f"OSF returned HTTP {node_resp.status_code} while creating project.",
                )
            node = (node_resp.json().get("data") or {})
            node_id = str(node.get("id") or "")
            html_url = ((node.get("links") or {}).get("html")) or f"https://osf.io/{node_id}/"

            if payload_bytes and payload_name and node_id:
                files_meta_resp = client.get(
                    f"https://api.osf.io/v2/nodes/{node_id}/files/osfstorage/",
                    headers={"Authorization": f"Bearer {clean_token}"},
                )
                if files_meta_resp.status_code == 200:
                    upload_url = (
                        ((files_meta_resp.json().get("links") or {}).get("upload"))
                        or f"https://files.osf.io/v1/resources/{node_id}/providers/osfstorage/"
                    )
                    sep = "&" if "?" in upload_url else "?"
                    up_resp = client.put(
                        f"{upload_url}{sep}kind=file&name={urllib.parse.quote(payload_name)}",
                        headers={"Authorization": f"Bearer {clean_token}"},
                        content=payload_bytes,
                    )
                    if up_resp.status_code not in (200, 201):
                        raise AppError(
                            status_code=502,
                            error_code="OSF_UPLOAD_FAILED",
                            message=f"OSF file upload returned HTTP {up_resp.status_code}.",
                        )
        finally:
            if should_close:
                client.close()

        saved = self.repo.create_deposit_record(
            {
                "paper_id": paper_id,
                "draft_id": draft_id,
                "platform": "osf",
                "title": title.strip(),
                "status": "published" if public else "draft",
                "remote_id": node_id,
                "remote_url": html_url,
                "doi": None,
                "error_message": None,
            }
        )
        return _row_to_deposit(saved)

    def push_work_to_orcid(
        self,
        *,
        token: str,
        orcid_id: str,
        title: str,
        doi: str | None = None,
        year: int | None = None,
        venue: str | None = None,
        work_type: str = "journal-article",
        url: str | None = None,
        paper_id: str | None = None,
        draft_id: str | None = None,
    ) -> DepositRecordResponse:
        clean_token = (token or "").strip()
        if not clean_token:
            raise ValidationError(
                error_code="ORCID_TOKEN_REQUIRED",
                message="Provide your ORCID access token via X-ORCID-Token header.",
            )
        clean_orcid = validate_orcid(orcid_id)
        if not clean_orcid:
            raise ValidationError(error_code="INVALID_ORCID", message="Valid ORCID ID is required.")
        norm_doi = normalize_doi(doi)

        payload: dict[str, Any] = {
            "title": {"title": {"value": title.strip()}},
            "type": work_type or "journal-article",
        }
        if venue:
            payload["journal-title"] = {"value": venue.strip()}
        if year:
            payload["publication-date"] = {"year": {"value": str(year)}}
        if url or norm_doi:
            payload["url"] = {"value": url or f"https://doi.org/{norm_doi}"}
        if norm_doi:
            payload["external-ids"] = {
                "external-id": [
                    {
                        "external-id-type": "doi",
                        "external-id-value": norm_doi,
                        "external-id-url": {"value": f"https://doi.org/{norm_doi}"},
                        "external-id-relationship": "self",
                    }
                ]
            }

        client, should_close = self._client()
        try:
            resp = client.post(
                f"https://api.orcid.org/v3.0/{clean_orcid}/work",
                headers={
                    "Authorization": f"Bearer {clean_token}",
                    "Content-Type": "application/vnd.orcid+json",
                    "Accept": "application/json",
                },
                json=payload,
            )
            if resp.status_code not in (200, 201):
                raise AppError(
                    status_code=502,
                    error_code="ORCID_PUSH_FAILED",
                    message=f"ORCID returned HTTP {resp.status_code}.",
                )
            loc = resp.headers.get("Location") or ""
            put_code = loc.rstrip("/").split("/")[-1] if loc else None
        finally:
            if should_close:
                client.close()

        saved = self.repo.create_deposit_record(
            {
                "paper_id": paper_id,
                "draft_id": draft_id,
                "platform": "orcid",
                "title": title.strip(),
                "status": "published",
                "remote_id": put_code,
                "remote_url": f"https://orcid.org/{clean_orcid}",
                "doi": norm_doi,
                "error_message": None,
            }
        )
        return _row_to_deposit(saved)

    def build_submission_package(
        self,
        *,
        target: SubmissionPackageTarget,
        title: str,
        authors: list[str],
        abstract: str,
        keywords: list[str],
        license_id: str = "cc-by-4.0",
        draft_id: str | None = None,
        paper_id: str | None = None,
    ) -> tuple[bytes, str]:
        portal_urls = {
            "arxiv": "https://arxiv.org/submit",
            "biorxiv": "https://submit.biorxiv.org/",
            "journal": "https://www.elsevier.com/researcher/author/policies-and-guidelines",
        }
        buf = io.BytesIO()
        safe_slug = re.sub(r"[^a-zA-Z0-9]+", "_", title.lower()).strip("_")[:48] or "manuscript"
        zip_name = f"{safe_slug}_{target}_submission_package.zip"

        with zipfile.ZipFile(buf, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
            metadata = {
                "target": target,
                "title": title.strip(),
                "authors": [a.strip() for a in authors if a.strip()],
                "abstract": abstract.strip(),
                "keywords": [k.strip() for k in keywords if k.strip()],
                "license": license_id,
                "portal_url": portal_urls[target],
                "generated_at": utc_now_iso(),
            }
            zf.writestr("metadata.json", json.dumps(metadata, indent=2, ensure_ascii=False))
            zf.writestr(
                "SUBMISSION_METADATA.txt",
                "\n".join(
                    [
                        f"Target Platform: {target.upper()}",
                        f"Portal URL: {portal_urls[target]}",
                        f"Title: {metadata['title']}",
                        f"Authors: {', '.join(metadata['authors']) or 'TBD'}",
                        f"Keywords: {', '.join(metadata['keywords']) or 'TBD'}",
                        f"License: {license_id}",
                        "",
                        "Abstract:",
                        metadata["abstract"] or "(Add abstract before submitting)",
                    ]
                ),
            )
            checklist = "\n".join(
                [
                    f"# {target.upper()} Ready-to-Submit Checklist",
                    "",
                    f"Direct Portal: {portal_urls[target]}",
                    "",
                    "Why manual final submission?",
                    f"- {target.upper()} does not expose a public third-party upload API (endorsement, anti-spam & copyright sign-off required).",
                    "",
                    "Checklist:",
                    "- [ ] Verify author list, ORCID IDs, and affiliations",
                    "- [ ] Confirm abstract word limit and formatting rules",
                    "- [ ] Verify all figures/tables and references compile cleanly",
                    "- [ ] Confirm license / preprint / embargo policy compliance",
                    "- [ ] After DOI is issued, return to Publishing Hub to sync ORCID & check indexing",
                ]
            )
            zf.writestr("SUBMISSION_CHECKLIST.md", checklist)

            if draft_id:
                draft = self.repo.get_draft(draft_id)
                if draft:
                    zf.writestr("manuscript.md", draft.content_markdown)
            if paper_id and self.storage is not None:
                paper = self.repo.get_paper(paper_id)
                if paper and paper.file_path:
                    try:
                        zf.writestr("manuscript.pdf", self.storage.read_pdf(paper.file_path))
                    except Exception:
                        pass

        return buf.getvalue(), zip_name
