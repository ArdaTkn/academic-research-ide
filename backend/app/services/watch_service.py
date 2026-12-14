from __future__ import annotations

import asyncio
from pathlib import Path

from app.core.config import Settings
from app.core.errors import BadRequestError
from app.core.i18n import Locale, t
from app.db.sqlite import ResearchRepository, utc_now_iso
from app.models.schemas import IngestionJob, WatchFolderScanResponse, WatchFolderStatusResponse
from app.pipeline.pdf_extractor import compute_sha256
from app.pipeline.worker import IngestionManager


class WatchFolderService:
    """Automatic background & on-demand scanner for the user's local PDF watch folder."""

    def __init__(
        self,
        *,
        settings: Settings,
        repo: ResearchRepository,
        manager: IngestionManager,
    ) -> None:
        self.settings = settings
        self.repo = repo
        self.manager = manager
        self._task: asyncio.Task[None] | None = None
        self._stop_event: asyncio.Event | None = None
        self._wake_event: asyncio.Event | None = None
        self._running: bool = False
        self._last_scan_at: str | None = None
        self._last_enqueued_count: int = 0
        self._total_enqueued_count: int = 0
        self._last_error: str | None = None

    async def start(self) -> None:
        if self._task is not None and not self._task.done():
            return
        self._stop_event = asyncio.Event()
        self._wake_event = asyncio.Event()
        self._running = True
        self._task = asyncio.create_task(self._loop(), name="watch-folder-scanner")

    async def stop(self) -> None:
        self._running = False
        if self._stop_event is not None:
            self._stop_event.set()
        if self._wake_event is not None:
            self._wake_event.set()
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

    def notify_config_changed(self) -> None:
        if self._wake_event is not None:
            self._wake_event.set()

    def scan_once(
        self,
        *,
        folder_override: str | None = None,
        project_id: str | None = None,
        locale: Locale = "en",
        strict: bool = True,
    ) -> WatchFolderScanResponse:
        raw_folder = (folder_override if folder_override is not None else self.settings.watch_folder_path) or ""
        cleaned = raw_folder.strip()
        if not cleaned:
            if strict:
                raise BadRequestError(
                    error_code="WATCH_FOLDER_NOT_CONFIGURED",
                    message=t(locale, "err.watch_folder_not_configured"),
                )
            return WatchFolderScanResponse(
                folder_path="",
                scanned_files=0,
                enqueued_count=0,
                skipped_existing_count=0,
                jobs=[],
            )

        folder = Path(cleaned).expanduser()
        if not folder.exists() or not folder.is_dir():
            self._last_error = f"Folder not found: {folder}"
            if strict:
                raise BadRequestError(
                    error_code="WATCH_FOLDER_NOT_FOUND",
                    message=t(locale, "err.watch_folder_not_found"),
                    details={"folder_path": str(folder)},
                )
            return WatchFolderScanResponse(
                folder_path=str(folder),
                scanned_files=0,
                enqueued_count=0,
                skipped_existing_count=0,
                jobs=[],
            )

        pdf_files = sorted(
            p for p in folder.iterdir() if p.is_file() and p.suffix.lower() == ".pdf"
        )
        active_paths = self.repo.list_active_job_paths()
        jobs: list[IngestionJob] = []
        skipped_existing = 0

        for pdf_path in pdf_files:
            try:
                resolved_str = str(pdf_path.resolve())
            except OSError:
                resolved_str = str(pdf_path)
            if str(pdf_path) in active_paths or resolved_str in active_paths:
                skipped_existing += 1
                continue
            try:
                sha = compute_sha256(pdf_path)
            except OSError:
                continue
            if self.repo.get_paper_by_hash(sha) is not None:
                skipped_existing += 1
                continue
            job = self.manager.enqueue_path(pdf_path, project_id=project_id, locale=locale)
            jobs.append(job)
            active_paths.add(str(pdf_path))
            active_paths.add(resolved_str)

        self._last_scan_at = utc_now_iso()
        self._last_enqueued_count = len(jobs)
        self._total_enqueued_count += len(jobs)
        self._last_error = None

        return WatchFolderScanResponse(
            folder_path=str(folder),
            scanned_files=len(pdf_files),
            enqueued_count=len(jobs),
            skipped_existing_count=skipped_existing,
            jobs=jobs,
        )

    def get_status(self) -> WatchFolderStatusResponse:
        raw_path = (self.settings.watch_folder_path or "").strip() or None
        folder_exists = False
        if raw_path:
            p = Path(raw_path).expanduser()
            folder_exists = p.exists() and p.is_dir()
        return WatchFolderStatusResponse(
            enabled=bool(self.settings.watch_folder_enabled),
            folder_path=raw_path,
            folder_exists=folder_exists,
            interval_sec=max(5, int(self.settings.watch_folder_interval_sec or 30)),
            running=bool(self._running and self.settings.watch_folder_enabled and raw_path and folder_exists),
            last_scan_at=self._last_scan_at,
            last_enqueued_count=self._last_enqueued_count,
            total_enqueued_count=self._total_enqueued_count,
            last_error=self._last_error,
        )

    async def _loop(self) -> None:
        assert self._stop_event is not None and self._wake_event is not None
        while not self._stop_event.is_set():
            interval = max(5, int(self.settings.watch_folder_interval_sec or 30))
            self._wake_event.clear()
            try:
                await asyncio.wait_for(self._wake_event.wait(), timeout=float(interval))
                continue
            except asyncio.TimeoutError:
                pass
            except asyncio.CancelledError:
                break
            if self.settings.watch_folder_enabled and (self.settings.watch_folder_path or "").strip():
                try:
                    self.scan_once(locale=self.settings.ui_locale, strict=False)
                except Exception as exc:
                    self._last_error = str(exc) or type(exc).__name__
