from __future__ import annotations

from pathlib import Path

import pymupdf
from fastapi import APIRouter, Depends, Query, Request, UploadFile, status
from fastapi.responses import Response, StreamingResponse

from app.api.deps import (
    get_byok,
    get_embedder,
    get_ingestion_manager,
    get_llm_extractor,
    get_metadata_service,
    get_repo,
    get_request_locale,
    get_settings,
    get_storage,
    get_vector_store,
)
from app.core.auth import AuthenticatedUser, get_current_user
from app.core.byok import RequestBYOKContext, require_ai_key
from app.core.config import WebSettings
from app.core.errors import (
    BadRequestError,
    PDFExtractionError,
    PayloadTooLargeError,
    QuotaExceededError,
)
from app.core.i18n import Locale, t
from app.core.security import sanitize_download_filename
from app.db.repository import WebResearchRepository
from app.db.storage import PdfStorage
from app.db.vector_store import EmbeddingProvider, WebVectorStore
from app.models.schemas import (
    DeletePaperResponse,
    IngestionJob,
    IngestionStatus,
    MetadataEnrichResponse,
    PaginatedResponse,
    Paper,
    PaperDetailResponse,
    PaperNote,
    PaperNoteCreateRequest,
    PaperNoteDeleteResponse,
    PaperNoteUpdateRequest,
    PaperUpdateRequest,
    PdfHighlightBox,
    PdfPageRenderResponse,
    PdfSearchMatch,
    PdfSearchResponse,
    Relationship,
    RelationshipUpdateRequest,
    Scale,
    ScaleUpdateRequest,
    ScreeningStatus,
)
from app.pipeline.grounding import normalize_for_matching
from app.pipeline.llm_extractor import LLMExtractor
from app.pipeline.worker import WebIngestionManager
from app.services.metadata_service import MetadataService

router = APIRouter(tags=["papers"])


@router.post("/papers/ingest", response_model=list[IngestionJob], status_code=status.HTTP_202_ACCEPTED)
async def ingest_papers(
    request: Request,
    project_id: str | None = Query(default=None),
    user: AuthenticatedUser = Depends(get_current_user),
    settings: WebSettings = Depends(get_settings),
    locale: Locale = Depends(get_request_locale),
    repo: WebResearchRepository = Depends(get_repo),
    byok: RequestBYOKContext = Depends(get_byok),
    llm_extractor: LLMExtractor = Depends(get_llm_extractor),
    embedder: EmbeddingProvider = Depends(get_embedder),
    manager: WebIngestionManager = Depends(get_ingestion_manager),
) -> list[IngestionJob]:
    content_type = (request.headers.get("content-type") or "").lower()
    if "multipart/form-data" not in content_type:
        raise BadRequestError(
            error_code="WEB_LOCAL_PATHS_DISABLED",
            message=t(locale, "err.web_local_paths_disabled"),
        )

    require_ai_key(byok, locale)

    form = await request.form()
    form_project_id = form.get("project_id")
    target_project_id = (
        form_project_id.strip()
        if isinstance(form_project_id, str) and form_project_id.strip()
        else project_id
    )
    raw_allow_scanned = str(form.get("allow_scanned", "")).strip().lower()
    allow_scanned = raw_allow_scanned in ("1", "true", "yes")
    uploads = [v for v in form.getlist("files") if hasattr(v, "read")]
    if not uploads:
        raise BadRequestError(
            error_code="NO_FILES_PROVIDED",
            message=t(locale, "err.no_files"),
        )

    existing_count, existing_bytes = repo.get_usage_stats()
    if existing_count + len(uploads) > settings.max_papers_per_user:
        raise QuotaExceededError(
            error_code="QUOTA_PAPERS_EXCEEDED",
            message=t(locale, "err.quota_papers_exceeded"),
            details={
                "paper_count": existing_count,
                "requested": len(uploads),
                "max_papers": settings.max_papers_per_user,
            },
        )

    staged: list[tuple[str, bytes]] = []
    batch_bytes = 0
    for item in uploads:
        upload: UploadFile = item  # type: ignore[assignment]
        raw_name = Path(upload.filename or "document.pdf").name
        if not raw_name.lower().endswith(".pdf"):
            raw_name = f"{raw_name}.pdf"
        content = await upload.read(settings.max_pdf_upload_bytes + 1)
        if len(content) > settings.max_pdf_upload_bytes:
            raise PayloadTooLargeError(
                error_code="PDF_TOO_LARGE",
                message=t(locale, "err.pdf_too_large"),
                details={
                    "filename": raw_name,
                    "max_bytes": settings.max_pdf_upload_bytes,
                },
            )
        if not content.startswith(b"%PDF-"):
            raise PDFExtractionError(
                error_code="PAPER_PARSE_FAILED",
                message=t(locale, "err.pdf_parse_failed"),
                details={"filename": raw_name},
            )
        batch_bytes += len(content)
        staged.append((raw_name, content))

    if existing_bytes + batch_bytes > settings.max_user_storage_bytes:
        raise QuotaExceededError(
            error_code="QUOTA_STORAGE_EXCEEDED",
            message=t(locale, "err.quota_storage_exceeded"),
            details={
                "storage_used_bytes": existing_bytes,
                "requested_bytes": batch_bytes,
                "max_storage_bytes": settings.max_user_storage_bytes,
            },
        )

    jobs = [
        manager.enqueue_bytes(
            user_id=user.user_id,
            filename=filename,
            pdf_bytes=pdf_bytes,
            llm_extractor=llm_extractor,
            embedder=embedder,
            ai_mode=byok.ai_mode,
            project_id=target_project_id,
            locale=locale,
            allow_scanned=allow_scanned,
        )
        for filename, pdf_bytes in staged
    ]
    return jobs


@router.get("/jobs/{job_id}", response_model=IngestionJob)
def get_job(
    job_id: str,
    repo: WebResearchRepository = Depends(get_repo),
) -> IngestionJob:
    return repo.get_job(job_id)


@router.get("/jobs/{job_id}/stream")
async def stream_job(
    job_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    repo: WebResearchRepository = Depends(get_repo),
    manager: WebIngestionManager = Depends(get_ingestion_manager),
) -> StreamingResponse:
    repo.get_job(job_id)
    return StreamingResponse(
        manager.subscribe(user.user_id, job_id),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/papers", response_model=PaginatedResponse[Paper])
def list_papers(
    status_filter: IngestionStatus | None = Query(default=None, alias="status"),
    search: str | None = Query(default=None),
    project_id: str | None = Query(default=None),
    screening_status: ScreeningStatus | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    repo: WebResearchRepository = Depends(get_repo),
) -> PaginatedResponse[Paper]:
    items, total = repo.list_papers(
        status=status_filter,
        search=search,
        project_id=project_id,
        screening_status=screening_status,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse[Paper](items=items, total=total, limit=limit, offset=offset)


@router.get("/papers/{paper_id}", response_model=PaperDetailResponse)
def get_paper_detail(
    paper_id: str,
    repo: WebResearchRepository = Depends(get_repo),
) -> PaperDetailResponse:
    return repo.get_paper_detail(paper_id)


@router.patch("/papers/{paper_id}", response_model=Paper)
def update_paper(
    paper_id: str,
    body: PaperUpdateRequest,
    repo: WebResearchRepository = Depends(get_repo),
) -> Paper:
    return repo.update_paper(paper_id, body)


@router.post("/papers/{paper_id}/enrich-metadata", response_model=MetadataEnrichResponse)
def enrich_paper_metadata(
    paper_id: str,
    locale: Locale = Depends(get_request_locale),
    metadata_service: MetadataService = Depends(get_metadata_service),
) -> MetadataEnrichResponse:
    return metadata_service.enrich_paper(paper_id, locale=locale)


@router.patch("/scales/{scale_id}", response_model=Scale)
def update_scale(
    scale_id: str,
    body: ScaleUpdateRequest,
    locale: Locale = Depends(get_request_locale),
    repo: WebResearchRepository = Depends(get_repo),
) -> Scale:
    return repo.update_scale(scale_id, body, verified_note=t(locale, "metadata.manual_verified"))


@router.patch("/relationships/{relationship_id}", response_model=Relationship)
def update_relationship(
    relationship_id: str,
    body: RelationshipUpdateRequest,
    locale: Locale = Depends(get_request_locale),
    repo: WebResearchRepository = Depends(get_repo),
) -> Relationship:
    return repo.update_relationship(
        relationship_id, body, verified_note=t(locale, "metadata.manual_verified")
    )


def _search_quote_boxes(page_obj: pymupdf.Page, quote: str) -> list[pymupdf.Rect]:
    cleaned = " ".join(quote.split()).strip(" \"'`.,;:")
    if not cleaned:
        return []

    rects = page_obj.search_for(cleaned)
    if rects:
        return rects

    words = cleaned.split()
    if len(words) <= 5:
        return []

    matched: list[pymupdf.Rect] = []
    window = 5
    for idx in range(0, max(1, len(words) - window + 1), 3):
        phrase = " ".join(words[idx : idx + window])
        hits = page_obj.search_for(phrase)
        if hits:
            matched.extend(hits)
    return matched


@router.get("/papers/{paper_id}/file")
def get_paper_pdf_file(
    paper_id: str,
    repo: WebResearchRepository = Depends(get_repo),
    storage: PdfStorage = Depends(get_storage),
) -> Response:
    paper = repo.get_paper(paper_id)
    pdf_bytes = storage.read_pdf(paper.file_path)
    filename = sanitize_download_filename(f"{paper.citation_key or paper.id}.pdf", "paper.pdf")
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    )


@router.get("/papers/{paper_id}/page-render", response_model=PdfPageRenderResponse)
def render_paper_pdf_page(
    paper_id: str,
    page: int = Query(default=1, ge=1),
    quote: str | None = Query(default=None),
    zoom: float = Query(default=2.0, ge=0.75, le=3.5),
    locale: Locale = Depends(get_request_locale),
    repo: WebResearchRepository = Depends(get_repo),
    storage: PdfStorage = Depends(get_storage),
) -> PdfPageRenderResponse:
    paper = repo.get_paper(paper_id)
    pdf_bytes = storage.read_pdf(paper.file_path)

    try:
        pdf_doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    except Exception as exc:
        raise PDFExtractionError(
            error_code="PDF_RENDER_FAILED",
            message=t(locale, "err.pdf_render_failed"),
            details={"paper_id": paper_id, "error": str(exc)},
        ) from exc

    try:
        total_pages = max(1, int(pdf_doc.page_count))
        if page < 1 or page > total_pages:
            raise BadRequestError(
                error_code="PDF_PAGE_OUT_OF_RANGE",
                message=t(locale, "err.pdf_page_out_of_range"),
                details={"paper_id": paper_id, "page_number": page, "page_count": total_pages},
            )

        page_obj = pdf_doc[page - 1]
        rect = page_obj.rect
        page_w = max(1.0, float(rect.width))
        page_h = max(1.0, float(rect.height))
        page_text = page_obj.get_text("text") or ""

        raw_rects = _search_quote_boxes(page_obj, quote) if quote else []
        highlights: list[PdfHighlightBox] = []
        for r in raw_rects[:24]:
            x = max(0.0, min(1.0, float(r.x0) / page_w))
            y = max(0.0, min(1.0, float(r.y0) / page_h))
            w = max(0.0, min(1.0 - x, float(r.x1 - r.x0) / page_w))
            h = max(0.0, min(1.0 - y, float(r.y1 - r.y0) / page_h))
            if w > 0.0 and h > 0.0:
                highlights.append(PdfHighlightBox(x=round(x, 5), y=round(y, 5), w=round(w, 5), h=round(h, 5)))

        match_found = bool(highlights)
        if not match_found and quote:
            nq = normalize_for_matching(quote)
            if nq and nq in normalize_for_matching(page_text):
                match_found = True

        pix = page_obj.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
        png_b64 = __import__("base64").b64encode(pix.tobytes("png")).decode("ascii")
        data_url = f"data:image/png;base64,{png_b64}"

        return PdfPageRenderResponse(
            paper_id=paper.id,
            paper_title=paper.title,
            page_number=page,
            page_count=total_pages,
            width=page_w,
            height=page_h,
            image_data_url=data_url,
            page_text=page_text,
            quote_query=quote,
            match_found=match_found,
            highlights=highlights,
        )
    finally:
        pdf_doc.close()


@router.delete("/papers/{paper_id}", response_model=DeletePaperResponse)
def delete_paper(
    paper_id: str,
    repo: WebResearchRepository = Depends(get_repo),
    vector_store: WebVectorStore = Depends(get_vector_store),
    storage: PdfStorage = Depends(get_storage),
) -> DeletePaperResponse:
    storage_key = repo.delete_paper(paper_id)
    vector_store.delete_paper_chunks(paper_id)
    if storage_key:
        storage.delete_pdf(storage_key)
    return DeletePaperResponse(deleted=True, paper_id=paper_id)


@router.post("/papers/{paper_id}/reprocess", response_model=IngestionJob, status_code=status.HTTP_202_ACCEPTED)
def reprocess_paper(
    paper_id: str,
    allow_scanned: bool = Query(default=False),
    user: AuthenticatedUser = Depends(get_current_user),
    locale: Locale = Depends(get_request_locale),
    repo: WebResearchRepository = Depends(get_repo),
    storage: PdfStorage = Depends(get_storage),
    byok: RequestBYOKContext = Depends(get_byok),
    llm_extractor: LLMExtractor = Depends(get_llm_extractor),
    embedder: EmbeddingProvider = Depends(get_embedder),
    manager: WebIngestionManager = Depends(get_ingestion_manager),
) -> IngestionJob:
    require_ai_key(byok, locale)
    paper = repo.get_paper(paper_id)
    pdf_bytes = storage.read_pdf(paper.file_path)
    return manager.enqueue_bytes(
        user_id=user.user_id,
        filename=f"{paper.title[:60] or paper.id}.pdf",
        pdf_bytes=pdf_bytes,
        llm_extractor=llm_extractor,
        embedder=embedder,
        ai_mode=byok.ai_mode,
        reprocess_paper_id=paper.id,
        locale=locale,
        allow_scanned=allow_scanned,
    )


def _extract_search_snippet(page_text: str, query: str, radius: int = 75) -> str:
    clean_text = " ".join(page_text.split())
    if not clean_text:
        return ""
    idx = clean_text.lower().find(query.lower())
    if idx == -1:
        return clean_text[: radius * 2]
    start = max(0, idx - radius)
    end = min(len(clean_text), idx + len(query) + radius)
    prefix = "…" if start > 0 else ""
    suffix = "…" if end < len(clean_text) else ""
    return f"{prefix}{clean_text[start:end]}{suffix}"


@router.get("/papers/{paper_id}/search", response_model=PdfSearchResponse)
def search_paper_pdf(
    paper_id: str,
    q: str = Query(min_length=1),
    max_pages: int = Query(default=40, ge=1, le=200),
    locale: Locale = Depends(get_request_locale),
    repo: WebResearchRepository = Depends(get_repo),
    storage: PdfStorage = Depends(get_storage),
) -> PdfSearchResponse:
    query = q.strip()
    if not query:
        raise BadRequestError(
            error_code="PDF_SEARCH_EMPTY",
            message=t(locale, "err.pdf_search_empty"),
        )
    paper = repo.get_paper(paper_id)
    pdf_bytes = storage.read_pdf(paper.file_path)

    try:
        pdf_doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    except Exception as exc:
        raise PDFExtractionError(
            error_code="PDF_RENDER_FAILED",
            message=t(locale, "err.pdf_render_failed"),
            details={"paper_id": paper_id, "error": str(exc)},
        ) from exc

    matches: list[PdfSearchMatch] = []
    total_matches = 0
    try:
        for page_idx in range(min(int(pdf_doc.page_count), max_pages)):
            page_obj = pdf_doc[page_idx]
            rects = page_obj.search_for(query)
            if not rects:
                continue
            rect = page_obj.rect
            page_w = max(1.0, float(rect.width))
            page_h = max(1.0, float(rect.height))
            boxes: list[PdfHighlightBox] = []
            for r in rects[:12]:
                x = max(0.0, min(1.0, float(r.x0) / page_w))
                y = max(0.0, min(1.0, float(r.y0) / page_h))
                w = max(0.0, min(1.0 - x, float(r.x1 - r.x0) / page_w))
                h = max(0.0, min(1.0 - y, float(r.y1 - r.y0) / page_h))
                if w > 0.0 and h > 0.0:
                    boxes.append(PdfHighlightBox(x=round(x, 5), y=round(y, 5), w=round(w, 5), h=round(h, 5)))
            page_text = page_obj.get_text("text") or ""
            snippet = _extract_search_snippet(page_text, query)
            cnt = len(rects)
            total_matches += cnt
            matches.append(
                PdfSearchMatch(
                    page_number=page_idx + 1,
                    snippet=snippet or query,
                    match_count=cnt,
                    highlights=boxes,
                )
            )
    finally:
        pdf_doc.close()

    return PdfSearchResponse(
        paper_id=paper_id,
        query=query,
        total_matches=total_matches,
        matches=matches,
    )


@router.get("/papers/{paper_id}/notes", response_model=list[PaperNote])
def list_paper_notes(
    paper_id: str,
    page_number: int | None = Query(default=None, ge=1),
    repo: WebResearchRepository = Depends(get_repo),
) -> list[PaperNote]:
    return repo.list_paper_notes(paper_id, page_number=page_number)


@router.post("/papers/{paper_id}/notes", response_model=PaperNote, status_code=status.HTTP_201_CREATED)
def create_paper_note(
    paper_id: str,
    body: PaperNoteCreateRequest,
    repo: WebResearchRepository = Depends(get_repo),
) -> PaperNote:
    return repo.create_paper_note(paper_id, body)


@router.patch("/notes/{note_id}", response_model=PaperNote)
def update_paper_note(
    note_id: str,
    body: PaperNoteUpdateRequest,
    repo: WebResearchRepository = Depends(get_repo),
) -> PaperNote:
    return repo.update_paper_note(note_id, body)


@router.delete("/notes/{note_id}", response_model=PaperNoteDeleteResponse)
def delete_paper_note(
    note_id: str,
    repo: WebResearchRepository = Depends(get_repo),
) -> PaperNoteDeleteResponse:
    repo.delete_paper_note(note_id)
    return PaperNoteDeleteResponse(deleted=True, note_id=note_id)
