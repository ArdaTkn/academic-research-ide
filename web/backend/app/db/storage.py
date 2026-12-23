from __future__ import annotations

import os
from pathlib import Path
from typing import Protocol

import httpx

from app.core.errors import NotFoundError, ServiceUnavailableError


class PdfStorage(Protocol):
    def save_pdf(self, user_id: str, paper_id: str, data: bytes) -> str: ...
    def read_pdf(self, storage_key: str) -> bytes: ...
    def delete_pdf(self, storage_key: str) -> None: ...


def _sanitize_key_segment(raw: str) -> str:
    cleaned = "".join(ch for ch in raw if ch.isalnum() or ch in ("-", "_"))
    return cleaned or "item"


class LocalPdfStorage:
    """Local dev & pytest PDF storage scoped by user_id."""

    def __init__(self, root_dir: Path) -> None:
        self.root_dir = root_dir.resolve()
        self.root_dir.mkdir(parents=True, exist_ok=True)

    def _resolve_safe(self, storage_key: str) -> Path:
        candidate = (self.root_dir / storage_key.lstrip("/")).resolve()
        try:
            candidate.relative_to(self.root_dir)
        except ValueError as exc:
            raise NotFoundError(
                error_code="PDF_FILE_MISSING",
                message="Invalid PDF storage key.",
            ) from exc
        return candidate

    def save_pdf(self, user_id: str, paper_id: str, data: bytes) -> str:
        safe_user = _sanitize_key_segment(user_id)
        safe_paper = _sanitize_key_segment(paper_id)
        key = f"{safe_user}/{safe_paper}.pdf"
        dest = self._resolve_safe(key)
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)
        return key

    def read_pdf(self, storage_key: str) -> bytes:
        path = self._resolve_safe(storage_key)
        if not path.exists() or not path.is_file():
            raise NotFoundError(
                error_code="PDF_FILE_MISSING",
                message="The PDF file could not be found in storage.",
                details={"storage_key": storage_key},
            )
        return path.read_bytes()

    def delete_pdf(self, storage_key: str) -> None:
        try:
            path = self._resolve_safe(storage_key)
            if path.exists() and path.is_file():
                path.unlink()
        except Exception:
            pass


class SupabasePdfStorage:
    """Supabase Storage REST adapter (uses service role key on private bucket)."""

    def __init__(
        self,
        *,
        supabase_url: str,
        service_role_key: str,
        bucket: str = "papers",
        timeout_seconds: float = 30.0,
    ) -> None:
        self.supabase_url = supabase_url.strip().rstrip("/")
        self.service_role_key = service_role_key.strip()
        self.bucket = bucket.strip() or "papers"
        self.timeout_seconds = timeout_seconds

    def _headers(self, content_type: str | None = None) -> dict[str, str]:
        headers = {
            "Authorization": f"Bearer {self.service_role_key}",
            "apikey": self.service_role_key,
        }
        if content_type:
            headers["Content-Type"] = content_type
        return headers

    def save_pdf(self, user_id: str, paper_id: str, data: bytes) -> str:
        safe_user = _sanitize_key_segment(user_id)
        safe_paper = _sanitize_key_segment(paper_id)
        key = f"{safe_user}/{safe_paper}.pdf"
        url = f"{self.supabase_url}/storage/v1/object/{self.bucket}/{key}"
        headers = self._headers("application/pdf")
        headers["x-upsert"] = "true"
        try:
            with httpx.Client(timeout=self.timeout_seconds) as client:
                resp = client.post(url, headers=headers, content=data)
                resp.raise_for_status()
        except httpx.HTTPError as exc:
            raise ServiceUnavailableError(
                error_code="SERVICE_UNAVAILABLE",
                message="Failed to store PDF in Supabase Storage.",
                details={"error": str(exc)},
            ) from exc
        return key

    def read_pdf(self, storage_key: str) -> bytes:
        clean_key = storage_key.lstrip("/")
        url = f"{self.supabase_url}/storage/v1/object/{self.bucket}/{clean_key}"
        try:
            with httpx.Client(timeout=self.timeout_seconds) as client:
                resp = client.get(url, headers=self._headers())
                if resp.status_code in (400, 404):
                    raise NotFoundError(
                        error_code="PDF_FILE_MISSING",
                        message="The PDF file could not be found in cloud storage.",
                        details={"storage_key": storage_key},
                    )
                resp.raise_for_status()
                return resp.content
        except NotFoundError:
            raise
        except httpx.HTTPError as exc:
            raise ServiceUnavailableError(
                error_code="SERVICE_UNAVAILABLE",
                message="Failed to read PDF from Supabase Storage.",
                details={"error": str(exc)},
            ) from exc

    def delete_pdf(self, storage_key: str) -> None:
        clean_key = storage_key.lstrip("/")
        url = f"{self.supabase_url}/storage/v1/object/{self.bucket}"
        try:
            with httpx.Client(timeout=self.timeout_seconds) as client:
                client.request(
                    "DELETE",
                    url,
                    headers=self._headers("application/json"),
                    json={"prefixes": [clean_key]},
                )
        except Exception:
            pass


class VercelBlobPdfStorage:
    """Vercel Blob private storage adapter using the official vercel-blob SDK."""

    def __init__(self, *, token: str, key_prefix: str = "papers") -> None:
        self.token = token.strip()
        self.key_prefix = _sanitize_key_segment(key_prefix.strip("/")) or "papers"
        if self.token and not os.environ.get("BLOB_READ_WRITE_TOKEN"):
            os.environ["BLOB_READ_WRITE_TOKEN"] = self.token

    def save_pdf(self, user_id: str, paper_id: str, data: bytes) -> str:
        from vercel.blob import sync as blob

        safe_user = _sanitize_key_segment(user_id)
        safe_paper = _sanitize_key_segment(paper_id)
        key = f"{self.key_prefix}/{safe_user}/{safe_paper}.pdf"
        try:
            uploaded = blob.put_blob(
                key,
                data,
                access="private",
                content_type="application/pdf",
                add_random_suffix=False,
                allow_overwrite=True,
            )
        except Exception as exc:
            raise ServiceUnavailableError(
                error_code="SERVICE_UNAVAILABLE",
                message="Failed to store PDF in Vercel Blob storage.",
                details={"error": str(exc)},
            ) from exc
        return uploaded.url or key

    def read_pdf(self, storage_key: str) -> bytes:
        from vercel.blob import BlobNotFoundError
        from vercel.blob import sync as blob

        try:
            result = blob.get_blob(storage_key, access="private")
        except BlobNotFoundError as exc:
            raise NotFoundError(
                error_code="PDF_FILE_MISSING",
                message="The PDF file could not be found in cloud storage.",
                details={"storage_key": storage_key},
            ) from exc
        except Exception as exc:
            raise ServiceUnavailableError(
                error_code="SERVICE_UNAVAILABLE",
                message="Failed to read PDF from Vercel Blob storage.",
                details={"error": str(exc)},
            ) from exc
        return bytes(result.body)

    def delete_pdf(self, storage_key: str) -> None:
        from vercel.blob import sync as blob

        try:
            blob.delete_blob(storage_key)
        except Exception:
            pass
