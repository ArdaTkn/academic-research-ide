from __future__ import annotations

import ipaddress
import re
import socket
import urllib.parse
import xml.etree.ElementTree as ET
from typing import Any

import httpx

from app.core.config import WebSettings
from app.core.errors import BadRequestError
from app.core.i18n import Locale, resolve_locale
from app.db.repository import WebResearchRepository
from app.db.vector_store import EmbeddingProvider
from app.models.schemas import (
    AutopilotDraftRequest,
    AutopilotDraftResponse,
    AutopilotHarvestRequest,
    AutopilotHarvestResponse,
    AutopilotImportRequest,
    AutopilotImportResponse,
    AutopilotSynthesisResponse,
    AutopilotSynthesizeRequest,
    HarvestCandidate,
    HarvestSource,
    JournalMatchRequest,
    JournalMatchResponse,
    JournalRecommendation,
    PreReviewIssue,
    PreReviewRequest,
    PreReviewResponse,
    ScreeningStatus,
    SynthesisHypothesisItem,
    SynthesisScaleItem,
)
from app.pipeline.llm_extractor import LLMExtractor
from app.pipeline.worker import WebIngestionManager
from app.services.chat_client import ChatLLMClient, extract_json_object
from app.services.graph_service import GraphService

USER_AGENT = "AcademicResearchIDE-Autopilot/1.2 (mailto:research@academic-ide.app)"
ARXIV_ATOM_NS = {"atom": "http://www.w3.org/2005/Atom"}
CITE_KEY_RE = re.compile(r"@([a-zA-Z0-9][a-zA-Z0-9_:-]{1,63})")

SAFE_ACADEMIC_HOSTS = (
    "arxiv.org",
    "export.arxiv.org",
    "europepmc.org",
    "pmc.ncbi.nlm.nih.gov",
    "ncbi.nlm.nih.gov",
    "zenodo.org",
    "biorxiv.org",
    "medrxiv.org",
    "osf.io",
    "plos.org",
    "journals.plos.org",
    "mdpi.com",
    "frontiersin.org",
    "nature.com",
    "link.springer.com",
    "hal.science",
    "core.ac.uk",
    "aclanthology.org",
    "proceedings.mlr.press",
    "openreview.net",
)

STOP_WORDS = {
    "the",
    "and",
    "for",
    "with",
    "that",
    "this",
    "from",
    "into",
    "upon",
    "about",
    "their",
    "using",
    "study",
    "effect",
    "effects",
    "analysis",
    "review",
    "based",
    "bir",
    "ve",
    "ile",
    "için",
    "olarak",
    "üzerine",
    "etkisi",
    "analizi",
}


def _normalize_doi(raw: str | None) -> str | None:
    if not raw:
        return None
    cleaned = raw.strip()
    for prefix in ("https://doi.org/", "http://doi.org/", "https://dx.doi.org/", "doi:", "DOI:"):
        if cleaned.lower().startswith(prefix.lower()):
            cleaned = cleaned[len(prefix) :].strip()
    return cleaned.lower() or None


def _tokenize(text: str) -> set[str]:
    tokens = re.findall(r"[a-zA-Z0-9çğıöşüÇĞİÖŞÜ]{3,}", text.lower())
    return {tok for tok in tokens if tok not in STOP_WORDS}


def _make_citation_key(authors: list[str], year: int | None, title: str, fallback_idx: int) -> str:
    surname = "study"
    if authors:
        parts = re.split(r"[\s,]+", authors[0].strip())
        # Prefer last token if "First Last", or first token if "Last, First"
        if "," in authors[0]:
            candidate = parts[0]
        else:
            candidate = parts[-1]
        cleaned = re.sub(r"[^a-zA-Z]", "", candidate).lower()
        if cleaned:
            surname = cleaned[:16]
    yr = str(year) if year else "nd"
    first_word = ""
    for w in re.findall(r"[a-zA-Z]{4,}", title.lower()):
        if w not in STOP_WORDS:
            first_word = w[:10]
            break
    if not first_word:
        first_word = f"p{fallback_idx}"
    return f"{surname}{yr}{first_word}"


def _reconstruct_openalex_abstract(inverted_index: dict[str, list[int]] | None) -> str:
    if not inverted_index or not isinstance(inverted_index, dict):
        return ""
    pos_map: dict[int, str] = {}
    for word, positions in inverted_index.items():
        if not isinstance(positions, list):
            continue
        for pos in positions:
            if isinstance(pos, int) and 0 <= pos < 600:
                pos_map[pos] = str(word)
    if not pos_map:
        return ""
    return " ".join(pos_map[i] for i in sorted(pos_map.keys()))[:1200]


def is_safe_academic_pdf_url(url: str | None, *, resolve_dns: bool = False) -> bool:
    """Validate that an automated PDF download URL is HTTPS, on an academic allowlist, and non-private."""
    if not url or not url.strip():
        return False
    try:
        parsed = urllib.parse.urlparse(url.strip())
    except Exception:
        return False
    if parsed.scheme.lower() != "https":
        return False
    host = (parsed.hostname or "").strip().lower().rstrip(".")
    if not host or host in ("localhost",):
        return False

    # Reject raw IP literals unconditionally
    try:
        ipaddress.ip_address(host)
        return False
    except ValueError:
        pass

    allowed = any(host == dom or host.endswith(f".{dom}") for dom in SAFE_ACADEMIC_HOSTS)
    if not allowed:
        return False

    if resolve_dns:
        try:
            infos = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
            for info in infos:
                ip = ipaddress.ip_address(info[4][0])
                if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
                    return False
        except Exception:
            return False
    return True


def _score_candidate(
    *,
    topic_tokens: set[str],
    title: str,
    abstract: str,
    year: int | None,
    citation_count: int,
    is_oa: bool,
) -> tuple[int, ScreeningStatus, str]:
    text_tokens = _tokenize(f"{title} {abstract}")
    if topic_tokens:
        overlap = len(topic_tokens & text_tokens)
        ratio = overlap / max(1, len(topic_tokens))
    else:
        overlap = 0
        ratio = 0.5
    score = int(round(min(70.0, ratio * 70.0)))
    if year and year >= 2022:
        score += 12
    elif year and year >= 2018:
        score += 8
    elif year:
        score += 4
    if citation_count >= 50:
        score += 12
    elif citation_count >= 10:
        score += 7
    elif citation_count > 0:
        score += 3
    if is_oa:
        score += 6
    score = max(0, min(100, score))

    if score >= 65:
        decision = ScreeningStatus.INCLUDED
        reason = f"High topic overlap ({overlap}/{len(topic_tokens)} terms) and strong recency/impact."
    elif score >= 35:
        decision = ScreeningStatus.MAYBE
        reason = f"Moderate relevance ({overlap}/{len(topic_tokens)} terms); review abstract before full inclusion."
    else:
        decision = ScreeningStatus.EXCLUDED
        reason = f"Low topic overlap ({overlap}/{len(topic_tokens)} terms)."
    return score, decision, reason


class AutopilotService:
    """End-to-end human-in-the-loop academic research & publication automation service."""

    def __init__(
        self,
        repo: WebResearchRepository,
        chat_client: ChatLLMClient | None = None,
        http_client: httpx.Client | None = None,
        timeout_seconds: float = 12.0,
    ) -> None:
        self.repo = repo
        self.chat_client = chat_client
        self._injected_client = http_client
        self.timeout_seconds = timeout_seconds

    def _client(self) -> tuple[httpx.Client, bool]:
        if self._injected_client is not None:
            return self._injected_client, False
        return (
            httpx.Client(
                timeout=self.timeout_seconds,
                headers={"User-Agent": USER_AGENT},
                follow_redirects=False,
            ),
            True,
        )

    # --- Phase 1: Literature Harvester & PRISMA ---

    def harvest_literature(self, req: AutopilotHarvestRequest) -> AutopilotHarvestResponse:
        query_parts = [req.topic.strip()] + [k.strip() for k in req.keywords if k.strip()]
        query = " ".join(p for p in query_parts if p).strip()
        if not query:
            raise BadRequestError(error_code="TOPIC_REQUIRED", message="Please enter a research topic.")

        topic_tokens = _tokenize(query)
        raw_candidates: list[dict[str, Any]] = []
        warnings: list[str] = []
        limit = req.max_results_per_source

        client, should_close = self._client()
        try:
            # OpenAlex
            if "openalex" in req.sources:
                try:
                    filters = []
                    if req.year_from:
                        filters.append(f"publication_year:>={req.year_from}")
                    if req.year_to:
                        filters.append(f"publication_year:<={req.year_to}")
                    if req.open_access_only:
                        filters.append("is_oa:true")
                    params: dict[str, Any] = {"search": query, "per-page": limit}
                    if filters:
                        params["filter"] = ",".join(filters)
                    r = client.get("https://api.openalex.org/works", params=params)
                    if r.status_code == 200:
                        for w in (r.json().get("results") or [])[:limit]:
                            oa_info = w.get("open_access") or {}
                            best_loc = w.get("best_oa_location") or {}
                            primary_loc = w.get("primary_location") or {}
                            pdf_url = best_loc.get("pdf_url") or primary_loc.get("pdf_url")
                            safe_pdf = pdf_url if is_safe_academic_pdf_url(pdf_url) else None
                            authors = [
                                str((a.get("author") or {}).get("display_name") or "").strip()
                                for a in (w.get("authorships") or [])[:8]
                                if (a.get("author") or {}).get("display_name")
                            ]
                            source = primary_loc.get("source") or {}
                            raw_candidates.append(
                                {
                                    "title": str(w.get("title") or "").strip(),
                                    "authors": authors,
                                    "year": w.get("publication_year"),
                                    "venue": source.get("display_name"),
                                    "doi": _normalize_doi(w.get("doi")),
                                    "abstract": _reconstruct_openalex_abstract(
                                        w.get("abstract_inverted_index")
                                    ),
                                    "citation_count": int(w.get("cited_by_count") or 0),
                                    "source": "openalex",
                                    "url": w.get("id") or oa_info.get("oa_url"),
                                    "oa_pdf_url": safe_pdf,
                                    "is_open_access": bool(oa_info.get("is_oa")),
                                }
                            )
                    else:
                        warnings.append(f"OpenAlex returned HTTP {r.status_code}")
                except Exception as exc:
                    warnings.append(f"OpenAlex warning: {exc}")

            # arXiv
            if "arxiv" in req.sources:
                try:
                    q_enc = f"all:{query}"
                    r = client.get(
                        "https://export.arxiv.org/api/query",
                        params={"search_query": q_enc, "max_results": limit, "sortBy": "relevance"},
                    )
                    if r.status_code == 200 and "<entry>" in r.text:
                        root = ET.fromstring(r.text)
                        for entry in root.findall("atom:entry", ARXIV_ATOM_NS)[:limit]:
                            aid = (
                                entry.findtext("atom:id", default="", namespaces=ARXIV_ATOM_NS) or ""
                            ).strip()
                            title = re.sub(
                                r"\s+",
                                " ",
                                entry.findtext("atom:title", default="", namespaces=ARXIV_ATOM_NS) or "",
                            ).strip()
                            summary = re.sub(
                                r"\s+",
                                " ",
                                entry.findtext("atom:summary", default="", namespaces=ARXIV_ATOM_NS) or "",
                            ).strip()[:1000]
                            published = (
                                entry.findtext("atom:published", default="", namespaces=ARXIV_ATOM_NS) or ""
                            )
                            yr = int(published[:4]) if len(published) >= 4 and published[:4].isdigit() else None
                            if req.year_from and yr and yr < req.year_from:
                                continue
                            if req.year_to and yr and yr > req.year_to:
                                continue
                            authors = [
                                (a.findtext("atom:name", default="", namespaces=ARXIV_ATOM_NS) or "").strip()
                                for a in entry.findall("atom:author", ARXIV_ATOM_NS)[:8]
                            ]
                            authors = [a for a in authors if a]
                            pdf_url = None
                            if aid and "/abs/" in aid:
                                pdf_url = aid.replace("http://", "https://").replace("/abs/", "/pdf/")
                                if not pdf_url.endswith(".pdf"):
                                    pdf_url = f"{pdf_url}.pdf"
                            raw_candidates.append(
                                {
                                    "title": title,
                                    "authors": authors,
                                    "year": yr,
                                    "venue": "arXiv",
                                    "doi": None,
                                    "abstract": summary,
                                    "citation_count": 0,
                                    "source": "arxiv",
                                    "url": aid.replace("http://", "https://") if aid else None,
                                    "oa_pdf_url": pdf_url if is_safe_academic_pdf_url(pdf_url) else None,
                                    "is_open_access": True,
                                }
                            )
                    elif r.status_code != 200:
                        warnings.append(f"arXiv returned HTTP {r.status_code}")
                except Exception as exc:
                    warnings.append(f"arXiv warning: {exc}")

            # Semantic Scholar
            if "semantic_scholar" in req.sources:
                try:
                    r = client.get(
                        "https://api.semanticscholar.org/graph/v1/paper/search",
                        params={
                            "query": query,
                            "limit": limit,
                            "fields": "title,authors,year,venue,abstract,citationCount,isOpenAccess,openAccessPdf,externalIds,url",
                        },
                    )
                    if r.status_code == 200:
                        for item in (r.json().get("data") or [])[:limit]:
                            yr = item.get("year")
                            if req.year_from and yr and yr < req.year_from:
                                continue
                            if req.year_to and yr and yr > req.year_to:
                                continue
                            is_oa = bool(item.get("isOpenAccess"))
                            if req.open_access_only and not is_oa:
                                continue
                            ext_ids = item.get("externalIds") or {}
                            pdf_url = (item.get("openAccessPdf") or {}).get("url")
                            raw_candidates.append(
                                {
                                    "title": str(item.get("title") or "").strip(),
                                    "authors": [
                                        str(a.get("name") or "").strip()
                                        for a in (item.get("authors") or [])[:8]
                                        if a.get("name")
                                    ],
                                    "year": yr,
                                    "venue": item.get("venue") or None,
                                    "doi": _normalize_doi(ext_ids.get("DOI")),
                                    "abstract": str(item.get("abstract") or "")[:1000],
                                    "citation_count": int(item.get("citationCount") or 0),
                                    "source": "semantic_scholar",
                                    "url": item.get("url"),
                                    "oa_pdf_url": pdf_url if is_safe_academic_pdf_url(pdf_url) else None,
                                    "is_open_access": is_oa,
                                }
                            )
                    else:
                        warnings.append(f"Semantic Scholar returned HTTP {r.status_code}")
                except Exception as exc:
                    warnings.append(f"Semantic Scholar warning: {exc}")

            # Europe PMC
            if "europe_pmc" in req.sources:
                try:
                    q_epmc = query
                    if req.year_from and req.year_to:
                        q_epmc = f"({query}) AND PUB_YEAR:[{req.year_from} TO {req.year_to}]"
                    r = client.get(
                        "https://www.ebi.ac.uk/europepmc/webservices/rest/search",
                        params={"query": q_epmc, "format": "json", "pageSize": limit},
                    )
                    if r.status_code == 200:
                        hits = ((r.json().get("resultList") or {}).get("result")) or []
                        for h in hits[:limit]:
                            is_oa = str(h.get("isOpenAccess") or "").upper() == "Y"
                            if req.open_access_only and not is_oa:
                                continue
                            yr_str = str(h.get("pubYear") or "")
                            yr = int(yr_str) if yr_str.isdigit() else None
                            pmcid = h.get("pmcid")
                            pdf_url = (
                                f"https://europepmc.org/backend/ptpmcrender.fcgi?accid={pmcid}&blobtype=pdf"
                                if pmcid and is_oa
                                else None
                            )
                            author_str = str(h.get("authorString") or "")
                            authors = [a.strip() for a in author_str.split(",") if a.strip()][:8]
                            raw_candidates.append(
                                {
                                    "title": str(h.get("title") or "").rstrip(".").strip(),
                                    "authors": authors,
                                    "year": yr,
                                    "venue": h.get("journalTitle") or None,
                                    "doi": _normalize_doi(h.get("doi")),
                                    "abstract": str(h.get("abstractText") or "")[:1000],
                                    "citation_count": int(h.get("citedByCount") or 0),
                                    "source": "europe_pmc",
                                    "url": (
                                        f"https://europepmc.org/article/PMC/{pmcid}"
                                        if pmcid
                                        else None
                                    ),
                                    "oa_pdf_url": pdf_url if is_safe_academic_pdf_url(pdf_url) else None,
                                    "is_open_access": is_oa,
                                }
                            )
                    else:
                        warnings.append(f"Europe PMC returned HTTP {r.status_code}")
                except Exception as exc:
                    warnings.append(f"Europe PMC warning: {exc}")
        finally:
            if should_close:
                client.close()

        # Deduplicate by DOI AND normalized title (so arXiv preprints without DOI merge with OpenAlex/S2 entries)
        deduped_list: list[HarvestCandidate] = []
        by_doi: dict[str, HarvestCandidate] = {}
        by_title: dict[str, HarvestCandidate] = {}
        seen_keys: set[str] = set()
        for idx, raw in enumerate(raw_candidates, start=1):
            title = raw["title"]
            if not title:
                continue
            doi = raw["doi"]
            norm_title = re.sub(r"[^a-z0-9]+", "", title.lower())
            existing = (by_doi.get(doi) if doi else None) or (by_title.get(norm_title) if norm_title else None)
            if existing is not None:
                existing.citation_count = max(existing.citation_count, int(raw["citation_count"] or 0))
                if not existing.doi and doi:
                    existing.doi = doi
                    by_doi[doi] = existing
                if not existing.oa_pdf_url and raw["oa_pdf_url"]:
                    existing.oa_pdf_url = raw["oa_pdf_url"]
                    existing.is_open_access = True
                if not existing.abstract and raw["abstract"]:
                    existing.abstract = raw["abstract"]
                continue

            score, decision, rationale = _score_candidate(
                topic_tokens=topic_tokens,
                title=title,
                abstract=raw["abstract"],
                year=raw["year"],
                citation_count=int(raw["citation_count"] or 0),
                is_oa=bool(raw["is_open_access"]),
            )
            ckey = _make_citation_key(raw["authors"], raw["year"], title, idx)
            base_ckey = ckey
            suffix = 2
            while ckey in seen_keys:
                ckey = f"{base_ckey}{suffix}"
                suffix += 1
            seen_keys.add(ckey)

            source_val: HarvestSource = raw["source"]
            cand = HarvestCandidate(
                candidate_id=f"cand-{idx}",
                title=title,
                authors=raw["authors"],
                year=raw["year"],
                venue=raw["venue"],
                doi=doi,
                abstract=raw["abstract"],
                citation_count=int(raw["citation_count"] or 0),
                source=source_val,
                url=raw["url"],
                oa_pdf_url=raw["oa_pdf_url"],
                is_open_access=bool(raw["is_open_access"]),
                relevance_score=score,
                prisma_decision=decision,
                prisma_rationale=rationale,
                citation_key=ckey,
            )
            deduped_list.append(cand)
            if doi:
                by_doi[doi] = cand
            if norm_title:
                by_title[norm_title] = cand

        sorted_cands = sorted(deduped_list, key=lambda c: c.relevance_score, reverse=True)
        return AutopilotHarvestResponse(
            topic=req.topic,
            total_found=len(raw_candidates),
            deduplicated_count=len(sorted_cands),
            candidates=sorted_cands,
            warnings=warnings,
        )

    def import_harvested(
        self,
        req: AutopilotImportRequest,
        *,
        user_id: str,
        ingestion_manager: WebIngestionManager,
        llm_extractor: LLMExtractor,
        embedder: EmbeddingProvider,
        ai_mode: str,
        settings: WebSettings,
        locale: Locale,
    ) -> AutopilotImportResponse:
        project_id = req.project_id
        project_name: str | None = None
        if not project_id and req.new_project_name and req.new_project_name.strip():
            proj = self.repo.create_project(
                name=req.new_project_name.strip(),
                description="Created by Academic Research Autopilot",
            )
            project_id = proj.id
            project_name = proj.name
        elif project_id:
            try:
                proj = self.repo.get_project(project_id)
                project_name = proj.name
            except Exception:
                project_name = None

        refs_saved = 0
        existing_keys = {r.citation_key for r in self.repo.list_external_references()}
        for idx, cand in enumerate(req.candidates, start=1):
            ckey = cand.citation_key.strip() or _make_citation_key(cand.authors, cand.year, cand.title, idx)
            base = ckey
            suffix = 2
            while ckey in existing_keys:
                # Allow reusing same key only if DOI matches
                ckey = f"{base}{suffix}"
                suffix += 1
            existing_keys.add(ckey)
            self.repo.upsert_external_reference(
                citation_key=ckey,
                entry_type="article",
                title=cand.title,
                authors=cand.authors,
                year=cand.year,
                journal=cand.venue,
                doi=cand.doi,
                url=cand.url or cand.oa_pdf_url,
                source_format="manual",
                raw_entry=None,
                matched_paper_id=None,
            )
            refs_saved += 1

        pdf_job_ids: list[str] = []
        skipped_pdfs: list[str] = []
        if req.download_oa_pdfs and req.max_pdf_downloads > 0:
            paper_count, storage_used = self.repo.get_usage_stats()
            client, should_close = self._client()
            try:
                for cand in req.candidates:
                    if len(pdf_job_ids) >= req.max_pdf_downloads:
                        break
                    if not cand.oa_pdf_url:
                        continue
                    if not is_safe_academic_pdf_url(cand.oa_pdf_url, resolve_dns=self._injected_client is None):
                        skipped_pdfs.append(f"{cand.title}: blocked_non_allowlisted_url")
                        continue
                    if paper_count + len(pdf_job_ids) >= settings.max_papers_per_user:
                        skipped_pdfs.append(f"{cand.title}: paper_quota_reached")
                        break
                    try:
                        buf = bytearray()
                        too_large = False
                        with client.stream("GET", cand.oa_pdf_url) as resp:
                            if resp.status_code != 200:
                                skipped_pdfs.append(f"{cand.title}: HTTP {resp.status_code}")
                                continue
                            cl_header = resp.headers.get("content-length")
                            if cl_header and cl_header.isdigit() and int(cl_header) > settings.max_pdf_upload_bytes:
                                skipped_pdfs.append(f"{cand.title}: exceeds_upload_limit")
                                continue
                            for chunk in resp.iter_bytes(chunk_size=65536):
                                buf.extend(chunk)
                                if len(buf) > settings.max_pdf_upload_bytes:
                                    too_large = True
                                    break
                        if too_large:
                            skipped_pdfs.append(f"{cand.title}: exceeds_upload_limit")
                            continue
                        content = bytes(buf)
                        if storage_used + len(content) > settings.max_user_storage_bytes:
                            skipped_pdfs.append(f"{cand.title}: storage_quota_reached")
                            break
                        if not content.startswith(b"%PDF-"):
                            skipped_pdfs.append(f"{cand.title}: not_a_valid_pdf")
                            continue
                        safe_fname = re.sub(r"[^a-zA-Z0-9._-]+", "_", cand.title[:50]).strip("_") or "paper"
                        job = ingestion_manager.enqueue_bytes(
                            user_id=user_id,
                            filename=f"{safe_fname}.pdf",
                            pdf_bytes=content,
                            llm_extractor=llm_extractor,
                            embedder=embedder,
                            ai_mode=ai_mode,
                            project_id=project_id,
                            locale=locale,
                        )
                        pdf_job_ids.append(job.id)
                        storage_used += len(content)
                    except Exception as exc:
                        skipped_pdfs.append(f"{cand.title}: {exc}")
            finally:
                if should_close:
                    client.close()

        return AutopilotImportResponse(
            project_id=project_id,
            project_name=project_name,
            references_saved=refs_saved,
            pdfs_enqueued=len(pdf_job_ids),
            pdf_job_ids=pdf_job_ids,
            skipped_pdfs=skipped_pdfs,
        )

    # --- Phase 2: Synthesis, Gaps & Hypotheses ---

    def synthesize_project(
        self,
        req: AutopilotSynthesizeRequest,
        *,
        graph_service: GraphService,
        locale: Locale = "en",
    ) -> AutopilotSynthesisResponse:
        active_locale = resolve_locale(explicit=req.locale, default=locale)
        papers, _ = self.repo.list_papers(project_id=req.project_id, limit=50)
        refs = self.repo.list_external_references()
        graph = graph_service.build_graph(project_id=req.project_id, locale=active_locale)

        claim_count = 0
        scales: list[SynthesisScaleItem] = []
        for p in papers[:20]:
            try:
                detail = self.repo.get_paper_detail(p.id)
                claim_count += len(detail.claims)
                for s in detail.scales:
                    scales.append(
                        SynthesisScaleItem(
                            name=s.name,
                            variable_label=None,
                            cronbach_alpha=s.cronbach_alpha,
                            item_count=s.item_count,
                            paper_title=p.title,
                            citation_key=p.citation_key,
                        )
                    )
            except Exception:
                continue

        top_gaps = graph.gaps[:6]
        top_contradictions = graph.contradictions[:5]

        hypotheses: list[SynthesisHypothesisItem] = []
        for idx, g in enumerate(top_gaps[:4], start=1):
            hypotheses.append(
                SynthesisHypothesisItem(
                    id=f"H{idx}",
                    statement=(
                        f"{g.source_label} ve {g.target_label} arasında anlamlı bir ilişki bulunmaktadır."
                        if active_locale == "tr"
                        else f"{g.source_label} is significantly associated with {g.target_label}."
                    ),
                    rationale=g.rationale,
                    independent_variable=g.source_label,
                    dependent_variable=g.target_label,
                    recommended_method="SEM / Hierarchical Regression",
                )
            )
        if not hypotheses:
            topic_label = (req.topic or "").strip() or (
                "araştırma konusu" if active_locale == "tr" else "the target construct"
            )
            hypotheses.append(
                SynthesisHypothesisItem(
                    id="H1",
                    statement=(
                        f"{topic_label} kapsamındaki temel bağımsız değişken, sonuç değişkeni üzerinde pozitif etkiye sahiptir."
                        if active_locale == "tr"
                        else f"The focal predictor within {topic_label} positively predicts the primary outcome."
                    ),
                    rationale=(
                        "Graf boşluk analizi için en az 2 tam işlenmiş PDF önerilir."
                        if active_locale == "tr"
                        else "Ingest at least 2 full-text PDFs to generate graph-grounded gap hypotheses."
                    ),
                    recommended_method="Cross-sectional / Longitudinal Survey",
                )
            )

        mode_used = "deterministic"
        if active_locale == "tr":
            summary = (
                f"Çalışma alanında {len(papers)} tam metin makale, {len(refs)} kaynak kaydı, "
                f"{claim_count} sayfa-bağlantılı iddia, {len(scales)} ölçek, {len(graph.gaps)} araştırma boşluğu "
                f"ve {len(graph.contradictions)} çelişki kümesi tespit edildi."
            )
        else:
            summary = (
                f"Corpus contains {len(papers)} full-text paper(s), {len(refs)} reference(s), "
                f"{claim_count} grounded claim(s), {len(scales)} scale(s), {len(graph.gaps)} research gap(s), "
                f"and {len(graph.contradictions)} contradiction cluster(s)."
            )

        if req.use_llm and self.chat_client is not None and (papers or refs):
            try:
                sys_p = (
                    "You are a senior academic research methodologist. Return ONLY JSON with keys: "
                    '{"executive_summary": str, "hypotheses": [{"statement": str, "rationale": str, "recommended_method": str}]}. '
                    "Never invent citations or statistics."
                )
                user_p = (
                    f"Language: {active_locale}\nTopic: {req.topic or 'general'}\n"
                    f"Papers: {[p.title for p in papers[:12]]}\n"
                    f"Gaps: {[f'{g.source_label} <-> {g.target_label}' for g in top_gaps]}\n"
                    f"Scales: {[f'{s.name} (alpha={s.cronbach_alpha})' for s in scales[:10]]}"
                )
                raw = self.chat_client.complete(sys_p, user_p, json_mode=True, temperature=0.2)
                parsed = extract_json_object(raw)
                if parsed:
                    if isinstance(parsed.get("executive_summary"), str) and parsed["executive_summary"].strip():
                        summary = parsed["executive_summary"].strip()
                    llm_hyps = parsed.get("hypotheses")
                    if isinstance(llm_hyps, list) and llm_hyps:
                        built: list[SynthesisHypothesisItem] = []
                        for idx, h in enumerate(llm_hyps[:5], start=1):
                            if isinstance(h, dict) and str(h.get("statement") or "").strip():
                                built.append(
                                    SynthesisHypothesisItem(
                                        id=f"H{idx}",
                                        statement=str(h["statement"]).strip(),
                                        rationale=str(h.get("rationale") or "").strip(),
                                        recommended_method=str(h.get("recommended_method") or "").strip() or None,
                                    )
                                )
                        if built:
                            hypotheses = built
                            mode_used = "llm"
            except Exception:
                pass

        return AutopilotSynthesisResponse(
            project_id=req.project_id,
            paper_count=len(papers),
            reference_count=len(refs),
            claim_count=claim_count,
            scale_count=len(scales),
            gap_count=len(graph.gaps),
            contradiction_count=len(graph.contradictions),
            executive_summary=summary,
            top_gaps=top_gaps,
            top_contradictions=top_contradictions,
            hypotheses=hypotheses,
            recommended_scales=scales[:10],
            mode_used=mode_used,  # type: ignore[arg-type]
        )

    # --- Phase 3: Grounded IMRaD Manuscript Copilot ---

    def _collect_citation_catalog(self, project_id: str | None) -> tuple[dict[str, dict[str, Any]], list[dict[str, Any]]]:
        papers, _ = self.repo.list_papers(project_id=project_id, limit=40)
        refs = self.repo.list_external_references()
        catalog: dict[str, dict[str, Any]] = {}
        scales_list: list[dict[str, Any]] = []

        for p in papers:
            if p.citation_key:
                catalog[p.citation_key] = {
                    "title": p.title,
                    "authors": p.authors,
                    "year": p.year,
                    "journal": p.journal,
                    "doi": p.doi,
                }
            try:
                detail = self.repo.get_paper_detail(p.id)
                for s in detail.scales:
                    scales_list.append(
                        {"name": s.name, "alpha": s.cronbach_alpha, "items": s.item_count, "key": p.citation_key}
                    )
            except Exception:
                continue

        for r in refs:
            if r.citation_key and r.citation_key not in catalog:
                catalog[r.citation_key] = {
                    "title": r.title,
                    "authors": r.authors,
                    "year": r.year,
                    "journal": r.journal,
                    "doi": r.doi,
                }
        return catalog, scales_list

    def _validate_and_strip_citations(
        self, markdown: str, valid_keys: set[str]
    ) -> tuple[str, list[str], list[str]]:
        verified: list[str] = []
        stripped: list[str] = []

        def _repl(match: re.Match[str]) -> str:
            key = match.group(1)
            if key in valid_keys:
                if key not in verified:
                    verified.append(key)
                return match.group(0)
            if key not in stripped:
                stripped.append(key)
            return f"[CITATION_REMOVED:{key}]"

        cleaned = CITE_KEY_RE.sub(_repl, markdown)
        return cleaned, verified, stripped

    def generate_imrad_draft(
        self,
        req: AutopilotDraftRequest,
        *,
        graph_service: GraphService,
        locale: Locale = "en",
    ) -> AutopilotDraftResponse:
        active_locale = resolve_locale(explicit=req.locale, default=locale)
        catalog, scales_list = self._collect_citation_catalog(req.project_id)
        valid_keys = set(catalog.keys())
        graph = graph_service.build_graph(project_id=req.project_id, locale=active_locale)

        empirical_block = (
            req.empirical_findings_notes.strip()
            if req.empirical_findings_notes.strip()
            else "[AUTHOR: INSERT YOUR EMPIRICAL DATA / STATISTICAL OUTPUT HERE — Never fabricate results.]"
        )
        design_block = (
            req.study_design.strip()
            if req.study_design.strip()
            else (
                "Kesitsel/boylamsal araştırma deseni belirtiniz."
                if active_locale == "tr"
                else "[AUTHOR: Specify sampling frame, ethics approval ID, procedure, and statistical software.]"
            )
        )

        ref_lines = []
        for k in sorted(catalog.keys()):
            c = catalog[k]
            auth = ", ".join(c["authors"][:3]) if c["authors"] else "Unknown"
            yr = c["year"] or "n.d."
            jr = f" *{c['journal']}*." if c.get("journal") else ""
            doi_str = f" https://doi.org/{c['doi']}" if c.get("doi") else ""
            ref_lines.append(f"- [@{k}] {auth} ({yr}). {c['title']}.{jr}{doi_str}")

        inline_cites = " ".join(f"[@{k}]" for k in list(catalog.keys())[:5])
        scales_md = (
            "; ".join(
                f"{s['name']}"
                + (f" (α = {s['alpha']})" if s["alpha"] is not None else "")
                + (f" [@{s['key']}]" if s["key"] else "")
                for s in scales_list[:6]
            )
            if scales_list
            else "[AUTHOR: List validated measurement instruments and reliability coefficients.]"
        )
        gaps_md = (
            "\n".join(f"- {g.source_label} ↔ {g.target_label}: {g.rationale}" for g in graph.gaps[:3])
            if graph.gaps
            else "- [AUTHOR: Summarize the core theoretical gap motivating this study.]"
        )

        if active_locale == "tr":
            markdown = f"""# {req.title.strip()}

## Abstract (Özet)
Bu çalışma **{req.research_question.strip() or req.title.strip()}** sorusunu incelemektedir. Mevcut literatür sentezinden ({len(catalog)} doğrulanmış kaynak) elde edilen çerçeve doğrultusunda araştırma boşlukları ele alınmaktadır {inline_cites}. Bulgular ve temel sonuçlar: [AUTHOR: INSERT YOUR EMPIRICAL SUMMARY HERE].

## 1. Giriş (Introduction)
{req.research_question.strip() or req.title.strip()} konusu son yıllarda artan ilgi görmektedir {inline_cites}. Literatürdeki mevcut boşluklar aşağıdaki gibidir:
{gaps_md}

## 2. Literatür Özeti (Literature Review)
Seçilen kaynak havuzundaki çalışmalar bu değişkenler arasındaki ilişkiyi farklı örneklemlerde değerlendirmiştir {inline_cites}.

## 3. Yöntem (Methods)
**Araştırma Tasarımı:** {design_block}

**Ölçüm Araçları / Ölçekler:** {scales_md}

## 4. Bulgular (Results)
{empirical_block}

## 5. Tartışma (Discussion)
Elde edilen bulgular literatürdeki önceki çalışmalarla karşılaştırılmalıdır {inline_cites}. [AUTHOR: Discuss theoretical and practical implications based strictly on your verified results.]

## 6. Sınırlılıklar ve Etik Beyan (Limitations & Ethics)
- Örneklem, ölçüm ve genellenebilirlik sınırlılıklarını belirtiniz.
- Etik kurul onayı, çıkar çatışması beyanı ve veri paylaşım (OSF/Zenodo) bağlantısını ekleyiniz.

## References (Kaynakça)
{chr(10).join(ref_lines) if ref_lines else "- [AUTHOR: Add verified references via Autopilot Harvest or Library.]"}
"""
        else:
            markdown = f"""# {req.title.strip()}

## Abstract
This manuscript investigates **{req.research_question.strip() or req.title.strip()}**. Drawing on a grounded synthesis of {len(catalog)} verified source(s) {inline_cites}, we address key theoretical and empirical gaps. Key findings and implications: [AUTHOR: INSERT YOUR EMPIRICAL SUMMARY HERE].

## 1. Introduction
Understanding {req.research_question.strip() or req.title.strip()} remains central to contemporary scholarship {inline_cites}. Our literature map highlights the following underexplored gaps:
{gaps_md}

## 2. Literature Review
Prior empirical studies provide foundational evidence linking core constructs in this domain {inline_cites}.

## 3. Methods
**Study Design & Procedure:** {design_block}

**Measurement Instruments:** {scales_md}

## 4. Results
{empirical_block}

## 5. Discussion
Interpret verified findings in light of prior work {inline_cites}. [AUTHOR: Discuss theoretical contributions, practical implications, and any divergence from prior studies.]

## 6. Limitations & Ethics
- Document sampling, measurement, and causal inference limitations.
- Include IRB/ethics approval ID, conflict-of-interest statement, and open-data archive link (Zenodo/OSF).

## References
{chr(10).join(ref_lines) if ref_lines else "- [AUTHOR: Add verified references via Autopilot Harvest or Library.]"}
"""

        mode_used = "deterministic"
        if req.use_llm and self.chat_client is not None:
            try:
                allowed_list = ", ".join(sorted(catalog.keys())[:30]) or "(none)"
                sys_p = (
                    "You are an academic co-author writing a strictly grounded IMRaD Markdown manuscript. "
                    "RULES: (1) Cite ONLY keys from ALLOWED_CITATION_KEYS using [@key] syntax — never invent keys. "
                    "(2) Never fabricate sample sizes, p-values, effect sizes, or empirical findings; insert "
                    "[AUTHOR: INSERT YOUR EMPIRICAL DATA HERE] where missing. "
                    "(3) Include sections: Abstract, 1. Introduction, 2. Literature Review, 3. Methods, 4. Results, "
                    "5. Discussion, 6. Limitations & Ethics, References."
                )
                user_p = (
                    f"Language: {active_locale}\nTitle: {req.title}\n"
                    f"Research Question: {req.research_question}\n"
                    f"Study Design: {design_block}\n"
                    f"Empirical Notes: {empirical_block}\n"
                    f"ALLOWED_CITATION_KEYS: {allowed_list}\n"
                    f"Scales: {scales_md}\nGaps:\n{gaps_md}"
                )
                llm_md = self.chat_client.complete(sys_p, user_p, json_mode=False, temperature=0.25)
                if llm_md and len(llm_md.strip()) > 200:
                    markdown = llm_md.strip()
                    mode_used = "llm"
            except Exception:
                pass

        cleaned_md, verified, stripped = self._validate_and_strip_citations(markdown, valid_keys)
        word_count = len(re.findall(r"\b\w+\b", cleaned_md))

        draft_id: str | None = None
        if req.save_as_draft:
            draft = self.repo.create_draft(
                title=req.title.strip(),
                content_markdown=cleaned_md,
                project_id=req.project_id,
            )
            draft_id = draft.id

        return AutopilotDraftResponse(
            draft_id=draft_id,
            title=req.title.strip(),
            content_markdown=cleaned_md,
            word_count=word_count,
            verified_citations=verified,
            stripped_hallucinated_citations=stripped,
            mode_used=mode_used,  # type: ignore[arg-type]
        )

    # --- Phase 4: Journal Matcher & Simulated Reviewer #2 ---

    def match_journals(self, req: JournalMatchRequest) -> JournalMatchResponse:
        query = " ".join(p for p in (req.topic.strip(), req.abstract.strip()[:240]) if p).strip()
        if not query:
            raise BadRequestError(
                error_code="JOURNAL_QUERY_REQUIRED",
                message="Provide a topic or abstract to match journals.",
            )

        journals: dict[str, JournalRecommendation] = {}
        warnings: list[str] = []
        client, should_close = self._client()
        try:
            # 1) Direct OpenAlex sources search
            filters = ["type:journal"]
            if req.prefer_open_access:
                filters.append("is_oa:true")
            try:
                r = client.get(
                    "https://api.openalex.org/sources",
                    params={
                        "search": req.topic.strip() or query[:80],
                        "filter": ",".join(filters),
                        "per-page": req.limit,
                    },
                )
                if r.status_code == 200:
                    for idx, src in enumerate(r.json().get("results") or []):
                        sid = str(src.get("id") or "").split("/")[-1]
                        if not sid:
                            continue
                        is_oa = bool(src.get("is_oa"))
                        apc = src.get("apc_usd")
                        if req.max_apc_usd is not None and isinstance(apc, int) and apc > req.max_apc_usd:
                            continue
                        is_diamond = bool(is_oa and apc == 0)
                        stats = src.get("summary_stats") or {}
                        citedness = stats.get("2yr_mean_citedness")
                        score = max(50, 95 - idx * 5 + (5 if is_diamond else 0))
                        journals[sid] = JournalRecommendation(
                            source_id=sid,
                            name=str(src.get("display_name") or "Unknown Journal"),
                            issn=src.get("issn_l"),
                            publisher=src.get("host_organization_name"),
                            is_open_access=is_oa,
                            is_diamond_oa=is_diamond,
                            apc_usd=apc if isinstance(apc, int) else None,
                            two_yr_mean_citedness=float(citedness) if isinstance(citedness, (int, float)) else None,
                            works_count=int(src.get("works_count") or 0),
                            homepage_url=src.get("homepage_url"),
                            match_score=min(100, score),
                            rationale=(
                                "Diamond Open Access ($0 APC) — strong scope match in OpenAlex."
                                if is_diamond
                                else "Strong scope match in OpenAlex journal index."
                            ),
                        )
                else:
                    warnings.append(f"OpenAlex sources returned HTTP {r.status_code}")
            except Exception as exc:
                warnings.append(f"OpenAlex sources warning: {exc}")

            # 2) Enrich from top works' venues if needed
            if len(journals) < req.limit:
                try:
                    wr = client.get(
                        "https://api.openalex.org/works",
                        params={"search": query[:120], "per-page": 15},
                    )
                    if wr.status_code == 200:
                        counts: dict[str, tuple[int, dict[str, Any]]] = {}
                        for w in wr.json().get("results") or []:
                            src = ((w.get("primary_location") or {}).get("source")) or {}
                            if src.get("type") != "journal":
                                continue
                            sid = str(src.get("id") or "").split("/")[-1]
                            if not sid or sid in journals:
                                continue
                            c, meta = counts.get(sid, (0, src))
                            counts[sid] = (c + 1, meta)
                        for sid, (cnt, src) in sorted(counts.items(), key=lambda kv: kv[1][0], reverse=True):
                            if len(journals) >= req.limit:
                                break
                            is_oa = bool(src.get("is_oa"))
                            if req.prefer_open_access and not is_oa:
                                continue
                            journals[sid] = JournalRecommendation(
                                source_id=sid,
                                name=str(src.get("display_name") or "Journal"),
                                issn=src.get("issn_l"),
                                publisher=src.get("host_organization_name"),
                                is_open_access=is_oa,
                                is_diamond_oa=False,
                                apc_usd=None,
                                two_yr_mean_citedness=None,
                                works_count=cnt,
                                homepage_url=None,
                                match_score=min(92, 65 + cnt * 6),
                                rationale=f"Published {cnt} closely related recent work(s) on this topic.",
                            )
                except Exception as exc:
                    warnings.append(f"OpenAlex venue scan warning: {exc}")
        finally:
            if should_close:
                client.close()

        ranked = sorted(journals.values(), key=lambda j: j.match_score, reverse=True)[: req.limit]
        return JournalMatchResponse(query=query[:140], journals=ranked, warnings=warnings)

    def pre_submission_review(
        self,
        req: PreReviewRequest,
        *,
        locale: Locale = "en",
    ) -> PreReviewResponse:
        active_locale = resolve_locale(explicit=req.locale, default=locale)
        title = req.title.strip()
        markdown = req.content_markdown
        if req.draft_id:
            draft = self.repo.get_draft(req.draft_id)
            if draft:
                title = title or draft.title
                markdown = markdown or draft.content_markdown

        if not markdown.strip():
            raise BadRequestError(
                error_code="DRAFT_CONTENT_REQUIRED",
                message="Select a workspace draft or paste manuscript text to review.",
            )

        word_count = len(re.findall(r"\b\w+\b", markdown))
        lower_md = markdown.lower()

        section_checks = {
            "Abstract": ("abstract", "özet"),
            "Introduction": ("introduction", "giriş"),
            "Methods": ("method", "yöntem"),
            "Results": ("result", "bulgu"),
            "Discussion": ("discussion", "tartışma"),
            "Limitations & Ethics": ("limitation", "ethic", "sınırlılık", "etik"),
            "References": ("reference", "kaynak"),
        }
        present: list[str] = []
        missing: list[str] = []
        for sec, keywords in section_checks.items():
            if any(re.search(rf"(^|\n)#+\s*.*{kw}", lower_md) for kw in keywords):
                present.append(sec)
            else:
                missing.append(sec)

        catalog, _ = self._collect_citation_catalog(None)
        valid_keys = set(catalog.keys())
        _, valid_citations, unknown_citations = self._validate_and_strip_citations(markdown, valid_keys)

        major_issues: list[PreReviewIssue] = []
        minor_issues: list[PreReviewIssue] = []
        strengths: list[str] = []

        if "[author:" in lower_md:
            major_issues.append(
                PreReviewIssue(
                    category="Unfilled Placeholder",
                    severity="major",
                    message="Draft still contains [AUTHOR: ...] placeholders requiring verified empirical data.",
                    recommendation="Replace every placeholder with real data, statistics, or ethics IDs before submission.",
                )
            )
        if missing:
            major_issues.append(
                PreReviewIssue(
                    category="Structure",
                    severity="major",
                    message=f"Missing IMRaD section(s): {', '.join(missing)}.",
                    recommendation="Add the missing standard scholarly sections before peer review.",
                )
            )
        if unknown_citations:
            major_issues.append(
                PreReviewIssue(
                    category="Citations",
                    severity="major",
                    message=f"Unverified citation key(s) detected: {', '.join(unknown_citations)}.",
                    recommendation="Import these papers or remove unverified keys so no broken citations remain.",
                )
            )
        if word_count < 1500:
            minor_issues.append(
                PreReviewIssue(
                    category="Depth",
                    severity="minor",
                    message=f"Manuscript length ({word_count} words) is shorter than a typical journal article (3,000–7,000 words).",
                    recommendation="Expand theoretical framing, method rationale, and discussion of limitations.",
                )
            )
        if not any(kw in lower_md for kw in ("conflict of interest", "çıkar çatışması", "irb", "ethics approval", "etik kurul")):
            minor_issues.append(
                PreReviewIssue(
                    category="Compliance",
                    severity="minor",
                    message="No explicit IRB/ethics approval ID or conflict-of-interest statement found.",
                    recommendation="Add ethics committee approval, funding, and COI disclosures.",
                )
            )

        if valid_citations:
            strengths.append(f"{len(valid_citations)} verified library citation(s) properly linked.")
        if len(present) >= 5:
            strengths.append(f"Clear IMRaD structure ({len(present)}/7 core sections detected).")
        if word_count >= 2500:
            strengths.append(f"Substantial manuscript depth ({word_count} words).")

        score = 100 - (len(major_issues) * 20) - (len(minor_issues) * 8)
        readiness_score = max(10, min(100, score))

        ethics_checklist = [
            "Confirm all data, tables, and p-values come strictly from verified primary research.",
            "Disclose AI drafting/editing assistance per journal & COPE policy.",
            "Verify co-author consent, authorship order, and ORCID identifiers.",
            "Archive anonymized dataset / analysis code on OSF or Zenodo for reproducibility.",
        ]

        journal_label = req.target_journal.strip() or "the Editor-in-Chief"
        authors_line = ", ".join(req.authors) if req.authors else "[Author Name(s)]"
        cover_letter = (
            f"Dear Editor-in-Chief of {journal_label},\n\n"
            f"We are pleased to submit our manuscript entitled \"{title or 'Untitled Manuscript'}\" "
            f"for consideration as an original research article.\n\n"
            f"This work adheres to standard IMRaD reporting and includes {len(valid_citations)} verified reference(s). "
            f"All authors have approved the manuscript, confirm it is original and not under review elsewhere, "
            f"and will disclose any AI-assisted editing tools in accordance with COPE guidelines.\n\n"
            f"Thank you for your time and consideration.\n\n"
            f"Sincerely,\n{authors_line}"
        )

        highlights = [
            f"Investigates {title or 'the core research question'} with structured IMRaD reporting.",
            f"Synthesizes {len(valid_citations)} verified peer-reviewed / archived source(s).",
            "Flags limitations, ethics disclosures, and open-science archiving steps.",
        ]

        mode_used = "deterministic"
        if req.use_llm and self.chat_client is not None:
            try:
                sys_p = (
                    "You are Reviewer #2, a rigorous but constructive academic peer reviewer. "
                    "Return ONLY JSON with keys: {\"strengths\": [str], \"major_issues\": [{\"category\": str, \"message\": str, \"recommendation\": str}], "
                    "\"minor_issues\": [{\"category\": str, \"message\": str, \"recommendation\": str}], \"cover_letter\": str, \"highlights\": [str]}."
                )
                user_p = (
                    f"Language: {active_locale}\nTarget Journal: {journal_label}\n"
                    f"Title: {title}\nWord Count: {word_count}\nMissing Sections: {missing}\n"
                    f"Excerpt:\n{markdown[:3500]}"
                )
                raw = self.chat_client.complete(sys_p, user_p, json_mode=True, temperature=0.2)
                parsed = extract_json_object(raw)
                if parsed:
                    if isinstance(parsed.get("strengths"), list) and parsed["strengths"]:
                        strengths = [str(s) for s in parsed["strengths"][:5]]
                    if isinstance(parsed.get("cover_letter"), str) and parsed["cover_letter"].strip():
                        cover_letter = parsed["cover_letter"].strip()
                    if isinstance(parsed.get("highlights"), list) and parsed["highlights"]:
                        highlights = [str(h) for h in parsed["highlights"][:5]]
                    mode_used = "llm"
            except Exception:
                pass

        return PreReviewResponse(
            readiness_score=readiness_score,
            word_count=word_count,
            sections_present=present,
            sections_missing=missing,
            valid_citations=valid_citations,
            unknown_citations=unknown_citations,
            strengths=strengths,
            major_issues=major_issues,
            minor_issues=minor_issues,
            ethics_checklist=ethics_checklist,
            cover_letter=cover_letter,
            highlights=highlights,
            mode_used=mode_used,  # type: ignore[arg-type]
        )
