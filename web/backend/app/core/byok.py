from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal

from fastapi import Request

from app.core.errors import BadRequestError
from app.core.i18n import Locale, t
from app.db.vector_store import EmbeddingProvider, LocalHashEmbedder, OpenAICompatibleEmbedder
from app.pipeline.llm_extractor import LLMExtractor, OpenAICompatibleLLMExtractor
from app.services.chat_client import ChatLLMClient, OpenAICompatibleChatClient

ALLOWED_CLOUD_PROVIDERS: dict[str, dict[str, str]] = {
    "openai": {
        "label": "OpenAI",
        "base_url": "https://api.openai.com/v1",
        "default_model": "gpt-4o-mini",
    },
    "gemini": {
        "label": "Gemini",
        "base_url": "https://generativelanguage.googleapis.com/v1beta/openai",
        "default_model": "gemini-2.5-flash",
    },
    "groq": {
        "label": "Groq",
        "base_url": "https://api.groq.com/openai/v1",
        "default_model": "llama-3.3-70b-versatile",
    },
    "openrouter": {
        "label": "OpenRouter",
        "base_url": "https://openrouter.ai/api/v1",
        "default_model": "openai/gpt-4o-mini",
    },
}

DEFAULT_CLOUD_PROVIDER = "gemini"


@dataclass(frozen=True, slots=True)
class RequestBYOKContext:
    ai_mode: Literal["ai", "library_only"]
    provider: str
    base_url: str
    model: str
    api_key: str
    embedding_provider: Literal["local_hash", "openai_compatible"]


def validate_cloud_provider(provider: str) -> str:
    cleaned = provider.strip().lower()
    if cleaned not in ALLOWED_CLOUD_PROVIDERS:
        raise BadRequestError(
            error_code="BYOK_PROVIDER_NOT_ALLOWED",
            message="Selected LLM provider is not permitted in the web version.",
            details={
                "provider": provider,
                "allowed_providers": sorted(ALLOWED_CLOUD_PROVIDERS.keys()),
            },
        )
    return cleaned


def provider_base_url(provider: str) -> str:
    valid = validate_cloud_provider(provider)
    return ALLOWED_CLOUD_PROVIDERS[valid]["base_url"]


def provider_default_model(provider: str) -> str:
    valid = validate_cloud_provider(provider)
    return ALLOWED_CLOUD_PROVIDERS[valid]["default_model"]


def resolve_byok_context(request: Request, user_prefs: dict[str, Any]) -> RequestBYOKContext:
    raw_ai_mode = (request.headers.get("X-AI-Mode") or str(user_prefs.get("ai_mode") or "ai")).strip().lower()
    ai_mode: Literal["ai", "library_only"] = "library_only" if raw_ai_mode == "library_only" else "ai"

    raw_provider = (
        request.headers.get("X-LLM-Provider")
        or str(user_prefs.get("llm_provider") or DEFAULT_CLOUD_PROVIDER)
    )
    provider = validate_cloud_provider(raw_provider)
    base_url = ALLOWED_CLOUD_PROVIDERS[provider]["base_url"]

    raw_model = (
        request.headers.get("X-LLM-Model")
        or str(user_prefs.get("llm_model") or ALLOWED_CLOUD_PROVIDERS[provider]["default_model"])
    ).strip()
    if not raw_model:
        raw_model = ALLOWED_CLOUD_PROVIDERS[provider]["default_model"]
    model = raw_model[:120]

    api_key = (request.headers.get("X-LLM-Api-Key") or "").strip()

    raw_embed = (
        request.headers.get("X-Embedding-Provider")
        or str(user_prefs.get("embedding_provider") or "local_hash")
    ).strip().lower()
    embedding_provider: Literal["local_hash", "openai_compatible"] = (
        "openai_compatible" if raw_embed == "openai_compatible" else "local_hash"
    )

    return RequestBYOKContext(
        ai_mode=ai_mode,
        provider=provider,
        base_url=base_url,
        model=model,
        api_key=api_key,
        embedding_provider=embedding_provider,
    )


def require_ai_key(byok: RequestBYOKContext, locale: Locale) -> None:
    if byok.ai_mode == "ai" and not byok.api_key:
        raise BadRequestError(
            error_code="BYOK_API_KEY_REQUIRED",
            message=t(locale, "err.byok_api_key_required"),
            details={"provider": byok.provider},
        )


def build_request_llm_extractor(byok: RequestBYOKContext) -> LLMExtractor:
    return OpenAICompatibleLLMExtractor(
        base_url=byok.base_url,
        model=byok.model,
        api_key=byok.api_key,
    )


def build_request_chat_client(byok: RequestBYOKContext) -> ChatLLMClient:
    return OpenAICompatibleChatClient(
        base_url=byok.base_url,
        model=byok.model,
        api_key=byok.api_key,
    )


def build_request_embedder(byok: RequestBYOKContext, *, dim: int = 384) -> EmbeddingProvider:
    if byok.embedding_provider == "openai_compatible" and byok.api_key and byok.provider == "openai":
        return OpenAICompatibleEmbedder(
            base_url=byok.base_url,
            model="text-embedding-3-small",
            api_key=byok.api_key,
            dim=dim,
        )
    return LocalHashEmbedder(dim=dim)
