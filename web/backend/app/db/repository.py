from __future__ import annotations

import json
import uuid
from typing import Any

from app.core.byok import ALLOWED_CLOUD_PROVIDERS, DEFAULT_CLOUD_PROVIDER, provider_base_url
from app.core.errors import NotFoundError
from app.db.database import DatabaseAdapter
from app.models.schemas import (
    AuditFinding,
    AuditFindingType,
    AuditOverallStatus,
    AuditResult,
    Claim,
    ClaimType,
    ContradictionCluster,
    Draft,
    ExternalReference,
    GraphResponse,
    GroundingStatus,
    IngestionJob,
    IngestionStatus,
    JobStatus,
    MethodCountItem,
    NoteColor,
    Paper,
    PaperDetailResponse,
    PaperNote,
    PaperNoteCreateRequest,
    PaperNoteUpdateRequest,
    PaperUpdateRequest,
    PaperVariable,
    PrismaExclusionReason,
    Project,
    ProjectPaperMembership,
    ProjectPrismaSummary,
    Relationship,
    RelationshipDirection,
    RelationshipUpdateRequest,
    ResearchGap,
    Scale,
    ScaleMatrixFilter,
    ScaleMatrixResponse,
    ScaleMatrixRow,
    ScaleUpdateRequest,
    ScreeningStatus,
    Severity,
    StyleProfile,
    Variable,
    VariableRole,
)
from app.pipeline.citation_utils import base_citation_key, disambiguate_citation_key, normalize_doi, normalize_title
from app.pipeline.normalizer import clean_display_label, normalize_variable_key
from datetime import datetime, timezone


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _row_keys(row: Any) -> set[str]:
    if isinstance(row, dict):
        return set(row.keys())
    return set(row.keys())


class WebResearchRepository:
    """User-scoped multi-tenant repository compatible with PostgreSQL (Supabase) and SQLite (dev)."""

    _MATRIX_SORT_COLUMNS: dict[str, str] = {
        "year": "p.year",
        "cronbach_alpha": "s.cronbach_alpha",
        "item_count": "s.item_count",
        "sample_size": "COALESCE(s.sample_size_override, p.sample_size)",
        "scale_name": "s.name",
        "paper_title": "p.title",
        "page_number": "s.page_number",
    }

    def __init__(self, db: DatabaseAdapter, user_id: str) -> None:
        self.db = db
        self.user_id = user_id

    # --- User Settings & Quotas ---

    def get_user_settings(self) -> dict[str, Any]:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM user_settings WHERE user_id = ?",
                (self.user_id,),
            ).fetchone()
        if row is None:
            provider = DEFAULT_CLOUD_PROVIDER
            return {
                "ui_locale": "en",
                "ai_mode": "ai",
                "llm_provider": provider,
                "llm_model": ALLOWED_CLOUD_PROVIDERS[provider]["default_model"],
                "llm_base_url": provider_base_url(provider),
                "embedding_provider": "local_hash",
                "embedding_dim": 384,
                "onboarding_completed": False,
            }
        provider = str(row["llm_provider"] or DEFAULT_CLOUD_PROVIDER)
        if provider not in ALLOWED_CLOUD_PROVIDERS:
            provider = DEFAULT_CLOUD_PROVIDER
        return {
            "ui_locale": row["ui_locale"] if row["ui_locale"] in ("en", "tr") else "en",
            "ai_mode": row["ai_mode"] if row["ai_mode"] in ("ai", "library_only") else "ai",
            "llm_provider": provider,
            "llm_model": str(row["llm_model"] or ALLOWED_CLOUD_PROVIDERS[provider]["default_model"]),
            "llm_base_url": provider_base_url(provider),
            "embedding_provider": str(row["embedding_provider"] or "local_hash"),
            "embedding_dim": 384,
            "onboarding_completed": bool(row["onboarding_completed"]),
        }

    def upsert_user_settings(self, patch: dict[str, Any]) -> dict[str, Any]:
        current = self.get_user_settings()
        now = utc_now_iso()
        ui_locale = patch.get("ui_locale", current["ui_locale"])
        if ui_locale not in ("en", "tr"):
            ui_locale = current["ui_locale"]
        ai_mode = patch.get("ai_mode", current["ai_mode"])
        if ai_mode not in ("ai", "library_only"):
            ai_mode = current["ai_mode"]
        llm_provider = patch.get("llm_provider", current["llm_provider"])
        if llm_provider not in ALLOWED_CLOUD_PROVIDERS:
            llm_provider = current["llm_provider"]
        llm_model = str(patch.get("llm_model") or current["llm_model"]).strip()[:120]
        if not llm_model:
            llm_model = ALLOWED_CLOUD_PROVIDERS[llm_provider]["default_model"]
        embedding_provider = patch.get("embedding_provider", current["embedding_provider"])
        if embedding_provider not in ("local_hash", "openai_compatible"):
            embedding_provider = "local_hash"
        onboarding_completed = (
            bool(patch["onboarding_completed"])
            if "onboarding_completed" in patch and patch["onboarding_completed"] is not None
            else bool(current["onboarding_completed"])
        )

        with self.db.connect() as conn:
            existing = conn.execute(
                "SELECT user_id FROM user_settings WHERE user_id = ?",
                (self.user_id,),
            ).fetchone()
            if existing is None:
                conn.execute(
                    """
                    INSERT INTO user_settings (
                        user_id, ui_locale, ai_mode, llm_provider, llm_model,
                        embedding_provider, onboarding_completed, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        self.user_id,
                        ui_locale,
                        ai_mode,
                        llm_provider,
                        llm_model,
                        embedding_provider,
                        1 if onboarding_completed else 0,
                        now,
                        now,
                    ),
                )
            else:
                conn.execute(
                    """
                    UPDATE user_settings
                    SET ui_locale = ?, ai_mode = ?, llm_provider = ?, llm_model = ?,
                        embedding_provider = ?, onboarding_completed = ?, updated_at = ?
                    WHERE user_id = ?
                    """,
                    (
                        ui_locale,
                        ai_mode,
                        llm_provider,
                        llm_model,
                        embedding_provider,
                        1 if onboarding_completed else 0,
                        now,
                        self.user_id,
                    ),
                )
        return self.get_user_settings()

    def get_usage_stats(self) -> tuple[int, int]:
        with self.db.connect() as conn:
            row = conn.execute(
                """
                SELECT COUNT(*) AS cnt, COALESCE(SUM(file_size_bytes), 0) AS total_bytes
                FROM papers
                WHERE user_id = ?
                """,
                (self.user_id,),
            ).fetchone()
        if row is None:
            return 0, 0
        return int(row["cnt"] or 0), int(row["total_bytes"] or 0)

    # --- Row Mappers ---

    @staticmethod
    def _row_to_paper(row: Any) -> Paper:
        keys = _row_keys(row)
        raw_screening = row["screening_status"] if "screening_status" in keys else None
        return Paper(
            id=row["id"],
            title=row["title"],
            authors=json.loads(row["authors_json"] or "[]"),
            year=row["year"],
            journal=row["journal"],
            doi=row["doi"],
            citation_key=row["citation_key"] if "citation_key" in keys else None,
            abstract=row["abstract"],
            language=row["language"],
            file_path=row["file_path"],
            file_hash_sha256=row["file_hash_sha256"],
            file_size_bytes=int(row["file_size_bytes"] or 0) if "file_size_bytes" in keys else 0,
            page_count=row["page_count"],
            sample_size=row["sample_size"],
            sample_population=row["sample_population"],
            sampling_method=row["sampling_method"],
            study_context=row["study_context"],
            statistical_methods=json.loads(row["statistical_methods_json"] or "[]"),
            research_design=row["research_design"],
            ingestion_status=IngestionStatus(row["ingestion_status"]),
            ingestion_error=row["ingestion_error"],
            screening_status=ScreeningStatus(raw_screening) if raw_screening else None,
            screening_note=row["screening_note"] if "screening_note" in keys else None,
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )

    @staticmethod
    def _row_to_claim(row: Any) -> Claim:
        keys = _row_keys(row)
        raw_status = row["grounding_status"] if "grounding_status" in keys else "unverified"
        return Claim(
            id=row["id"],
            paper_id=row["paper_id"],
            claim_text=row["claim_text"],
            claim_type=ClaimType(row["claim_type"]),
            page_number=row["page_number"],
            section_name=row["section_name"],
            quote_snippet=row["quote_snippet"],
            grounding_status=GroundingStatus(raw_status or "unverified"),
            grounding_score=float(row["grounding_score"]) if "grounding_score" in keys and row["grounding_score"] is not None else 0.0,
            grounding_note=row["grounding_note"] if "grounding_note" in keys else None,
            confidence_score=row["confidence_score"],
            created_at=row["created_at"],
        )

    @staticmethod
    def _row_to_variable(row: Any) -> Variable:
        return Variable(
            id=row["id"],
            canonical_name=row["canonical_name"],
            normalized_key=row["normalized_key"],
            display_label=row["display_label"],
            aliases=json.loads(row["aliases_json"] or "[]"),
            definition=row["definition"],
            domain_tag=row["domain_tag"],
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )

    @staticmethod
    def _row_to_paper_variable(row: Any) -> PaperVariable:
        return PaperVariable(
            id=row["id"],
            paper_id=row["paper_id"],
            variable_id=row["variable_id"],
            role=VariableRole(row["role"]),
            local_name=row["local_name"],
            page_number=row["page_number"],
        )

    @staticmethod
    def _row_to_relationship(row: Any) -> Relationship:
        keys = _row_keys(row)
        raw_status = row["grounding_status"] if "grounding_status" in keys else "unverified"
        return Relationship(
            id=row["id"],
            paper_id=row["paper_id"],
            source_variable_id=row["source_variable_id"],
            target_variable_id=row["target_variable_id"],
            source_role=VariableRole(row["source_role"]) if row["source_role"] else None,
            target_role=VariableRole(row["target_role"]) if row["target_role"] else None,
            direction=RelationshipDirection(row["direction"]),
            effect_size=row["effect_size"],
            effect_metric=row["effect_metric"],
            p_value=row["p_value"],
            statistical_method=row["statistical_method"],
            mediator_variable_id=row["mediator_variable_id"],
            moderator_variable_id=row["moderator_variable_id"],
            sample_subgroup=row["sample_subgroup"],
            page_number=row["page_number"],
            quote_snippet=row["quote_snippet"],
            grounding_status=GroundingStatus(raw_status or "unverified"),
            grounding_score=float(row["grounding_score"]) if "grounding_score" in keys and row["grounding_score"] is not None else 0.0,
            grounding_note=row["grounding_note"] if "grounding_note" in keys else None,
            confidence_score=row["confidence_score"],
            created_at=row["created_at"],
        )

    @staticmethod
    def _row_to_scale(row: Any) -> Scale:
        keys = _row_keys(row)
        raw_status = row["grounding_status"] if "grounding_status" in keys else "unverified"
        return Scale(
            id=row["id"],
            paper_id=row["paper_id"],
            variable_id=row["variable_id"],
            name=row["name"],
            original_authors=row["original_authors"],
            original_year=row["original_year"],
            item_count=row["item_count"],
            cronbach_alpha=row["cronbach_alpha"],
            composite_reliability=row["composite_reliability"],
            ave=row["ave"],
            response_format=row["response_format"],
            language=row["language"],
            sample_size_override=row["sample_size_override"],
            adaptation_notes=row["adaptation_notes"],
            page_number=row["page_number"],
            quote_snippet=row["quote_snippet"] if "quote_snippet" in keys else None,
            grounding_status=GroundingStatus(raw_status or "unverified"),
            grounding_score=float(row["grounding_score"]) if "grounding_score" in keys and row["grounding_score"] is not None else 0.0,
            grounding_note=row["grounding_note"] if "grounding_note" in keys else None,
            created_at=row["created_at"],
        )

    @staticmethod
    def _row_to_job(row: Any) -> IngestionJob:
        return IngestionJob(
            id=row["id"],
            paper_id=row["paper_id"],
            file_path=row["file_path"],
            status=JobStatus(row["status"]),
            progress_percent=row["progress_percent"],
            current_stage_message=row["current_stage_message"],
            error_detail=row["error_detail"],
            started_at=row["started_at"],
            completed_at=row["completed_at"],
            created_at=row["created_at"],
        )

    @staticmethod
    def _row_to_style_profile(row: Any) -> StyleProfile:
        return StyleProfile(
            id=row["id"],
            name=row["name"],
            source_files=json.loads(row["source_files_json"] or "[]"),
            tone=row["tone"],
            avg_sentence_length=row["avg_sentence_length"],
            passive_voice_ratio=row["passive_voice_ratio"],
            hedging_phrases=json.loads(row["hedging_phrases_json"] or "[]"),
            transition_phrases=json.loads(row["transition_phrases_json"] or "[]"),
            citation_style=row["citation_style"],
            lexical_preferences=json.loads(row["lexical_preferences_json"] or "{}"),
            system_prompt_summary=row["system_prompt_summary"],
            is_active=bool(row["is_active"]),
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )

    @staticmethod
    def _row_to_draft(row: Any) -> Draft:
        keys = _row_keys(row)
        return Draft(
            id=row["id"],
            title=row["title"],
            content_markdown=row["content_markdown"],
            style_profile_id=row["style_profile_id"],
            project_id=row["project_id"] if "project_id" in keys else None,
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )

    @staticmethod
    def _row_to_audit_finding(row: Any) -> AuditFinding:
        return AuditFinding(
            id=row["id"],
            audit_result_id=row["audit_result_id"],
            finding_type=AuditFindingType(row["finding_type"]),
            severity=Severity(row["severity"]),
            excerpt=row["excerpt"],
            explanation=row["explanation"],
            suggestion=row["suggestion"],
            related_paper_id=row["related_paper_id"],
            related_claim_id=row["related_claim_id"],
            related_relationship_id=row["related_relationship_id"],
            page_number=row["page_number"],
            quote_snippet=row["quote_snippet"],
            is_dismissed=bool(row["is_dismissed"]),
            created_at=row["created_at"],
        )

    # --- Ingestion Jobs ---

    def create_job(self, file_path: str, paper_id: str | None = None) -> IngestionJob:
        job_id = str(uuid.uuid4())
        now = utc_now_iso()
        with self.db.connect() as conn:
            conn.execute(
                """
                INSERT INTO ingestion_jobs (
                    id, user_id, paper_id, file_path, status, progress_percent,
                    current_stage_message, created_at
                ) VALUES (?, ?, ?, ?, 'queued', 0, 'Queued', ?)
                """,
                (job_id, self.user_id, paper_id, file_path, now),
            )
            row = conn.execute(
                "SELECT * FROM ingestion_jobs WHERE id = ? AND user_id = ?",
                (job_id, self.user_id),
            ).fetchone()
        assert row is not None
        return self._row_to_job(row)

    def update_job(
        self,
        job_id: str,
        *,
        status: JobStatus | None = None,
        progress_percent: int | None = None,
        current_stage_message: str | None = None,
        error_detail: str | None = None,
        paper_id: str | None = None,
        started_at: str | None = None,
        completed_at: str | None = None,
    ) -> IngestionJob:
        fields: list[str] = []
        params: list[Any] = []
        if status is not None:
            fields.append("status = ?")
            params.append(status.value)
        if progress_percent is not None:
            fields.append("progress_percent = ?")
            params.append(progress_percent)
        if current_stage_message is not None:
            fields.append("current_stage_message = ?")
            params.append(current_stage_message)
        if error_detail is not None:
            fields.append("error_detail = ?")
            params.append(error_detail)
        if paper_id is not None:
            fields.append("paper_id = ?")
            params.append(paper_id)
        if started_at is not None:
            fields.append("started_at = ?")
            params.append(started_at)
        if completed_at is not None:
            fields.append("completed_at = ?")
            params.append(completed_at)

        if not fields:
            return self.get_job(job_id)

        params.extend([job_id, self.user_id])
        with self.db.connect() as conn:
            conn.execute(
                f"UPDATE ingestion_jobs SET {', '.join(fields)} WHERE id = ? AND user_id = ?",
                params,
            )
            row = conn.execute(
                "SELECT * FROM ingestion_jobs WHERE id = ? AND user_id = ?",
                (job_id, self.user_id),
            ).fetchone()
        if row is None:
            raise NotFoundError(error_code="JOB_NOT_FOUND", message="Job not found.", details={"job_id": job_id})
        return self._row_to_job(row)

    def get_job(self, job_id: str) -> IngestionJob:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM ingestion_jobs WHERE id = ? AND user_id = ?",
                (job_id, self.user_id),
            ).fetchone()
        if row is None:
            raise NotFoundError(error_code="JOB_NOT_FOUND", message="Job not found.", details={"job_id": job_id})
        return self._row_to_job(row)

    # --- Papers & Extraction Persistence ---

    def get_paper_by_hash(self, file_hash_sha256: str) -> Paper | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM papers WHERE user_id = ? AND file_hash_sha256 = ?",
                (self.user_id, file_hash_sha256),
            ).fetchone()
        return self._row_to_paper(row) if row else None

    def create_or_reset_paper_stub(
        self,
        *,
        file_path: str,
        file_hash_sha256: str,
        page_count: int,
        title_hint: str,
        paper_id: str | None = None,
        file_size_bytes: int = 0,
    ) -> Paper:
        now = utc_now_iso()
        with self.db.connect() as conn:
            if paper_id:
                existing = conn.execute(
                    "SELECT * FROM papers WHERE id = ? AND user_id = ?",
                    (paper_id, self.user_id),
                ).fetchone()
                if existing is None:
                    raise NotFoundError(
                        error_code="PAPER_NOT_FOUND",
                        message="Paper not found.",
                        details={"paper_id": paper_id},
                    )
                conn.execute(
                    """
                    UPDATE papers
                    SET file_path = ?, file_hash_sha256 = ?, file_size_bytes = ?, page_count = ?,
                        ingestion_status = 'processing', ingestion_error = NULL, updated_at = ?
                    WHERE id = ? AND user_id = ?
                    """,
                    (file_path, file_hash_sha256, file_size_bytes, page_count, now, paper_id, self.user_id),
                )
                row = conn.execute(
                    "SELECT * FROM papers WHERE id = ? AND user_id = ?",
                    (paper_id, self.user_id),
                ).fetchone()
                assert row is not None
                return self._row_to_paper(row)

            new_id = str(uuid.uuid4())
            conn.execute(
                """
                INSERT INTO papers (
                    id, user_id, title, file_path, file_hash_sha256, file_size_bytes, page_count,
                    ingestion_status, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'processing', ?, ?)
                """,
                (new_id, self.user_id, title_hint, file_path, file_hash_sha256, file_size_bytes, page_count, now, now),
            )
            row = conn.execute(
                "SELECT * FROM papers WHERE id = ? AND user_id = ?",
                (new_id, self.user_id),
            ).fetchone()
        assert row is not None
        return self._row_to_paper(row)

    def update_paper_file_location(self, paper_id: str, file_path: str, file_size_bytes: int) -> None:
        with self.db.connect() as conn:
            conn.execute(
                "UPDATE papers SET file_path = ?, file_size_bytes = ?, updated_at = ? WHERE id = ? AND user_id = ?",
                (file_path, file_size_bytes, utc_now_iso(), paper_id, self.user_id),
            )

    def mark_paper_failed(self, paper_id: str, error_message: str) -> None:
        now = utc_now_iso()
        with self.db.connect() as conn:
            conn.execute(
                """
                UPDATE papers
                SET ingestion_status = 'failed', ingestion_error = ?, updated_at = ?
                WHERE id = ? AND user_id = ?
                """,
                (error_message, now, paper_id, self.user_id),
            )

    def mark_paper_completed(
        self,
        paper_id: str,
        *,
        status: IngestionStatus = IngestionStatus.COMPLETED,
    ) -> Paper:
        now = utc_now_iso()
        with self.db.connect() as conn:
            conn.execute(
                """
                UPDATE papers
                SET ingestion_status = ?, ingestion_error = NULL, updated_at = ?
                WHERE id = ? AND user_id = ?
                """,
                (status.value, now, paper_id, self.user_id),
            )
            row = conn.execute(
                "SELECT * FROM papers WHERE id = ? AND user_id = ?",
                (paper_id, self.user_id),
            ).fetchone()
            if row is not None and not row["citation_key"]:
                taken = {
                    str(r["citation_key"])
                    for r in conn.execute(
                        "SELECT citation_key FROM papers WHERE user_id = ? AND citation_key IS NOT NULL AND id != ?",
                        (self.user_id, paper_id),
                    ).fetchall()
                }
                base = base_citation_key(
                    json.loads(row["authors_json"] or "[]"), row["year"], row["title"]
                )
                key = disambiguate_citation_key(base, taken)
                conn.execute(
                    "UPDATE papers SET citation_key = ? WHERE id = ? AND user_id = ?",
                    (key, paper_id, self.user_id),
                )
                row = conn.execute(
                    "SELECT * FROM papers WHERE id = ? AND user_id = ?",
                    (paper_id, self.user_id),
                ).fetchone()
        if row is None:
            raise NotFoundError(error_code="PAPER_NOT_FOUND", message="Paper not found.", details={"paper_id": paper_id})
        return self._row_to_paper(row)

    def _get_or_create_variable_conn(
        self,
        conn: Any,
        *,
        name: str,
        definition: str | None = None,
    ) -> str:
        display = clean_display_label(name)
        key = normalize_variable_key(display)
        if not key:
            key = f"var_{uuid.uuid4().hex[:8]}"
        now = utc_now_iso()

        row = conn.execute(
            "SELECT * FROM variables WHERE user_id = ? AND normalized_key = ?",
            (self.user_id, key),
        ).fetchone()
        if row is not None:
            aliases: list[str] = json.loads(row["aliases_json"] or "[]")
            if display != row["canonical_name"] and display not in aliases:
                aliases.append(display)
                conn.execute(
                    "UPDATE variables SET aliases_json = ?, updated_at = ? WHERE id = ? AND user_id = ?",
                    (json.dumps(aliases), now, row["id"], self.user_id),
                )
            if definition and not row["definition"]:
                conn.execute(
                    "UPDATE variables SET definition = ?, updated_at = ? WHERE id = ? AND user_id = ?",
                    (definition, now, row["id"], self.user_id),
                )
            return str(row["id"])

        var_id = str(uuid.uuid4())
        existing_name = conn.execute(
            "SELECT id FROM variables WHERE user_id = ? AND canonical_name = ?",
            (self.user_id, display),
        ).fetchone()
        canonical_name = display if existing_name is None else f"{display} ({var_id[:6]})"

        conn.execute(
            """
            INSERT INTO variables (
                id, user_id, canonical_name, normalized_key, display_label, aliases_json,
                definition, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, '[]', ?, ?, ?)
            """,
            (var_id, self.user_id, canonical_name, key, display, definition, now, now),
        )
        return var_id

    def persist_validated_extraction(
        self,
        *,
        paper_id: str,
        payload: PaperExtractionPayload,
        grounding: Any | None = None,
        status: IngestionStatus = IngestionStatus.PROCESSING,
    ) -> Paper:
        now = utc_now_iso()
        raw_json = payload.model_dump_json()

        with self.db.connect() as conn:
            existing = conn.execute(
                "SELECT id FROM papers WHERE id = ? AND user_id = ?",
                (paper_id, self.user_id),
            ).fetchone()
            if existing is None:
                raise NotFoundError(error_code="PAPER_NOT_FOUND", message="Paper not found.", details={"paper_id": paper_id})

            conn.execute("DELETE FROM claims WHERE user_id = ? AND paper_id = ?", (self.user_id, paper_id))
            conn.execute("DELETE FROM paper_variables WHERE user_id = ? AND paper_id = ?", (self.user_id, paper_id))
            conn.execute("DELETE FROM relationships WHERE user_id = ? AND paper_id = ?", (self.user_id, paper_id))
            conn.execute("DELETE FROM scales WHERE user_id = ? AND paper_id = ?", (self.user_id, paper_id))

            meta = payload.metadata
            sample = payload.sample_profile

            conn.execute(
                """
                UPDATE papers SET
                    title = ?, authors_json = ?, year = ?, journal = ?, doi = ?,
                    abstract = ?, language = ?, sample_size = ?, sample_population = ?,
                    sampling_method = ?, study_context = ?, statistical_methods_json = ?,
                    research_design = ?, ingestion_status = ?, ingestion_error = NULL,
                    raw_extraction_json = ?, updated_at = ?
                WHERE id = ? AND user_id = ?
                """,
                (
                    meta.title,
                    json.dumps(meta.authors),
                    meta.year,
                    meta.journal,
                    meta.doi,
                    meta.abstract,
                    meta.language,
                    sample.sample_size,
                    sample.sample_population,
                    sample.sampling_method,
                    sample.study_context,
                    json.dumps(sample.statistical_methods),
                    sample.research_design,
                    status.value,
                    raw_json,
                    now,
                    paper_id,
                    self.user_id,
                ),
            )

            var_cache: dict[str, str] = {}
            for var in payload.variables:
                var_id = self._get_or_create_variable_conn(conn, name=var.name, definition=var.definition)
                var_cache[normalize_variable_key(var.name)] = var_id
                conn.execute(
                    """
                    INSERT INTO paper_variables (id, user_id, paper_id, variable_id, role, local_name, page_number)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(paper_id, variable_id, role) DO UPDATE SET
                        local_name = excluded.local_name,
                        page_number = COALESCE(excluded.page_number, paper_variables.page_number)
                    """,
                    (
                        str(uuid.uuid4()),
                        self.user_id,
                        paper_id,
                        var_id,
                        var.role.value,
                        clean_display_label(var.name),
                        var.page_number,
                    ),
                )

            def resolve_var(name: str) -> str:
                key = normalize_variable_key(name)
                if key in var_cache:
                    return var_cache[key]
                vid = self._get_or_create_variable_conn(conn, name=name)
                var_cache[key] = vid
                return vid

            for idx, rel in enumerate(payload.relationships):
                src_id = resolve_var(rel.source_variable)
                tgt_id = resolve_var(rel.target_variable)
                med_id = resolve_var(rel.mediator_variable) if rel.mediator_variable else None
                mod_id = resolve_var(rel.moderator_variable) if rel.moderator_variable else None
                verdict = grounding.relationships[idx] if grounding and idx < len(grounding.relationships) else None
                g_status = verdict.status.value if verdict else GroundingStatus.UNVERIFIED.value
                g_score = verdict.score if verdict else 0.0
                g_note = verdict.note if verdict else None
                conn.execute(
                    """
                    INSERT INTO relationships (
                        id, user_id, paper_id, source_variable_id, target_variable_id,
                        source_role, target_role, direction, effect_size, effect_metric,
                        p_value, statistical_method, mediator_variable_id, moderator_variable_id,
                        sample_subgroup, page_number, quote_snippet,
                        grounding_status, grounding_score, grounding_note,
                        confidence_score, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(uuid.uuid4()),
                        self.user_id,
                        paper_id,
                        src_id,
                        tgt_id,
                        rel.source_role.value if rel.source_role else None,
                        rel.target_role.value if rel.target_role else None,
                        rel.direction.value,
                        rel.effect_size,
                        rel.effect_metric,
                        rel.p_value,
                        rel.statistical_method,
                        med_id,
                        mod_id,
                        rel.sample_subgroup,
                        rel.page_number,
                        rel.quote_snippet,
                        g_status,
                        g_score,
                        g_note,
                        rel.confidence_score,
                        now,
                    ),
                )

            for idx, scale in enumerate(payload.scales):
                var_id = resolve_var(scale.variable_name) if scale.variable_name else None
                verdict = grounding.scales[idx] if grounding and idx < len(grounding.scales) else None
                g_status = verdict.status.value if verdict else GroundingStatus.UNVERIFIED.value
                g_score = verdict.score if verdict else 0.0
                g_note = verdict.note if verdict else None
                conn.execute(
                    """
                    INSERT INTO scales (
                        id, user_id, paper_id, variable_id, name, original_authors, original_year,
                        item_count, cronbach_alpha, composite_reliability, ave,
                        response_format, language, sample_size_override, adaptation_notes,
                        page_number, quote_snippet, grounding_status, grounding_score, grounding_note,
                        created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(uuid.uuid4()),
                        self.user_id,
                        paper_id,
                        var_id,
                        scale.name.strip(),
                        scale.original_authors,
                        scale.original_year,
                        scale.item_count,
                        scale.cronbach_alpha,
                        scale.composite_reliability,
                        scale.ave,
                        scale.response_format,
                        scale.language,
                        scale.sample_size_override,
                        scale.adaptation_notes,
                        scale.page_number,
                        scale.quote_snippet,
                        g_status,
                        g_score,
                        g_note,
                        now,
                    ),
                )

            for idx, claim in enumerate(payload.claims):
                claim_id = str(uuid.uuid4())
                verdict = grounding.claims[idx] if grounding and idx < len(grounding.claims) else None
                g_status = verdict.status.value if verdict else GroundingStatus.UNVERIFIED.value
                g_score = verdict.score if verdict else 0.0
                g_note = verdict.note if verdict else None
                conn.execute(
                    """
                    INSERT INTO claims (
                        id, user_id, paper_id, claim_text, claim_type, page_number,
                        section_name, quote_snippet,
                        grounding_status, grounding_score, grounding_note,
                        confidence_score, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        claim_id,
                        self.user_id,
                        paper_id,
                        claim.claim_text.strip(),
                        claim.claim_type.value,
                        claim.page_number,
                        claim.section_name,
                        claim.quote_snippet,
                        g_status,
                        g_score,
                        g_note,
                        claim.confidence_score,
                        now,
                    ),
                )

            row = conn.execute(
                "SELECT * FROM papers WHERE id = ? AND user_id = ?",
                (paper_id, self.user_id),
            ).fetchone()
        assert row is not None
        return self._row_to_paper(row)

    def get_paper(self, paper_id: str) -> Paper:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM papers WHERE id = ? AND user_id = ?",
                (paper_id, self.user_id),
            ).fetchone()
        if row is None:
            raise NotFoundError(error_code="PAPER_NOT_FOUND", message="Paper not found.", details={"paper_id": paper_id})
        return self._row_to_paper(row)

    def list_papers(
        self,
        *,
        status: IngestionStatus | None = None,
        search: str | None = None,
        project_id: str | None = None,
        screening_status: ScreeningStatus | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[Paper], int]:
        join_sql = ""
        join_params: list[Any] = []
        select_cols = "p.*"
        where: list[str] = ["p.user_id = ?"]
        params: list[Any] = [self.user_id]

        if project_id:
            join_sql = "JOIN project_papers pp ON pp.paper_id = p.id AND pp.project_id = ? AND pp.user_id = ?"
            join_params.extend([project_id, self.user_id])
            select_cols = "p.*, pp.screening_status, pp.screening_note"
            if screening_status is not None:
                where.append("pp.screening_status = ?")
                params.append(screening_status.value)

        if status is not None:
            where.append("p.ingestion_status = ?")
            params.append(status.value)
        if search and search.strip():
            term = f"%{search.strip().lower()}%"
            where.append(
                "(LOWER(p.title) LIKE ? OR LOWER(COALESCE(p.abstract, '')) LIKE ? "
                "OR LOWER(p.authors_json) LIKE ? OR LOWER(COALESCE(p.sample_population, '')) LIKE ? "
                "OR LOWER(COALESCE(p.study_context, '')) LIKE ?)"
            )
            params.extend([term, term, term, term, term])

        where_sql = "WHERE " + " AND ".join(where)
        full_params = [*join_params, *params]
        with self.db.connect() as conn:
            total_row = conn.execute(
                f"SELECT COUNT(*) AS cnt FROM papers p {join_sql} {where_sql}",
                full_params,
            ).fetchone()
            rows = conn.execute(
                f"SELECT {select_cols} FROM papers p {join_sql} {where_sql} ORDER BY p.created_at DESC LIMIT ? OFFSET ?",
                [*full_params, limit, offset],
            ).fetchall()

        total = int(total_row["cnt"]) if total_row else 0
        return [self._row_to_paper(r) for r in rows], total

    def get_paper_detail(self, paper_id: str) -> PaperDetailResponse:
        with self.db.connect() as conn:
            p_row = conn.execute(
                "SELECT * FROM papers WHERE id = ? AND user_id = ?",
                (paper_id, self.user_id),
            ).fetchone()
            if p_row is None:
                raise NotFoundError(error_code="PAPER_NOT_FOUND", message="Paper not found.", details={"paper_id": paper_id})
            pv_rows = conn.execute(
                "SELECT * FROM paper_variables WHERE paper_id = ? AND user_id = ?",
                (paper_id, self.user_id),
            ).fetchall()
            rel_rows = conn.execute(
                "SELECT * FROM relationships WHERE paper_id = ? AND user_id = ? ORDER BY page_number",
                (paper_id, self.user_id),
            ).fetchall()
            scale_rows = conn.execute(
                "SELECT * FROM scales WHERE paper_id = ? AND user_id = ? ORDER BY page_number",
                (paper_id, self.user_id),
            ).fetchall()
            claim_rows = conn.execute(
                "SELECT * FROM claims WHERE paper_id = ? AND user_id = ? ORDER BY page_number",
                (paper_id, self.user_id),
            ).fetchall()

        return PaperDetailResponse(
            paper=self._row_to_paper(p_row),
            variables=[self._row_to_paper_variable(r) for r in pv_rows],
            relationships=[self._row_to_relationship(r) for r in rel_rows],
            scales=[self._row_to_scale(r) for r in scale_rows],
            claims=[self._row_to_claim(r) for r in claim_rows],
        )

    def delete_paper(self, paper_id: str) -> str:
        with self.db.connect() as conn:
            existing = conn.execute(
                "SELECT id, file_path FROM papers WHERE id = ? AND user_id = ?",
                (paper_id, self.user_id),
            ).fetchone()
            if existing is None:
                raise NotFoundError(error_code="PAPER_NOT_FOUND", message="Paper not found.", details={"paper_id": paper_id})
            storage_key = str(existing["file_path"] or "")
            conn.execute("DELETE FROM papers WHERE id = ? AND user_id = ?", (paper_id, self.user_id))
        return storage_key

    # --- Citations & External References ---

    def search_papers_for_citations(self, query: str | None, limit: int = 10) -> list[Paper]:
        with self.db.connect() as conn:
            if query and query.strip():
                term = f"%{query.strip().lower()}%"
                rows = conn.execute(
                    """
                    SELECT * FROM papers
                    WHERE user_id = ?
                      AND (
                        LOWER(title) LIKE ? OR LOWER(authors_json) LIKE ?
                        OR LOWER(COALESCE(doi, '')) LIKE ? OR LOWER(COALESCE(citation_key, '')) LIKE ?
                        OR COALESCE(CAST(year AS TEXT), '') LIKE ?
                      )
                    ORDER BY CASE WHEN year IS NULL THEN 1 ELSE 0 END ASC, year DESC, LOWER(title) ASC
                    LIMIT ?
                    """,
                    (self.user_id, term, term, term, term, term, limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT * FROM papers
                    WHERE user_id = ?
                    ORDER BY CASE WHEN year IS NULL THEN 1 ELSE 0 END ASC, year DESC, LOWER(title) ASC
                    LIMIT ?
                    """,
                    (self.user_id, limit),
                ).fetchall()
        return [self._row_to_paper(r) for r in rows]

    def get_paper_by_citation_key(self, citation_key: str) -> Paper | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM papers WHERE user_id = ? AND citation_key = ?",
                (self.user_id, citation_key),
            ).fetchone()
        return self._row_to_paper(row) if row else None

    def get_paper_by_doi(self, doi: str) -> Paper | None:
        normalized = normalize_doi(doi)
        if not normalized:
            return None
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM papers WHERE user_id = ? AND doi IS NOT NULL",
                (self.user_id,),
            ).fetchall()
        for row in rows:
            if normalize_doi(row["doi"]) == normalized:
                return self._row_to_paper(row)
        return None

    def find_paper_by_title(self, title: str) -> Paper | None:
        normalized = normalize_title(title)
        if not normalized:
            return None
        with self.db.connect() as conn:
            rows = conn.execute("SELECT * FROM papers WHERE user_id = ?", (self.user_id,)).fetchall()
        for row in rows:
            if normalize_title(row["title"]) == normalized:
                return self._row_to_paper(row)
        return None

    def list_all_papers(self) -> list[Paper]:
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM papers WHERE user_id = ? ORDER BY LOWER(COALESCE(citation_key, '')), created_at, id",
                (self.user_id,),
            ).fetchall()
        return [self._row_to_paper(r) for r in rows]

    def enrich_paper_metadata(
        self,
        paper_id: str,
        *,
        doi: str | None = None,
        year: int | None = None,
        journal: str | None = None,
    ) -> None:
        with self.db.connect() as conn:
            conn.execute(
                """
                UPDATE papers
                SET doi = COALESCE(doi, ?),
                    year = COALESCE(year, ?),
                    journal = COALESCE(journal, ?),
                    updated_at = ?
                WHERE id = ? AND user_id = ?
                """,
                (doi, year, journal, utc_now_iso(), paper_id, self.user_id),
            )

    @staticmethod
    def _row_to_external_reference(row: Any) -> ExternalReference:
        return ExternalReference(
            id=row["id"],
            citation_key=row["citation_key"],
            entry_type=row["entry_type"],
            title=row["title"],
            authors=json.loads(row["authors_json"] or "[]"),
            year=row["year"],
            journal=row["journal"],
            doi=row["doi"],
            url=row["url"],
            source_format=row["source_format"],
            raw_entry=row["raw_entry"],
            matched_paper_id=row["matched_paper_id"],
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )

    def list_external_references(self) -> list[ExternalReference]:
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM external_references WHERE user_id = ? ORDER BY LOWER(citation_key)",
                (self.user_id,),
            ).fetchall()
        return [self._row_to_external_reference(r) for r in rows]

    def search_external_references_for_citations(
        self, query: str | None, limit: int = 10
    ) -> list[ExternalReference]:
        with self.db.connect() as conn:
            if query and query.strip():
                term = f"%{query.strip().lower()}%"
                rows = conn.execute(
                    """
                    SELECT * FROM external_references
                    WHERE user_id = ? AND matched_paper_id IS NULL
                      AND (
                        LOWER(title) LIKE ? OR LOWER(authors_json) LIKE ?
                        OR LOWER(COALESCE(doi, '')) LIKE ? OR LOWER(citation_key) LIKE ?
                        OR COALESCE(CAST(year AS TEXT), '') LIKE ?
                      )
                    ORDER BY CASE WHEN year IS NULL THEN 1 ELSE 0 END ASC, year DESC, LOWER(title) ASC
                    LIMIT ?
                    """,
                    (self.user_id, term, term, term, term, term, limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT * FROM external_references
                    WHERE user_id = ? AND matched_paper_id IS NULL
                    ORDER BY CASE WHEN year IS NULL THEN 1 ELSE 0 END ASC, year DESC, LOWER(title) ASC
                    LIMIT ?
                    """,
                    (self.user_id, limit),
                ).fetchall()
        return [self._row_to_external_reference(r) for r in rows]

    def find_external_reference(self, *, doi: str | None, title: str) -> ExternalReference | None:
        normalized_doi = normalize_doi(doi)
        normalized_title = normalize_title(title)
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM external_references WHERE user_id = ?",
                (self.user_id,),
            ).fetchall()
        for row in rows:
            if normalized_doi and normalize_doi(row["doi"]) == normalized_doi:
                return self._row_to_external_reference(row)
            if normalized_title and normalize_title(row["title"]) == normalized_title:
                return self._row_to_external_reference(row)
        return None

    def get_external_reference_by_key(self, citation_key: str) -> ExternalReference | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM external_references WHERE user_id = ? AND citation_key = ?",
                (self.user_id, citation_key),
            ).fetchone()
        return self._row_to_external_reference(row) if row else None

    def upsert_external_reference(
        self,
        *,
        citation_key: str,
        entry_type: str,
        title: str,
        authors: list[str],
        year: int | None,
        journal: str | None,
        doi: str | None,
        url: str | None,
        source_format: str,
        raw_entry: str | None,
        matched_paper_id: str | None,
    ) -> ExternalReference:
        now = utc_now_iso()
        with self.db.connect() as conn:
            existing = conn.execute(
                "SELECT * FROM external_references WHERE user_id = ? AND citation_key = ?",
                (self.user_id, citation_key),
            ).fetchone()
            if existing is None:
                conn.execute(
                    """
                    INSERT INTO external_references (
                        id, user_id, citation_key, entry_type, title, authors_json, year, journal,
                        doi, url, source_format, raw_entry, matched_paper_id, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(uuid.uuid4()),
                        self.user_id,
                        citation_key,
                        entry_type,
                        title,
                        json.dumps(authors, ensure_ascii=False),
                        year,
                        journal,
                        doi,
                        url,
                        source_format,
                        raw_entry,
                        matched_paper_id,
                        now,
                        now,
                    ),
                )
            else:
                conn.execute(
                    """
                    UPDATE external_references
                    SET entry_type = ?, title = ?, authors_json = ?, year = ?, journal = ?,
                        doi = ?, url = ?, source_format = ?, raw_entry = ?,
                        matched_paper_id = ?, updated_at = ?
                    WHERE user_id = ? AND citation_key = ?
                    """,
                    (
                        entry_type,
                        title,
                        json.dumps(authors, ensure_ascii=False),
                        year,
                        journal,
                        doi,
                        url,
                        source_format,
                        raw_entry,
                        matched_paper_id,
                        now,
                        self.user_id,
                        citation_key,
                    ),
                )
            row = conn.execute(
                "SELECT * FROM external_references WHERE user_id = ? AND citation_key = ?",
                (self.user_id, citation_key),
            ).fetchone()
        assert row is not None
        return self._row_to_external_reference(row)

    def delete_external_reference(self, reference_id: str) -> None:
        with self.db.connect() as conn:
            existing = conn.execute(
                "SELECT id FROM external_references WHERE id = ? AND user_id = ?",
                (reference_id, self.user_id),
            ).fetchone()
            if existing is None:
                raise NotFoundError(
                    error_code="REFERENCE_NOT_FOUND",
                    message="Reference not found.",
                    details={"reference_id": reference_id},
                )
            conn.execute(
                "DELETE FROM external_references WHERE id = ? AND user_id = ?",
                (reference_id, self.user_id),
            )

    def taken_citation_keys(self) -> set[str]:
        with self.db.connect() as conn:
            paper_keys = {
                str(r["citation_key"])
                for r in conn.execute(
                    "SELECT citation_key FROM papers WHERE user_id = ? AND citation_key IS NOT NULL",
                    (self.user_id,),
                ).fetchall()
            }
            ref_keys = {
                str(r["citation_key"])
                for r in conn.execute(
                    "SELECT citation_key FROM external_references WHERE user_id = ?",
                    (self.user_id,),
                ).fetchall()
            }
        return paper_keys | ref_keys

    # --- Variables & Merge ---

    def get_variable(self, variable_id: str) -> Variable:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM variables WHERE id = ? AND user_id = ?",
                (variable_id, self.user_id),
            ).fetchone()
        if row is None:
            raise NotFoundError(error_code="VARIABLE_NOT_FOUND", message="Variable not found.", details={"variable_id": variable_id})
        return self._row_to_variable(row)

    def merge_variables(self, source_variable_ids: list[str], target_variable_id: str) -> Variable:
        if target_variable_id in source_variable_ids:
            source_variable_ids = [sid for sid in source_variable_ids if sid != target_variable_id]
        if not source_variable_ids:
            return self.get_variable(target_variable_id)

        now = utc_now_iso()
        with self.db.connect() as conn:
            target_row = conn.execute(
                "SELECT * FROM variables WHERE id = ? AND user_id = ?",
                (target_variable_id, self.user_id),
            ).fetchone()
            if target_row is None:
                raise NotFoundError(
                    error_code="VARIABLE_NOT_FOUND",
                    message="Target variable not found.",
                    details={"variable_id": target_variable_id},
                )

            aliases: list[str] = json.loads(target_row["aliases_json"] or "[]")
            for src_id in source_variable_ids:
                src_row = conn.execute(
                    "SELECT * FROM variables WHERE id = ? AND user_id = ?",
                    (src_id, self.user_id),
                ).fetchone()
                if src_row is None:
                    raise NotFoundError(
                        error_code="VARIABLE_NOT_FOUND",
                        message="Source variable not found.",
                        details={"variable_id": src_id},
                    )
                for candidate in [
                    src_row["canonical_name"],
                    src_row["display_label"],
                    *json.loads(src_row["aliases_json"] or "[]"),
                ]:
                    if candidate != target_row["canonical_name"] and candidate not in aliases:
                        aliases.append(candidate)

                src_pvs = conn.execute(
                    "SELECT * FROM paper_variables WHERE variable_id = ? AND user_id = ?",
                    (src_id, self.user_id),
                ).fetchall()
                for pv in src_pvs:
                    dup = conn.execute(
                        "SELECT id FROM paper_variables WHERE paper_id = ? AND variable_id = ? AND role = ? AND user_id = ?",
                        (pv["paper_id"], target_variable_id, pv["role"], self.user_id),
                    ).fetchone()
                    if dup:
                        conn.execute(
                            "DELETE FROM paper_variables WHERE id = ? AND user_id = ?",
                            (pv["id"], self.user_id),
                        )
                    else:
                        conn.execute(
                            "UPDATE paper_variables SET variable_id = ? WHERE id = ? AND user_id = ?",
                            (target_variable_id, pv["id"], self.user_id),
                        )

                conn.execute(
                    "UPDATE relationships SET source_variable_id = ? WHERE source_variable_id = ? AND user_id = ?",
                    (target_variable_id, src_id, self.user_id),
                )
                conn.execute(
                    "UPDATE relationships SET target_variable_id = ? WHERE target_variable_id = ? AND user_id = ?",
                    (target_variable_id, src_id, self.user_id),
                )
                conn.execute(
                    "UPDATE relationships SET mediator_variable_id = ? WHERE mediator_variable_id = ? AND user_id = ?",
                    (target_variable_id, src_id, self.user_id),
                )
                conn.execute(
                    "UPDATE relationships SET moderator_variable_id = ? WHERE moderator_variable_id = ? AND user_id = ?",
                    (target_variable_id, src_id, self.user_id),
                )
                conn.execute(
                    "UPDATE scales SET variable_id = ? WHERE variable_id = ? AND user_id = ?",
                    (target_variable_id, src_id, self.user_id),
                )
                conn.execute(
                    "DELETE FROM variables WHERE id = ? AND user_id = ?",
                    (src_id, self.user_id),
                )

            conn.execute(
                "UPDATE variables SET aliases_json = ?, updated_at = ? WHERE id = ? AND user_id = ?",
                (json.dumps(aliases), now, target_variable_id, self.user_id),
            )
            updated = conn.execute(
                "SELECT * FROM variables WHERE id = ? AND user_id = ?",
                (target_variable_id, self.user_id),
            ).fetchone()
        assert updated is not None
        return self._row_to_variable(updated)

    # --- Scale & Method Matrix ---

    def query_scale_matrix(self, filters: ScaleMatrixFilter) -> ScaleMatrixResponse:
        where: list[str] = ["s.user_id = ?", "p.user_id = ?"]
        params: list[Any] = [self.user_id, self.user_id]

        if filters.search and filters.search.strip():
            term = f"%{filters.search.strip().lower()}%"
            where.append(
                "(LOWER(s.name) LIKE ? OR LOWER(p.title) LIKE ? "
                "OR LOWER(COALESCE(v.display_label, '')) LIKE ? OR LOWER(COALESCE(s.original_authors, '')) LIKE ?)"
            )
            params.extend([term, term, term, term])
        if filters.variable_id:
            where.append("s.variable_id = ?")
            params.append(filters.variable_id)
        if filters.min_alpha is not None:
            where.append("s.cronbach_alpha IS NOT NULL AND s.cronbach_alpha >= ?")
            params.append(filters.min_alpha)
        if filters.max_alpha is not None:
            where.append("s.cronbach_alpha IS NOT NULL AND s.cronbach_alpha <= ?")
            params.append(filters.max_alpha)
        if filters.min_sample_size is not None:
            where.append("COALESCE(s.sample_size_override, p.sample_size) >= ?")
            params.append(filters.min_sample_size)
        if filters.statistical_method and filters.statistical_method.strip():
            where.append("LOWER(p.statistical_methods_json) LIKE ?")
            params.append(f'%"{filters.statistical_method.strip().lower()}"%')
        if filters.year_from is not None:
            where.append("p.year IS NOT NULL AND p.year >= ?")
            params.append(filters.year_from)
        if filters.year_to is not None:
            where.append("p.year IS NOT NULL AND p.year <= ?")
            params.append(filters.year_to)
        if filters.grounding_status is not None:
            where.append("s.grounding_status = ?")
            params.append(filters.grounding_status.value)

        join_extra = ""
        join_params: list[Any] = []
        if filters.project_id:
            join_extra = "JOIN project_papers pp ON pp.paper_id = p.id AND pp.project_id = ? AND pp.user_id = ?"
            join_params.extend([filters.project_id, self.user_id])
            if not filters.include_excluded:
                where.append("pp.screening_status != 'excluded'")

        where_sql = "WHERE " + " AND ".join(where)
        sort_col = self._MATRIX_SORT_COLUMNS.get(filters.sort_by, "p.year")
        sort_dir = "ASC" if filters.sort_dir == "asc" else "DESC"
        all_params = [*join_params, *params]

        base_from = f"""
            FROM scales s
            JOIN papers p ON p.id = s.paper_id
            LEFT JOIN variables v ON v.id = s.variable_id
            {join_extra}
        """

        with self.db.connect() as conn:
            total_row = conn.execute(f"SELECT COUNT(*) AS cnt {base_from} {where_sql}", all_params).fetchone()
            rows = conn.execute(
                f"""
                SELECT
                    s.id AS scale_id,
                    s.paper_id,
                    p.title AS paper_title,
                    p.authors_json,
                    p.year,
                    s.variable_id,
                    v.display_label AS variable_label,
                    s.name AS scale_name,
                    s.original_authors,
                    s.original_year,
                    s.item_count,
                    s.cronbach_alpha,
                    s.composite_reliability,
                    s.ave,
                    s.response_format,
                    COALESCE(s.sample_size_override, p.sample_size) AS sample_size,
                    p.sample_population,
                    p.statistical_methods_json,
                    p.research_design,
                    s.page_number,
                    s.quote_snippet,
                    s.grounding_status,
                    s.grounding_score,
                    s.grounding_note
                {base_from}
                {where_sql}
                ORDER BY CASE WHEN {sort_col} IS NULL THEN 1 ELSE 0 END ASC, {sort_col} {sort_dir}, s.name ASC
                LIMIT ? OFFSET ?
                """,
                [*all_params, filters.limit, filters.offset],
            ).fetchall()

        items = [
            ScaleMatrixRow(
                scale_id=r["scale_id"],
                paper_id=r["paper_id"],
                paper_title=r["paper_title"],
                authors=json.loads(r["authors_json"] or "[]"),
                year=r["year"],
                variable_id=r["variable_id"],
                variable_label=r["variable_label"],
                scale_name=r["scale_name"],
                original_authors=r["original_authors"],
                original_year=r["original_year"],
                item_count=r["item_count"],
                cronbach_alpha=r["cronbach_alpha"],
                composite_reliability=r["composite_reliability"],
                ave=r["ave"],
                response_format=r["response_format"],
                sample_size=r["sample_size"],
                sample_population=r["sample_population"],
                statistical_methods=json.loads(r["statistical_methods_json"] or "[]"),
                research_design=r["research_design"],
                page_number=r["page_number"],
                quote_snippet=r["quote_snippet"],
                grounding_status=GroundingStatus(r["grounding_status"] or "unverified"),
                grounding_score=float(r["grounding_score"] if r["grounding_score"] is not None else 0.0),
                grounding_note=r["grounding_note"],
            )
            for r in rows
        ]
        return ScaleMatrixResponse(
            items=items,
            total=int(total_row["cnt"]) if total_row else 0,
            limit=filters.limit,
            offset=filters.offset,
        )

    def list_statistical_methods(self, *, project_id: str | None = None) -> list[MethodCountItem]:
        counts: dict[str, int] = {}
        with self.db.connect() as conn:
            if project_id:
                rows = conn.execute(
                    """
                    SELECT p.statistical_methods_json
                    FROM papers p
                    JOIN project_papers pp ON pp.paper_id = p.id
                    WHERE p.user_id = ? AND pp.user_id = ?
                      AND pp.project_id = ? AND pp.screening_status != 'excluded'
                    """,
                    (self.user_id, self.user_id, project_id),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT statistical_methods_json FROM papers WHERE user_id = ?",
                    (self.user_id,),
                ).fetchall()
        for r in rows:
            for method in json.loads(r["statistical_methods_json"] or "[]"):
                if isinstance(method, str) and method.strip():
                    key = method.strip()
                    counts[key] = counts.get(key, 0) + 1
        return [
            MethodCountItem(method=k, count=v)
            for k, v in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
        ]

    # --- Graph, Gaps & Contradictions ---

    def fetch_graph_snapshot(
        self,
        *,
        project_id: str | None = None,
        include_excluded: bool = False,
    ) -> Any:
        from app.services.graph_service import GraphSnapshot

        with self.db.connect() as conn:
            var_rows = conn.execute(
                "SELECT * FROM variables WHERE user_id = ?",
                (self.user_id,),
            ).fetchall()
            if project_id:
                excl_clause = "" if include_excluded else "AND pp.screening_status != 'excluded'"
                pv_rows = conn.execute(
                    f"""
                    SELECT pv.*, p.year
                    FROM paper_variables pv
                    JOIN papers p ON p.id = pv.paper_id
                    JOIN project_papers pp ON pp.paper_id = p.id AND pp.project_id = ? AND pp.user_id = ? {excl_clause}
                    WHERE pv.user_id = ?
                    """,
                    (project_id, self.user_id, self.user_id),
                ).fetchall()
                rel_rows = conn.execute(
                    f"""
                    SELECT r.*, p.title AS paper_title, p.authors_json, p.year,
                           p.sample_size, p.statistical_methods_json
                    FROM relationships r
                    JOIN papers p ON p.id = r.paper_id
                    JOIN project_papers pp ON pp.paper_id = p.id AND pp.project_id = ? AND pp.user_id = ? {excl_clause}
                    WHERE r.user_id = ?
                    """,
                    (project_id, self.user_id, self.user_id),
                ).fetchall()
            else:
                pv_rows = conn.execute(
                    """
                    SELECT pv.*, p.year
                    FROM paper_variables pv
                    JOIN papers p ON p.id = pv.paper_id
                    WHERE pv.user_id = ?
                    """,
                    (self.user_id,),
                ).fetchall()
                rel_rows = conn.execute(
                    """
                    SELECT r.*, p.title AS paper_title, p.authors_json, p.year,
                           p.sample_size, p.statistical_methods_json
                    FROM relationships r
                    JOIN papers p ON p.id = r.paper_id
                    WHERE r.user_id = ?
                    """,
                    (self.user_id,),
                ).fetchall()

        return GraphSnapshot(
            variables=[dict(r) for r in var_rows],
            paper_variables=[dict(r) for r in pv_rows],
            relationships=[dict(r) for r in rel_rows],
        )

    def build_graph(self, **kwargs: Any) -> GraphResponse:
        from app.services.graph_service import GraphService

        return GraphService(self).build_graph(**kwargs)

    def compute_research_gaps(self, **kwargs: Any) -> list[ResearchGap]:
        from app.services.graph_service import GraphService

        return GraphService(self).compute_research_gaps(**kwargs)

    def compute_contradictions(self, edge_key: str | None = None, *, project_id: str | None = None) -> list[ContradictionCluster]:
        from app.services.graph_service import GraphService

        return GraphService(self).compute_contradictions(edge_key=edge_key, project_id=project_id)

    # --- Style Profiles, Drafts & Audit Findings ---

    def list_style_profiles(self) -> list[StyleProfile]:
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM style_profiles WHERE user_id = ? ORDER BY is_active DESC, created_at DESC",
                (self.user_id,),
            ).fetchall()
        return [self._row_to_style_profile(r) for r in rows]

    def create_style_profile(
        self,
        *,
        name: str,
        source_files: list[str],
        tone: str,
        avg_sentence_length: float,
        passive_voice_ratio: float,
        hedging_phrases: list[str],
        transition_phrases: list[str],
        citation_style: str,
        lexical_preferences: dict[str, Any],
        system_prompt_summary: str,
        is_active: bool,
    ) -> StyleProfile:
        profile_id = str(uuid.uuid4())
        now = utc_now_iso()
        with self.db.connect() as conn:
            if is_active:
                conn.execute(
                    "UPDATE style_profiles SET is_active = 0 WHERE user_id = ?",
                    (self.user_id,),
                )
            conn.execute(
                """
                INSERT INTO style_profiles (
                    id, user_id, name, source_files_json, tone, avg_sentence_length,
                    passive_voice_ratio, hedging_phrases_json, transition_phrases_json,
                    citation_style, lexical_preferences_json, system_prompt_summary,
                    is_active, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    profile_id,
                    self.user_id,
                    name,
                    json.dumps(source_files),
                    tone,
                    avg_sentence_length,
                    passive_voice_ratio,
                    json.dumps(hedging_phrases),
                    json.dumps(transition_phrases),
                    citation_style,
                    json.dumps(lexical_preferences),
                    system_prompt_summary,
                    1 if is_active else 0,
                    now,
                    now,
                ),
            )
            row = conn.execute(
                "SELECT * FROM style_profiles WHERE id = ? AND user_id = ?",
                (profile_id, self.user_id),
            ).fetchone()
        assert row is not None
        return self._row_to_style_profile(row)

    def list_drafts(self, *, project_id: str | None = None) -> list[Draft]:
        with self.db.connect() as conn:
            if project_id:
                rows = conn.execute(
                    "SELECT * FROM drafts WHERE user_id = ? AND project_id = ? ORDER BY updated_at DESC",
                    (self.user_id, project_id),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM drafts WHERE user_id = ? ORDER BY updated_at DESC",
                    (self.user_id,),
                ).fetchall()
        return [self._row_to_draft(r) for r in rows]

    def create_draft(
        self,
        *,
        title: str,
        content_markdown: str = "",
        style_profile_id: str | None = None,
        project_id: str | None = None,
    ) -> Draft:
        draft_id = str(uuid.uuid4())
        now = utc_now_iso()
        with self.db.connect() as conn:
            if style_profile_id:
                sp = conn.execute(
                    "SELECT id FROM style_profiles WHERE id = ? AND user_id = ?",
                    (style_profile_id, self.user_id),
                ).fetchone()
                if sp is None:
                    raise NotFoundError(
                        error_code="STYLE_PROFILE_NOT_FOUND",
                        message="Style profile not found.",
                        details={"style_profile_id": style_profile_id},
                    )
            if project_id:
                proj = conn.execute(
                    "SELECT id FROM projects WHERE id = ? AND user_id = ?",
                    (project_id, self.user_id),
                ).fetchone()
                if proj is None:
                    raise NotFoundError(
                        error_code="PROJECT_NOT_FOUND",
                        message="Project not found.",
                        details={"project_id": project_id},
                    )
            conn.execute(
                """
                INSERT INTO drafts (id, user_id, title, content_markdown, style_profile_id, project_id, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (draft_id, self.user_id, title, content_markdown, style_profile_id, project_id, now, now),
            )
            row = conn.execute(
                "SELECT * FROM drafts WHERE id = ? AND user_id = ?",
                (draft_id, self.user_id),
            ).fetchone()
        assert row is not None
        return self._row_to_draft(row)

    def get_draft(self, draft_id: str) -> Draft:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM drafts WHERE id = ? AND user_id = ?",
                (draft_id, self.user_id),
            ).fetchone()
        if row is None:
            raise NotFoundError(error_code="DRAFT_NOT_FOUND", message="Draft not found.", details={"draft_id": draft_id})
        return self._row_to_draft(row)

    def update_draft(
        self,
        draft_id: str,
        *,
        title: str | None = None,
        content_markdown: str | None = None,
        style_profile_id: str | None = None,
        project_id: str | None = None,
        update_project_id: bool = False,
    ) -> Draft:
        fields: list[str] = ["updated_at = ?"]
        params: list[Any] = [utc_now_iso()]
        if title is not None:
            fields.append("title = ?")
            params.append(title)
        if content_markdown is not None:
            fields.append("content_markdown = ?")
            params.append(content_markdown)
        if style_profile_id is not None:
            fields.append("style_profile_id = ?")
            params.append(style_profile_id)
        if update_project_id:
            fields.append("project_id = ?")
            params.append(project_id)
        params.extend([draft_id, self.user_id])

        with self.db.connect() as conn:
            existing = conn.execute(
                "SELECT id FROM drafts WHERE id = ? AND user_id = ?",
                (draft_id, self.user_id),
            ).fetchone()
            if existing is None:
                raise NotFoundError(error_code="DRAFT_NOT_FOUND", message="Draft not found.", details={"draft_id": draft_id})
            if style_profile_id:
                sp = conn.execute(
                    "SELECT id FROM style_profiles WHERE id = ? AND user_id = ?",
                    (style_profile_id, self.user_id),
                ).fetchone()
                if sp is None:
                    raise NotFoundError(
                        error_code="STYLE_PROFILE_NOT_FOUND",
                        message="Style profile not found.",
                        details={"style_profile_id": style_profile_id},
                    )
            if update_project_id and project_id:
                proj = conn.execute(
                    "SELECT id FROM projects WHERE id = ? AND user_id = ?",
                    (project_id, self.user_id),
                ).fetchone()
                if proj is None:
                    raise NotFoundError(
                        error_code="PROJECT_NOT_FOUND",
                        message="Project not found.",
                        details={"project_id": project_id},
                    )
            conn.execute(
                f"UPDATE drafts SET {', '.join(fields)} WHERE id = ? AND user_id = ?",
                params,
            )
            row = conn.execute(
                "SELECT * FROM drafts WHERE id = ? AND user_id = ?",
                (draft_id, self.user_id),
            ).fetchone()
        assert row is not None
        return self._row_to_draft(row)

    def delete_draft(self, draft_id: str) -> None:
        with self.db.connect() as conn:
            existing = conn.execute(
                "SELECT id FROM drafts WHERE id = ? AND user_id = ?",
                (draft_id, self.user_id),
            ).fetchone()
            if existing is None:
                raise NotFoundError(error_code="DRAFT_NOT_FOUND", message="Draft not found.", details={"draft_id": draft_id})
            conn.execute("DELETE FROM drafts WHERE id = ? AND user_id = ?", (draft_id, self.user_id))

    def dismiss_audit_finding(self, finding_id: str, is_dismissed: bool) -> AuditFinding:
        with self.db.connect() as conn:
            existing = conn.execute(
                "SELECT id FROM audit_findings WHERE id = ? AND user_id = ?",
                (finding_id, self.user_id),
            ).fetchone()
            if existing is None:
                raise NotFoundError(
                    error_code="AUDIT_FINDING_NOT_FOUND",
                    message="Audit finding not found.",
                    details={"finding_id": finding_id},
                )
            conn.execute(
                "UPDATE audit_findings SET is_dismissed = ? WHERE id = ? AND user_id = ?",
                (1 if is_dismissed else 0, finding_id, self.user_id),
            )
            row = conn.execute(
                "SELECT * FROM audit_findings WHERE id = ? AND user_id = ?",
                (finding_id, self.user_id),
            ).fetchone()
        assert row is not None
        return self._row_to_audit_finding(row)

    def get_style_profile(self, profile_id: str) -> StyleProfile:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM style_profiles WHERE id = ? AND user_id = ?",
                (profile_id, self.user_id),
            ).fetchone()
        if row is None:
            raise NotFoundError(
                error_code="STYLE_PROFILE_NOT_FOUND",
                message="Style profile not found.",
                details={"style_profile_id": profile_id},
            )
        return self._row_to_style_profile(row)

    def get_active_style_profile(self) -> StyleProfile | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM style_profiles WHERE user_id = ? AND is_active = 1 ORDER BY updated_at DESC LIMIT 1",
                (self.user_id,),
            ).fetchone()
        return self._row_to_style_profile(row) if row else None

    def activate_style_profile(self, profile_id: str) -> StyleProfile:
        now = utc_now_iso()
        with self.db.connect() as conn:
            existing = conn.execute(
                "SELECT id FROM style_profiles WHERE id = ? AND user_id = ?",
                (profile_id, self.user_id),
            ).fetchone()
            if existing is None:
                raise NotFoundError(
                    error_code="STYLE_PROFILE_NOT_FOUND",
                    message="Style profile not found.",
                    details={"style_profile_id": profile_id},
                )
            conn.execute(
                "UPDATE style_profiles SET is_active = 0 WHERE user_id = ?",
                (self.user_id,),
            )
            conn.execute(
                "UPDATE style_profiles SET is_active = 1, updated_at = ? WHERE id = ? AND user_id = ?",
                (now, profile_id, self.user_id),
            )
            row = conn.execute(
                "SELECT * FROM style_profiles WHERE id = ? AND user_id = ?",
                (profile_id, self.user_id),
            ).fetchone()
        assert row is not None
        return self._row_to_style_profile(row)

    def get_pool_fingerprint(self) -> str:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT COUNT(*) AS cnt, COALESCE(MAX(updated_at), '') AS latest FROM papers WHERE user_id = ? AND ingestion_status = 'completed'",
                (self.user_id,),
            ).fetchone()
        cnt = int(row["cnt"]) if row else 0
        latest = str(row["latest"]) if row else ""
        return f"{cnt}:{latest}"

    def fetch_critic_evidence_snapshot(self) -> Any:
        from app.services.critic_service import CriticEvidenceSnapshot

        with self.db.connect() as conn:
            papers = conn.execute(
                "SELECT * FROM papers WHERE user_id = ? AND ingestion_status = 'completed'",
                (self.user_id,),
            ).fetchall()
            variables = conn.execute(
                "SELECT * FROM variables WHERE user_id = ?",
                (self.user_id,),
            ).fetchall()
            relationships = conn.execute(
                """
                SELECT r.* FROM relationships r
                JOIN papers p ON p.id = r.paper_id
                WHERE r.user_id = ? AND p.user_id = ? AND p.ingestion_status = 'completed'
                """,
                (self.user_id, self.user_id),
            ).fetchall()
            claims = conn.execute(
                """
                SELECT c.* FROM claims c
                JOIN papers p ON p.id = c.paper_id
                WHERE c.user_id = ? AND p.user_id = ? AND p.ingestion_status = 'completed'
                """,
                (self.user_id, self.user_id),
            ).fetchall()

        return CriticEvidenceSnapshot(
            papers_by_id={r["id"]: dict(r) for r in papers},
            variables=[dict(r) for r in variables],
            relationships=[dict(r) for r in relationships],
            claims=[dict(r) for r in claims],
        )

    def _hydrate_audit_result(self, conn: Any, row: Any) -> AuditResult:
        finding_rows = conn.execute(
            "SELECT * FROM audit_findings WHERE audit_result_id = ? AND user_id = ? ORDER BY created_at ASC",
            (row["id"], self.user_id),
        ).fetchall()
        return AuditResult(
            id=row["id"],
            draft_id=row["draft_id"],
            paragraph_index=row["paragraph_index"],
            paragraph_hash=row["paragraph_hash"],
            paragraph_text=row["paragraph_text"],
            overall_status=AuditOverallStatus(row["overall_status"]),
            style_alignment_score=row["style_alignment_score"],
            evidence_coverage_score=row["evidence_coverage_score"],
            summary=row["summary"],
            model_used=row["model_used"],
            findings=[self._row_to_audit_finding(fr) for fr in finding_rows],
            created_at=row["created_at"],
        )

    def get_cached_audit_result(self, draft_id: str, paragraph_hash: str) -> AuditResult | None:
        with self.db.connect() as conn:
            row = conn.execute(
                """
                SELECT * FROM audit_results
                WHERE user_id = ? AND draft_id = ? AND paragraph_hash = ?
                ORDER BY created_at DESC LIMIT 1
                """,
                (self.user_id, draft_id, paragraph_hash),
            ).fetchone()
            if row is None:
                return None
            return self._hydrate_audit_result(conn, row)

    def save_audit_result(self, result: AuditResult) -> AuditResult:
        with self.db.connect() as conn:
            conn.execute(
                """
                INSERT INTO audit_results (
                    id, user_id, draft_id, paragraph_index, paragraph_hash, paragraph_text,
                    overall_status, style_alignment_score, evidence_coverage_score,
                    summary, model_used, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    result.id,
                    self.user_id,
                    result.draft_id,
                    result.paragraph_index,
                    result.paragraph_hash,
                    result.paragraph_text,
                    result.overall_status.value,
                    result.style_alignment_score,
                    result.evidence_coverage_score,
                    result.summary,
                    result.model_used,
                    result.created_at,
                ),
            )
            for f in result.findings:
                conn.execute(
                    """
                    INSERT INTO audit_findings (
                        id, user_id, audit_result_id, finding_type, severity, excerpt, explanation,
                        suggestion, related_paper_id, related_claim_id, related_relationship_id,
                        page_number, quote_snippet, is_dismissed, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        f.id,
                        self.user_id,
                        result.id,
                        f.finding_type.value,
                        f.severity.value,
                        f.excerpt,
                        f.explanation,
                        f.suggestion,
                        f.related_paper_id,
                        f.related_claim_id,
                        f.related_relationship_id,
                        f.page_number,
                        f.quote_snippet,
                        1 if f.is_dismissed else 0,
                        f.created_at,
                    ),
                )
        return result

    def list_draft_audits(self, draft_id: str) -> list[AuditResult]:
        with self.db.connect() as conn:
            existing = conn.execute(
                "SELECT id FROM drafts WHERE id = ? AND user_id = ?",
                (draft_id, self.user_id),
            ).fetchone()
            if existing is None:
                raise NotFoundError(error_code="DRAFT_NOT_FOUND", message="Draft not found.", details={"draft_id": draft_id})
            rows = conn.execute(
                """
                SELECT * FROM audit_results
                WHERE user_id = ? AND draft_id = ?
                ORDER BY paragraph_index ASC, created_at DESC
                """,
                (self.user_id, draft_id),
            ).fetchall()
            seen_indices: set[int] = set()
            latest_results: list[AuditResult] = []
            for row in rows:
                idx = int(row["paragraph_index"])
                if idx in seen_indices:
                    continue
                seen_indices.add(idx)
                latest_results.append(self._hydrate_audit_result(conn, row))
        return latest_results

    # --- Projects & PRISMA Screening ---

    @staticmethod
    def _row_to_project(row: Any) -> Project:
        keys = _row_keys(row)
        return Project(
            id=row["id"],
            name=row["name"],
            description=row["description"],
            color=row["color"] or "#935711",
            paper_count=int(row["paper_count"] or 0) if "paper_count" in keys else 0,
            included_count=int(row["included_count"] or 0) if "included_count" in keys else 0,
            excluded_count=int(row["excluded_count"] or 0) if "excluded_count" in keys else 0,
            maybe_count=int(row["maybe_count"] or 0) if "maybe_count" in keys else 0,
            unscreened_count=int(row["unscreened_count"] or 0) if "unscreened_count" in keys else 0,
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )

    @staticmethod
    def _row_to_membership(row: Any) -> ProjectPaperMembership:
        return ProjectPaperMembership(
            project_id=row["project_id"],
            paper_id=row["paper_id"],
            screening_status=ScreeningStatus(row["screening_status"]),
            screening_note=row["screening_note"],
            added_at=row["added_at"],
            updated_at=row["updated_at"],
        )

    _PROJECT_AGG_SQL = """
        SELECT
            pr.*,
            COUNT(pp.paper_id) AS paper_count,
            COALESCE(SUM(CASE WHEN pp.screening_status = 'included' THEN 1 ELSE 0 END), 0) AS included_count,
            COALESCE(SUM(CASE WHEN pp.screening_status = 'excluded' THEN 1 ELSE 0 END), 0) AS excluded_count,
            COALESCE(SUM(CASE WHEN pp.screening_status = 'maybe' THEN 1 ELSE 0 END), 0) AS maybe_count,
            COALESCE(SUM(CASE WHEN pp.screening_status = 'unscreened' THEN 1 ELSE 0 END), 0) AS unscreened_count
        FROM projects pr
        LEFT JOIN project_papers pp ON pp.project_id = pr.id
    """

    def list_projects(self) -> list[Project]:
        with self.db.connect() as conn:
            rows = conn.execute(
                f"{self._PROJECT_AGG_SQL} WHERE pr.user_id = ? GROUP BY pr.id ORDER BY pr.updated_at DESC, LOWER(pr.name)",
                (self.user_id,),
            ).fetchall()
        return [self._row_to_project(r) for r in rows]

    def get_project(self, project_id: str) -> Project:
        with self.db.connect() as conn:
            row = conn.execute(
                f"{self._PROJECT_AGG_SQL} WHERE pr.id = ? AND pr.user_id = ? GROUP BY pr.id",
                (project_id, self.user_id),
            ).fetchone()
        if row is None:
            raise NotFoundError(
                error_code="PROJECT_NOT_FOUND",
                message="Project not found.",
                details={"project_id": project_id},
            )
        return self._row_to_project(row)

    def create_project(
        self,
        *,
        name: str,
        description: str | None = None,
        color: str = "#935711",
    ) -> Project:
        project_id = str(uuid.uuid4())
        now = utc_now_iso()
        with self.db.connect() as conn:
            conn.execute(
                """
                INSERT INTO projects (id, user_id, name, description, color, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (project_id, self.user_id, name.strip(), description, color or "#935711", now, now),
            )
        return self.get_project(project_id)

    def update_project(
        self,
        project_id: str,
        *,
        name: str | None = None,
        description: str | None = None,
        color: str | None = None,
        fields_set: set[str] | None = None,
    ) -> Project:
        updates: list[str] = ["updated_at = ?"]
        params: list[Any] = [utc_now_iso()]
        fset = fields_set if fields_set is not None else set()
        if ("name" in fset or name is not None) and name is not None:
            updates.append("name = ?")
            params.append(name.strip())
        if "description" in fset or description is not None:
            updates.append("description = ?")
            params.append(description)
        if ("color" in fset or color is not None) and color is not None:
            updates.append("color = ?")
            params.append(color)
        params.extend([project_id, self.user_id])

        with self.db.connect() as conn:
            existing = conn.execute(
                "SELECT id FROM projects WHERE id = ? AND user_id = ?",
                (project_id, self.user_id),
            ).fetchone()
            if existing is None:
                raise NotFoundError(
                    error_code="PROJECT_NOT_FOUND",
                    message="Project not found.",
                    details={"project_id": project_id},
                )
            conn.execute(
                f"UPDATE projects SET {', '.join(updates)} WHERE id = ? AND user_id = ?",
                params,
            )
        return self.get_project(project_id)

    def delete_project(self, project_id: str) -> None:
        with self.db.connect() as conn:
            existing = conn.execute(
                "SELECT id FROM projects WHERE id = ? AND user_id = ?",
                (project_id, self.user_id),
            ).fetchone()
            if existing is None:
                raise NotFoundError(
                    error_code="PROJECT_NOT_FOUND",
                    message="Project not found.",
                    details={"project_id": project_id},
                )
            conn.execute("DELETE FROM projects WHERE id = ? AND user_id = ?", (project_id, self.user_id))

    def add_paper_to_project(self, project_id: str, paper_id: str) -> ProjectPaperMembership:
        now = utc_now_iso()
        with self.db.connect() as conn:
            if conn.execute(
                "SELECT id FROM projects WHERE id = ? AND user_id = ?",
                (project_id, self.user_id),
            ).fetchone() is None:
                raise NotFoundError(
                    error_code="PROJECT_NOT_FOUND",
                    message="Project not found.",
                    details={"project_id": project_id},
                )
            if conn.execute(
                "SELECT id FROM papers WHERE id = ? AND user_id = ?",
                (paper_id, self.user_id),
            ).fetchone() is None:
                raise NotFoundError(
                    error_code="PAPER_NOT_FOUND",
                    message="Paper not found.",
                    details={"paper_id": paper_id},
                )
            conn.execute(
                """
                INSERT INTO project_papers (
                    user_id, project_id, paper_id, screening_status, screening_note, added_at, updated_at
                ) VALUES (?, ?, ?, 'unscreened', NULL, ?, ?)
                ON CONFLICT (project_id, paper_id) DO NOTHING
                """,
                (self.user_id, project_id, paper_id, now, now),
            )
            conn.execute(
                "UPDATE projects SET updated_at = ? WHERE id = ? AND user_id = ?",
                (now, project_id, self.user_id),
            )
            row = conn.execute(
                "SELECT * FROM project_papers WHERE project_id = ? AND paper_id = ? AND user_id = ?",
                (project_id, paper_id, self.user_id),
            ).fetchone()
        assert row is not None
        return self._row_to_membership(row)

    def remove_paper_from_project(self, project_id: str, paper_id: str) -> None:
        with self.db.connect() as conn:
            if conn.execute(
                "SELECT id FROM projects WHERE id = ? AND user_id = ?",
                (project_id, self.user_id),
            ).fetchone() is None:
                raise NotFoundError(
                    error_code="PROJECT_NOT_FOUND",
                    message="Project not found.",
                    details={"project_id": project_id},
                )
            conn.execute(
                "DELETE FROM project_papers WHERE project_id = ? AND paper_id = ? AND user_id = ?",
                (project_id, paper_id, self.user_id),
            )
            conn.execute(
                "UPDATE projects SET updated_at = ? WHERE id = ? AND user_id = ?",
                (utc_now_iso(), project_id, self.user_id),
            )

    def update_paper_screening(
        self,
        project_id: str,
        paper_id: str,
        *,
        screening_status: ScreeningStatus,
        screening_note: str | None = None,
    ) -> ProjectPaperMembership:
        now = utc_now_iso()
        cleaned_note = screening_note.strip() if isinstance(screening_note, str) and screening_note.strip() else None
        with self.db.connect() as conn:
            if conn.execute(
                "SELECT id FROM projects WHERE id = ? AND user_id = ?",
                (project_id, self.user_id),
            ).fetchone() is None:
                raise NotFoundError(
                    error_code="PROJECT_NOT_FOUND",
                    message="Project not found.",
                    details={"project_id": project_id},
                )
            if conn.execute(
                "SELECT id FROM papers WHERE id = ? AND user_id = ?",
                (paper_id, self.user_id),
            ).fetchone() is None:
                raise NotFoundError(
                    error_code="PAPER_NOT_FOUND",
                    message="Paper not found.",
                    details={"paper_id": paper_id},
                )
            existing = conn.execute(
                "SELECT 1 FROM project_papers WHERE project_id = ? AND paper_id = ? AND user_id = ?",
                (project_id, paper_id, self.user_id),
            ).fetchone()
            if existing is None:
                conn.execute(
                    """
                    INSERT INTO project_papers (
                        user_id, project_id, paper_id, screening_status, screening_note, added_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (self.user_id, project_id, paper_id, screening_status.value, cleaned_note, now, now),
                )
            else:
                conn.execute(
                    """
                    UPDATE project_papers
                    SET screening_status = ?, screening_note = ?, updated_at = ?
                    WHERE project_id = ? AND paper_id = ? AND user_id = ?
                    """,
                    (screening_status.value, cleaned_note, now, project_id, paper_id, self.user_id),
                )
            conn.execute(
                "UPDATE projects SET updated_at = ? WHERE id = ? AND user_id = ?",
                (now, project_id, self.user_id),
            )
            row = conn.execute(
                "SELECT * FROM project_papers WHERE project_id = ? AND paper_id = ? AND user_id = ?",
                (project_id, paper_id, self.user_id),
            ).fetchone()
        assert row is not None
        return self._row_to_membership(row)

    def get_project_prisma_summary(self, project_id: str) -> ProjectPrismaSummary:
        project = self.get_project(project_id)
        identified = project.paper_count
        included = project.included_count
        excluded = project.excluded_count
        maybe = project.maybe_count
        unscreened = project.unscreened_count
        screened = included + excluded + maybe

        with self.db.connect() as conn:
            reason_rows = conn.execute(
                """
                SELECT COALESCE(NULLIF(TRIM(screening_note), ''), 'Unspecified') AS reason,
                       COUNT(*) AS cnt
                FROM project_papers
                WHERE project_id = ? AND user_id = ? AND screening_status = 'excluded'
                GROUP BY reason
                ORDER BY cnt DESC, reason ASC
                """,
                (project_id, self.user_id),
            ).fetchall()

        return ProjectPrismaSummary(
            project_id=project.id,
            project_name=project.name,
            identified=identified,
            screened=screened,
            unscreened=unscreened,
            included=included,
            excluded=excluded,
            maybe=maybe,
            exclusion_reasons=[
                PrismaExclusionReason(reason=str(r["reason"]), count=int(r["cnt"]))
                for r in reason_rows
            ],
        )

    def update_paper(self, paper_id: str, payload: PaperUpdateRequest) -> Paper:
        now = utc_now_iso()
        fset = payload.model_fields_set
        updates: list[str] = ["updated_at = ?"]
        params: list[Any] = [now]

        if "title" in fset and payload.title is not None:
            updates.append("title = ?")
            params.append(payload.title.strip())
        if "authors" in fset and payload.authors is not None:
            updates.append("authors_json = ?")
            params.append(json.dumps([a.strip() for a in payload.authors if a.strip()], ensure_ascii=False))
        if "year" in fset:
            updates.append("year = ?")
            params.append(payload.year)
        if "journal" in fset:
            updates.append("journal = ?")
            params.append(payload.journal.strip() if isinstance(payload.journal, str) and payload.journal.strip() else None)
        if "doi" in fset:
            updates.append("doi = ?")
            params.append(payload.doi.strip() if isinstance(payload.doi, str) and payload.doi.strip() else None)
        if "abstract" in fset:
            updates.append("abstract = ?")
            params.append(payload.abstract.strip() if isinstance(payload.abstract, str) and payload.abstract.strip() else None)
        if "sample_size" in fset:
            updates.append("sample_size = ?")
            params.append(payload.sample_size)
        if "sample_population" in fset:
            updates.append("sample_population = ?")
            params.append(payload.sample_population.strip() if isinstance(payload.sample_population, str) and payload.sample_population.strip() else None)
        if "sampling_method" in fset:
            updates.append("sampling_method = ?")
            params.append(payload.sampling_method.strip() if isinstance(payload.sampling_method, str) and payload.sampling_method.strip() else None)
        if "study_context" in fset:
            updates.append("study_context = ?")
            params.append(payload.study_context.strip() if isinstance(payload.study_context, str) and payload.study_context.strip() else None)
        if "statistical_methods" in fset and payload.statistical_methods is not None:
            updates.append("statistical_methods_json = ?")
            params.append(json.dumps([m.strip() for m in payload.statistical_methods if m.strip()], ensure_ascii=False))
        if "research_design" in fset:
            updates.append("research_design = ?")
            params.append(payload.research_design.strip() if isinstance(payload.research_design, str) and payload.research_design.strip() else None)

        params.extend([paper_id, self.user_id])
        with self.db.connect() as conn:
            existing = conn.execute(
                "SELECT id FROM papers WHERE id = ? AND user_id = ?",
                (paper_id, self.user_id),
            ).fetchone()
            if existing is None:
                raise NotFoundError(
                    error_code="PAPER_NOT_FOUND",
                    message="Paper not found.",
                    details={"paper_id": paper_id},
                )
            conn.execute(f"UPDATE papers SET {', '.join(updates)} WHERE id = ? AND user_id = ?", params)
            row = conn.execute(
                "SELECT * FROM papers WHERE id = ? AND user_id = ?",
                (paper_id, self.user_id),
            ).fetchone()
            assert row is not None
            if not row["citation_key"]:
                taken = {
                    str(r["citation_key"])
                    for r in conn.execute(
                        "SELECT citation_key FROM papers WHERE user_id = ? AND citation_key IS NOT NULL AND id != ?",
                        (self.user_id, paper_id),
                    ).fetchall()
                }
                base = base_citation_key(
                    json.loads(row["authors_json"] or "[]"), row["year"], row["title"]
                )
                key = disambiguate_citation_key(base, taken)
                conn.execute(
                    "UPDATE papers SET citation_key = ? WHERE id = ? AND user_id = ?",
                    (key, paper_id, self.user_id),
                )
                row = conn.execute(
                    "SELECT * FROM papers WHERE id = ? AND user_id = ?",
                    (paper_id, self.user_id),
                ).fetchone()
        assert row is not None
        return self._row_to_paper(row)

    def update_scale(
        self,
        scale_id: str,
        payload: ScaleUpdateRequest,
        *,
        verified_note: str = "Manually verified by researcher",
    ) -> Scale:
        fset = payload.model_fields_set
        updates: list[str] = []
        params: list[Any] = []

        if "name" in fset and payload.name is not None:
            updates.append("name = ?")
            params.append(payload.name.strip())
        if "original_authors" in fset:
            updates.append("original_authors = ?")
            params.append(payload.original_authors.strip() if isinstance(payload.original_authors, str) and payload.original_authors.strip() else None)
        if "original_year" in fset:
            updates.append("original_year = ?")
            params.append(payload.original_year)
        if "item_count" in fset:
            updates.append("item_count = ?")
            params.append(payload.item_count)
        if "cronbach_alpha" in fset:
            updates.append("cronbach_alpha = ?")
            params.append(payload.cronbach_alpha)
        if "composite_reliability" in fset:
            updates.append("composite_reliability = ?")
            params.append(payload.composite_reliability)
        if "ave" in fset:
            updates.append("ave = ?")
            params.append(payload.ave)
        if "response_format" in fset:
            updates.append("response_format = ?")
            params.append(payload.response_format.strip() if isinstance(payload.response_format, str) and payload.response_format.strip() else None)
        if "language" in fset:
            updates.append("language = ?")
            params.append(payload.language.strip() if isinstance(payload.language, str) and payload.language.strip() else None)
        if "adaptation_notes" in fset:
            updates.append("adaptation_notes = ?")
            params.append(payload.adaptation_notes.strip() if isinstance(payload.adaptation_notes, str) and payload.adaptation_notes.strip() else None)
        if payload.mark_verified:
            updates.extend(["grounding_status = ?", "grounding_score = ?", "grounding_note = ?"])
            params.extend(["verified", 1.0, verified_note])

        with self.db.connect() as conn:
            existing = conn.execute(
                "SELECT * FROM scales WHERE id = ? AND user_id = ?",
                (scale_id, self.user_id),
            ).fetchone()
            if existing is None:
                raise NotFoundError(
                    error_code="SCALE_NOT_FOUND",
                    message="Scale record not found.",
                    details={"scale_id": scale_id},
                )
            if updates:
                conn.execute(
                    f"UPDATE scales SET {', '.join(updates)} WHERE id = ? AND user_id = ?",
                    [*params, scale_id, self.user_id],
                )
            row = conn.execute(
                "SELECT * FROM scales WHERE id = ? AND user_id = ?",
                (scale_id, self.user_id),
            ).fetchone()
        assert row is not None
        return self._row_to_scale(row)

    def update_relationship(
        self,
        relationship_id: str,
        payload: RelationshipUpdateRequest,
        *,
        verified_note: str = "Manually verified by researcher",
    ) -> Relationship:
        fset = payload.model_fields_set
        updates: list[str] = []
        params: list[Any] = []

        if "direction" in fset and payload.direction is not None:
            updates.append("direction = ?")
            params.append(payload.direction.value)
        if "effect_size" in fset:
            updates.append("effect_size = ?")
            params.append(payload.effect_size)
        if "effect_metric" in fset:
            updates.append("effect_metric = ?")
            params.append(payload.effect_metric.strip() if isinstance(payload.effect_metric, str) and payload.effect_metric.strip() else None)
        if "p_value" in fset:
            updates.append("p_value = ?")
            params.append(payload.p_value.strip() if isinstance(payload.p_value, str) and payload.p_value.strip() else None)
        if "statistical_method" in fset:
            updates.append("statistical_method = ?")
            params.append(payload.statistical_method.strip() if isinstance(payload.statistical_method, str) and payload.statistical_method.strip() else None)
        if "sample_subgroup" in fset:
            updates.append("sample_subgroup = ?")
            params.append(payload.sample_subgroup.strip() if isinstance(payload.sample_subgroup, str) and payload.sample_subgroup.strip() else None)
        if payload.mark_verified:
            updates.extend(["grounding_status = ?", "grounding_score = ?", "grounding_note = ?"])
            params.extend(["verified", 1.0, verified_note])

        with self.db.connect() as conn:
            existing = conn.execute(
                "SELECT * FROM relationships WHERE id = ? AND user_id = ?",
                (relationship_id, self.user_id),
            ).fetchone()
            if existing is None:
                raise NotFoundError(
                    error_code="RELATIONSHIP_NOT_FOUND",
                    message="Relationship record not found.",
                    details={"relationship_id": relationship_id},
                )
            if updates:
                conn.execute(
                    f"UPDATE relationships SET {', '.join(updates)} WHERE id = ? AND user_id = ?",
                    [*params, relationship_id, self.user_id],
                )
            row = conn.execute(
                "SELECT * FROM relationships WHERE id = ? AND user_id = ?",
                (relationship_id, self.user_id),
            ).fetchone()
        assert row is not None
        return self._row_to_relationship(row)

    # --- Grounded Q&A and Gap Hypothesis Helpers ---

    def list_allowed_paper_ids(self, project_id: str | None = None) -> set[str] | None:
        if not project_id:
            return None
        with self.db.connect() as conn:
            rows = conn.execute(
                """
                SELECT paper_id FROM project_papers
                WHERE project_id = ? AND user_id = ? AND screening_status != 'excluded'
                """,
                (project_id, self.user_id),
            ).fetchall()
        return {str(r["paper_id"]) for r in rows}

    def search_claims_fts(
        self,
        query: str,
        *,
        project_id: str | None = None,
        limit: int = 8,
    ) -> list[dict[str, Any]]:
        tokens = [tok.strip(".,!?;:\"'()[]{}").lower() for tok in query.split()]
        tokens = [tok for tok in tokens if len(tok) >= 3][:8]
        if not tokens:
            return []

        join_proj = (
            "JOIN project_papers pp ON pp.paper_id = c.paper_id AND pp.project_id = ? AND pp.user_id = ? AND pp.screening_status != 'excluded'"
            if project_id
            else ""
        )
        proj_params: list[Any] = [project_id, self.user_id] if project_id else []

        like_clauses = " OR ".join(
            "(LOWER(c.claim_text) LIKE ? OR LOWER(COALESCE(c.quote_snippet, '')) LIKE ?)"
            for _ in tokens[:4]
        )
        like_params: list[Any] = []
        for tok in tokens[:4]:
            pat = f"%{tok}%"
            like_params.extend([pat, pat])

        with self.db.connect() as conn:
            rows = conn.execute(
                f"""
                SELECT c.*, p.title AS paper_title, p.authors_json, p.year, p.citation_key
                FROM claims c
                JOIN papers p ON p.id = c.paper_id
                {join_proj}
                WHERE c.user_id = ? AND p.user_id = ? AND p.ingestion_status = 'completed'
                  AND ({like_clauses})
                ORDER BY c.grounding_score DESC, c.confidence_score DESC
                LIMIT ?
                """,
                [*proj_params, self.user_id, self.user_id, *like_params, limit],
            ).fetchall()

        return [dict(r) for r in rows]

    def fetch_gap_context(
        self,
        source_variable_id: str,
        target_variable_id: str,
        *,
        project_id: str | None = None,
    ) -> dict[str, Any]:
        src = self.get_variable(source_variable_id)
        tgt = self.get_variable(target_variable_id)
        excl_join = (
            "JOIN project_papers pp ON pp.paper_id = p.id AND pp.project_id = ? AND pp.user_id = ? AND pp.screening_status != 'excluded'"
            if project_id
            else ""
        )
        proj_params: list[Any] = [project_id, self.user_id] if project_id else []

        with self.db.connect() as conn:
            rel_rows = conn.execute(
                f"""
                SELECT r.*, p.title AS paper_title, p.statistical_methods_json
                FROM relationships r
                JOIN papers p ON p.id = r.paper_id
                {excl_join}
                WHERE r.user_id = ? AND p.user_id = ?
                  AND (r.source_variable_id IN (?, ?) OR r.target_variable_id IN (?, ?))
                """,
                [
                    *proj_params,
                    self.user_id,
                    self.user_id,
                    source_variable_id,
                    target_variable_id,
                    source_variable_id,
                    target_variable_id,
                ],
            ).fetchall()

            src_neighbors: set[str] = set()
            tgt_neighbors: set[str] = set()
            direct_count = 0
            method_counts: dict[str, int] = {}

            for r in rel_rows:
                s_id = r["source_variable_id"]
                t_id = r["target_variable_id"]
                if (s_id == source_variable_id and t_id == target_variable_id) or (
                    s_id == target_variable_id and t_id == source_variable_id
                ):
                    direct_count += 1
                if s_id == source_variable_id and t_id != target_variable_id:
                    src_neighbors.add(t_id)
                if t_id == source_variable_id and s_id != target_variable_id:
                    src_neighbors.add(s_id)
                if s_id == target_variable_id and t_id != source_variable_id:
                    tgt_neighbors.add(t_id)
                if t_id == target_variable_id and s_id != source_variable_id:
                    tgt_neighbors.add(s_id)

                if r["statistical_method"]:
                    m = str(r["statistical_method"]).strip()
                    if m:
                        method_counts[m] = method_counts.get(m, 0) + 1
                for m in json.loads(r["statistical_methods_json"] or "[]"):
                    if isinstance(m, str) and m.strip():
                        method_counts[m.strip()] = method_counts.get(m.strip(), 0) + 1

            common_ids = sorted(src_neighbors & tgt_neighbors)
            bridging_labels: list[str] = []
            if common_ids:
                placeholders = ",".join("?" for _ in common_ids)
                vrows = conn.execute(
                    f"SELECT display_label FROM variables WHERE user_id = ? AND id IN ({placeholders}) ORDER BY display_label",
                    [self.user_id, *common_ids],
                ).fetchall()
                bridging_labels = [str(vr["display_label"]) for vr in vrows]

            scale_rows = conn.execute(
                f"""
                SELECT s.*, v.display_label AS variable_label, p.title AS paper_title, p.citation_key
                FROM scales s
                JOIN papers p ON p.id = s.paper_id
                LEFT JOIN variables v ON v.id = s.variable_id
                {excl_join}
                WHERE s.user_id = ? AND p.user_id = ? AND s.variable_id IN (?, ?)
                ORDER BY
                    CASE WHEN s.grounding_status = 'verified' THEN 0 ELSE 1 END ASC,
                    CASE WHEN s.cronbach_alpha IS NULL THEN 1 ELSE 0 END ASC,
                    s.cronbach_alpha DESC,
                    s.name ASC
                LIMIT 8
                """,
                [*proj_params, self.user_id, self.user_id, source_variable_id, target_variable_id],
            ).fetchall()

        top_methods = [k for k, _ in sorted(method_counts.items(), key=lambda kv: (-kv[1], kv[0]))[:4]]
        return {
            "source": src,
            "target": tgt,
            "direct_count": direct_count,
            "bridging_labels": bridging_labels,
            "scales": [dict(r) for r in scale_rows],
            "top_methods": top_methods,
        }

    # --- PDF Page Notes ---

    @staticmethod
    def _row_to_paper_note(row: Any) -> PaperNote:
        return PaperNote(
            id=str(row["id"]),
            paper_id=str(row["paper_id"]),
            page_number=int(row["page_number"]),
            quote_text=row["quote_text"],
            note_text=str(row["note_text"]),
            color=row["color"],  # type: ignore[arg-type]
            created_at=str(row["created_at"]),
            updated_at=str(row["updated_at"]),
        )

    def list_paper_notes(
        self,
        paper_id: str,
        *,
        page_number: int | None = None,
    ) -> list[PaperNote]:
        self.get_paper(paper_id)
        with self.db.connect() as conn:
            if page_number is not None:
                rows = conn.execute(
                    """
                    SELECT * FROM paper_notes
                    WHERE user_id = ? AND paper_id = ? AND page_number = ?
                    ORDER BY created_at DESC
                    """,
                    (self.user_id, paper_id, page_number),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT * FROM paper_notes
                    WHERE user_id = ? AND paper_id = ?
                    ORDER BY page_number ASC, created_at DESC
                    """,
                    (self.user_id, paper_id),
                ).fetchall()
        return [self._row_to_paper_note(r) for r in rows]

    def create_paper_note(self, paper_id: str, req: PaperNoteCreateRequest) -> PaperNote:
        self.get_paper(paper_id)
        now = utc_now_iso()
        note_id = str(uuid.uuid4())
        quote = req.quote_text.strip() if req.quote_text and req.quote_text.strip() else None
        with self.db.connect() as conn:
            conn.execute(
                """
                INSERT INTO paper_notes (id, user_id, paper_id, page_number, quote_text, note_text, color, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    note_id,
                    self.user_id,
                    paper_id,
                    req.page_number,
                    quote,
                    req.note_text.strip(),
                    req.color,
                    now,
                    now,
                ),
            )
            row = conn.execute(
                "SELECT * FROM paper_notes WHERE id = ? AND user_id = ?",
                (note_id, self.user_id),
            ).fetchone()
        assert row is not None
        return self._row_to_paper_note(row)

    def update_paper_note(self, note_id: str, req: PaperNoteUpdateRequest) -> PaperNote:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM paper_notes WHERE id = ? AND user_id = ?",
                (note_id, self.user_id),
            ).fetchone()
            if not row:
                raise NotFoundError(
                    error_code="NOTE_NOT_FOUND",
                    message=f"Page note not found: {note_id}",
                    details={"note_id": note_id},
                )
            note_text = (
                req.note_text.strip()
                if req.note_text is not None and req.note_text.strip()
                else str(row["note_text"])
            )
            quote_text = (
                (req.quote_text.strip() or None)
                if "quote_text" in req.model_fields_set and req.quote_text is not None
                else (None if "quote_text" in req.model_fields_set else row["quote_text"])
            )
            color: NoteColor = req.color if req.color is not None else row["color"]  # type: ignore[assignment]
            page_number = req.page_number if req.page_number is not None else int(row["page_number"])
            now = utc_now_iso()
            conn.execute(
                """
                UPDATE paper_notes
                SET page_number = ?, quote_text = ?, note_text = ?, color = ?, updated_at = ?
                WHERE id = ? AND user_id = ?
                """,
                (page_number, quote_text, note_text, color, now, note_id, self.user_id),
            )
            updated = conn.execute(
                "SELECT * FROM paper_notes WHERE id = ? AND user_id = ?",
                (note_id, self.user_id),
            ).fetchone()
        assert updated is not None
        return self._row_to_paper_note(updated)

    def delete_paper_note(self, note_id: str) -> None:
        with self.db.connect() as conn:
            cur = conn.execute(
                "DELETE FROM paper_notes WHERE id = ? AND user_id = ?",
                (note_id, self.user_id),
            )
            if cur.rowcount == 0:
                raise NotFoundError(
                    error_code="NOTE_NOT_FOUND",
                    message=f"Page note not found: {note_id}",
                    details={"note_id": note_id},
                )

    # --- Publishing Hub: Academic profiles, tracked publications, deposit records ---

    @staticmethod
    def _normalize_doi(raw: str | None) -> str | None:
        if not raw:
            return None
        cleaned = raw.strip().lower()
        for prefix in ("https://doi.org/", "http://doi.org/", "https://dx.doi.org/", "doi:"):
            if cleaned.startswith(prefix):
                cleaned = cleaned[len(prefix) :].strip()
        return cleaned or None

    def get_academic_profile(self) -> dict[str, Any] | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM academic_profiles WHERE user_id = ?",
                (self.user_id,),
            ).fetchone()
        if not row:
            return None
        return dict(row)

    def upsert_academic_profile(self, data: dict[str, Any]) -> dict[str, Any]:
        now = utc_now_iso()
        with self.db.connect() as conn:
            existing = conn.execute(
                "SELECT * FROM academic_profiles WHERE user_id = ?",
                (self.user_id,),
            ).fetchone()
            if existing:
                merged = {
                    "orcid_id": data["orcid_id"] if "orcid_id" in data else existing["orcid_id"],
                    "openalex_author_id": (
                        data["openalex_author_id"]
                        if "openalex_author_id" in data
                        else existing["openalex_author_id"]
                    ),
                    "semantic_scholar_id": (
                        data["semantic_scholar_id"]
                        if "semantic_scholar_id" in data
                        else existing["semantic_scholar_id"]
                    ),
                    "display_name": (
                        data["display_name"] if "display_name" in data else existing["display_name"]
                    ),
                    "affiliation": (
                        data["affiliation"] if "affiliation" in data else existing["affiliation"]
                    ),
                    "works_count": (
                        int(data["works_count"])
                        if "works_count" in data and data["works_count"] is not None
                        else int(existing["works_count"] or 0)
                    ),
                    "cited_by_count": (
                        int(data["cited_by_count"])
                        if "cited_by_count" in data and data["cited_by_count"] is not None
                        else int(existing["cited_by_count"] or 0)
                    ),
                    "h_index": (
                        int(data["h_index"])
                        if "h_index" in data and data["h_index"] is not None
                        else int(existing["h_index"] or 0)
                    ),
                    "last_synced_at": (
                        data["last_synced_at"]
                        if "last_synced_at" in data
                        else existing["last_synced_at"]
                    ),
                }
                conn.execute(
                    """
                    UPDATE academic_profiles
                    SET orcid_id = ?, openalex_author_id = ?, semantic_scholar_id = ?,
                        display_name = ?, affiliation = ?, works_count = ?,
                        cited_by_count = ?, h_index = ?, last_synced_at = ?, updated_at = ?
                    WHERE user_id = ?
                    """,
                    (
                        merged["orcid_id"],
                        merged["openalex_author_id"],
                        merged["semantic_scholar_id"],
                        merged["display_name"],
                        merged["affiliation"],
                        merged["works_count"],
                        merged["cited_by_count"],
                        merged["h_index"],
                        merged["last_synced_at"],
                        now,
                        self.user_id,
                    ),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO academic_profiles (
                        user_id, orcid_id, openalex_author_id, semantic_scholar_id,
                        display_name, affiliation, works_count, cited_by_count,
                        h_index, last_synced_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        self.user_id,
                        data.get("orcid_id"),
                        data.get("openalex_author_id"),
                        data.get("semantic_scholar_id"),
                        data.get("display_name"),
                        data.get("affiliation"),
                        int(data.get("works_count") or 0),
                        int(data.get("cited_by_count") or 0),
                        int(data.get("h_index") or 0),
                        data.get("last_synced_at"),
                        now,
                    ),
                )
            saved = conn.execute(
                "SELECT * FROM academic_profiles WHERE user_id = ?",
                (self.user_id,),
            ).fetchone()
        assert saved is not None
        return dict(saved)

    def list_tracked_publications(self) -> list[dict[str, Any]]:
        with self.db.connect() as conn:
            rows = conn.execute(
                """
                SELECT * FROM tracked_publications
                WHERE user_id = ?
                ORDER BY updated_at DESC
                """,
                (self.user_id,),
            ).fetchall()
        return [dict(r) for r in rows]

    def upsert_tracked_publication(self, item: dict[str, Any]) -> dict[str, Any]:
        now = utc_now_iso()
        norm_doi = self._normalize_doi(item.get("doi"))
        item_id = item.get("id")
        title = str(item.get("title") or "Untitled Publication").strip()
        platforms_json = (
            item["platforms_json"]
            if isinstance(item.get("platforms_json"), str)
            else json.dumps(item.get("platforms") or {}, ensure_ascii=False)
        )
        external_links_json = (
            item["external_links_json"]
            if isinstance(item.get("external_links_json"), str)
            else json.dumps(item.get("external_links") or {}, ensure_ascii=False)
        )

        with self.db.connect() as conn:
            existing = None
            if item_id:
                existing = conn.execute(
                    "SELECT * FROM tracked_publications WHERE id = ? AND user_id = ?",
                    (item_id, self.user_id),
                ).fetchone()
            if not existing and norm_doi:
                existing = conn.execute(
                    "SELECT * FROM tracked_publications WHERE user_id = ? AND doi = ?",
                    (self.user_id, norm_doi),
                ).fetchone()
            if not existing and title:
                existing = conn.execute(
                    "SELECT * FROM tracked_publications WHERE user_id = ? AND LOWER(title) = ?",
                    (self.user_id, title.lower()),
                ).fetchone()

            if existing:
                rec_id = str(existing["id"])
                merged_platforms = {}
                try:
                    merged_platforms = json.loads(str(existing["platforms_json"] or "{}"))
                except json.JSONDecodeError:
                    merged_platforms = {}
                try:
                    incoming_platforms = json.loads(platforms_json)
                    if isinstance(incoming_platforms, dict):
                        merged_platforms.update(incoming_platforms)
                except json.JSONDecodeError:
                    pass

                merged_links = {}
                try:
                    merged_links = json.loads(str(existing["external_links_json"] or "{}"))
                except json.JSONDecodeError:
                    merged_links = {}
                try:
                    incoming_links = json.loads(external_links_json)
                    if isinstance(incoming_links, dict):
                        merged_links.update(incoming_links)
                except json.JSONDecodeError:
                    pass

                conn.execute(
                    """
                    UPDATE tracked_publications
                    SET paper_id = ?, doi = ?, title = ?, year = ?, venue = ?, work_type = ?,
                        citation_count = ?, is_open_access = ?, oa_url = ?, publication_status = ?,
                        platforms_json = ?, external_links_json = ?, last_checked_at = ?, updated_at = ?
                    WHERE id = ? AND user_id = ?
                    """,
                    (
                        item.get("paper_id") or existing["paper_id"],
                        norm_doi or existing["doi"],
                        title or existing["title"],
                        item.get("year") if item.get("year") is not None else existing["year"],
                        item.get("venue") or existing["venue"],
                        item.get("work_type") or existing["work_type"],
                        max(int(item.get("citation_count") or 0), int(existing["citation_count"] or 0)),
                        1 if (item.get("is_open_access") or existing["is_open_access"]) else 0,
                        item.get("oa_url") or existing["oa_url"],
                        item.get("publication_status") or existing["publication_status"] or "unknown",
                        json.dumps(merged_platforms, ensure_ascii=False),
                        json.dumps(merged_links, ensure_ascii=False),
                        item.get("last_checked_at") or now,
                        now,
                        rec_id,
                        self.user_id,
                    ),
                )
            else:
                rec_id = str(item_id or str(uuid.uuid4()))
                conn.execute(
                    """
                    INSERT INTO tracked_publications (
                        id, user_id, paper_id, doi, title, year, venue, work_type,
                        citation_count, is_open_access, oa_url, publication_status,
                        platforms_json, external_links_json, last_checked_at, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        rec_id,
                        self.user_id,
                        item.get("paper_id"),
                        norm_doi,
                        title,
                        item.get("year"),
                        item.get("venue"),
                        item.get("work_type"),
                        int(item.get("citation_count") or 0),
                        1 if item.get("is_open_access") else 0,
                        item.get("oa_url"),
                        item.get("publication_status") or "unknown",
                        platforms_json,
                        external_links_json,
                        item.get("last_checked_at") or now,
                        now,
                        now,
                    ),
                )
            saved = conn.execute(
                "SELECT * FROM tracked_publications WHERE id = ? AND user_id = ?",
                (rec_id, self.user_id),
            ).fetchone()
        assert saved is not None
        return dict(saved)

    def delete_tracked_publication(self, tracked_id: str) -> None:
        with self.db.connect() as conn:
            cur = conn.execute(
                "DELETE FROM tracked_publications WHERE id = ? AND user_id = ?",
                (tracked_id, self.user_id),
            )
            if cur.rowcount == 0:
                raise NotFoundError(
                    error_code="TRACKED_PUBLICATION_NOT_FOUND",
                    message=f"Tracked publication not found: {tracked_id}",
                    details={"id": tracked_id},
                )

    def list_deposit_records(self) -> list[dict[str, Any]]:
        with self.db.connect() as conn:
            rows = conn.execute(
                """
                SELECT * FROM deposit_records
                WHERE user_id = ?
                ORDER BY created_at DESC
                """,
                (self.user_id,),
            ).fetchall()
        return [dict(r) for r in rows]

    def create_deposit_record(self, item: dict[str, Any]) -> dict[str, Any]:
        rec_id = str(item.get("id") or str(uuid.uuid4()))
        now = utc_now_iso()
        with self.db.connect() as conn:
            conn.execute(
                """
                INSERT INTO deposit_records (
                    id, user_id, paper_id, draft_id, platform, title, status,
                    remote_id, remote_url, doi, error_message, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    rec_id,
                    self.user_id,
                    item.get("paper_id"),
                    item.get("draft_id"),
                    str(item["platform"]),
                    str(item["title"]),
                    str(item["status"]),
                    item.get("remote_id"),
                    item.get("remote_url"),
                    item.get("doi"),
                    item.get("error_message"),
                    now,
                ),
            )
            saved = conn.execute(
                "SELECT * FROM deposit_records WHERE id = ? AND user_id = ?",
                (rec_id, self.user_id),
            ).fetchone()
        assert saved is not None
        return dict(saved)
