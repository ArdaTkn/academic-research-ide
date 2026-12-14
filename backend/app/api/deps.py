from __future__ import annotations

from fastapi import Request

from app.core.config import Settings
from app.core.i18n import Locale, resolve_locale
from app.db.sqlite import ResearchRepository, SQLiteDatabase
from app.db.vector_store import EmbeddingProvider, VectorStore
from app.pipeline.worker import IngestionManager
from app.services.analytics_service import AnalyticsService
from app.services.backup_service import BackupService
from app.services.citation_service import CitationService
from app.services.critic_service import CriticService
from app.services.demo_service import DemoService
from app.services.export_service import ExportService
from app.services.graph_service import GraphService
from app.services.hypothesis_service import HypothesisService
from app.services.metadata_service import MetadataService
from app.services.qa_service import QAService
from app.services.style_service import StyleService
from app.services.watch_service import WatchFolderService


def get_settings(request: Request) -> Settings:
    return request.app.state.settings  # type: ignore[no-any-return]


def get_db(request: Request) -> SQLiteDatabase:
    return request.app.state.db  # type: ignore[no-any-return]


def get_repo(request: Request) -> ResearchRepository:
    return request.app.state.repo  # type: ignore[no-any-return]


def get_vector_store(request: Request) -> VectorStore:
    return request.app.state.vector_store  # type: ignore[no-any-return]


def get_embedder(request: Request) -> EmbeddingProvider:
    return request.app.state.embedder  # type: ignore[no-any-return]


def get_ingestion_manager(request: Request) -> IngestionManager:
    return request.app.state.ingestion_manager  # type: ignore[no-any-return]


def get_graph_service(request: Request) -> GraphService:
    return request.app.state.graph_service  # type: ignore[no-any-return]


def get_style_service(request: Request) -> StyleService:
    return request.app.state.style_service  # type: ignore[no-any-return]


def get_critic_service(request: Request) -> CriticService:
    return request.app.state.critic_service  # type: ignore[no-any-return]


def get_citation_service(request: Request) -> CitationService:
    return request.app.state.citation_service  # type: ignore[no-any-return]


def get_metadata_service(request: Request) -> MetadataService:
    return request.app.state.metadata_service  # type: ignore[no-any-return]


def get_qa_service(request: Request) -> QAService:
    return request.app.state.qa_service  # type: ignore[no-any-return]


def get_hypothesis_service(request: Request) -> HypothesisService:
    return request.app.state.hypothesis_service  # type: ignore[no-any-return]


def get_analytics_service(request: Request) -> AnalyticsService:
    return request.app.state.analytics_service  # type: ignore[no-any-return]


def get_export_service(request: Request) -> ExportService:
    return request.app.state.export_service  # type: ignore[no-any-return]


def get_demo_service(request: Request) -> DemoService:
    return request.app.state.demo_service  # type: ignore[no-any-return]


def get_watch_service(request: Request) -> WatchFolderService:
    return request.app.state.watch_service  # type: ignore[no-any-return]


def get_backup_service(request: Request) -> BackupService:
    return request.app.state.backup_service  # type: ignore[no-any-return]


def get_request_locale(request: Request) -> Locale:
    settings = getattr(request.app.state, "settings", None)
    default_locale: Locale = getattr(settings, "ui_locale", "en") if settings else "en"
    return resolve_locale(
        explicit=request.query_params.get("locale"),
        accept_language=request.headers.get("Accept-Language"),
        default=default_locale,
    )
