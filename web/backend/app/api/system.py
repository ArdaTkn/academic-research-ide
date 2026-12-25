from __future__ import annotations

import time

import httpx
from fastapi import APIRouter, Depends, Request

from app.api.deps import (
    get_byok,
    get_db,
    get_demo_service,
    get_repo,
    get_request_locale,
    get_settings,
)
from app.core.auth import AuthenticatedUser, get_current_user
from app.core.byok import (
    ALLOWED_CLOUD_PROVIDERS,
    RequestBYOKContext,
    provider_base_url,
    validate_cloud_provider,
)
from app.core.config import WebSettings
from app.core.i18n import Locale, t
from app.core.security import redact_secrets
from app.db.database import DatabaseAdapter
from app.db.repository import WebResearchRepository
from app.db.vector_store import WebVectorStore
from app.models.schemas import (
    CloudProviderId,
    CloudProviderInfo,
    ConnectionTestRequest,
    ConnectionTestResponse,
    DemoSeedResponse,
    UsageQuotaResponse,
    WebCapabilitiesResponse,
    WebConfigPatchRequest,
    WebConfigResponse,
    WebHealthResponse,
)
from app.services.demo_service import DemoService

router = APIRouter(tags=["system"])


@router.get("/health", response_model=WebHealthResponse)
def health(
    settings: WebSettings = Depends(get_settings),
    db: DatabaseAdapter = Depends(get_db),
) -> WebHealthResponse:
    db_ok = db.health_check()
    vector_ok = WebVectorStore(db, "_health", embedding_dim=settings.embedding_dim).health_check()
    status = "ok" if (db_ok and vector_ok) else "degraded"
    database_backend = "postgres" if settings.uses_postgres else "sqlite"
    storage_backend = (
        "supabase"
        if settings.uses_supabase_storage
        else ("vercel_blob" if settings.uses_vercel_blob_storage else "local")
    )
    return WebHealthResponse(
        status=status,
        version=settings.app_version,
        db_ok=db_ok,
        vector_ok=vector_ok,
        runtime_mode="web",
        database_backend=database_backend,
        storage_backend=storage_backend,
    )


@router.get("/system/capabilities", response_model=WebCapabilitiesResponse)
def get_capabilities(settings: WebSettings = Depends(get_settings)) -> WebCapabilitiesResponse:
    providers = [
        CloudProviderInfo(
            id=pid,  # type: ignore[arg-type]
            label=info["label"],
            base_url=info["base_url"],
            default_model=info["default_model"],
        )
        for pid, info in ALLOWED_CLOUD_PROVIDERS.items()
    ]
    return WebCapabilitiesResponse(
        runtime_mode="web",
        supports_local_ai=False,
        supports_watch_folder=False,
        supports_local_paths=False,
        supports_native_backup=False,
        supports_desktop_updater=False,
        auth_mode=settings.auth_mode,
        allowed_providers=providers,
    )


@router.get("/system/usage", response_model=UsageQuotaResponse)
def get_usage(
    settings: WebSettings = Depends(get_settings),
    repo: WebResearchRepository = Depends(get_repo),
) -> UsageQuotaResponse:
    paper_count, storage_used_bytes = repo.get_usage_stats()
    return UsageQuotaResponse(
        paper_count=paper_count,
        max_papers=settings.max_papers_per_user,
        storage_used_bytes=storage_used_bytes,
        max_storage_bytes=settings.max_user_storage_bytes,
        max_pdf_upload_bytes=settings.max_pdf_upload_bytes,
    )


@router.get("/config", response_model=WebConfigResponse)
def get_config(repo: WebResearchRepository = Depends(get_repo)) -> WebConfigResponse:
    return WebConfigResponse(**repo.get_user_settings())


@router.patch("/config", response_model=WebConfigResponse)
def patch_config(
    patch: WebConfigPatchRequest,
    repo: WebResearchRepository = Depends(get_repo),
) -> WebConfigResponse:
    patch_dict = patch.model_dump(exclude_none=True)
    if "llm_provider" in patch_dict:
        patch_dict["llm_provider"] = validate_cloud_provider(str(patch_dict["llm_provider"]))
    updated = repo.upsert_user_settings(patch_dict)
    return WebConfigResponse(**updated)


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
    request: Request,
    payload: ConnectionTestRequest | None = None,
    locale: Locale = Depends(get_request_locale),
    byok: RequestBYOKContext = Depends(get_byok),
    _user: AuthenticatedUser = Depends(get_current_user),
) -> ConnectionTestResponse:
    req = payload or ConnectionTestRequest()
    provider = validate_cloud_provider(req.llm_provider or byok.provider)
    base_url = provider_base_url(provider).rstrip("/")
    model = (req.llm_model or byok.model).strip()[:120]
    api_key = (
        req.llm_api_key.strip()
        if (req.llm_api_key and req.llm_api_key.strip())
        else byok.api_key
    )

    if not api_key:
        return ConnectionTestResponse(
            ok=False,
            provider=provider,
            base_url=base_url,
            latency_ms=0,
            available_models=[],
            model_found=None,
            message=t(locale, "err.byok_api_key_required"),
        )

    headers = {"Authorization": f"Bearer {api_key}"}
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
            last_error = redact_secrets(str(exc) or type(exc).__name__)[:160]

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


@router.post("/system/seed-demo", response_model=DemoSeedResponse)
def seed_demo_workspace(
    locale: Locale = Depends(get_request_locale),
    demo_service: DemoService = Depends(get_demo_service),
) -> DemoSeedResponse:
    return demo_service.seed_demo_workspace(locale=locale)
