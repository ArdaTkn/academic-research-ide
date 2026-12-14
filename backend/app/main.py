from __future__ import annotations

from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import analytics, assistant, citations, drafts, graph, matrix, papers, projects, system
from app.core.config import Settings
from app.core.errors import RequestIDMiddleware, register_exception_handlers
from app.db.sqlite import ResearchRepository, SQLiteDatabase
from app.db.vector_store import EmbeddingProvider, VectorStore
from app.pipeline.llm_extractor import LLMExtractor
from app.pipeline.worker import IngestionManager
from app.services.analytics_service import AnalyticsService
from app.services.backup_service import BackupService
from app.services.chat_client import ChatLLMClient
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


def create_app(
    *,
    settings: Settings | None = None,
    llm_extractor: LLMExtractor | None = None,
    embedder: EmbeddingProvider | None = None,
    chat_client: ChatLLMClient | None = None,
) -> FastAPI:
    active_settings = settings or Settings()
    active_settings.load_persisted_overrides()

    db = SQLiteDatabase(active_settings.sqlite_path)
    repo = ResearchRepository(db)

    vector_store = VectorStore(
        lancedb_dir=active_settings.lancedb_dir,
        embedding_dim=active_settings.embedding_dim,
    )

    active_embedder = embedder or system.build_embedder(active_settings)
    active_llm = llm_extractor or system.build_llm_extractor(active_settings)
    active_chat = chat_client or system.build_chat_client(active_settings)

    ingestion_manager = IngestionManager(
        repo=repo,
        vector_store=vector_store,
        llm_extractor=active_llm,
        embedder=active_embedder,
        pdfs_dir=active_settings.pdfs_dir,
        ai_mode=active_settings.ai_mode,
    )

    watch_service = WatchFolderService(
        settings=active_settings,
        repo=repo,
        manager=ingestion_manager,
    )
    backup_service = BackupService(
        settings=active_settings,
        db=db,
        repo=repo,
        vector_store=vector_store,
    )

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        active_settings.ensure_data_dirs()
        active_settings.load_persisted_overrides()
        system.refresh_runtime_providers(application, active_settings)
        db.initialize()
        repo.backfill_citation_keys()
        vector_store.initialize()
        await watch_service.start()
        try:
            yield
        finally:
            await watch_service.stop()

    application = FastAPI(
        title="Academic Research IDE Backend",
        version=active_settings.app_version,
        lifespan=lifespan,
    )

    application.state.settings = active_settings
    application.state.db = db
    application.state.repo = repo
    application.state.vector_store = vector_store
    application.state.embedder = active_embedder
    application.state.chat_client = active_chat
    application.state.ingestion_manager = ingestion_manager
    graph_service = GraphService(repo)
    application.state.graph_service = graph_service
    application.state.style_service = StyleService(repo, vector_store, active_embedder)
    application.state.critic_service = CriticService(repo, vector_store, active_embedder, active_chat)
    application.state.citation_service = CitationService(repo)
    application.state.export_service = ExportService(repo, application.state.citation_service)
    application.state.demo_service = DemoService(repo, vector_store, active_embedder, active_settings.pdfs_dir)
    application.state.metadata_service = MetadataService(repo)
    application.state.qa_service = QAService(repo, vector_store, active_embedder, active_chat)
    application.state.hypothesis_service = HypothesisService(repo, active_chat)
    application.state.analytics_service = AnalyticsService(repo, vector_store, graph_service)
    application.state.watch_service = watch_service
    application.state.backup_service = backup_service
    application.state.preserve_custom_providers = (
        llm_extractor is not None or embedder is not None or chat_client is not None
    )

    application.add_middleware(RequestIDMiddleware)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "tauri://localhost",
            "http://tauri.localhost",
            "https://tauri.localhost",
            "http://localhost:1420",
            "http://127.0.0.1:1420",
            "*",
        ],
        allow_origin_regex=r"^(tauri://localhost|https?://(tauri\.localhost|localhost|127\.0\.0\.1)(:\d+)?)$",
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    register_exception_handlers(application)

    api_prefix = "/api/v1"
    application.include_router(system.router, prefix=api_prefix)
    application.include_router(papers.router, prefix=api_prefix)
    application.include_router(projects.router, prefix=api_prefix)
    application.include_router(graph.router, prefix=api_prefix)
    application.include_router(matrix.router, prefix=api_prefix)
    application.include_router(drafts.router, prefix=api_prefix)
    application.include_router(citations.router, prefix=api_prefix)
    application.include_router(assistant.router, prefix=api_prefix)
    application.include_router(analytics.router, prefix=api_prefix)

    return application


app = create_app()
