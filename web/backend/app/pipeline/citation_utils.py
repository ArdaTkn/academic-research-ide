from __future__ import annotations

import re
import unicodedata
from typing import Any

_TITLE_STOPWORDS = {
    "a", "an", "the", "of", "in", "on", "for", "and", "or", "to", "with",
    "bir", "ve", "veya", "ile", "için",
}


def normalize_doi(doi: str | None) -> str | None:
    """Normalize DOI for matching: strip resolver prefixes, lowercase."""
    if not doi:
        return None
    cleaned = doi.strip().lower()
    for prefix in ("https://doi.org/", "http://doi.org/", "doi.org/", "doi:"):
        if cleaned.startswith(prefix):
            cleaned = cleaned[len(prefix):]
            break
    return cleaned or None


def normalize_title(title: str | None) -> str:
    """Normalize a title for matching: ASCII-folded alphanumeric string."""
    if not title:
        return ""
    return fold_ascii(title)


def fold_ascii(text: str) -> str:
    """Fold diacritics and keep lowercase ASCII alphanumerics only."""
    normalized = unicodedata.normalize("NFKD", text)
    ascii_text = normalized.encode("ascii", "ignore").decode("ascii")
    return re.sub(r"[^a-z0-9]", "", ascii_text.lower())


def author_surname(author: str) -> str:
    """Extract surname from either 'Surname, Name' or 'Name Surname' forms."""
    cleaned = author.strip()
    if not cleaned:
        return ""
    if "," in cleaned:
        return cleaned.split(",", 1)[0].strip()
    parts = cleaned.split()
    return parts[-1].strip() if parts else ""


def _author_initials(given: str) -> str:
    initials: list[str] = []
    for token in re.split(r"[\s\-]+", given.strip()):
        token = token.strip(". ")
        if token:
            initials.append(f"{token[0].upper()}.")
    return " ".join(initials)


def format_author_apa(author: str) -> str:
    """Format a single author as APA 'Surname, N. N.'."""
    cleaned = author.strip()
    if not cleaned:
        return ""
    if "," in cleaned:
        surname, given = cleaned.split(",", 1)
        initials = _author_initials(given)
        return f"{surname.strip()}, {initials}" if initials else surname.strip()
    parts = cleaned.split()
    if len(parts) == 1:
        return parts[0]
    surname = parts[-1]
    initials = _author_initials(" ".join(parts[:-1]))
    return f"{surname}, {initials}" if initials else surname


def format_authors_apa(authors: list[str]) -> str:
    """APA 7 reference-list author string with '&' before the last author."""
    formatted = [a for a in (format_author_apa(a) for a in authors) if a]
    if not formatted:
        return ""
    if len(formatted) == 1:
        return formatted[0]
    return ", ".join(formatted[:-1]) + f", & {formatted[-1]}"


def inline_label(authors: list[str], year: int | None) -> str:
    """APA-style narrative parenthetical label, e.g. '(Smith & Jones, 2020)'."""
    year_part = str(year) if year is not None else "n.d."
    surnames = [s for s in (author_surname(a) for a in authors) if s]
    if not surnames:
        return f"({year_part})"
    if len(surnames) == 1:
        return f"({surnames[0]}, {year_part})"
    if len(surnames) == 2:
        return f"({surnames[0]} & {surnames[1]}, {year_part})"
    return f"({surnames[0]} et al., {year_part})"


def base_citation_key(authors: list[str], year: int | None, title: str) -> str:
    """Base key: first author surname + year, e.g. 'smith2020' (contract Bölüm H)."""
    year_part = str(year) if year is not None else "nd"
    anchor = ""
    if authors:
        anchor = fold_ascii(author_surname(authors[0]))
    if not anchor:
        for word in re.split(r"\s+", title.strip()):
            folded = fold_ascii(word)
            if folded and word.lower() not in _TITLE_STOPWORDS:
                anchor = folded
                break
    if not anchor:
        anchor = "ref"
    return f"{anchor}{year_part}"


def disambiguate_citation_key(base: str, taken: set[str]) -> str:
    """Return base or base + letter suffix that is not in taken."""
    if base not in taken:
        return base
    for suffix in "abcdefghijklmnopqrstuvwxyz":
        candidate = f"{base}{suffix}"
        if candidate not in taken:
            return candidate
    counter = 2
    while f"{base}z{counter}" in taken:
        counter += 1
    return f"{base}z{counter}"


_CITATION_TOKEN_RE = re.compile(r"\[@([^\]]+)\]")


def extract_citation_keys(markdown: str) -> list[str]:
    """Extract unique citation keys from [@key], [@k1; @k2] and [@key, p. 45] tokens."""
    keys: list[str] = []
    seen: set[str] = set()
    for match in _CITATION_TOKEN_RE.finditer(markdown):
        inner = match.group(1)
        for part in re.split(r"[;]", inner):
            token = part.strip()
            token = re.split(r",\s*(?:p{1,2}\.?|s\.)\s*", token, maxsplit=1)[0].strip()
            token = token.lstrip("@").strip()
            if token and token not in seen:
                seen.add(token)
                keys.append(token)
    return keys


def format_apa_reference(
    *,
    authors: list[str],
    year: int | None,
    title: str,
    journal: str | None,
    doi: str | None,
    url: str | None,
    entry_type: str,
) -> str:
    """Minimal APA 7 reference entry (journal/book/report aware)."""
    author_part = format_authors_apa(authors)
    year_part = f"({year})" if year is not None else "(n.d.)"
    parts: list[str] = []
    parts.append(f"{author_part} {year_part}.".strip() if author_part else f"{year_part}.")
    title_part = title.strip().rstrip(".")
    if entry_type == "article" and journal:
        parts.append(f"{title_part}. {journal.strip()}.")
    elif entry_type == "chapter" and journal:
        parts.append(f"{title_part}. In {journal.strip()}.")
    else:
        parts.append(f"{title_part}.")
    if doi:
        doi_clean = doi.strip()
        if not doi_clean.lower().startswith("http"):
            doi_clean = f"https://doi.org/{doi_clean}"
        parts.append(doi_clean)
    elif url:
        parts.append(url.strip())
    return " ".join(parts)


_STYLE_CANONICAL_LABELS: dict[str, str] = {
    "apa7": "APA 7",
    "ieee": "IEEE",
    "chicago": "Chicago",
    "mla": "MLA",
    "vancouver": "Vancouver",
}


def normalize_citation_style(style: str | None) -> str:
    """Normalize arbitrary style strings ('APA 7', 'ieee', ...) into canonical keys."""
    if not style:
        return "apa7"
    compact = re.sub(r"[\s\-_]+", "", style.strip().lower())
    if compact.startswith("ieee"):
        return "ieee"
    if compact.startswith("chicago"):
        return "chicago"
    if compact.startswith("mla"):
        return "mla"
    if compact.startswith("vancouver"):
        return "vancouver"
    return "apa7"


def canonical_style_label(style: str | None) -> str:
    return _STYLE_CANONICAL_LABELS[normalize_citation_style(style)]


def _split_author_name(author: str) -> tuple[str, str]:
    """Return (surname, given_names) from either 'Last, First' or 'First Last'."""
    cleaned = author.strip()
    if not cleaned:
        return ("", "")
    if "," in cleaned:
        last, given = cleaned.split(",", 1)
        return (last.strip(), given.strip())
    parts = cleaned.split()
    if len(parts) == 1:
        return (parts[0], "")
    return (parts[-1], " ".join(parts[:-1]))


def _strip_doi_prefix(doi: str) -> str:
    cleaned = doi.strip()
    for prefix in ("https://doi.org/", "http://doi.org/", "doi.org/", "doi:"):
        if cleaned.lower().startswith(prefix):
            return cleaned[len(prefix):].strip()
    return cleaned


def _format_authors_ieee(authors: list[str]) -> str:
    formatted: list[str] = []
    for author in authors:
        last, given = _split_author_name(author)
        if not last:
            continue
        initials = _author_initials(given) if given else ""
        formatted.append(f"{initials} {last}".strip())
    if not formatted:
        return ""
    if len(formatted) == 1:
        return formatted[0]
    if len(formatted) == 2:
        return f"{formatted[0]} and {formatted[1]}"
    return ", ".join(formatted[:-1]) + f", and {formatted[-1]}"


def _format_authors_chicago_or_mla(authors: list[str]) -> str:
    parsed = [_split_author_name(a) for a in authors if a.strip()]
    if not parsed:
        return ""
    first_last, first_given = parsed[0]
    first_str = f"{first_last}, {first_given}".strip(", ") if first_given else first_last
    if len(parsed) == 1:
        return first_str
    others = [f"{g} {l}".strip() if g else l for l, g in parsed[1:]]
    if len(others) == 1:
        return f"{first_str}, and {others[0]}"
    return first_str + ", " + ", ".join(others[:-1]) + f", and {others[-1]}"


def _format_authors_vancouver(authors: list[str]) -> str:
    formatted: list[str] = []
    for author in authors:
        last, given = _split_author_name(author)
        if not last:
            continue
        compact_init = "".join(tok[0].upper() for tok in re.split(r"[\s\-]+", given) if tok.strip(". "))
        formatted.append(f"{last} {compact_init}".strip())
    if len(formatted) <= 6:
        return ", ".join(formatted)
    return ", ".join(formatted[:6]) + ", et al."


def format_reference(
    style: str | None,
    *,
    authors: list[str],
    year: int | None,
    title: str,
    journal: str | None,
    doi: str | None,
    url: str | None,
    entry_type: str,
    index: int | None = None,
) -> str:
    """Format a bibliographic reference in APA 7, IEEE, Chicago, MLA, or Vancouver style."""
    norm = normalize_citation_style(style)
    if norm == "apa7":
        return format_apa_reference(
            authors=authors,
            year=year,
            title=title,
            journal=journal,
            doi=doi,
            url=url,
            entry_type=entry_type,
        )

    title_clean = title.strip().rstrip(".")
    year_str = str(year) if year is not None else "n.d."
    doi_bare = _strip_doi_prefix(doi) if doi else None
    doi_url = f"https://doi.org/{doi_bare}" if doi_bare else (url.strip() if url else None)
    idx = index if index is not None else 1

    if norm == "ieee":
        auth = _format_authors_ieee(authors)
        segs: list[str] = [f"[{idx}]"]
        if auth:
            segs.append(f"{auth},")
        segs.append(f'"{title_clean},"')
        if journal:
            segs.append(f"{journal.strip()},")
        segs.append(f"{year_str}" + (f", doi: {doi_bare}." if doi_bare else "."))
        return " ".join(segs)

    if norm == "chicago":
        auth = _format_authors_chicago_or_mla(authors)
        segs = []
        if auth:
            segs.append(f"{auth}.")
        segs.append(f"{year_str}.")
        segs.append(f'"{title_clean}."')
        if journal:
            segs.append(f"{journal.strip()}.")
        if doi_url:
            segs.append(doi_url)
        return " ".join(segs)

    if norm == "mla":
        auth = _format_authors_chicago_or_mla(authors)
        segs = []
        if auth:
            segs.append(f"{auth}.")
        segs.append(f'"{title_clean}."')
        if journal:
            segs.append(f"{journal.strip()}, {year_str}" + (f", {doi_url}." if doi_url else "."))
        else:
            segs.append(f"{year_str}" + (f", {doi_url}." if doi_url else "."))
        return " ".join(segs)

    # vancouver
    auth = _format_authors_vancouver(authors)
    segs = [f"{idx}."]
    if auth:
        segs.append(f"{auth}.")
    segs.append(f"{title_clean}.")
    if journal:
        segs.append(f"{journal.strip()}.")
    segs.append(f"{year_str}.")
    if doi_bare:
        segs.append(f"doi:{doi_bare}.")
    elif url:
        segs.append(url.strip())
    return " ".join(segs)


def format_inline_citation(
    style: str | None,
    *,
    authors: list[str],
    year: int | None,
    page: str | None = None,
    index: int | None = None,
) -> str:
    """Format an inline citation token for APA 7, IEEE, Chicago, MLA, or Vancouver."""
    norm = normalize_citation_style(style)
    if norm in ("ieee", "vancouver"):
        idx = index if index is not None else 1
        return f"[{idx}, p. {page}]" if page else f"[{idx}]"

    year_part = str(year) if year is not None else "n.d."
    surnames = [s for s in (author_surname(a) for a in authors) if s]

    if norm == "chicago":
        if not surnames:
            core = year_part
        elif len(surnames) == 1:
            core = f"{surnames[0]} {year_part}"
        elif len(surnames) == 2:
            core = f"{surnames[0]} and {surnames[1]} {year_part}"
        else:
            core = f"{surnames[0]} et al. {year_part}"
        return f"({core}, {page})" if page else f"({core})"

    if norm == "mla":
        if not surnames:
            core = "Anon."
        elif len(surnames) == 1:
            core = surnames[0]
        elif len(surnames) == 2:
            core = f"{surnames[0]} and {surnames[1]}"
        else:
            core = f"{surnames[0]} et al."
        return f"({core} {page})" if page else f"({core})"

    # apa7
    if not surnames:
        core = year_part
    elif len(surnames) == 1:
        core = f"{surnames[0]}, {year_part}"
    elif len(surnames) == 2:
        core = f"{surnames[0]} & {surnames[1]}, {year_part}"
    else:
        core = f"{surnames[0]} et al., {year_part}"
    return f"({core}, p. {page})" if page else f"({core})"


def replace_inline_citations(
    markdown: str,
    style: str | None,
    metadata_by_key: dict[str, dict[str, Any]],
) -> str:
    """Replace [@key], [@k1; @k2], and [@key, p. 45] markdown tokens with styled text."""
    norm = normalize_citation_style(style)

    def _sub(match: re.Match[str]) -> str:
        inner = match.group(1)
        parts = [p.strip() for p in re.split(r"[;]", inner) if p.strip()]
        rendered_items: list[str] = []
        all_resolved = True

        for part in parts:
            split_page = re.split(r",\s*(?:p{1,2}\.?|s\.)\s*", part, maxsplit=1)
            key = split_page[0].strip().lstrip("@").strip()
            page = split_page[1].strip() if len(split_page) > 1 and split_page[1].strip() else None
            meta = metadata_by_key.get(key)
            if not meta:
                all_resolved = False
                rendered_items.append(f"@{key}")
                continue
            rendered = format_inline_citation(
                norm,
                authors=list(meta.get("authors") or []),
                year=meta.get("year"),
                page=page,
                index=meta.get("index"),
            )
            rendered_items.append(rendered)

        if not all_resolved and len(rendered_items) == 1:
            return match.group(0)
        if norm in ("ieee", "vancouver"):
            return ", ".join(rendered_items)
        if len(rendered_items) == 1:
            return rendered_items[0]
        # Combine parenthetical lists like (Smith, 2020; Jones, 2021)
        stripped = [item.strip("()") for item in rendered_items]
        return "(" + "; ".join(stripped) + ")"

    return _CITATION_TOKEN_RE.sub(_sub, markdown)
