from __future__ import annotations

import json
import re
from typing import Any, Protocol

import httpx

from app.core.errors import ServiceUnavailableError


class ChatLLMClient(Protocol):
    model_name: str

    def complete(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        json_mode: bool = False,
        temperature: float = 0.2,
    ) -> str:
        ...


_THINK_BLOCK_RE = re.compile(r"<think>.*?</think>", re.DOTALL | re.IGNORECASE)


def extract_json_object(raw_text: str) -> dict[str, Any] | None:
    """Extract a JSON dict from raw LLM output, tolerating reasoning blocks and Markdown code fences."""
    cleaned = _THINK_BLOCK_RE.sub("", raw_text).strip()
    fence = re.match(r"^```(?:json)?\s*(.*?)\s*```$", cleaned, re.DOTALL | re.IGNORECASE)
    if fence:
        cleaned = fence.group(1).strip()
    try:
        parsed = json.loads(cleaned)
        return parsed if isinstance(parsed, dict) else None
    except ValueError:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end > start:
            try:
                parsed = json.loads(cleaned[start : end + 1])
                return parsed if isinstance(parsed, dict) else None
            except ValueError:
                return None
    return None


class OpenAICompatibleChatClient:
    """Synchronous OpenAI-compatible Chat Completions client (Ollama, LM Studio, OpenAI)."""

    def __init__(
        self,
        *,
        base_url: str,
        model: str,
        api_key: str = "",
        timeout_seconds: float = 90.0,
        http_client: httpx.Client | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.model_name = model
        self.api_key = api_key
        self.timeout_seconds = timeout_seconds
        self._http_client = http_client

    def complete(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        json_mode: bool = False,
        temperature: float = 0.2,
    ) -> str:
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        if "openrouter.ai" in self.base_url.lower():
            headers["HTTP-Referer"] = "https://github.com/ArdaTkn/academic-research-ide"
            headers["X-Title"] = "Academic Research IDE"
        url = f"{self.base_url}/chat/completions"
        payload: dict[str, Any] = {
            "model": self.model_name,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": temperature,
        }
        if json_mode:
            payload["response_format"] = {"type": "json_object"}

        def _post(body: dict[str, Any]) -> httpx.Response:
            if self._http_client is not None:
                return self._http_client.post(url, headers=headers, json=body, timeout=self.timeout_seconds)
            with httpx.Client(timeout=self.timeout_seconds) as client:
                return client.post(url, headers=headers, json=body)

        try:
            resp = _post(payload)
            if json_mode and resp.status_code == 400:
                # Bazı yerel sağlayıcılar response_format={"type":"json_object"} desteklemez
                fallback_payload = {k: v for k, v in payload.items() if k != "response_format"}
                resp = _post(fallback_payload)
            resp.raise_for_status()
            data = resp.json()
        except httpx.HTTPError as exc:
            raise ServiceUnavailableError(
                error_code="LLM_SERVICE_UNAVAILABLE",
                message="LLM sohbet servisine ulaşılamadı.",
                details={"url": url, "model": self.model_name, "error": str(exc)},
            ) from exc
        except ValueError as exc:
            raise ServiceUnavailableError(
                error_code="LLM_INVALID_RESPONSE",
                message="LLM yanıtı geçerli JSON içermiyor.",
                details={"error": str(exc)},
            ) from exc

        choices = data.get("choices") if isinstance(data, dict) else None
        if not isinstance(choices, list) or not choices:
            raise ServiceUnavailableError(
                error_code="LLM_EMPTY_RESPONSE",
                message="LLM boş yanıt döndürdü.",
            )
        msg = choices[0].get("message") if isinstance(choices[0], dict) else None
        content = msg.get("content") if isinstance(msg, dict) else None
        if not isinstance(content, str) or not content.strip():
            raise ServiceUnavailableError(
                error_code="LLM_EMPTY_RESPONSE",
                message="LLM metin içeriği döndürmedi.",
            )
        stripped = _THINK_BLOCK_RE.sub("", content).strip()
        return stripped if stripped else content.strip()
