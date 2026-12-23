from __future__ import annotations

from fastapi import APIRouter, Depends, Query

from app.api.deps import get_graph_service, get_hypothesis_service, get_repo, get_request_locale
from app.core.i18n import Locale
from app.db.repository import WebResearchRepository
from app.models.schemas import (
    ContradictionCluster,
    GapProposalRequest,
    GapProposalResponse,
    GraphResponse,
    RelationshipDirection,
    ResearchGap,
    Variable,
    VariableMergeRequest,
)
from app.services.graph_service import GraphService
from app.services.hypothesis_service import HypothesisService

router = APIRouter(tags=["graph"])


@router.get("/graph", response_model=GraphResponse)
def get_graph(
    min_paper_count: int = Query(default=1, ge=1),
    direction: RelationshipDirection | None = Query(default=None),
    year_from: int | None = Query(default=None, ge=1800, le=2100),
    year_to: int | None = Query(default=None, ge=1800, le=2100),
    variable_ids: list[str] | None = Query(default=None),
    project_id: str | None = Query(default=None),
    locale: Locale = Depends(get_request_locale),
    graph_service: GraphService = Depends(get_graph_service),
) -> GraphResponse:
    return graph_service.build_graph(
        min_paper_count=min_paper_count,
        direction=direction,
        year_from=year_from,
        year_to=year_to,
        variable_ids=variable_ids,
        project_id=project_id,
        locale=locale,
    )


@router.get("/graph/gaps", response_model=list[ResearchGap])
def get_graph_gaps(
    limit: int = Query(default=20, ge=1, le=200),
    min_gap_score: float = Query(default=0.0, ge=0.0, le=1.0),
    project_id: str | None = Query(default=None),
    locale: Locale = Depends(get_request_locale),
    graph_service: GraphService = Depends(get_graph_service),
) -> list[ResearchGap]:
    return graph_service.compute_research_gaps(
        limit=limit, min_gap_score=min_gap_score, project_id=project_id, locale=locale
    )


@router.get("/graph/contradictions", response_model=list[ContradictionCluster])
def get_graph_contradictions(
    edge_key: str | None = Query(default=None),
    project_id: str | None = Query(default=None),
    graph_service: GraphService = Depends(get_graph_service),
) -> list[ContradictionCluster]:
    return graph_service.compute_contradictions(edge_key=edge_key, project_id=project_id)


@router.post("/variables/merge", response_model=Variable)
def merge_variables(
    body: VariableMergeRequest,
    repo: WebResearchRepository = Depends(get_repo),
) -> Variable:
    return repo.merge_variables(body.source_variable_ids, body.target_variable_id)


@router.post("/graph/gaps/propose", response_model=GapProposalResponse)
def propose_gap_hypotheses(
    body: GapProposalRequest,
    locale: Locale = Depends(get_request_locale),
    hypothesis_service: HypothesisService = Depends(get_hypothesis_service),
) -> GapProposalResponse:
    return hypothesis_service.propose_for_gap(body, locale=locale)
