from __future__ import annotations

import time

import httpx
from fastapi import APIRouter, Depends, FastAPI, Request

from app.api.deps import get_db, get_request_locale, get_settings, get_vector_store
from app.core.config import Settings
from app.core.i18n import Locale, t
from app.db.sqlite import SQLiteDatabase
from app.db.vector_store import EmbeddingProvider, LocalHashEmbedder, OpenAICompatibleEmbedder, VectorStore
from app.models.schemas import (
    ConfigPatchRequest,
    ConfigResponse,
    ConnectionTestRequest,
    ConnectionTestResponse,
    HealthResponse,
)
from app.pipeline.llm_extractor import LLMExtractor, OpenAICompatibleLLMExtractor
from app.services.chat_client import ChatLLMClient, OpenAICompatibleChatClient

router = APIRouter(tags=["system"])


def build_embedder(settings: Settings) -> EmbeddingProvider:
    if settings.embedding_provider == "local_hash":
        return LocalHashEmbedder(dim=settings.embedding_dim)
    return OpenAICompatibleEmbedder(
        base_url=settings.embedding_base_url or settings.llm_base_url,
        model=settings.embedding_model,
        api_key=settings.llm_api_key,
        dim=settings.embedding_dim,
    )


def build_llm_extractor(settings: Settings) -> LLMExtractor:
    return OpenAICompatibleLLMExtractor(
        base_url=settings.llm_base_url,
        model=settings.llm_model,
        api_key=settings.llm_api_key,
    )


def build_chat_client(settings: Settings) -> ChatLLMClient:
    return OpenAICompatibleChatClient(
        base_url=settings.llm_base_url,
        model=settings.llm_model,
        api_key=settings.llm_api_key,
    )


def refresh_runtime_providers(app: FastAPI, settings: Settings) -> None:
    """Rebuild runtime LLM and embedding clients unless test stubs are explicitly preserved."""
    if getattr(app.state, "preserve_custom_providers", False):
        return
    llm_extractor = build_llm_extractor(settings)
    embedder = build_embedder(settings)
    chat_client = build_chat_client(settings)
    app.state.embedder = embedder
    app.state.chat_client = chat_client
    manager = getattr(app.state, "ingestion_manager", None)
    if manager is not None:
        manager.llm_extractor = llm_extractor
        manager.embedder = embedder
    if hasattr(app.state, "style_service"):
        app.state.style_service.embedder = embedder
    if hasattr(app.state, "critic_service"):
        app.state.critic_service.embedder = embedder
        app.state.critic_service.chat_client = chat_client
    if hasattr(app.state, "qa_service"):
        app.state.qa_service.embedder = embedder
        app.state.qa_service.chat_client = chat_client
    if hasattr(app.state, "hypothesis_service"):
        app.state.hypothesis_service.chat_client = chat_client


@router.get("/health", response_model=HealthResponse)
def health(
    settings: Settings = Depends(get_settings),
    db: SQLiteDatabase = Depends(get_db),
    vector_store: VectorStore = Depends(get_vector_store),
) -> HealthResponse:
    sqlite_ok = db.health_check()
    lancedb_ok = vector_store.health_check()
    status = "ok" if (sqlite_ok and lancedb_ok) else "degraded"
    return HealthResponse(
        status=status,
        version=settings.app_version,
        sqlite_ok=sqlite_ok,
        lancedb_ok=lancedb_ok,
        active_llm_provider=settings.llm_provider,
        active_llm_model=settings.llm_model,
    )


@router.get("/config", response_model=ConfigResponse)
def get_config(settings: Settings = Depends(get_settings)) -> ConfigResponse:
    return ConfigResponse(**settings.public_dict())


@router.patch("/config", response_model=ConfigResponse)
def patch_config(
    patch: ConfigPatchRequest,
    request: Request,
    settings: Settings = Depends(get_settings),
) -> ConfigResponse:
    patch_dict = patch.model_dump(exclude_none=True)
    if patch_dict:
        settings.save_persisted_overrides(patch_dict)
        refresh_runtime_providers(request.app, settings)
    return ConfigResponse(**settings.public_dict())


def _is_model_present(target_model: str, available_models: list[str]) -> bool:
    if not target_model:
        return False
    if target_model in available_models:
        return True
    if ":" not in target_model and f"{target_model}:latest" in available_models:
        return True
    return False


@router.post("/config/test", response_model=ConnectionTestResponse)
async def test_config_connection(
    payload: ConnectionTestRequest | None = None,
    locale: Locale = Depends(get_request_locale),
    settings: Settings = Depends(get_settings),
) -> ConnectionTestResponse:
    req = payload or ConnectionTestRequest()
    provider = (req.llm_provider or settings.llm_provider).strip() or settings.llm_provider
    base_url = (req.llm_base_url or settings.llm_base_url).strip().rstrip("/")
    model = (req.llm_model or settings.llm_model).strip()
    api_key = req.llm_api_key.strip() if (req.llm_api_key and req.llm_api_key.strip()) else settings.llm_api_key

    headers: dict[str, str] = {}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    started = time.perf_counter()
    reachable = False
    models: list[str] = []
    last_error = ""

    async with httpx.AsyncClient(timeout=8.0) as client:
        try:
            resp = await client.get(f"{base_url}/models", headers=headers)
            if 200 <= resp.status_code < 300:
                reachable = True
                data = resp.json()
                raw_items = data.get("data") if isinstance(data, dict) else None
                if isinstance(raw_items, list):
                    for item in raw_items:
                        if isinstance(item, dict) and isinstance(item.get("id"), str) and item["id"].strip():
                            models.append(item["id"].strip())
            else:
                last_error = f"HTTP {resp.status_code}"
        except Exception as exc:
            last_error = str(exc) or type(exc).__name__

        if provider == "ollama" and (not reachable or not models):
            ollama_root = base_url[:-3] if base_url.endswith("/v1") else base_url
            try:
                resp = await client.get(f"{ollama_root}/api/tags", headers=headers)
                if 200 <= resp.status_code < 300:
                    reachable = True
                    data = resp.json()
                    raw_models = data.get("models") if isinstance(data, dict) else None
                    if isinstance(raw_models, list):
                        for item in raw_models:
                            if isinstance(item, dict) and isinstance(item.get("name"), str) and item["name"].strip():
                                models.append(item["name"].strip())
                elif not last_error:
                    last_error = f"HTTP {resp.status_code}"
            except Exception as exc:
                if not last_error:
                    last_error = str(exc) or type(exc).__name__

    latency_ms = max(0, int(round((time.perf_counter() - started) * 1000)))
    unique_models = sorted(set(models))

    if reachable:
        model_found = _is_model_present(model, unique_models) if unique_models else None
        msg = (
            t(locale, "config_test.ok", latency_ms=latency_ms, count=len(unique_models))
            if unique_models
            else t(locale, "config_test.ok_no_models", latency_ms=latency_ms)
        )
        return ConnectionTestResponse(
            ok=True,
            provider=provider,
            base_url=base_url,
            latency_ms=latency_ms,
            available_models=unique_models,
            model_found=model_found,
            message=msg,
        )

    return ConnectionTestResponse(
        ok=False,
        provider=provider,
        base_url=base_url,
        latency_ms=latency_ms,
        available_models=[],
        model_found=None,
        message=t(locale, "config_test.failed", error=last_error or "Unknown error"),
    )
