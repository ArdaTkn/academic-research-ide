from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Response, status

from app.api.deps import (
    get_citation_service,
    get_critic_service,
    get_export_service,
    get_repo,
    get_request_locale,
    get_style_service,
)
from app.core.i18n import Locale
from app.db.sqlite import ResearchRepository
from app.models.schemas import (
    AuditFinding,
    AuditParagraphRequest,
    AuditResult,
    BibliographyRequest,
    BibliographyResponse,
    DeleteDraftResponse,
    DismissFindingRequest,
    Draft,
    DraftCreateRequest,
    DraftExportFormat,
    DraftUpdateRequest,
    RewriteParagraphRequest,
    RewriteParagraphResponse,
    StyleExtractRequest,
    StyleProfile,
)
from app.services.citation_service import CitationService
from app.services.critic_service import CriticService
from app.services.export_service import ExportService
from app.services.style_service import StyleService

router = APIRouter(tags=["drafts"])


@router.get("/style-profiles", response_model=list[StyleProfile])
def list_style_profiles(repo: ResearchRepository = Depends(get_repo)) -> list[StyleProfile]:
    return repo.list_style_profiles()


@router.post("/style-profiles/extract", response_model=StyleProfile, status_code=status.HTTP_201_CREATED)
def extract_style_profile(
    body: StyleExtractRequest,
    locale: Locale = Depends(get_request_locale),
    style_service: StyleService = Depends(get_style_service),
) -> StyleProfile:
    return style_service.extract_style_profile(body, locale=locale)


@router.patch("/style-profiles/{profile_id}/activate", response_model=StyleProfile)
def activate_style_profile(
    profile_id: str,
    repo: ResearchRepository = Depends(get_repo),
) -> StyleProfile:
    return repo.activate_style_profile(profile_id)


@router.get("/drafts", response_model=list[Draft])
def list_drafts(
    project_id: str | None = Query(default=None),
    repo: ResearchRepository = Depends(get_repo),
) -> list[Draft]:
    return repo.list_drafts(project_id=project_id)


@router.post("/drafts", response_model=Draft, status_code=status.HTTP_201_CREATED)
def create_draft(
    body: DraftCreateRequest,
    repo: ResearchRepository = Depends(get_repo),
) -> Draft:
    return repo.create_draft(
        title=body.title.strip(),
        content_markdown=body.content_markdown,
        style_profile_id=body.style_profile_id,
        project_id=body.project_id,
    )


@router.get("/drafts/{draft_id}", response_model=Draft)
def get_draft(draft_id: str, repo: ResearchRepository = Depends(get_repo)) -> Draft:
    return repo.get_draft(draft_id)


@router.put("/drafts/{draft_id}", response_model=Draft)
def update_draft(
    draft_id: str,
    body: DraftUpdateRequest,
    repo: ResearchRepository = Depends(get_repo),
) -> Draft:
    return repo.update_draft(
        draft_id,
        title=body.title,
        content_markdown=body.content_markdown,
        style_profile_id=body.style_profile_id,
        project_id=body.project_id,
        update_project_id="project_id" in body.model_fields_set,
    )


@router.delete("/drafts/{draft_id}", response_model=DeleteDraftResponse)
def delete_draft(draft_id: str, repo: ResearchRepository = Depends(get_repo)) -> DeleteDraftResponse:
    repo.delete_draft(draft_id)
    return DeleteDraftResponse(deleted=True, draft_id=draft_id)


@router.get("/drafts/{draft_id}/audits", response_model=list[AuditResult])
def list_draft_audits(
    draft_id: str,
    repo: ResearchRepository = Depends(get_repo),
) -> list[AuditResult]:
    return repo.list_draft_audits(draft_id)


@router.post("/drafts/{draft_id}/bibliography", response_model=BibliographyResponse)
def generate_draft_bibliography(
    draft_id: str,
    body: BibliographyRequest,
    citation_service: CitationService = Depends(get_citation_service),
) -> BibliographyResponse:
    return citation_service.build_bibliography(draft_id, body.citation_style)


@router.post("/drafts/{draft_id}/audit", response_model=AuditResult)
def audit_draft_paragraph(
    draft_id: str,
    body: AuditParagraphRequest,
    locale: Locale = Depends(get_request_locale),
    critic_service: CriticService = Depends(get_critic_service),
) -> AuditResult:
    return critic_service.audit_paragraph(draft_id, body, locale=locale)


@router.post("/drafts/{draft_id}/rewrite", response_model=RewriteParagraphResponse)
def rewrite_draft_paragraph(
    draft_id: str,
    body: RewriteParagraphRequest,
    locale: Locale = Depends(get_request_locale),
    critic_service: CriticService = Depends(get_critic_service),
) -> RewriteParagraphResponse:
    return critic_service.rewrite_paragraph(draft_id, body, locale=locale)


@router.patch("/audit-findings/{finding_id}/dismiss", response_model=AuditFinding)
def dismiss_audit_finding(
    finding_id: str,
    body: DismissFindingRequest,
    repo: ResearchRepository = Depends(get_repo),
) -> AuditFinding:
    return repo.dismiss_audit_finding(finding_id, body.is_dismissed)


@router.get("/drafts/{draft_id}/export")
def export_draft_manuscript(
    draft_id: str,
    format: DraftExportFormat = Query(default="docx"),
    style: str = Query(default="apa7"),
    export_service: ExportService = Depends(get_export_service),
) -> Response:
    if format == "docx":
        data, filename = export_service.export_docx(draft_id, style=style)
        media_type = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        content: bytes | str = data
    elif format == "latex":
        tex, filename = export_service.export_latex(draft_id, style=style)
        media_type = "application/x-tex"
        content = tex
    else:
        bundle, filename = export_service.export_latex_zip(draft_id, style=style)
        media_type = "application/zip"
        content = bundle

    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
