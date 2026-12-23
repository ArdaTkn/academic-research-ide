from __future__ import annotations

from fastapi import APIRouter, Depends

from app.api.deps import (
    get_autopilot_service,
    get_byok,
    get_embedder,
    get_graph_service,
    get_ingestion_manager,
    get_llm_extractor,
    get_request_locale,
    get_settings,
)
from app.core.auth import AuthenticatedUser, get_current_user
from app.core.byok import RequestBYOKContext
from app.core.config import WebSettings
from app.core.i18n import Locale
from app.db.vector_store import EmbeddingProvider
from app.models.schemas import (
    AutopilotDraftRequest,
    AutopilotDraftResponse,
    AutopilotHarvestRequest,
    AutopilotHarvestResponse,
    AutopilotImportRequest,
    AutopilotImportResponse,
    AutopilotSynthesisResponse,
    AutopilotSynthesizeRequest,
    JournalMatchRequest,
    JournalMatchResponse,
    PreReviewRequest,
    PreReviewResponse,
)
from app.pipeline.llm_extractor import LLMExtractor
from app.pipeline.worker import WebIngestionManager
from app.services.autopilot_service import AutopilotService
from app.services.graph_service import GraphService

router = APIRouter(prefix="/autopilot", tags=["autopilot"])


@router.post("/harvest", response_model=AutopilotHarvestResponse)
def harvest_literature(
    req: AutopilotHarvestRequest,
    svc: AutopilotService = Depends(get_autopilot_service),
) -> AutopilotHarvestResponse:
    return svc.harvest_literature(req)


@router.post("/import", response_model=AutopilotImportResponse)
async def import_harvested(
    req: AutopilotImportRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    svc: AutopilotService = Depends(get_autopilot_service),
    ingestion_manager: WebIngestionManager = Depends(get_ingestion_manager),
    llm_extractor: LLMExtractor = Depends(get_llm_extractor),
    embedder: EmbeddingProvider = Depends(get_embedder),
    byok: RequestBYOKContext = Depends(get_byok),
    settings: WebSettings = Depends(get_settings),
    locale: Locale = Depends(get_request_locale),
) -> AutopilotImportResponse:
    return svc.import_harvested(
        req,
        user_id=user.user_id,
        ingestion_manager=ingestion_manager,
        llm_extractor=llm_extractor,
        embedder=embedder,
        ai_mode=byok.ai_mode,
        settings=settings,
        locale=locale,
    )


@router.post("/synthesize", response_model=AutopilotSynthesisResponse)
def synthesize_project(
    req: AutopilotSynthesizeRequest,
    svc: AutopilotService = Depends(get_autopilot_service),
    graph_service: GraphService = Depends(get_graph_service),
    locale: Locale = Depends(get_request_locale),
) -> AutopilotSynthesisResponse:
    return svc.synthesize_project(req, graph_service=graph_service, locale=locale)


@router.post("/generate-draft", response_model=AutopilotDraftResponse)
def generate_imrad_draft(
    req: AutopilotDraftRequest,
    svc: AutopilotService = Depends(get_autopilot_service),
    graph_service: GraphService = Depends(get_graph_service),
    locale: Locale = Depends(get_request_locale),
) -> AutopilotDraftResponse:
    return svc.generate_imrad_draft(req, graph_service=graph_service, locale=locale)


@router.post("/match-journals", response_model=JournalMatchResponse)
def match_journals(
    req: JournalMatchRequest,
    svc: AutopilotService = Depends(get_autopilot_service),
) -> JournalMatchResponse:
    return svc.match_journals(req)


@router.post("/pre-review", response_model=PreReviewResponse)
def pre_review(
    req: PreReviewRequest,
    svc: AutopilotService = Depends(get_autopilot_service),
    locale: Locale = Depends(get_request_locale),
) -> PreReviewResponse:
    return svc.pre_submission_review(req, locale=locale)
