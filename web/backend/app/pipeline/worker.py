from __future__ import annotations

import asyncio
import inspect
import json
import logging
from collections.abc import AsyncIterator
from pathlib import Path

from app.core.errors import AppError, NotFoundError
from app.core.i18n import Locale, t
from app.core.security import redact_secrets, sanitize_error_details
from app.db.database import DatabaseAdapter
from app.db.repository import WebResearchRepository, utc_now_iso
from app.db.storage import PdfStorage
from app.db.vector_store import EmbeddingProvider, LocalHashEmbedder, WebVectorStore
from app.models.schemas import IngestionJob, IngestionStatus, JobStatus
from app.pipeline.grounding import ground_extraction_payload
from app.pipeline.llm_extractor import LLMExtractor, validate_payload_against_document
from app.pipeline.pdf_extractor import build_library_only_payload, chunk_document, extract_pdf_bytes


class WebIngestionManager:
    """User-scoped async PDF extraction, BYOK LLM parsing, DB persistence, and pgvector indexing."""

    def __init__(
        self,
        *,
        db: DatabaseAdapter,
        storage: PdfStorage,
        embedding_dim: int = 384,
        max_concurrency: int = 2,
    ) -> None:
        self.db = db
        self.storage = storage
        self.embedding_dim = embedding_dim
        self._semaphore = asyncio.Semaphore(max(1, max_concurrency))
        self._subscribers: dict[tuple[str, str], list[asyncio.Queue[IngestionJob | None]]] = {}
        self._tasks: set[asyncio.Task[None]] = set()

    def _emit(self, user_id: str, job: IngestionJob) -> None:
        key = (user_id, job.id)
        queues = self._subscribers.get(key, [])
        for q in queues:
            q.put_nowait(job)
        if job.status in (JobStatus.COMPLETED, JobStatus.FAILED):
            for q in queues:
                q.put_nowait(None)

    async def subscribe(self, user_id: str, job_id: str) -> AsyncIterator[str]:
        repo = WebResearchRepository(self.db, user_id)
        job = repo.get_job(job_id)
        key = (user_id, job_id)
        queue: asyncio.Queue[IngestionJob | None] = asyncio.Queue()
        self._subscribers.setdefault(key, []).append(queue)
        try:
            yield f"event: status\ndata: {job.model_dump_json()}\n\n"
            if job.status in (JobStatus.COMPLETED, JobStatus.FAILED):
                return
            while True:
                item = await queue.get()
                if item is None:
                    break
                yield f"event: status\ndata: {item.model_dump_json()}\n\n"
                if item.status in (JobStatus.COMPLETED, JobStatus.FAILED):
                    break
        finally:
            subs = self._subscribers.get(key, [])
            if queue in subs:
                subs.remove(queue)
            if not subs and key in self._subscribers:
                self._subscribers.pop(key, None)

    def enqueue_bytes(
        self,
        *,
        user_id: str,
        filename: str,
        pdf_bytes: bytes,
        llm_extractor: LLMExtractor,
        embedder: EmbeddingProvider,
        ai_mode: str = "ai",
        reprocess_paper_id: str | None = None,
        project_id: str | None = None,
        locale: Locale = "en",
        allow_scanned: bool = False,
    ) -> IngestionJob:
        safe_name = Path(filename or "document.pdf").name or "document.pdf"
        repo = WebResearchRepository(self.db, user_id)
        job = repo.create_job(safe_name, paper_id=reprocess_paper_id)
        task = asyncio.create_task(
            self.process_job(
                user_id=user_id,
                job_id=job.id,
                filename=safe_name,
                pdf_bytes=pdf_bytes,
                llm_extractor=llm_extractor,
                embedder=embedder,
                ai_mode=ai_mode,
                reprocess_paper_id=reprocess_paper_id,
                project_id=project_id,
                locale=locale,
                allow_scanned=allow_scanned,
            )
        )
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return job

    async def process_job(
        self,
        *,
        user_id: str,
        job_id: str,
        filename: str,
        pdf_bytes: bytes,
        llm_extractor: LLMExtractor,
        embedder: EmbeddingProvider,
        ai_mode: str = "ai",
        reprocess_paper_id: str | None = None,
        project_id: str | None = None,
        locale: Locale = "en",
        allow_scanned: bool = False,
    ) -> IngestionJob:
        async with self._semaphore:
            return await self._process_job_inner(
                user_id=user_id,
                job_id=job_id,
                filename=filename,
                pdf_bytes=pdf_bytes,
                llm_extractor=llm_extractor,
                embedder=embedder,
                ai_mode=ai_mode,
                reprocess_paper_id=reprocess_paper_id,
                project_id=project_id,
                locale=locale,
                allow_scanned=allow_scanned,
            )

    async def _process_job_inner(
        self,
        *,
        user_id: str,
        job_id: str,
        filename: str,
        pdf_bytes: bytes,
        llm_extractor: LLMExtractor,
        embedder: EmbeddingProvider,
        ai_mode: str,
        reprocess_paper_id: str | None,
        project_id: str | None,
        locale: Locale,
        allow_scanned: bool,
    ) -> IngestionJob:
        repo = WebResearchRepository(self.db, user_id)
        vector_store = WebVectorStore(self.db, user_id, embedding_dim=self.embedding_dim)
        paper_id: str | None = reprocess_paper_id

        try:
            job = repo.update_job(
                job_id,
                status=JobStatus.EXTRACTING_TEXT,
                progress_percent=15,
                current_stage_message=t(locale, "job.extracting_text"),
                started_at=utc_now_iso(),
            )
            self._emit(user_id, job)

            allow_scanned_effective = allow_scanned or ai_mode == "library_only"
            doc = await asyncio.to_thread(
                extract_pdf_bytes,
                pdf_bytes,
                filename,
                allow_scanned=allow_scanned_effective,
            )

            if reprocess_paper_id is None:
                existing = repo.get_paper_by_hash(doc.file_hash_sha256)
                if existing is not None and existing.ingestion_status == IngestionStatus.COMPLETED:
                    raise AppError(
                        status_code=409,
                        error_code="DUPLICATE_PAPER",
                        message=t(locale, "err.duplicate_paper"),
                        details={"existing_paper_id": existing.id, "file_hash_sha256": doc.file_hash_sha256},
                    )
                if existing is not None and existing.ingestion_status in (
                    IngestionStatus.FAILED,
                    IngestionStatus.PENDING,
                    IngestionStatus.PARTIAL,
                ):
                    paper_id = existing.id

            paper = repo.create_or_reset_paper_stub(
                file_path=filename,
                file_hash_sha256=doc.file_hash_sha256,
                page_count=doc.page_count,
                title_hint=Path(filename).stem or "Untitled Paper",
                paper_id=paper_id,
                file_size_bytes=len(pdf_bytes),
            )
            paper_id = paper.id

            storage_key = await asyncio.to_thread(self.storage.save_pdf, user_id, paper_id, pdf_bytes)
            repo.update_paper_file_location(paper_id, storage_key, len(pdf_bytes))

            if project_id:
                try:
                    repo.add_paper_to_project(project_id, paper_id)
                except NotFoundError:
                    pass

            has_scanned_placeholder = any(p.text.startswith("[Scanned page ") for p in doc.pages)
            is_library_only = ai_mode == "library_only" or has_scanned_placeholder
            if is_library_only:
                payload = build_library_only_payload(doc)
            else:
                job = repo.update_job(
                    job_id,
                    paper_id=paper_id,
                    status=JobStatus.PARSING_LLM,
                    progress_percent=45,
                    current_stage_message=t(locale, "job.parsing_llm"),
                )
                self._emit(user_id, job)

                def _on_llm_progress(pct: int, stage_msg: str) -> None:
                    updated_job = repo.update_job(
                        job_id,
                        paper_id=paper_id,
                        status=JobStatus.PARSING_LLM,
                        progress_percent=max(45, min(78, pct)),
                        current_stage_message=stage_msg,
                    )
                    self._emit(user_id, updated_job)

                extract_params = inspect.signature(llm_extractor.extract).parameters
                if "progress_callback" in extract_params:
                    payload = await llm_extractor.extract(doc, progress_callback=_on_llm_progress)
                else:
                    payload = await llm_extractor.extract(doc)

            validate_payload_against_document(payload, doc.page_count)
            grounding = ground_extraction_payload(payload, doc)

            repo.persist_validated_extraction(
                paper_id=paper_id,
                payload=payload,
                grounding=grounding,
                status=IngestionStatus.PROCESSING,
            )

            job = repo.update_job(
                job_id,
                paper_id=paper_id,
                status=JobStatus.INDEXING_VECTORS,
                progress_percent=80,
                current_stage_message=t(locale, "job.indexing_vectors"),
            )
            self._emit(user_id, job)

            chunks = await asyncio.to_thread(chunk_document, paper_id, doc)
            if chunks:
                try:
                    vectors = await asyncio.to_thread(embedder.embed_texts, [c.text for c in chunks])
                except AppError:
                    fallback = LocalHashEmbedder(dim=vector_store.embedding_dim)
                    vectors = await asyncio.to_thread(fallback.embed_texts, [c.text for c in chunks])
                await asyncio.to_thread(vector_store.upsert_paper_chunks, paper_id, chunks, vectors)

            repo.mark_paper_completed(
                paper_id,
                status=IngestionStatus.PARTIAL if is_library_only else IngestionStatus.COMPLETED,
            )
            job = repo.update_job(
                job_id,
                status=JobStatus.COMPLETED,
                progress_percent=100,
                current_stage_message=t(
                    locale,
                    "job.library_indexed" if is_library_only else "job.completed",
                ),
                completed_at=utc_now_iso(),
            )
            self._emit(user_id, job)
            return job

        except Exception as exc:
            if isinstance(exc, AppError):
                err_payload = {
                    "error_code": exc.error_code,
                    "message": redact_secrets(exc.message),
                    "details": sanitize_error_details(exc.details, is_prod=True),
                }
            else:
                logging.getLogger("app.worker").exception(
                    "Unexpected ingestion failure (job_id=%s, paper_id=%s)", job_id, paper_id
                )
                err_payload = {
                    "error_code": "INGESTION_UNEXPECTED_ERROR",
                    "message": "Unexpected error while processing PDF.",
                    "details": {},
                }
            error_json = json.dumps(err_payload, ensure_ascii=False)
            if paper_id is not None:
                try:
                    repo.mark_paper_failed(paper_id, error_json)
                except Exception:
                    pass
            job = repo.update_job(
                job_id,
                paper_id=paper_id,
                status=JobStatus.FAILED,
                error_detail=error_json,
                current_stage_message=err_payload["message"],
                completed_at=utc_now_iso(),
            )
            self._emit(user_id, job)
            return job
