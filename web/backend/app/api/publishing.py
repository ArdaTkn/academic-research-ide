from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile
from fastapi.responses import Response

from app.api.deps import get_publishing_service, get_request_locale
from app.core.i18n import Locale
from app.models.schemas import (
    AcademicProfilePayload,
    AcademicProfileResponse,
    AcademicSyncRequest,
    AcademicSyncResponse,
    DeleteTrackedPublicationResponse,
    DepositRecordResponse,
    OrcidPushRequest,
    PublicationCheckRequest,
    PublishingOverviewResponse,
    SubmissionPackageRequest,
    TrackedPublicationResponse,
)
from app.services.publishing_service import PublishingService

router = APIRouter(prefix="/publishing", tags=["publishing"])


@router.get("/overview", response_model=PublishingOverviewResponse)
def get_overview(
    locale: Locale = Depends(get_request_locale),
    svc: PublishingService = Depends(get_publishing_service),
) -> PublishingOverviewResponse:
    return svc.get_overview(locale=locale)


@router.put("/profile", response_model=AcademicProfileResponse)
def save_profile(
    payload: AcademicProfilePayload,
    svc: PublishingService = Depends(get_publishing_service),
) -> AcademicProfileResponse:
    return svc.save_profile(payload)


@router.post("/sync", response_model=AcademicSyncResponse)
def sync_profile(
    req: AcademicSyncRequest,
    locale: Locale = Depends(get_request_locale),
    svc: PublishingService = Depends(get_publishing_service),
) -> AcademicSyncResponse:
    return svc.sync_profile(req, locale=locale)


@router.post("/check", response_model=TrackedPublicationResponse)
def check_publication(
    req: PublicationCheckRequest,
    locale: Locale = Depends(get_request_locale),
    svc: PublishingService = Depends(get_publishing_service),
) -> TrackedPublicationResponse:
    return svc.check_publication(
        doi=req.doi,
        title=req.title,
        paper_id=req.paper_id,
        save_to_tracker=req.save_to_tracker,
        locale=locale,
    )


@router.delete("/tracked/{tracked_id}", response_model=DeleteTrackedPublicationResponse)
def delete_tracked_publication(
    tracked_id: str,
    svc: PublishingService = Depends(get_publishing_service),
) -> DeleteTrackedPublicationResponse:
    svc.repo.delete_tracked_publication(tracked_id)
    return DeleteTrackedPublicationResponse(deleted=True, id=tracked_id)


@router.post("/deposit/zenodo", response_model=DepositRecordResponse)
async def deposit_zenodo(
    request: Request,
    title: str = Form(...),
    description: str = Form(""),
    authors: str = Form(""),
    keywords: str = Form(""),
    license_id: str = Form("cc-by-4.0"),
    upload_type: str = Form("publication"),
    publication_type: str = Form("preprint"),
    sandbox: bool = Form(True),
    publish_immediately: bool = Form(False),
    paper_id: str | None = Form(None),
    draft_id: str | None = Form(None),
    file: UploadFile | None = File(None),
    svc: PublishingService = Depends(get_publishing_service),
) -> DepositRecordResponse:
    token = request.headers.get("X-Zenodo-Token") or ""
    file_bytes = await file.read() if file is not None else None
    filename = file.filename if file is not None else None
    return svc.deposit_to_zenodo(
        token=token,
        sandbox=sandbox,
        title=title,
        description=description,
        authors=[a.strip() for a in authors.split(",") if a.strip()],
        keywords=[k.strip() for k in keywords.split(",") if k.strip()],
        license_id=license_id,
        upload_type=upload_type,
        publication_type=publication_type,
        publish_immediately=publish_immediately,
        file_bytes=file_bytes,
        filename=filename,
        paper_id=paper_id or None,
        draft_id=draft_id or None,
    )


@router.post("/deposit/osf", response_model=DepositRecordResponse)
async def deposit_osf(
    request: Request,
    title: str = Form(...),
    description: str = Form(""),
    public: bool = Form(False),
    paper_id: str | None = Form(None),
    draft_id: str | None = Form(None),
    file: UploadFile | None = File(None),
    svc: PublishingService = Depends(get_publishing_service),
) -> DepositRecordResponse:
    token = request.headers.get("X-OSF-Token") or ""
    file_bytes = await file.read() if file is not None else None
    filename = file.filename if file is not None else None
    return svc.deposit_to_osf(
        token=token,
        title=title,
        description=description,
        public=public,
        file_bytes=file_bytes,
        filename=filename,
        paper_id=paper_id or None,
        draft_id=draft_id or None,
    )


@router.post("/deposit/orcid", response_model=DepositRecordResponse)
def deposit_orcid(
    request: Request,
    req: OrcidPushRequest,
    svc: PublishingService = Depends(get_publishing_service),
) -> DepositRecordResponse:
    token = request.headers.get("X-ORCID-Token") or ""
    return svc.push_work_to_orcid(
        token=token,
        orcid_id=req.orcid_id,
        title=req.title,
        doi=req.doi,
        year=req.year,
        venue=req.venue,
        work_type=req.work_type,
        url=req.url,
        paper_id=req.paper_id,
        draft_id=req.draft_id,
    )


@router.post("/package")
def download_submission_package(
    req: SubmissionPackageRequest,
    svc: PublishingService = Depends(get_publishing_service),
) -> Response:
    zip_bytes, filename = svc.build_submission_package(
        target=req.target,
        title=req.title,
        authors=req.authors,
        abstract=req.abstract,
        keywords=req.keywords,
        license_id=req.license_id,
        draft_id=req.draft_id,
        paper_id=req.paper_id,
    )
    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
