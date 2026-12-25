from __future__ import annotations

import json
from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncIterator

import httpx
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.api import (
    analytics,
    assistant,
    autopilot,
    citations,
    drafts,
    graph,
    matrix,
    papers,
    projects,
    publishing,
    system,
)
from app.core.auth import SupabaseJWTVerifier
from app.core.config import WebSettings
from app.core.errors import RequestIDMiddleware, register_exception_handlers
from app.core.security import RateLimitMiddleware, SecurityHeadersMiddleware, fail_stale_jobs
from app.db.database import DatabaseAdapter, PostgresDatabase, SQLiteDatabase
from app.db.storage import LocalPdfStorage, PdfStorage, SupabasePdfStorage, VercelBlobPdfStorage
from app.db.vector_store import EmbeddingProvider
from app.pipeline.llm_extractor import LLMExtractor
from app.pipeline.worker import WebIngestionManager
from app.services.chat_client import ChatLLMClient


def _build_database(settings: WebSettings) -> DatabaseAdapter:
    if settings.uses_postgres:
        return PostgresDatabase(settings.database_url)
    return SQLiteDatabase(settings.sqlite_path)


def _build_storage(settings: WebSettings) -> PdfStorage:
    if settings.uses_supabase_storage:
        return SupabasePdfStorage(
            supabase_url=settings.supabase_url,
            service_role_key=settings.supabase_service_role_key,
            bucket=settings.supabase_storage_bucket,
        )
    if settings.uses_vercel_blob_storage:
        return VercelBlobPdfStorage(token=settings.blob_read_write_token)
    return LocalPdfStorage(settings.local_storage_dir)


def _inject_runtime_config(index_html: str, settings: WebSettings) -> str:
    public_config = {
        "apiBaseUrl": "/api/v1",
        "authMode": settings.auth_mode,
        "supabaseUrl": settings.supabase_url.strip(),
        "supabaseAnonKey": settings.supabase_anon_key.strip(),
    }
    encoded = json.dumps(public_config).replace("</", "<\\/")
    script_tag = f"<script>window.__WEB_RUNTIME_CONFIG__={encoded};</script>"
    if "</head>" in index_html:
        return index_html.replace("</head>", f"{script_tag}</head>", 1)
    return f"{script_tag}{index_html}"


def create_app(
    *,
    settings: WebSettings | None = None,
    db: DatabaseAdapter | None = None,
    storage: PdfStorage | None = None,
    llm_extractor: LLMExtractor | None = None,
    embedder: EmbeddingProvider | None = None,
    chat_client: ChatLLMClient | None = None,
    publishing_http_client: httpx.Client | None = None,
    autopilot_http_client: httpx.Client | None = None,
) -> FastAPI:
    active_settings = settings or WebSettings()
    active_db = db or _build_database(active_settings)
    active_storage = storage or _build_storage(active_settings)

    ingestion_manager = WebIngestionManager(
        db=active_db,
        storage=active_storage,
        embedding_dim=active_settings.embedding_dim,
    )

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        active_db.initialize()
        fail_stale_jobs(active_db)
        try:
            yield
        finally:
            active_db.close()

    is_prod = active_settings.app_env == "production"
    application = FastAPI(
        title="Academic Research IDE Web Backend",
        version=active_settings.app_version,
        lifespan=lifespan,
        docs_url=None if is_prod else "/docs",
        redoc_url=None if is_prod else "/redoc",
        openapi_url=None if is_prod else "/openapi.json",
    )

    application.state.settings = active_settings
    application.state.db = active_db
    application.state.storage = active_storage
    application.state.ingestion_manager = ingestion_manager
    application.state.jwt_verifier = SupabaseJWTVerifier(
        supabase_url=active_settings.supabase_url,
        jwt_secret=active_settings.supabase_jwt_secret,
        supabase_anon_key=active_settings.supabase_anon_key,
    )
    application.state.test_llm_extractor = llm_extractor
    application.state.test_embedder = embedder
    application.state.test_chat_client = chat_client
    application.state.test_publishing_client = publishing_http_client
    application.state.test_autopilot_client = autopilot_http_client

    application.add_middleware(RequestIDMiddleware)
    application.add_middleware(SecurityHeadersMiddleware)
    application.add_middleware(RateLimitMiddleware)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=active_settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=[
            "Authorization",
            "Content-Type",
            "Accept",
            "Accept-Language",
            "X-Request-ID",
            "X-AI-Mode",
            "X-LLM-Provider",
            "X-LLM-Model",
            "X-LLM-Api-Key",
            "X-Embedding-Provider",
            "X-Dev-User-Id",
            "X-Zenodo-Token",
            "X-OSF-Token",
            "X-ORCID-Token",
        ],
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
    application.include_router(publishing.router, prefix=api_prefix)
    application.include_router(autopilot.router, prefix=api_prefix)

    # Single-container SPA serving (used on Railway / Docker)
    static_dir_raw = active_settings.static_dir.strip()
    if static_dir_raw:
        static_root = Path(static_dir_raw).resolve()
        index_path = static_root / "index.html"
        if index_path.is_file():
            assets_dir = static_root / "assets"
            if assets_dir.is_dir():
                application.mount("/assets", StaticFiles(directory=str(assets_dir)), name="spa_assets")

            cached_index = _inject_runtime_config(
                index_path.read_text(encoding="utf-8"),
                active_settings,
            )

            @application.get("/{full_path:path}", include_in_schema=False)
            def serve_spa(full_path: str):
                if full_path.startswith("api/"):
                    return JSONResponse(status_code=404, content={"detail": "Not Found"})
                if full_path:
                    candidate = (static_root / full_path).resolve()
                    try:
                        candidate.relative_to(static_root)
                        if candidate.is_file():
                            return FileResponse(str(candidate))
                    except ValueError:
                        pass
                return HTMLResponse(
                    content=cached_index,
                    headers={"Cache-Control": "no-store"},
                )

    return application


app = create_app()
