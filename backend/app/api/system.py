from __future__ import annotations

import json
import time

import httpx
from fastapi import APIRouter, Depends, FastAPI, File, Query, Request, UploadFile
from fastapi.responses import Response, StreamingResponse

from app.api.deps import (
    get_backup_service,
    get_db,
    get_demo_service,
    get_request_locale,
    get_settings,
    get_vector_store,
    get_watch_service,
)
from app.core.config import Settings
from app.core.i18n import Locale, t
from app.db.sqlite import SQLiteDatabase
from app.db.vector_store import EmbeddingProvider, LocalHashEmbedder, OpenAICompatibleEmbedder, VectorStore
from app.models.schemas import (
    BackupRestoreResponse,
    BackupSummaryResponse,
    ConfigPatchRequest,
    ConfigResponse,
    ConnectionTestRequest,
    ConnectionTestResponse,
    DemoSeedResponse,
    HealthResponse,
    OllamaPullRequest,
    OllamaStatusResponse,
    UpdateCheckResponse,
    WatchFolderStatusResponse,
)
from app.pipeline.llm_extractor import LLMExtractor, OpenAICompatibleLLMExtractor
from app.services.backup_service import BackupService
from app.services.chat_client import ChatLLMClient, OpenAICompatibleChatClient
from app.services.demo_service import DemoService
from app.services.update_service import check_latest_release
from app.services.watch_service import WatchFolderService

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
    manager = getattr(app.state, "ingestion_manager", None)
    if manager is not None:
        manager.ai_mode = settings.ai_mode
    if hasattr(app.state, "watch_service"):
        app.state.watch_service.notify_config_changed()
    if getattr(app.state, "preserve_custom_providers", False):
        return
    llm_extractor = build_llm_extractor(settings)
    embedder = build_embedder(settings)
    chat_client = build_chat_client(settings)
    app.state.embedder = embedder
    app.state.chat_client = chat_client
    if manager is not None:
        manager.llm_extractor = llm_extractor
        manager.embedder = embedder
    if hasattr(app.state, "demo_service"):
        app.state.demo_service.embedder = embedder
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


_RECOMMENDED_OLLAMA_MODELS = ["qwen2.5:7b", "qwen2.5:14b", "llama3.1:8b", "gemma2:9b"]


def _resolve_ollama_root(base_url: str | None) -> str:
    raw = (base_url or "http://127.0.0.1:11434").strip().rstrip("/")
    if raw.endswith("/v1"):
        raw = raw[:-3]
    return raw.rstrip("/") or "http://127.0.0.1:11434"


@router.get("/system/ollama-status", response_model=OllamaStatusResponse)
async def get_ollama_status(
    base_url: str | None = Query(default=None),
    settings: Settings = Depends(get_settings),
) -> OllamaStatusResponse:
    root = _resolve_ollama_root(
        base_url or (settings.llm_base_url if settings.llm_provider == "ollama" else None)
    )
    models: list[str] = []
    running = False
    error: str | None = None

    try:
        async with httpx.AsyncClient(timeout=2.0) as client:
            resp = await client.get(f"{root}/api/tags")
            if 200 <= resp.status_code < 300:
                running = True
                data = resp.json()
                raw_models = data.get("models") if isinstance(data, dict) else []
                if isinstance(raw_models, list):
                    for item in raw_models:
                        if isinstance(item, dict) and isinstance(item.get("name"), str) and item["name"].strip():
                            models.append(item["name"].strip())
            else:
                error = f"HTTP {resp.status_code}"
    except Exception as exc:
        error = str(exc) or type(exc).__name__

    return OllamaStatusResponse(
        running=running,
        base_url=root,
        models=sorted(set(models)),
        recommended_models=_RECOMMENDED_OLLAMA_MODELS,
        error=error,
    )


@router.post("/system/ollama-pull")
async def pull_ollama_model(
    body: OllamaPullRequest,
    settings: Settings = Depends(get_settings),
) -> StreamingResponse:
    root = _resolve_ollama_root(
        body.base_url or (settings.llm_base_url if settings.llm_provider == "ollama" else None)
    )
    model_name = body.model.strip()

    async def event_stream():
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(connect=5.0, read=600.0, write=10.0, pool=10.0)) as client:
                async with client.stream(
                    "POST",
                    f"{root}/api/pull",
                    json={"name": model_name, "stream": True},
                ) as resp:
                    if resp.status_code >= 400:
                        err_ev = json.dumps({"status": f"HTTP {resp.status_code}", "error": f"HTTP {resp.status_code}", "done": True})
                        yield f"data: {err_ev}\n\n"
                        return
                    async for line in resp.aiter_lines():
                        if not line or not line.strip():
                            continue
                        try:
                            chunk = json.loads(line)
                        except json.JSONDecodeError:
                            continue
                        status_text = str(chunk.get("status", "pulling"))
                        total = chunk.get("total")
                        completed = chunk.get("completed")
                        percent: int | None = None
                        if isinstance(total, (int, float)) and total > 0 and isinstance(completed, (int, float)):
                            percent = max(0, min(100, int(round((completed / total) * 100))))
                        done = bool(chunk.get("done")) or status_text == "success"
                        ev = json.dumps(
                            {
                                "status": status_text,
                                "percent": 100 if done else percent,
                                "done": done,
                                "error": chunk.get("error"),
                            }
                        )
                        yield f"data: {ev}\n\n"
        except Exception as exc:
            ev = json.dumps({"status": "error", "error": str(exc) or type(exc).__name__, "done": True})
            yield f"data: {ev}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/system/seed-demo", response_model=DemoSeedResponse)
def seed_demo_workspace(
    locale: Locale = Depends(get_request_locale),
    demo_service: DemoService = Depends(get_demo_service),
) -> DemoSeedResponse:
    return demo_service.seed_demo_workspace(locale=locale)


@router.get("/system/watch-status", response_model=WatchFolderStatusResponse)
def get_watch_folder_status(
    watch_service: WatchFolderService = Depends(get_watch_service),
) -> WatchFolderStatusResponse:
    return watch_service.get_status()


@router.get("/system/backup/summary", response_model=BackupSummaryResponse)
def get_backup_summary(
    backup_service: BackupService = Depends(get_backup_service),
) -> BackupSummaryResponse:
    return backup_service.get_summary()


@router.get("/system/backup")
def download_backup_zip(
    backup_service: BackupService = Depends(get_backup_service),
) -> Response:
    zip_bytes, filename = backup_service.create_backup_zip()
    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
        },
    )


@router.post("/system/restore", response_model=BackupRestoreResponse)
async def restore_backup_zip(
    request: Request,
    file: UploadFile = File(...),
    locale: Locale = Depends(get_request_locale),
    settings: Settings = Depends(get_settings),
    backup_service: BackupService = Depends(get_backup_service),
) -> BackupRestoreResponse:
    raw_bytes = await file.read()
    result = backup_service.restore_backup_zip(raw_bytes, locale=locale)
    refresh_runtime_providers(request.app, settings)
    return result


@router.get("/system/update-check", response_model=UpdateCheckResponse)
async def check_updates(
    settings: Settings = Depends(get_settings),
) -> UpdateCheckResponse:
    return await check_latest_release(settings.app_version, settings.update_repo)
