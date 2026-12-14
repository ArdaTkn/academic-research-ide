from __future__ import annotations

import re
from pathlib import Path
from typing import TYPE_CHECKING
from urllib.parse import unquote, urlparse

from app.core.i18n import Locale
from app.db.sqlite import ResearchRepository
from app.models.schemas import (
    BibliographyEntry,
    BibliographyResponse,
    CitationImportItem,
    CitationImportResult,
    CitationSuggestion,
    ExternalReference,
    Paper,
)
from app.pipeline.pdf_extractor import compute_sha256

if TYPE_CHECKING:
    from app.pipeline.worker import IngestionManager
from app.pipeline.citation_utils import (
    author_surname,
    base_citation_key,
    canonical_style_label,
    disambiguate_citation_key,
    extract_citation_keys,
    fold_ascii,
    format_reference,
    inline_label,
    normalize_citation_style,
)

_BIBTEX_ENTRY_TYPES = {
    "article": "article",
    "book": "book",
    "inbook": "chapter",
    "incollection": "chapter",
    "inproceedings": "proceedings",
    "conference": "proceedings",
    "phdthesis": "thesis",
    "mastersthesis": "thesis",
    "techreport": "report",
    "misc": "webpage",
    "online": "webpage",
}

_RIS_ENTRY_TYPES = {
    "JOUR": "article",
    "JFULL": "article",
    "BOOK": "book",
    "CHAP": "chapter",
    "CONF": "proceedings",
    "CPAPER": "proceedings",
    "THES": "thesis",
    "RPRT": "report",
    "ELEC": "webpage",
    "WEB": "webpage",
}

_ENTRY_TYPE_TO_BIBTEX = {
    "article": "article",
    "book": "book",
    "chapter": "incollection",
    "proceedings": "inproceedings",
    "thesis": "phdthesis",
    "report": "techreport",
    "webpage": "misc",
}

_ENTRY_TYPE_TO_RIS = {
    "article": "JOUR",
    "book": "BOOK",
    "chapter": "CHAP",
    "proceedings": "CONF",
    "thesis": "THES",
    "report": "RPRT",
    "webpage": "ELEC",
}


class ParsedReference:
    """Internal normalized form of one imported BibTeX/RIS entry."""

    def __init__(
        self,
        *,
        key: str,
        entry_type: str,
        title: str,
        authors: list[str],
        year: int | None,
        journal: str | None,
        doi: str | None,
        url: str | None,
        raw_entry: str,
        file_paths: list[str] | None = None,
    ) -> None:
        self.key = key
        self.entry_type = entry_type
        self.title = title
        self.authors = authors
        self.year = year
        self.journal = journal
        self.doi = doi
        self.url = url
        self.raw_entry = raw_entry
        self.file_paths = list(file_paths or [])


def extract_linked_pdf_paths(raw_file_field: str) -> list[str]:
    """Parse Zotero/Better BibTeX `file` or RIS `L1` values into local PDF paths."""
    if not raw_file_field or not raw_file_field.strip():
        return []
    found: list[str] = []
    # Split multi-attachment fields on unescaped semicolons
    chunks = re.split(r"(?<!\\);", raw_file_field)
    for chunk in chunks:
        item = chunk.strip()
        if not item:
            continue
        if item.lower().startswith("file://"):
            parsed_url = urlparse(item)
            decoded = unquote(parsed_url.path)
            if decoded.lower().endswith(".pdf"):
                found.append(decoded)
            continue

        # Split Zotero `Description:Path:Mime` segments on unescaped colons
        parts = [
            p.replace(r"\:", ":").replace(r"\;", ";").replace(r"\\", "\\").strip()
            for p in re.split(r"(?<!\\):", item)
        ]
        # Re-merge unescaped Windows drive letter if split (`C` + `\Users\...\doc.pdf`)
        merged_parts: list[str] = []
        idx = 0
        while idx < len(parts):
            cur = parts[idx]
            if (
                len(cur) == 1
                and cur.isalpha()
                and idx + 1 < len(parts)
                and (parts[idx + 1].startswith("\\") or parts[idx + 1].startswith("/"))
            ):
                merged_parts.append(f"{cur}:{parts[idx + 1]}")
                idx += 2
            else:
                merged_parts.append(cur)
                idx += 1

        for seg in merged_parts:
            cleaned = seg.strip().strip('"').strip("'")
            if cleaned.lower().endswith(".pdf"):
                found.append(cleaned)
                break
    return list(dict.fromkeys(found))


def detect_reference_format(content: str) -> str | None:
    """Detect 'bibtex' or 'ris' from raw file content."""
    head = content.lstrip()[:4096]
    if re.search(r"@\w+\s*\{", head):
        return "bibtex"
    if re.search(r"(?m)^TY\s+-", head):
        return "ris"
    return None


def _bibtex_split_fields(body: str) -> dict[str, str]:
    fields: dict[str, str] = {}
    pos = 0
    pattern = re.compile(r"(\w+)\s*=\s*")
    while pos < len(body):
        match = pattern.search(body, pos)
        if not match:
            break
        name = match.group(1).lower()
        idx = match.end()
        if idx >= len(body):
            break
        if body[idx] == "{":
            depth = 0
            end = idx
            while end < len(body):
                if body[end] == "{":
                    depth += 1
                elif body[idx] and body[end] == "}":
                    depth -= 1
                    if depth == 0:
                        break
                end += 1
            value = body[idx + 1 : end]
            pos = end + 1
        elif body[idx] == '"':
            end = body.find('"', idx + 1)
            if end == -1:
                break
            value = body[idx + 1 : end]
            pos = end + 1
        else:
            end = idx
            while end < len(body) and body[end] not in ",\n":
                end += 1
            value = body[idx:end].strip()
            pos = end
        fields[name] = value
    return fields


def _clean_bibtex_value(value: str) -> str:
    cleaned = value.replace("{", "").replace("}", "")
    return re.sub(r"\s+", " ", cleaned).strip()


def parse_bibtex(content: str) -> list[ParsedReference]:
    """Parse BibTeX entries into normalized ParsedReference objects."""
    entries: list[ParsedReference] = []
    for match in re.finditer(r"@(\w+)\s*\{\s*([^,\s]+)\s*,", content):
        entry_type_raw = match.group(1).lower()
        if entry_type_raw in ("comment", "preamble", "string"):
            continue
        key = match.group(2).strip()
        start = match.end()
        depth = 1
        end = start
        while end < len(content) and depth > 0:
            if content[end] == "{":
                depth += 1
            elif content[end] == "}":
                depth -= 1
            end += 1
        body = content[start : end - 1]
        fields = _bibtex_split_fields(body)
        title = _clean_bibtex_value(fields.get("title", ""))
        if not title:
            continue
        authors_raw = fields.get("author", "")
        authors = [
            _clean_bibtex_value(a) for a in re.split(r"\s+and\s+", authors_raw) if a.strip()
        ]
        year: int | None = None
        year_raw = fields.get("year") or fields.get("date", "")[:4]
        year_match = re.search(r"(\d{4})", year_raw or "")
        if year_match:
            year = int(year_match.group(1))
        journal = (
            _clean_bibtex_value(fields.get("journal", ""))
            or _clean_bibtex_value(fields.get("booktitle", ""))
            or _clean_bibtex_value(fields.get("publisher", ""))
            or None
        )
        linked_files = extract_linked_pdf_paths(fields.get("file", ""))
        if not linked_files:
            linked_files = extract_linked_pdf_paths(fields.get("local-url", ""))
        entries.append(
            ParsedReference(
                key=key,
                entry_type=_BIBTEX_ENTRY_TYPES.get(entry_type_raw, "article"),
                title=title,
                authors=authors,
                year=year,
                journal=journal,
                doi=_clean_bibtex_value(fields.get("doi", "")) or None,
                url=_clean_bibtex_value(fields.get("url", "")) or None,
                raw_entry=content[match.start() : end],
                file_paths=linked_files,
            )
        )
    return entries


def _parse_ris_year(value: str) -> int | None:
    match = re.search(r"(\d{4})", value)
    return int(match.group(1)) if match else None


def parse_ris(content: str) -> list[ParsedReference]:
    """Parse RIS records (TY..ER blocks) into normalized ParsedReference objects."""
    entries: list[ParsedReference] = []
    current: dict[str, list[str]] = {}

    def flush() -> None:
        nonlocal current
        if not current:
            return
        title = (current.get("TI") or current.get("T1") or [""])[0].strip()
        if title:
            ris_files: list[str] = []
            for raw_file in current.get("L1", []) + current.get("L2", []):
                ris_files.extend(extract_linked_pdf_paths(raw_file))
            entries.append(
                ParsedReference(
                    key=(current.get("ID") or [""])[0].strip(),
                    entry_type=_RIS_ENTRY_TYPES.get(
                        (current.get("TY") or ["JOUR"])[0].strip().upper(), "article"
                    ),
                    title=title,
                    authors=[a.strip() for a in current.get("AU", []) + current.get("A1", []) if a.strip()],
                    year=_parse_ris_year(
                        (current.get("PY") or current.get("Y1") or current.get("DA") or [""])[0]
                    ),
                    journal=(
                        (current.get("JO") or current.get("JF") or current.get("T2") or current.get("JA") or [""])[0].strip()
                        or None
                    ),
                    doi=(current.get("DO") or [""])[0].strip() or None,
                    url=(current.get("UR") or [""])[0].strip() or None,
                    raw_entry="",
                    file_paths=list(dict.fromkeys(ris_files)),
                )
            )
        current = {}

    for line in content.splitlines():
        match = re.match(r"^([A-Z][A-Z0-9])\s+-\s?(.*)$", line)
        if not match:
            continue
        tag, value = match.group(1), match.group(2)
        if tag == "TY":
            flush()
            current = {"TY": [value]}
        elif tag == "ER":
            flush()
        else:
            current.setdefault(tag, []).append(value)
    flush()
    return entries


def _escape_bibtex(value: str) -> str:
    return value.replace("{", "").replace("}", "").strip()


def _format_bibtex_author(author: str) -> str:
    """Convert 'Name Surname' to BibTeX 'Surname, Name' form."""
    cleaned = author.strip()
    if not cleaned or "," in cleaned:
        return cleaned
    parts = cleaned.split()
    if len(parts) == 1:
        return parts[0]
    return f"{parts[-1]}, {' '.join(parts[:-1])}"


def paper_to_bibtex(paper: Paper) -> str:
    entry_type = _ENTRY_TYPE_TO_BIBTEX["article"]
    lines = [f"@{entry_type}{{{paper.citation_key or paper.id},"]
    if paper.authors:
        authors = " and ".join(_format_bibtex_author(a) for a in paper.authors)
        lines.append(f"  author = {{{_escape_bibtex(authors)}}},")
    lines.append(f"  title = {{{_escape_bibtex(paper.title)}}},")
    if paper.year is not None:
        lines.append(f"  year = {{{paper.year}}},")
    if paper.journal:
        lines.append(f"  journal = {{{_escape_bibtex(paper.journal)}}},")
    if paper.doi:
        lines.append(f"  doi = {{{_escape_bibtex(paper.doi)}}},")
    lines.append("}")
    return "\n".join(lines)


def reference_to_bibtex(ref: ExternalReference) -> str:
    entry_type = _ENTRY_TYPE_TO_BIBTEX.get(ref.entry_type, "article")
    lines = [f"@{entry_type}{{{ref.citation_key},"]
    if ref.authors:
        authors = " and ".join(_format_bibtex_author(a) for a in ref.authors)
        lines.append(f"  author = {{{_escape_bibtex(authors)}}},")
    lines.append(f"  title = {{{_escape_bibtex(ref.title)}}},")
    if ref.year is not None:
        lines.append(f"  year = {{{ref.year}}},")
    if ref.journal:
        lines.append(f"  journal = {{{_escape_bibtex(ref.journal)}}},")
    if ref.doi:
        lines.append(f"  doi = {{{_escape_bibtex(ref.doi)}}},")
    if ref.url:
        lines.append(f"  url = {{{_escape_bibtex(ref.url)}}},")
    lines.append("}")
    return "\n".join(lines)


def paper_to_ris(paper: Paper) -> str:
    lines = ["TY  - JOUR"]
    for author in paper.authors:
        lines.append(f"AU  - {_format_bibtex_author(author)}")
    lines.append(f"TI  - {paper.title}")
    if paper.year is not None:
        lines.append(f"PY  - {paper.year}")
    if paper.journal:
        lines.append(f"JO  - {paper.journal}")
    if paper.doi:
        lines.append(f"DO  - {paper.doi}")
    if paper.citation_key:
        lines.append(f"ID  - {paper.citation_key}")
    lines.append("ER  -")
    return "\n".join(lines)


def reference_to_ris(ref: ExternalReference) -> str:
    lines = [f"TY  - {_ENTRY_TYPE_TO_RIS.get(ref.entry_type, 'JOUR')}"]
    for author in ref.authors:
        lines.append(f"AU  - {_format_bibtex_author(author)}")
    lines.append(f"TI  - {ref.title}")
    if ref.year is not None:
        lines.append(f"PY  - {ref.year}")
    if ref.journal:
        lines.append(f"JO  - {ref.journal}")
    if ref.doi:
        lines.append(f"DO  - {ref.doi}")
    if ref.url:
        lines.append(f"UR  - {ref.url}")
    lines.append(f"ID  - {ref.citation_key}")
    lines.append("ER  -")
    return "\n".join(lines)


def _reference_sort_key(authors: list[str], year: int | None, title: str) -> tuple[str, int, str]:
    surname = fold_ascii(author_surname(authors[0])) if authors else ""
    return (surname or fold_ascii(title), year or 0, fold_ascii(title))


class CitationService:
    """Faz 7: @ citation autocomplete, BibTeX/RIS import-export, bibliography generator."""

    def __init__(self, repo: ResearchRepository) -> None:
        self.repo = repo

    # --- @ Autocomplete ---

    def search_suggestions(self, query: str | None, limit: int = 10) -> list[CitationSuggestion]:
        papers = self.repo.search_papers_for_citations(query, limit)
        ext_refs = self.repo.search_external_references_for_citations(query, limit)

        suggestions: list[CitationSuggestion] = []
        seen_keys: set[str] = set()

        for p in papers:
            if not p.citation_key:
                continue
            seen_keys.add(p.citation_key)
            suggestions.append(
                CitationSuggestion(
                    paper_id=p.id,
                    external_reference_id=None,
                    source="paper",
                    citation_key=p.citation_key,
                    title=p.title,
                    authors=p.authors,
                    year=p.year,
                    journal=p.journal,
                    doi=p.doi,
                    inline_label=inline_label(p.authors, p.year),
                )
            )

        for ref in ext_refs:
            if not ref.citation_key or ref.citation_key in seen_keys:
                continue
            seen_keys.add(ref.citation_key)
            suggestions.append(
                CitationSuggestion(
                    paper_id=None,
                    external_reference_id=ref.id,
                    source="external_reference",
                    citation_key=ref.citation_key,
                    title=ref.title,
                    authors=ref.authors,
                    year=ref.year,
                    journal=ref.journal,
                    doi=ref.doi,
                    inline_label=inline_label(ref.authors, ref.year),
                )
            )

        return suggestions[:limit]

    # --- Export ---

    def export_bibtex(self, paper_ids: list[str] | None = None) -> str:
        papers = self.repo.list_all_papers()
        if paper_ids:
            wanted = set(paper_ids)
            papers = [p for p in papers if p.id in wanted]
        entries = [paper_to_bibtex(p) for p in papers]
        if not paper_ids:
            refs = self.repo.list_external_references()
            entries.extend(reference_to_bibtex(r) for r in refs if r.matched_paper_id is None)
        return "\n\n".join(entries) + ("\n" if entries else "")

    def export_ris(self, paper_ids: list[str] | None = None) -> str:
        papers = self.repo.list_all_papers()
        if paper_ids:
            wanted = set(paper_ids)
            papers = [p for p in papers if p.id in wanted]
        entries = [paper_to_ris(p) for p in papers]
        if not paper_ids:
            refs = self.repo.list_external_references()
            entries.extend(reference_to_ris(r) for r in refs if r.matched_paper_id is None)
        return "\n".join(entries) + ("\n" if entries else "")

    # --- Import ---

    def import_references(
        self,
        content: str,
        fmt: str | None = None,
        *,
        ingest_linked_pdfs: bool = False,
        project_id: str | None = None,
        ingestion_manager: IngestionManager | None = None,
        locale: Locale = "en",
    ) -> CitationImportResult:
        detected = fmt or detect_reference_format(content)
        if detected == "bibtex":
            parsed = parse_bibtex(content)
        elif detected == "ris":
            parsed = parse_ris(content)
        else:
            parsed = []

        items: list[CitationImportItem] = []
        imported = matched = skipped = 0
        taken = self.repo.taken_citation_keys()
        unique_pdf_paths: list[str] = []
        seen_raw_paths: set[str] = set()

        for entry in parsed:
            for p_str in entry.file_paths:
                if p_str not in seen_raw_paths:
                    seen_raw_paths.add(p_str)
                    unique_pdf_paths.append(p_str)
            paper = None
            if entry.doi:
                paper = self.repo.get_paper_by_doi(entry.doi)
            if paper is None:
                paper = self.repo.find_paper_by_title(entry.title)

            duplicate_ref = self.repo.find_external_reference(doi=entry.doi, title=entry.title)

            if paper is not None:
                matched += 1
                self.repo.enrich_paper_metadata(
                    paper.id, doi=entry.doi, year=entry.year, journal=entry.journal
                )
                key = disambiguate_citation_key(entry.key or base_citation_key(entry.authors, entry.year, entry.title), taken)
                taken.add(key)
                if duplicate_ref is None:
                    self.repo.upsert_external_reference(
                        citation_key=key,
                        entry_type=entry.entry_type,
                        title=entry.title,
                        authors=entry.authors,
                        year=entry.year,
                        journal=entry.journal,
                        doi=entry.doi,
                        url=entry.url,
                        source_format=detected or "manual",
                        raw_entry=entry.raw_entry or None,
                        matched_paper_id=paper.id,
                    )
                items.append(
                    CitationImportItem(
                        citation_key=key,
                        title=entry.title,
                        status="matched",
                        matched_paper_id=paper.id,
                    )
                )
            elif duplicate_ref is not None:
                skipped += 1
                items.append(
                    CitationImportItem(
                        citation_key=duplicate_ref.citation_key,
                        title=entry.title,
                        status="skipped",
                        matched_paper_id=None,
                    )
                )
            else:
                imported += 1
                key = disambiguate_citation_key(entry.key or base_citation_key(entry.authors, entry.year, entry.title), taken)
                taken.add(key)
                self.repo.upsert_external_reference(
                    citation_key=key,
                    entry_type=entry.entry_type,
                    title=entry.title,
                    authors=entry.authors,
                    year=entry.year,
                    journal=entry.journal,
                    doi=entry.doi,
                    url=entry.url,
                    source_format=detected or "manual",
                    raw_entry=entry.raw_entry or None,
                    matched_paper_id=None,
                )
                items.append(
                    CitationImportItem(
                        citation_key=key,
                        title=entry.title,
                        status="imported",
                        matched_paper_id=None,
                    )
                )

        linked_pdfs_enqueued = 0
        if ingest_linked_pdfs and ingestion_manager is not None and unique_pdf_paths:
            active_paths = self.repo.list_active_job_paths()
            for raw_pdf in unique_pdf_paths:
                pdf_path = Path(raw_pdf).expanduser()
                if not pdf_path.exists() or not pdf_path.is_file():
                    continue
                try:
                    resolved = str(pdf_path.resolve())
                except OSError:
                    resolved = str(pdf_path)
                if str(pdf_path) in active_paths or resolved in active_paths:
                    continue
                try:
                    sha = compute_sha256(pdf_path)
                except OSError:
                    continue
                if self.repo.get_paper_by_hash(sha) is not None:
                    continue
                ingestion_manager.enqueue_path(pdf_path, project_id=project_id, locale=locale)
                active_paths.add(str(pdf_path))
                active_paths.add(resolved)
                linked_pdfs_enqueued += 1

        return CitationImportResult(
            total_entries=len(parsed),
            imported=imported,
            matched=matched,
            skipped=skipped,
            linked_pdf_paths_found=len(unique_pdf_paths),
            linked_pdfs_enqueued=linked_pdfs_enqueued,
            items=items,
        )

    # --- Bibliography Generator ---

    def resolve_citation_metadata(self, keys: list[str]) -> dict[str, dict[str, object]]:
        """Resolve citation metadata + 1-based order-of-appearance index for known keys."""
        resolved: dict[str, dict[str, object]] = {}
        idx = 1
        for key in keys:
            paper = self.repo.get_paper_by_citation_key(key)
            if paper is not None:
                resolved[key] = {
                    "source": "paper",
                    "paper_id": paper.id,
                    "external_reference_id": None,
                    "authors": paper.authors,
                    "year": paper.year,
                    "title": paper.title,
                    "journal": paper.journal,
                    "doi": paper.doi,
                    "url": None,
                    "entry_type": "article",
                    "index": idx,
                }
                idx += 1
                continue
            ref = self.repo.get_external_reference_by_key(key)
            if ref is not None:
                paper_id: str | None = None
                if ref.matched_paper_id:
                    try:
                        paper_id = self.repo.get_paper(ref.matched_paper_id).id
                    except Exception:
                        paper_id = None
                resolved[key] = {
                    "source": "external_reference",
                    "paper_id": paper_id,
                    "external_reference_id": ref.id,
                    "authors": ref.authors,
                    "year": ref.year,
                    "title": ref.title,
                    "journal": ref.journal,
                    "doi": ref.doi,
                    "url": ref.url,
                    "entry_type": ref.entry_type,
                    "index": idx,
                }
                idx += 1
        return resolved

    def build_bibliography(self, draft_id: str, citation_style: str | None) -> BibliographyResponse:
        draft = self.repo.get_draft(draft_id)
        keys = extract_citation_keys(draft.content_markdown)

        raw_style = citation_style
        if not raw_style:
            active_profile = self.repo.get_active_style_profile()
            raw_style = active_profile.citation_style if active_profile else "APA 7"
        norm_style = normalize_citation_style(raw_style)
        style_label = canonical_style_label(norm_style)
        numeric_style = norm_style in ("ieee", "vancouver")

        resolved_records: list[tuple[tuple[str, int, str], int, str, dict[str, object]]] = []
        unresolved: list[str] = []
        order_idx = 1

        meta_map = self.resolve_citation_metadata(keys)
        for key in keys:
            meta = meta_map.get(key)
            if meta is None:
                unresolved.append(key)
                continue
            authors = list(meta["authors"])  # type: ignore[arg-type]
            year = meta["year"]  # type: ignore[assignment]
            title = str(meta["title"])
            resolved_records.append(
                (
                    _reference_sort_key(authors, year, title),
                    order_idx,
                    key,
                    meta,
                )
            )
            order_idx += 1

        ordered = (
            resolved_records
            if numeric_style
            else sorted(resolved_records, key=lambda item: item[0])
        )

        entries: list[BibliographyEntry] = []
        for display_idx, (_sort_k, _app_idx, key, meta) in enumerate(ordered, start=1):
            formatted = format_reference(
                norm_style,
                authors=list(meta["authors"]),  # type: ignore[arg-type]
                year=meta["year"],  # type: ignore[arg-type]
                title=str(meta["title"]),
                journal=meta["journal"],  # type: ignore[arg-type]
                doi=meta["doi"],  # type: ignore[arg-type]
                url=meta["url"],  # type: ignore[arg-type]
                entry_type=str(meta["entry_type"]),
                index=display_idx,
            )
            entries.append(
                BibliographyEntry(
                    citation_key=key,
                    formatted_reference=formatted,
                    source=str(meta["source"]),  # type: ignore[arg-type]
                    paper_id=meta["paper_id"],  # type: ignore[arg-type]
                    external_reference_id=meta["external_reference_id"],  # type: ignore[arg-type]
                )
            )

        return BibliographyResponse(
            draft_id=draft_id,
            citation_style=style_label,
            entries=entries,
            unresolved_keys=unresolved,
        )
