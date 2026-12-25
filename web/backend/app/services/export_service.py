from __future__ import annotations

import io
import re
import zipfile
from xml.sax.saxutils import escape

from app.db.repository import WebResearchRepository as ResearchRepository
from app.pipeline.citation_utils import (
    extract_citation_keys,
    normalize_citation_style,
    replace_inline_citations,
)
from app.services.citation_service import CitationService

_DOCX_CONTENT_TYPES = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>"""

_DOCX_ROOT_RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"""

_DOCX_DOC_RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>"""

_DOCX_STYLES = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:rPr>
      <w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/>
      <w:sz w:val="22"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:rPr><w:b/><w:sz w:val="32"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:rPr><w:b/><w:sz w:val="26"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading3">
    <w:name w:val="heading 3"/>
    <w:basedOn w:val="Normal"/>
    <w:rPr><w:b/><w:sz w:val="24"/></w:rPr>
  </w:style>
</w:styles>"""

_INLINE_FORMAT_RE = re.compile(r"(\*\*[^*]+\*\*|\*[^*]+\*)")
_CITATION_TOKEN_RE = re.compile(r"\[@([^\]]+)\]")
_SAFE_CITE_KEY_RE = re.compile(r"[^A-Za-z0-9_.:-]+")
_BIB_STYLE_MAP = {
    "apa7": "apalike",
    "ieee": "IEEEtran",
    "chicago": "chicago",
    "mla": "mla",
    "vancouver": "vancouver",
}


def _slugify(title: str, fallback: str = "manuscript") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9]+", "-", title.strip().lower()).strip("-")
    return (cleaned[:48] or fallback)


def _docx_runs(text: str) -> str:
    runs: list[str] = []
    pos = 0
    for match in _INLINE_FORMAT_RE.finditer(text):
        if match.start() > pos:
            plain = text[pos : match.start()]
            runs.append(f'<w:r><w:t xml:space="preserve">{escape(plain)}</w:t></w:r>')
        token = match.group(0)
        if token.startswith("**") and token.endswith("**"):
            inner = token[2:-2]
            runs.append(f'<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">{escape(inner)}</w:t></w:r>')
        else:
            inner = token[1:-1]
            runs.append(f'<w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve">{escape(inner)}</w:t></w:r>')
        pos = match.end()
    if pos < len(text):
        runs.append(f'<w:r><w:t xml:space="preserve">{escape(text[pos:])}</w:t></w:r>')
    if not runs:
        runs.append('<w:r><w:t xml:space="preserve"></w:t></w:r>')
    return "".join(runs)


def _docx_paragraph(text: str, *, style: str | None = None, bullet: bool = False) -> str:
    ppr_parts: list[str] = []
    if style:
        ppr_parts.append(f'<w:pStyle w:val="{escape(style)}"/>')
    if bullet:
        text = f"• {text}"
        ppr_parts.append('<w:ind w:left="360"/>')
    ppr = f"<w:pPr>{''.join(ppr_parts)}</w:pPr>" if ppr_parts else ""
    return f"<w:p>{ppr}{_docx_runs(text)}</w:p>"


def _sanitize_latex_cite_key(raw: str) -> str:
    return _SAFE_CITE_KEY_RE.sub("", raw.strip())


def _escape_latex_text(text: str) -> str:
    out = text.replace("\\", r"\textbackslash{}")
    for ch, rep in (
        ("&", r"\&"),
        ("%", r"\%"),
        ("$", r"\$"),
        ("#", r"\#"),
        ("_", r"\_"),
        ("{", r"\{"),
        ("}", r"\}"),
        ("^", r"\textasciicircum{}"),
        ("~", r"\textasciitilde{}"),
    ):
        out = out.replace(ch, rep)
    return out


def _markdown_inline_to_latex(line: str) -> str:
    """Escape LaTeX chars and convert [@key] and *italic*/**bold** safely."""
    pieces: list[str] = []
    pos = 0
    for match in _CITATION_TOKEN_RE.finditer(line):
        if match.start() > pos:
            pieces.append(_format_inline_styles_latex(line[pos : match.start()]))
        inner = match.group(1)
        cite_keys: list[str] = []
        pages: list[str] = []
        for part in re.split(r"[;]", inner):
            sp = re.split(r",\s*(?:p{1,2}\.?|s\.)\s*", part.strip(), maxsplit=1)
            k = _sanitize_latex_cite_key(sp[0].strip().lstrip("@"))
            if k:
                cite_keys.append(k)
            if len(sp) > 1 and sp[1].strip():
                pages.append(sp[1].strip())
        if cite_keys:
            if pages and len(cite_keys) == 1:
                pieces.append(rf"\cite[p.~{_escape_latex_text(pages[0])}]{{{cite_keys[0]}}}")
            else:
                pieces.append(rf"\cite{{{','.join(cite_keys)}}}")
        else:
            pieces.append(_escape_latex_text(match.group(0)))
        pos = match.end()
    if pos < len(line):
        pieces.append(_format_inline_styles_latex(line[pos:]))
    return "".join(pieces)


def _format_inline_styles_latex(text: str) -> str:
    out: list[str] = []
    pos = 0
    for match in _INLINE_FORMAT_RE.finditer(text):
        if match.start() > pos:
            out.append(_escape_latex_text(text[pos : match.start()]))
        tok = match.group(0)
        if tok.startswith("**") and tok.endswith("**"):
            out.append(rf"\textbf{{{_escape_latex_text(tok[2:-2])}}}")
        else:
            out.append(rf"\textit{{{_escape_latex_text(tok[1:-1])}}}")
        pos = match.end()
    if pos < len(text):
        out.append(_escape_latex_text(text[pos:]))
    return "".join(out)


class ExportService:
    """Pure-stdlib OOXML (.docx), LaTeX (.tex), and LaTeX bundle (.zip) manuscript exporter."""

    def __init__(self, repo: ResearchRepository, citation_service: CitationService) -> None:
        self.repo = repo
        self.citation_service = citation_service

    def export_docx(self, draft_id: str, style: str | None = "apa7") -> tuple[bytes, str]:
        draft = self.repo.get_draft(draft_id)
        norm_style = normalize_citation_style(style)
        keys = extract_citation_keys(draft.content_markdown)
        meta_by_key = self.citation_service.resolve_citation_metadata(keys)
        bib = self.citation_service.build_bibliography(draft_id, norm_style)

        rendered_md = replace_inline_citations(draft.content_markdown, norm_style, meta_by_key)
        paragraphs: list[str] = [_docx_paragraph(draft.title, style="Heading1")]

        for raw_line in rendered_md.replace("\r\n", "\n").splitlines():
            line = raw_line.strip()
            if not line:
                continue
            if line.startswith("### "):
                paragraphs.append(_docx_paragraph(line[4:].strip(), style="Heading3"))
            elif line.startswith("## "):
                paragraphs.append(_docx_paragraph(line[3:].strip(), style="Heading2"))
            elif line.startswith("# "):
                paragraphs.append(_docx_paragraph(line[2:].strip(), style="Heading1"))
            elif line.startswith("- ") or line.startswith("* "):
                paragraphs.append(_docx_paragraph(line[2:].strip(), bullet=True))
            else:
                paragraphs.append(_docx_paragraph(line))

        lowered_md = draft.content_markdown.lower()
        has_bib_heading = "## references" in lowered_md or "## kaynakça" in lowered_md
        if bib.entries and not has_bib_heading:
            paragraphs.append(_docx_paragraph("References", style="Heading2"))
            for entry in bib.entries:
                paragraphs.append(_docx_paragraph(entry.formatted_reference))

        doc_xml = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            f"<w:body>{''.join(paragraphs)}<w:sectPr/></w:body>"
            "</w:document>"
        )

        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("[Content_Types].xml", _DOCX_CONTENT_TYPES)
            zf.writestr("_rels/.rels", _DOCX_ROOT_RELS)
            zf.writestr("word/_rels/document.xml.rels", _DOCX_DOC_RELS)
            zf.writestr("word/styles.xml", _DOCX_STYLES)
            zf.writestr("word/document.xml", doc_xml)

        filename = f"{_slugify(draft.title)}.docx"
        return buf.getvalue(), filename

    def export_latex(self, draft_id: str, style: str | None = "apa7") -> tuple[str, str]:
        draft = self.repo.get_draft(draft_id)
        norm_style = normalize_citation_style(style)
        bib = self.citation_service.build_bibliography(draft_id, norm_style)
        bib_style = _BIB_STYLE_MAP.get(norm_style, "apalike")

        body_lines: list[str] = [
            r"\documentclass[12pt]{article}",
            r"\usepackage[utf8]{inputenc}",
            r"\usepackage[T1]{fontenc}",
            r"\usepackage{hyperref}",
            rf"\title{{{_escape_latex_text(draft.title)}}}",
            r"\date{}",
            r"\begin{document}",
            r"\maketitle",
            "",
        ]

        in_list = False
        for raw_line in draft.content_markdown.replace("\r\n", "\n").splitlines():
            line = raw_line.strip()
            if not line:
                if in_list:
                    body_lines.append(r"\end{itemize}")
                    in_list = False
                body_lines.append("")
                continue
            if line.startswith("- ") or line.startswith("* "):
                if not in_list:
                    body_lines.append(r"\begin{itemize}")
                    in_list = True
                body_lines.append(rf"  \item {_markdown_inline_to_latex(line[2:].strip())}")
                continue
            if in_list:
                body_lines.append(r"\end{itemize}")
                in_list = False
            if line.startswith("### "):
                body_lines.append(rf"\subsubsection{{{_markdown_inline_to_latex(line[4:].strip())}}}")
            elif line.startswith("## "):
                body_lines.append(rf"\subsection{{{_markdown_inline_to_latex(line[3:].strip())}}}")
            elif line.startswith("# "):
                body_lines.append(rf"\section{{{_markdown_inline_to_latex(line[2:].strip())}}}")
            else:
                body_lines.append(_markdown_inline_to_latex(line))

        if in_list:
            body_lines.append(r"\end{itemize}")

        body_lines.extend(
            [
                "",
                rf"\bibliographystyle{{{bib_style}}}",
                r"\bibliography{references}",
            ]
        )
        if bib.entries:
            safe_style = " ".join(str(bib.citation_style).splitlines())
            body_lines.append("")
            body_lines.append(f"% Formatted {safe_style} reference preview:")
            for entry in bib.entries:
                safe_key = " ".join(str(entry.citation_key).splitlines())
                safe_ref = " ".join(str(entry.formatted_reference).splitlines())
                body_lines.append(f"% [{safe_key}] {safe_ref}")

        body_lines.append(r"\end{document}")
        tex_content = "\n".join(body_lines) + "\n"
        return tex_content, f"{_slugify(draft.title)}.tex"

    def export_latex_zip(self, draft_id: str, style: str | None = "apa7") -> tuple[bytes, str]:
        tex_content, tex_filename = self.export_latex(draft_id, style=style)
        bib_content = self.citation_service.export_bibtex()
        slug = tex_filename[:-4] if tex_filename.endswith(".tex") else "manuscript"

        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr(tex_filename, tex_content)
            zf.writestr("references.bib", bib_content)

        return buf.getvalue(), f"{slug}_latex.zip"
