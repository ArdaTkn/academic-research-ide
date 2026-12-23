from __future__ import annotations

from fastapi import Depends, Request

from app.core.auth import AuthenticatedUser, get_current_user
from app.core.byok import (
    RequestBYOKContext,
    build_request_chat_client,
    build_request_embedder,
    build_request_llm_extractor,
    resolve_byok_context,
)
from app.core.config import WebSettings
from app.core.i18n import Locale, resolve_locale
from app.db.database import DatabaseAdapter
from app.db.repository import WebResearchRepository
from app.db.storage import PdfStorage
from app.db.vector_store import EmbeddingProvider, WebVectorStore
from app.pipeline.llm_extractor import LLMExtractor
from app.pipeline.worker import WebIngestionManager
from app.services.analytics_service import AnalyticsService
from app.services.autopilot_service import AutopilotService
from app.services.chat_client import ChatLLMClient
from app.services.citation_service import CitationService
from app.services.critic_service import CriticService
from app.services.demo_service import DemoService
from app.services.export_service import ExportService
from app.services.graph_service import GraphService
from app.services.hypothesis_service import HypothesisService
from app.services.metadata_service import MetadataService
from app.services.publishing_service import PublishingService
from app.services.qa_service import QAService
from app.services.style_service import StyleService


def get_settings(request: Request) -> WebSettings:
    return request.app.state.settings  # type: ignore[no-any-return]


def get_db(request: Request) -> DatabaseAdapter:
    return request.app.state.db  # type: ignore[no-any-return]


def get_storage(request: Request) -> PdfStorage:
    return request.app.state.storage  # type: ignore[no-any-return]


def get_ingestion_manager(request: Request) -> WebIngestionManager:
    return request.app.state.ingestion_manager  # type: ignore[no-any-return]


def get_repo(
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> WebResearchRepository:
    return WebResearchRepository(get_db(request), user.user_id)


def get_vector_store(
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> WebVectorStore:
    settings = get_settings(request)
    return WebVectorStore(get_db(request), user.user_id, embedding_dim=settings.embedding_dim)


def get_byok(
    request: Request,
    repo: WebResearchRepository = Depends(get_repo),
) -> RequestBYOKContext:
    user_prefs = repo.get_user_settings()
    return resolve_byok_context(request, user_prefs)


def get_request_locale(request: Request) -> Locale:
    settings = getattr(request.app.state, "settings", None)
    default_locale: Locale = getattr(settings, "ui_locale", "en") if settings else "en"
    return resolve_locale(
        explicit=request.query_params.get("locale"),
        accept_language=request.headers.get("Accept-Language"),
        default=default_locale,
    )


def get_embedder(
    request: Request,
    byok: RequestBYOKContext = Depends(get_byok),
) -> EmbeddingProvider:
    override = getattr(request.app.state, "test_embedder", None)
    if override is not None:
        return override  # type: ignore[no-any-return]
    settings = get_settings(request)
    return build_request_embedder(byok, dim=settings.embedding_dim)


def get_llm_extractor(
    request: Request,
    byok: RequestBYOKContext = Depends(get_byok),
) -> LLMExtractor:
    override = getattr(request.app.state, "test_llm_extractor", None)
    if override is not None:
        return override  # type: ignore[no-any-return]
    return build_request_llm_extractor(byok)


def get_chat_client(
    request: Request,
    byok: RequestBYOKContext = Depends(get_byok),
) -> ChatLLMClient | None:
    override = getattr(request.app.state, "test_chat_client", None)
    if override is not None:
        return override  # type: ignore[no-any-return]
    if byok.ai_mode != "ai" or not byok.api_key:
        return None
    return build_request_chat_client(byok)


def get_graph_service(
    repo: WebResearchRepository = Depends(get_repo),
) -> GraphService:
    return GraphService(repo)


def get_style_service(
    repo: WebResearchRepository = Depends(get_repo),
    vector_store: WebVectorStore = Depends(get_vector_store),
    embedder: EmbeddingProvider = Depends(get_embedder),
) -> StyleService:
    return StyleService(repo, vector_store, embedder)


def get_critic_service(
    repo: WebResearchRepository = Depends(get_repo),
    vector_store: WebVectorStore = Depends(get_vector_store),
    embedder: EmbeddingProvider = Depends(get_embedder),
    chat_client: ChatLLMClient | None = Depends(get_chat_client),
) -> CriticService:
    return CriticService(repo, vector_store, embedder, chat_client)


def get_citation_service(
    repo: WebResearchRepository = Depends(get_repo),
) -> CitationService:
    return CitationService(repo)


def get_export_service(
    repo: WebResearchRepository = Depends(get_repo),
    citation_service: CitationService = Depends(get_citation_service),
) -> ExportService:
    return ExportService(repo, citation_service)


def get_metadata_service(
    repo: WebResearchRepository = Depends(get_repo),
) -> MetadataService:
    return MetadataService(repo)


def get_qa_service(
    repo: WebResearchRepository = Depends(get_repo),
    vector_store: WebVectorStore = Depends(get_vector_store),
    embedder: EmbeddingProvider = Depends(get_embedder),
    chat_client: ChatLLMClient | None = Depends(get_chat_client),
) -> QAService:
    return QAService(repo, vector_store, embedder, chat_client)


def get_hypothesis_service(
    repo: WebResearchRepository = Depends(get_repo),
    chat_client: ChatLLMClient | None = Depends(get_chat_client),
) -> HypothesisService:
    return HypothesisService(repo, chat_client)


def get_analytics_service(
    repo: WebResearchRepository = Depends(get_repo),
    vector_store: WebVectorStore = Depends(get_vector_store),
    graph_service: GraphService = Depends(get_graph_service),
) -> AnalyticsService:
    return AnalyticsService(repo, vector_store, graph_service)


def get_demo_service(
    request: Request,
    repo: WebResearchRepository = Depends(get_repo),
    vector_store: WebVectorStore = Depends(get_vector_store),
    embedder: EmbeddingProvider = Depends(get_embedder),
) -> DemoService:
    return DemoService(repo, vector_store, embedder, get_storage(request))


def get_publishing_service(
    request: Request,
    repo: WebResearchRepository = Depends(get_repo),
) -> PublishingService:
    injected_client = getattr(request.app.state, "test_publishing_client", None)
    return PublishingService(repo=repo, storage=get_storage(request), http_client=injected_client)


def get_autopilot_service(
    request: Request,
    repo: WebResearchRepository = Depends(get_repo),
    chat_client: ChatLLMClient | None = Depends(get_chat_client),
) -> AutopilotService:
    injected_client = getattr(request.app.state, "test_autopilot_client", None)
    return AutopilotService(repo=repo, chat_client=chat_client, http_client=injected_client)
