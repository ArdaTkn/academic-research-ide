from __future__ import annotations

from fastapi import APIRouter, Depends, Query

from app.api.deps import get_analytics_service, get_request_locale
from app.core.i18n import Locale
from app.models.schemas import (
    EdgeMetaAnalysisResponse,
    NeuralMapResponse,
    OverviewAnalyticsResponse,
)
from app.services.analytics_service import AnalyticsService

router = APIRouter(tags=["analytics"])


@router.get("/graph/neural-map", response_model=NeuralMapResponse)
def get_neural_map(
    project_id: str | None = Query(default=None),
    include_claims: bool = Query(default=True),
    semantic_threshold: float = Query(default=0.45, ge=0.0, le=1.0),
    max_papers: int = Query(default=40, ge=5, le=100),
    locale: Locale = Depends(get_request_locale),
    analytics: AnalyticsService = Depends(get_analytics_service),
) -> NeuralMapResponse:
    return analytics.build_neural_map(
        project_id=project_id,
        include_claims=include_claims,
        semantic_threshold=semantic_threshold,
        max_papers=max_papers,
        locale=locale,
    )


@router.get("/graph/meta-analysis", response_model=EdgeMetaAnalysisResponse)
def get_edge_meta_analysis(
    edge_key: str = Query(min_length=3),
    project_id: str | None = Query(default=None),
    analytics: AnalyticsService = Depends(get_analytics_service),
) -> EdgeMetaAnalysisResponse:
    return analytics.compute_edge_meta_analysis(edge_key, project_id=project_id)


@router.get("/analytics/overview", response_model=OverviewAnalyticsResponse)
def get_overview_analytics(
    project_id: str | None = Query(default=None),
    locale: Locale = Depends(get_request_locale),
    analytics: AnalyticsService = Depends(get_analytics_service),
) -> OverviewAnalyticsResponse:
    return analytics.build_overview(project_id=project_id, locale=locale)
