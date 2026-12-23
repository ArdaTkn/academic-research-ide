from __future__ import annotations

from fastapi import APIRouter, Depends, status

from app.api.deps import get_repo
from app.db.repository import WebResearchRepository
from app.models.schemas import (
    Project,
    ProjectCreateRequest,
    ProjectDeleteResponse,
    ProjectPaperMembership,
    ProjectPaperRemoveResponse,
    ProjectPrismaSummary,
    ProjectUpdateRequest,
    ScreeningUpdateRequest,
)

router = APIRouter(tags=["projects"])


@router.get("/projects", response_model=list[Project])
def list_projects(repo: WebResearchRepository = Depends(get_repo)) -> list[Project]:
    return repo.list_projects()


@router.post("/projects", response_model=Project, status_code=status.HTTP_201_CREATED)
def create_project(
    body: ProjectCreateRequest,
    repo: WebResearchRepository = Depends(get_repo),
) -> Project:
    return repo.create_project(name=body.name, description=body.description, color=body.color)


@router.patch("/projects/{project_id}", response_model=Project)
def update_project(
    project_id: str,
    body: ProjectUpdateRequest,
    repo: WebResearchRepository = Depends(get_repo),
) -> Project:
    return repo.update_project(
        project_id,
        name=body.name,
        description=body.description,
        color=body.color,
        fields_set=body.model_fields_set,
    )


@router.delete("/projects/{project_id}", response_model=ProjectDeleteResponse)
def delete_project(
    project_id: str,
    repo: WebResearchRepository = Depends(get_repo),
) -> ProjectDeleteResponse:
    repo.delete_project(project_id)
    return ProjectDeleteResponse(deleted=True, project_id=project_id)


@router.post(
    "/projects/{project_id}/papers/{paper_id}",
    response_model=ProjectPaperMembership,
    status_code=status.HTTP_201_CREATED,
)
def add_paper_to_project(
    project_id: str,
    paper_id: str,
    repo: WebResearchRepository = Depends(get_repo),
) -> ProjectPaperMembership:
    return repo.add_paper_to_project(project_id, paper_id)


@router.delete("/projects/{project_id}/papers/{paper_id}", response_model=ProjectPaperRemoveResponse)
def remove_paper_from_project(
    project_id: str,
    paper_id: str,
    repo: WebResearchRepository = Depends(get_repo),
) -> ProjectPaperRemoveResponse:
    repo.remove_paper_from_project(project_id, paper_id)
    return ProjectPaperRemoveResponse(removed=True, project_id=project_id, paper_id=paper_id)


@router.patch("/projects/{project_id}/papers/{paper_id}/screening", response_model=ProjectPaperMembership)
def update_paper_screening(
    project_id: str,
    paper_id: str,
    body: ScreeningUpdateRequest,
    repo: WebResearchRepository = Depends(get_repo),
) -> ProjectPaperMembership:
    return repo.update_paper_screening(
        project_id,
        paper_id,
        screening_status=body.screening_status,
        screening_note=body.screening_note,
    )


@router.get("/projects/{project_id}/prisma", response_model=ProjectPrismaSummary)
def get_project_prisma_summary(
    project_id: str,
    repo: WebResearchRepository = Depends(get_repo),
) -> ProjectPrismaSummary:
    return repo.get_project_prisma_summary(project_id)
