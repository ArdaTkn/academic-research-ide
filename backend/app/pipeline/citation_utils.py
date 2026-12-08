from __future__ import annotations

import re
import unicodedata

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
