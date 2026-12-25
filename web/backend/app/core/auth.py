from __future__ import annotations

import hashlib
import time
from dataclasses import dataclass

import httpx
import jwt
from fastapi import Request

from app.core.config import WebSettings
from app.core.errors import UnauthorizedError


ALLOWED_ASYMMETRIC_ALGS = frozenset({"RS256", "ES256"})


@dataclass(frozen=True, slots=True)
class AuthenticatedUser:
    user_id: str
    email: str | None = None


class SupabaseJWTVerifier:
    """Verifies Supabase Access JWTs using JWKS (RS256/ES256), HS256 secret, or /auth/v1/user."""

    def __init__(
        self,
        *,
        supabase_url: str,
        jwt_secret: str,
        supabase_anon_key: str = "",
        cache_ttl_seconds: float = 15.0,
    ) -> None:
        self.supabase_url = supabase_url.strip().rstrip("/")
        self.jwt_secret = jwt_secret.strip()
        self.supabase_anon_key = supabase_anon_key.strip()
        self.cache_ttl_seconds = cache_ttl_seconds
        self._jwk_client: jwt.PyJWKClient | None = None
        self._token_cache: dict[str, tuple[float, AuthenticatedUser]] = {}

    def _get_jwk_client(self) -> jwt.PyJWKClient:
        if self._jwk_client is None:
            if not self.supabase_url:
                raise UnauthorizedError(
                    error_code="AUTH_INVALID_TOKEN",
                    message="Supabase URL is not configured for JWKS verification.",
                )
            jwks_url = f"{self.supabase_url}/auth/v1/.well-known/jwks.json"
            self._jwk_client = jwt.PyJWKClient(jwks_url, cache_keys=True)
        return self._jwk_client

    def _verify_via_supabase_auth_api(self, raw_token: str) -> AuthenticatedUser:
        token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
        now = time.monotonic()
        cached = self._token_cache.get(token_hash)
        if cached and cached[0] > now:
            return cached[1]

        url = f"{self.supabase_url}/auth/v1/user"
        headers = {
            "apikey": self.supabase_anon_key,
            "Authorization": f"Bearer {raw_token}",
        }
        try:
            with httpx.Client(timeout=8.0) as client:
                resp = client.get(url, headers=headers)
        except httpx.HTTPError as exc:
            raise UnauthorizedError(
                error_code="AUTH_INVALID_TOKEN",
                message="Could not reach Supabase Auth verification endpoint.",
            ) from exc

        if resp.status_code != 200:
            raise UnauthorizedError(
                error_code="AUTH_INVALID_TOKEN",
                message="Invalid or expired Supabase session token.",
            )

        data = resp.json()
        user_id = str(data.get("id") or "").strip()
        if not user_id:
            raise UnauthorizedError(
                error_code="AUTH_INVALID_TOKEN",
                message="Supabase Auth response did not include a user id.",
            )
        email_raw = data.get("email")
        email = str(email_raw).strip() if isinstance(email_raw, str) and email_raw.strip() else None
        user = AuthenticatedUser(user_id=user_id, email=email)
        self._token_cache[token_hash] = (now + self.cache_ttl_seconds, user)
        if len(self._token_cache) > 512:
            expired = [k for k, (exp, _) in self._token_cache.items() if exp <= now]
            for k in expired:
                self._token_cache.pop(k, None)
        return user

    def verify(self, token: str) -> AuthenticatedUser:
        if not token or not token.strip():
            raise UnauthorizedError(error_code="AUTH_REQUIRED", message="Missing bearer token.")

        raw_token = token.strip()
        try:
            header = jwt.get_unverified_header(raw_token)
        except jwt.PyJWTError as exc:
            raise UnauthorizedError(
                error_code="AUTH_INVALID_TOKEN",
                message="Malformed JWT header.",
            ) from exc

        alg = str(header.get("alg") or "").upper()
        expected_issuer = f"{self.supabase_url}/auth/v1" if self.supabase_url else None
        decode_kwargs: dict[str, object] = {
            "audience": "authenticated",
            "options": {"verify_aud": True, "require": ["sub", "exp"]},
        }
        if expected_issuer:
            decode_kwargs["issuer"] = expected_issuer
        try:
            if alg in ALLOWED_ASYMMETRIC_ALGS:
                signing_key = self._get_jwk_client().get_signing_key_from_jwt(raw_token)
                payload = jwt.decode(
                    raw_token,
                    signing_key.key,
                    algorithms=[alg],
                    **decode_kwargs,  # type: ignore[arg-type]
                )
            elif alg == "HS256":
                if self.jwt_secret:
                    payload = jwt.decode(
                        raw_token,
                        self.jwt_secret,
                        algorithms=["HS256"],
                        **decode_kwargs,  # type: ignore[arg-type]
                    )
                elif self.supabase_url and self.supabase_anon_key:
                    return self._verify_via_supabase_auth_api(raw_token)
                else:
                    raise UnauthorizedError(
                        error_code="AUTH_INVALID_TOKEN",
                        message="Supabase JWT secret is not configured.",
                    )
            else:
                raise UnauthorizedError(
                    error_code="AUTH_INVALID_TOKEN",
                    message=f"Unsupported JWT algorithm: {alg or 'none'}",
                )
        except UnauthorizedError:
            raise
        except jwt.PyJWTError as exc:
            raise UnauthorizedError(
                error_code="AUTH_INVALID_TOKEN",
                message="Invalid or expired session token.",
            ) from exc

        user_id = str(payload.get("sub") or "").strip()
        if not user_id:
            raise UnauthorizedError(
                error_code="AUTH_INVALID_TOKEN",
                message="Token does not contain a subject (sub) claim.",
            )
        email_raw = payload.get("email")
        email = str(email_raw).strip() if isinstance(email_raw, str) and email_raw.strip() else None
        return AuthenticatedUser(user_id=user_id, email=email)


def get_current_user(request: Request) -> AuthenticatedUser:
    cached = getattr(request.state, "current_user", None)
    if isinstance(cached, AuthenticatedUser):
        return cached

    settings: WebSettings = request.app.state.settings
    if settings.auth_mode == "dev" and settings.app_env != "production":
        dev_uid = (request.headers.get("X-Dev-User-Id") or "dev-user").strip() or "dev-user"
        dev_email = (request.headers.get("X-Dev-User-Email") or "dev@local.test").strip() or None
        user = AuthenticatedUser(user_id=dev_uid, email=dev_email)
        request.state.current_user = user
        return user

    auth_header = request.headers.get("Authorization") or ""
    if not auth_header.lower().startswith("bearer "):
        raise UnauthorizedError(
            error_code="AUTH_REQUIRED",
            message="Missing Authorization Bearer token.",
        )

    token = auth_header[7:].strip()
    verifier: SupabaseJWTVerifier = request.app.state.jwt_verifier
    user = verifier.verify(token)
    request.state.current_user = user
    return user
