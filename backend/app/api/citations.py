from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, Query, Request, status
from fastapi.responses import Response
from starlette.datastructures import UploadFile

from app.api.deps import (
    get_citation_service,
    get_ingestion_manager,
    get_metadata_service,
    get_repo,
    get_request_locale,
)
from app.core.errors import BadRequestError
from app.core.i18n import Locale
from app.db.sqlite import ResearchRepository
from app.models.schemas import (
    CitationImportRequest,
    CitationImportResult,
    CitationSuggestion,
    DeleteReferenceResponse,
    DoiLookupRequest,
    DoiLookupResponse,
    ExternalReference,
)
from app.pipeline.worker import IngestionManager
from app.services.citation_service import CitationService, detect_reference_format
from app.services.metadata_service import MetadataService

router = APIRouter(tags=["citations"])

_MAX_IMPORT_BYTES = 5 * 1024 * 1024


@router.get("/citations/search", response_model=list[CitationSuggestion])
def search_citations(
    q: str | None = Query(default=None),
    limit: int = Query(default=10, ge=1, le=50),
    citation_service: CitationService = Depends(get_citation_service),
) -> list[CitationSuggestion]:
    return citation_service.search_suggestions(q, limit)


@router.get("/citations/export")
def export_citations(
    format: Literal["bibtex", "ris"] = Query(default="bibtex"),
    paper_ids: list[str] | None = Query(default=None),
    citation_service: CitationService = Depends(get_citation_service),
) -> Response:
    if format == "ris":
        content = citation_service.export_ris(paper_ids)
        return Response(
            content=content,
            media_type="application/x-research-info-systems; charset=utf-8",
            headers={"Content-Disposition": 'attachment; filename="references.ris"'},
        )
    content = citation_service.export_bibtex(paper_ids)
    return Response(
        content=content,
        media_type="application/x-bibtex; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="references.bib"'},
    )


@router.post("/citations/import", response_model=CitationImportResult, status_code=status.HTTP_201_CREATED)
async def import_citations(
    request: Request,
    ingest_linked_pdfs: bool = Query(default=False),
    project_id: str | None = Query(default=None),
    locale: Locale = Depends(get_request_locale),
    citation_service: CitationService = Depends(get_citation_service),
    manager: IngestionManager = Depends(get_ingestion_manager),
) -> CitationImportResult:
    content_type = request.headers.get("content-type", "")
    should_ingest_pdfs = ingest_linked_pdfs
    target_project_id = project_id

    if content_type.startswith("multipart/form-data"):
        form = await request.form()
        upload = form.get("file")
        if not isinstance(upload, UploadFile):
            raise BadRequestError(
                error_code="CITATION_IMPORT_EMPTY",
                message="İçe aktarılacak .bib/.ris dosyası gönderilmedi.",
            )
        raw = await upload.read()
        if len(raw) > _MAX_IMPORT_BYTES:
            raise BadRequestError(
                error_code="CITATION_IMPORT_TOO_LARGE",
                message="İçe aktarma dosyası boyut sınırını aşıyor.",
                details={"max_bytes": _MAX_IMPORT_BYTES},
            )
        content = raw.decode("utf-8", errors="replace")
        filename = (upload.filename or "").lower()
        fmt = "ris" if filename.endswith(".ris") else ("bibtex" if filename.endswith(".bib") else None)
        if str(form.get("ingest_linked_pdfs", "")).strip().lower() in ("1", "true", "yes"):
            should_ingest_pdfs = True
        form_proj = form.get("project_id")
        if isinstance(form_proj, str) and form_proj.strip():
            target_project_id = form_proj.strip()
    else:
        body = CitationImportRequest.model_validate(await request.json())
        content = body.content
        fmt = body.format
        if body.ingest_linked_pdfs:
            should_ingest_pdfs = True
        if body.project_id:
            target_project_id = body.project_id

    resolved = fmt or detect_reference_format(content)
    if resolved is None:
        raise BadRequestError(
            error_code="CITATION_IMPORT_INVALID",
            message="Dosya biçimi BibTeX veya RIS olarak tanınamadı.",
        )
    return citation_service.import_references(
        content,
        resolved,
        ingest_linked_pdfs=should_ingest_pdfs,
        project_id=target_project_id,
        ingestion_manager=manager,
        locale=locale,
    )


@router.get("/references", response_model=list[ExternalReference])
def list_references(repo: ResearchRepository = Depends(get_repo)) -> list[ExternalReference]:
    return repo.list_external_references()


@router.delete("/references/{reference_id}", response_model=DeleteReferenceResponse)
def delete_reference(
    reference_id: str,
    repo: ResearchRepository = Depends(get_repo),
) -> DeleteReferenceResponse:
    repo.delete_external_reference(reference_id)
    return DeleteReferenceResponse(deleted=True, reference_id=reference_id)


@router.post(
    "/references/lookup-doi",
    response_model=DoiLookupResponse,
    status_code=status.HTTP_201_CREATED,
)
def lookup_doi_reference(
    body: DoiLookupRequest,
    locale: Locale = Depends(get_request_locale),
    metadata_service: MetadataService = Depends(get_metadata_service),
) -> DoiLookupResponse:
    return metadata_service.lookup_doi_and_save_reference(body.doi, locale=locale)
