from __future__ import annotations

import hashlib
import logging
import re
import time
from collections import deque
from pathlib import Path
from typing import Any

from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.db.database import DatabaseAdapter
from app.models.schemas import ApiError

_FILENAME_SAFE_RE = re.compile(r"[^A-Za-z0-9._-]+")
_CSV_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")
_SECRET_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"Bearer\s+[A-Za-z0-9._\-+/=]+", re.IGNORECASE), "Bearer [REDACTED]"),
    (re.compile(r"\bsk-[A-Za-z0-9_-]{10,}"), "sk-[REDACTED]"),
    (re.compile(r"\bAIza[A-Za-z0-9_-]{20,}"), "AIza[REDACTED]"),
    (re.compile(r"\bgsk_[A-Za-z0-9_-]{10,}"), "gsk_[REDACTED]"),
    (re.compile(r"\bvercel_blob_rw_[A-Za-z0-9_-]+"), "vercel_blob_rw_[REDACTED]"),
    (re.compile(r"\bsb_secret_[A-Za-z0-9_-]+"), "sb_secret_[REDACTED]"),
    (re.compile(r"(postgres(?:ql)?://)[^@\s]+@", re.IGNORECASE), r"\1[REDACTED]@"),
    (re.compile(r"((?:api[_-]?key|token|access_token)=)[^&\s]+", re.IGNORECASE), r"\1[REDACTED]"),
)
_INTERNAL_ERROR_DETAIL_KEYS = frozenset(
    {"error", "url", "base_url", "storage_key", "exception_type", "raw_preview", "detail"}
)
_logger = logging.getLogger("app.security")

_EXEMPT_RATE_LIMIT_PATHS = frozenset(
    {
        "/api/v1/health",
        "/api/v1/system/capabilities",
    }
)
_HEAVY_PREFIXES = (
    "/api/v1/publishing/check",
    "/api/v1/publishing/sync",
    "/api/v1/publishing/deposit/",
    "/api/v1/publishing/package",
    "/api/v1/autopilot/harvest",
    "/api/v1/autopilot/import",
    "/api/v1/autopilot/synthesize",
    "/api/v1/autopilot/generate-draft",
    "/api/v1/autopilot/match-journals",
    "/api/v1/autopilot/pre-review",
    "/api/v1/system/seed-demo",
    "/api/v1/config/test",
)


def redact_secrets(value: str) -> str:
    """Mask bearer tokens, provider API keys, blob/service secrets, and DB credentials."""
    out = value
    for pattern, replacement in _SECRET_PATTERNS:
        out = pattern.sub(replacement, out)
    return out


def _sanitize_value(value: Any) -> Any:
    if isinstance(value, str):
        return redact_secrets(value)
    if isinstance(value, list):
        return [_sanitize_value(item) for item in value]
    if isinstance(value, dict):
        return {k: _sanitize_value(v) for k, v in value.items()}
    return value


def sanitize_error_details(details: dict[str, Any], *, is_prod: bool) -> dict[str, Any]:
    """Strip internal error metadata in production and redact secrets in all environments."""
    cleaned: dict[str, Any] = {}
    for key, val in (details or {}).items():
        if is_prod and key in _INTERNAL_ERROR_DETAIL_KEYS:
            continue
        cleaned[key] = _sanitize_value(val)
    return cleaned


def sanitize_download_filename(raw: str | None, fallback: str = "download") -> str:
    """Strip path traversal, CR/LF, quotes, and unsafe chars from Content-Disposition filenames."""
    base = Path((raw or "").replace("\r", "").replace("\n", "")).name
    cleaned = _FILENAME_SAFE_RE.sub("_", base).strip("._- ")
    if not cleaned:
        return fallback
    return cleaned[:100]


def sanitize_csv_cell(value: Any) -> Any:
    """Neutralize spreadsheet formula injection prefixes (=, +, -, @, tab, CR)."""
    if isinstance(value, str) and value:
        stripped = value.lstrip(" ")
        if stripped and stripped[0] in _CSV_FORMULA_PREFIXES:
            return f"'{value}"
    return value


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Attach baseline HTTP security headers to all backend responses."""

    async def dispatch(self, request: Request, call_next: Any) -> Any:
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        if "Cache-Control" not in response.headers:
            response.headers["Cache-Control"] = "no-store"
        return response


def _classify_rate_limit_bucket(path: str) -> tuple[str, int]:
    if path.startswith(_HEAVY_PREFIXES):
        return "heavy", 20
    if path.startswith("/api/v1/papers/ingest") or path.endswith("/page-render") or path.endswith("/reprocess"):
        return "pdf", 60
    return "general", 180


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Lightweight in-memory sliding-window rate limiter for API routes (60s window)."""

    def __init__(self, app: Any, *, window_seconds: float = 60.0) -> None:
        super().__init__(app)
        self.window_seconds = window_seconds
        self._hits: dict[tuple[str, str], deque[float]] = {}

    def _client_key(self, request: Request) -> str:
        xff = (request.headers.get("X-Forwarded-For") or "").split(",")[0].strip()
        ip = xff or (request.client.host if request.client else "unknown")
        auth = (request.headers.get("Authorization") or "").strip()
        if auth:
            digest = hashlib.sha256(auth.encode("utf-8")).hexdigest()[:12]
            return f"{ip}:{digest}"
        dev_uid = (request.headers.get("X-Dev-User-Id") or "").strip()
        if dev_uid:
            return f"{ip}:dev:{dev_uid[:24]}"
        return ip

    def _prune(self, now: float) -> None:
        cutoff = now - self.window_seconds
        stale_keys = [
            key for key, dq in self._hits.items() if not dq or dq[-1] <= cutoff
        ]
        for key in stale_keys:
            self._hits.pop(key, None)

    async def dispatch(self, request: Request, call_next: Any) -> Any:
        settings = getattr(request.app.state, "settings", None)
        if settings is not None and not getattr(settings, "rate_limit_enabled", True):
            return await call_next(request)

        path = request.url.path
        if request.method == "OPTIONS" or not path.startswith("/api/v1/") or path in _EXEMPT_RATE_LIMIT_PATHS:
            return await call_next(request)

        bucket, limit = _classify_rate_limit_bucket(path)
        now = time.monotonic()
        cutoff = now - self.window_seconds
        if len(self._hits) > 2048:
            self._prune(now)

        key = (self._client_key(request), bucket)
        dq = self._hits.setdefault(key, deque())
        while dq and dq[0] <= cutoff:
            dq.popleft()

        if len(dq) >= limit:
            retry_after = max(1, int(round(self.window_seconds - (now - dq[0]))))
            payload = ApiError(
                error_code="RATE_LIMITED",
                message="Too many requests. Please slow down.",
                details={"retry_after_seconds": retry_after},
                request_id=getattr(request.state, "request_id", None),
            )
            return JSONResponse(
                status_code=429,
                content=payload.model_dump(),
                headers={"Retry-After": str(retry_after)},
            )

        dq.append(now)
        return await call_next(request)


def fail_stale_jobs(db: DatabaseAdapter) -> int:
    """Mark jobs stranded in active states after a server restart as failed."""
    msg = "Interrupted by server restart — please re-upload or retry."
    try:
        with db.connect() as conn:
            cursor = conn.execute(
                """
                UPDATE ingestion_jobs
                SET status = 'failed', error_detail = ?
                WHERE status IN ('queued', 'extracting_text', 'parsing_llm', 'indexing_vectors')
                """,
                (msg,),
            )
            return int(getattr(cursor, "rowcount", 0) or 0)
    except Exception as exc:
        _logger.warning("Could not clean stale ingestion jobs on startup: %s", type(exc).__name__)
        return 0
