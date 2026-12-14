from __future__ import annotations

import json
import sqlite3
import sys
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from app.core.errors import ConflictError, NotFoundError
from app.models.schemas import (
    AuditFinding,
    AuditFindingType,
    AuditOverallStatus,
    AuditResult,
    Claim,
    ClaimType,
    ContradictionCluster,
    ContradictionPaperSide,
    Draft,
    ExternalReference,
    GraphEdge,
    GraphNode,
    GraphResponse,
    GroundingStatus,
    IngestionJob,
    IngestionStatus,
    JobStatus,
    MethodCountItem,
    NoteColor,
    Paper,
    PaperDetailResponse,
    PaperExtractionPayload,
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


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class SQLiteDatabase:
    """Manages SQLite connections with strict WAL, FK, and busy_timeout pragmas."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        default_schema = Path(__file__).resolve().parent / "schema.sql"
        if not default_schema.exists() and hasattr(sys, "_MEIPASS"):
            default_schema = Path(getattr(sys, "_MEIPASS")) / "app" / "db" / "schema.sql"
        self._schema_path = default_schema

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(self.db_path), timeout=10.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA journal_mode = WAL;")
        conn.execute("PRAGMA busy_timeout = 5000;")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def initialize(self) -> None:
        ddl = self._schema_path.read_text(encoding="utf-8")
        with self.connect() as conn:
            self._ensure_citation_columns(conn)
            self._ensure_project_columns(conn)
            conn.executescript(ddl)
            self._ensure_grounding_columns(conn)

    @staticmethod
    def _ensure_project_columns(conn: sqlite3.Connection) -> None:
        """Idempotently add Faz 9 project_id column on drafts before DDL runs (existing DBs)."""
        tables = {
            str(r["name"])
            for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()
        }
        if "drafts" not in tables:
            return
        existing = {str(r["name"]) for r in conn.execute("PRAGMA table_info(drafts)").fetchall()}
        if "project_id" not in existing:
            conn.execute("ALTER TABLE drafts ADD COLUMN project_id TEXT")

    @staticmethod
    def _ensure_citation_columns(conn: sqlite3.Connection) -> None:
        """Idempotently add the Phase 7 citation_key column before DDL runs (existing DBs)."""
        tables = {
            str(r["name"])
            for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()
        }
        if "papers" not in tables:
            return
        existing = {str(r["name"]) for r in conn.execute("PRAGMA table_info(papers)").fetchall()}
        if "citation_key" not in existing:
            conn.execute("ALTER TABLE papers ADD COLUMN citation_key TEXT")

    @staticmethod
    def _ensure_grounding_columns(conn: sqlite3.Connection) -> None:
        """Idempotently migrate existing SQLite databases to include Phase 6 grounding columns."""
        migrations: dict[str, list[tuple[str, str]]] = {
            "claims": [
                ("grounding_status", "TEXT NOT NULL DEFAULT 'unverified'"),
                ("grounding_score", "REAL NOT NULL DEFAULT 0.0"),
                ("grounding_note", "TEXT"),
            ],
            "relationships": [
                ("grounding_status", "TEXT NOT NULL DEFAULT 'unverified'"),
                ("grounding_score", "REAL NOT NULL DEFAULT 0.0"),
                ("grounding_note", "TEXT"),
            ],
            "scales": [
                ("quote_snippet", "TEXT"),
                ("grounding_status", "TEXT NOT NULL DEFAULT 'unverified'"),
                ("grounding_score", "REAL NOT NULL DEFAULT 0.0"),
                ("grounding_note", "TEXT"),
            ],
        }
        for table, cols in migrations.items():
            existing = {
                str(r["name"])
                for r in conn.execute(f"PRAGMA table_info({table})").fetchall()
            }
            for col_name, col_def in cols:
                if col_name not in existing:
                    conn.execute(f"ALTER TABLE {table} ADD COLUMN {col_name} {col_def}")

    def health_check(self) -> bool:
        try:
            with self.connect() as conn:
                row = conn.execute(
                    "SELECT count(*) AS cnt FROM sqlite_master WHERE type='table' AND name='papers'"
                ).fetchone()
                return bool(row and row["cnt"] == 1)
        except Exception:
            return False


class ResearchRepository:
    """Typed repository implementing all SQLite queries per SCHEMA_AND_CONTRACTS.md."""

    _MATRIX_SORT_COLUMNS: dict[str, str] = {
        "year": "p.year",
        "cronbach_alpha": "s.cronbach_alpha",
        "item_count": "s.item_count",
        "sample_size": "COALESCE(s.sample_size_override, p.sample_size)",
        "scale_name": "s.name",
        "paper_title": "p.title",
        "page_number": "s.page_number",
    }

    def __init__(self, db: SQLiteDatabase) -> None:
        self.db = db

    # --- Row Mappers ---

    @staticmethod
    def _row_to_paper(row: sqlite3.Row) -> Paper:
        keys = set(row.keys())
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
    def _row_to_claim(row: sqlite3.Row) -> Claim:
        keys = set(row.keys())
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
    def _row_to_variable(row: sqlite3.Row) -> Variable:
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
    def _row_to_paper_variable(row: sqlite3.Row) -> PaperVariable:
        return PaperVariable(
            id=row["id"],
            paper_id=row["paper_id"],
            variable_id=row["variable_id"],
            role=VariableRole(row["role"]),
            local_name=row["local_name"],
            page_number=row["page_number"],
        )

    @staticmethod
    def _row_to_relationship(row: sqlite3.Row) -> Relationship:
        keys = set(row.keys())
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
    def _row_to_scale(row: sqlite3.Row) -> Scale:
        keys = set(row.keys())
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
    def _row_to_job(row: sqlite3.Row) -> IngestionJob:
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
    def _row_to_style_profile(row: sqlite3.Row) -> StyleProfile:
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
    def _row_to_draft(row: sqlite3.Row) -> Draft:
        keys = set(row.keys())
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
    def _row_to_audit_finding(row: sqlite3.Row) -> AuditFinding:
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
                    id, paper_id, file_path, status, progress_percent,
                    current_stage_message, created_at
                ) VALUES (?, ?, ?, 'queued', 0, 'Kuyruğa alındı', ?)
                """,
                (job_id, paper_id, file_path, now),
            )
            row = conn.execute("SELECT * FROM ingestion_jobs WHERE id = ?", (job_id,)).fetchone()
        assert row is not None
        return self._row_to_job(row)

    def list_active_job_paths(self) -> set[str]:
        """Return file paths (raw and resolved) for currently queued or running ingestion jobs."""
        with self.db.connect() as conn:
            rows = conn.execute(
                """
                SELECT file_path FROM ingestion_jobs
                WHERE status IN ('queued', 'extracting_text', 'parsing_llm', 'indexing_vectors')
                """
            ).fetchall()
        paths: set[str] = set()
        for row in rows:
            raw = str(row["file_path"] or "").strip()
            if not raw:
                continue
            paths.add(raw)
            try:
                paths.add(str(Path(raw).resolve()))
            except OSError:
                pass
        return paths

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

        params.append(job_id)
        with self.db.connect() as conn:
            conn.execute(
                f"UPDATE ingestion_jobs SET {', '.join(fields)} WHERE id = ?",
                params,
            )
            row = conn.execute("SELECT * FROM ingestion_jobs WHERE id = ?", (job_id,)).fetchone()
        if row is None:
            raise NotFoundError(error_code="JOB_NOT_FOUND", message="İşlem kaydı bulunamadı.", details={"job_id": job_id})
        return self._row_to_job(row)

    def get_job(self, job_id: str) -> IngestionJob:
        with self.db.connect() as conn:
            row = conn.execute("SELECT * FROM ingestion_jobs WHERE id = ?", (job_id,)).fetchone()
        if row is None:
            raise NotFoundError(error_code="JOB_NOT_FOUND", message="İşlem kaydı bulunamadı.", details={"job_id": job_id})
        return self._row_to_job(row)

    # --- Papers & Validated Extraction Persistence ---

    def get_paper_by_hash(self, file_hash_sha256: str) -> Paper | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM papers WHERE file_hash_sha256 = ?",
                (file_hash_sha256,),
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
    ) -> Paper:
        now = utc_now_iso()
        with self.db.connect() as conn:
            if paper_id:
                existing = conn.execute("SELECT * FROM papers WHERE id = ?", (paper_id,)).fetchone()
                if existing is None:
                    raise NotFoundError(
                        error_code="PAPER_NOT_FOUND",
                        message="Yeniden işlenecek makale bulunamadı.",
                        details={"paper_id": paper_id},
                    )
                conn.execute(
                    """
                    UPDATE papers
                    SET file_path = ?, file_hash_sha256 = ?, page_count = ?,
                        ingestion_status = 'processing', ingestion_error = NULL, updated_at = ?
                    WHERE id = ?
                    """,
                    (file_path, file_hash_sha256, page_count, now, paper_id),
                )
                row = conn.execute("SELECT * FROM papers WHERE id = ?", (paper_id,)).fetchone()
                assert row is not None
                return self._row_to_paper(row)

            new_id = str(uuid.uuid4())
            conn.execute(
                """
                INSERT INTO papers (
                    id, title, file_path, file_hash_sha256, page_count,
                    ingestion_status, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, 'processing', ?, ?)
                """,
                (new_id, title_hint, file_path, file_hash_sha256, page_count, now, now),
            )
            row = conn.execute("SELECT * FROM papers WHERE id = ?", (new_id,)).fetchone()
        assert row is not None
        return self._row_to_paper(row)

    def mark_paper_failed(self, paper_id: str, error_message: str) -> None:
        now = utc_now_iso()
        with self.db.connect() as conn:
            conn.execute(
                """
                UPDATE papers
                SET ingestion_status = 'failed', ingestion_error = ?, updated_at = ?
                WHERE id = ?
                """,
                (error_message, now, paper_id),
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
                WHERE id = ?
                """,
                (status.value, now, paper_id),
            )
            row = conn.execute("SELECT * FROM papers WHERE id = ?", (paper_id,)).fetchone()
            if row is not None and not row["citation_key"]:
                taken = {
                    str(r["citation_key"])
                    for r in conn.execute(
                        "SELECT citation_key FROM papers WHERE citation_key IS NOT NULL AND id != ?",
                        (paper_id,),
                    ).fetchall()
                }
                base = base_citation_key(
                    json.loads(row["authors_json"] or "[]"), row["year"], row["title"]
                )
                key = disambiguate_citation_key(base, taken)
                conn.execute(
                    "UPDATE papers SET citation_key = ? WHERE id = ?", (key, paper_id)
                )
                row = conn.execute("SELECT * FROM papers WHERE id = ?", (paper_id,)).fetchone()
        if row is None:
            raise NotFoundError(error_code="PAPER_NOT_FOUND", message="Makale bulunamadı.", details={"paper_id": paper_id})
        return self._row_to_paper(row)

    def backfill_citation_keys(self) -> int:
        """Deterministically assign citation keys to papers that lack one (Faz 7 migration)."""
        assigned = 0
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT id, title, authors_json, year, citation_key FROM papers ORDER BY created_at, id"
            ).fetchall()
            taken = {str(r["citation_key"]) for r in rows if r["citation_key"]}
            for r in rows:
                if r["citation_key"]:
                    continue
                base = base_citation_key(json.loads(r["authors_json"] or "[]"), r["year"], r["title"])
                key = disambiguate_citation_key(base, taken)
                taken.add(key)
                conn.execute("UPDATE papers SET citation_key = ? WHERE id = ?", (key, r["id"]))
                assigned += 1
        return assigned

    def _get_or_create_variable_conn(
        self,
        conn: sqlite3.Connection,
        *,
        name: str,
        definition: str | None = None,
    ) -> str:
        display = clean_display_label(name)
        key = normalize_variable_key(display)
        if not key:
            key = f"var_{uuid.uuid4().hex[:8]}"
        now = utc_now_iso()

        row = conn.execute("SELECT * FROM variables WHERE normalized_key = ?", (key,)).fetchone()
        if row is not None:
            aliases: list[str] = json.loads(row["aliases_json"] or "[]")
            if display != row["canonical_name"] and display not in aliases:
                aliases.append(display)
                conn.execute(
                    "UPDATE variables SET aliases_json = ?, updated_at = ? WHERE id = ?",
                    (json.dumps(aliases), now, row["id"]),
                )
            if definition and not row["definition"]:
                conn.execute(
                    "UPDATE variables SET definition = ?, updated_at = ? WHERE id = ?",
                    (definition, now, row["id"]),
                )
            return str(row["id"])

        var_id = str(uuid.uuid4())
        # canonical_name UNIQUE çakışmasına karşı kontrol
        existing_name = conn.execute(
            "SELECT id FROM variables WHERE canonical_name = ?", (display,)
        ).fetchone()
        canonical_name = display if existing_name is None else f"{display} ({var_id[:6]})"

        conn.execute(
            """
            INSERT INTO variables (
                id, canonical_name, normalized_key, display_label, aliases_json,
                definition, created_at, updated_at
            ) VALUES (?, ?, ?, ?, '[]', ?, ?, ?)
            """,
            (var_id, canonical_name, key, display, definition, now, now),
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
        """Atomically persist a validated PaperExtractionPayload into SQLite and FTS5."""
        now = utc_now_iso()
        raw_json = payload.model_dump_json()

        with self.db.connect() as conn:
            existing = conn.execute("SELECT id FROM papers WHERE id = ?", (paper_id,)).fetchone()
            if existing is None:
                raise NotFoundError(error_code="PAPER_NOT_FOUND", message="Makale bulunamadı.", details={"paper_id": paper_id})

            # Yeniden işleme durumuna karşı eski çıkarım alt kayıtlarını temizle
            conn.execute("DELETE FROM claims_fts WHERE paper_id = ?", (paper_id,))
            conn.execute("DELETE FROM papers_fts WHERE paper_id = ?", (paper_id,))
            conn.execute("DELETE FROM claims WHERE paper_id = ?", (paper_id,))
            conn.execute("DELETE FROM paper_variables WHERE paper_id = ?", (paper_id,))
            conn.execute("DELETE FROM relationships WHERE paper_id = ?", (paper_id,))
            conn.execute("DELETE FROM scales WHERE paper_id = ?", (paper_id,))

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
                WHERE id = ?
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
                ),
            )

            conn.execute(
                """
                INSERT INTO papers_fts (paper_id, title, abstract, sample_population, study_context)
                VALUES (?, ?, ?, ?, ?)
                """,
                (
                    paper_id,
                    meta.title,
                    meta.abstract or "",
                    sample.sample_population or "",
                    sample.study_context or "",
                ),
            )

            var_cache: dict[str, str] = {}
            for var in payload.variables:
                var_id = self._get_or_create_variable_conn(conn, name=var.name, definition=var.definition)
                var_cache[normalize_variable_key(var.name)] = var_id
                conn.execute(
                    """
                    INSERT INTO paper_variables (id, paper_id, variable_id, role, local_name, page_number)
                    VALUES (?, ?, ?, ?, ?, ?)
                    ON CONFLICT(paper_id, variable_id, role) DO UPDATE SET
                        local_name = excluded.local_name,
                        page_number = COALESCE(excluded.page_number, paper_variables.page_number)
                    """,
                    (str(uuid.uuid4()), paper_id, var_id, var.role.value, clean_display_label(var.name), var.page_number),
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
                        id, paper_id, source_variable_id, target_variable_id,
                        source_role, target_role, direction, effect_size, effect_metric,
                        p_value, statistical_method, mediator_variable_id, moderator_variable_id,
                        sample_subgroup, page_number, quote_snippet,
                        grounding_status, grounding_score, grounding_note,
                        confidence_score, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(uuid.uuid4()),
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
                        id, paper_id, variable_id, name, original_authors, original_year,
                        item_count, cronbach_alpha, composite_reliability, ave,
                        response_format, language, sample_size_override, adaptation_notes,
                        page_number, quote_snippet, grounding_status, grounding_score, grounding_note,
                        created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(uuid.uuid4()),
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
                        id, paper_id, claim_text, claim_type, page_number,
                        section_name, quote_snippet,
                        grounding_status, grounding_score, grounding_note,
                        confidence_score, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        claim_id,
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
                conn.execute(
                    """
                    INSERT INTO claims_fts (claim_id, paper_id, claim_text, quote_snippet)
                    VALUES (?, ?, ?, ?)
                    """,
                    (claim_id, paper_id, claim.claim_text.strip(), claim.quote_snippet or ""),
                )

            row = conn.execute("SELECT * FROM papers WHERE id = ?", (paper_id,)).fetchone()
        assert row is not None
        return self._row_to_paper(row)

    def get_paper(self, paper_id: str) -> Paper:
        with self.db.connect() as conn:
            row = conn.execute("SELECT * FROM papers WHERE id = ?", (paper_id,)).fetchone()
        if row is None:
            raise NotFoundError(error_code="PAPER_NOT_FOUND", message="Makale bulunamadı.", details={"paper_id": paper_id})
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
        where: list[str] = []
        params: list[Any] = []

        if project_id:
            join_sql = "JOIN project_papers pp ON pp.paper_id = p.id AND pp.project_id = ?"
            join_params.append(project_id)
            select_cols = "p.*, pp.screening_status, pp.screening_note"
            if screening_status is not None:
                where.append("pp.screening_status = ?")
                params.append(screening_status.value)

        if status is not None:
            where.append("p.ingestion_status = ?")
            params.append(status.value)
        if search and search.strip():
            term = f"%{search.strip()}%"
            where.append(
                "(p.title LIKE ? OR p.abstract LIKE ? OR p.authors_json LIKE ? OR p.id IN (SELECT paper_id FROM papers_fts WHERE papers_fts MATCH ?))"
            )
            fts_query = " ".join(
                f'"{tok.replace(chr(34), "")}"' for tok in search.strip().split() if tok
            ) or '""'
            params.extend([term, term, term, fts_query])

        where_sql = ("WHERE " + " AND ".join(where)) if where else ""
        full_params = [*join_params, *params]
        with self.db.connect() as conn:
            try:
                total_row = conn.execute(
                    f"SELECT COUNT(*) AS cnt FROM papers p {join_sql} {where_sql}", full_params
                ).fetchone()
                rows = conn.execute(
                    f"SELECT {select_cols} FROM papers p {join_sql} {where_sql} ORDER BY p.created_at DESC LIMIT ? OFFSET ?",
                    [*full_params, limit, offset],
                ).fetchall()
            except sqlite3.OperationalError:
                # FTS söz dizimi özel karakter içerirse LIKE sorgusuna düş
                where_like: list[str] = []
                params_like: list[Any] = []
                if project_id and screening_status is not None:
                    where_like.append("pp.screening_status = ?")
                    params_like.append(screening_status.value)
                if status is not None:
                    where_like.append("p.ingestion_status = ?")
                    params_like.append(status.value)
                if search and search.strip():
                    term = f"%{search.strip()}%"
                    where_like.append("(p.title LIKE ? OR p.abstract LIKE ? OR p.authors_json LIKE ?)")
                    params_like.extend([term, term, term])
                where_sql_like = ("WHERE " + " AND ".join(where_like)) if where_like else ""
                full_like = [*join_params, *params_like]
                total_row = conn.execute(
                    f"SELECT COUNT(*) AS cnt FROM papers p {join_sql} {where_sql_like}", full_like
                ).fetchone()
                rows = conn.execute(
                    f"SELECT {select_cols} FROM papers p {join_sql} {where_sql_like} ORDER BY p.created_at DESC LIMIT ? OFFSET ?",
                    [*full_like, limit, offset],
                ).fetchall()

        total = int(total_row["cnt"]) if total_row else 0
        return [self._row_to_paper(r) for r in rows], total

    def get_paper_detail(self, paper_id: str) -> PaperDetailResponse:
        with self.db.connect() as conn:
            p_row = conn.execute("SELECT * FROM papers WHERE id = ?", (paper_id,)).fetchone()
            if p_row is None:
                raise NotFoundError(error_code="PAPER_NOT_FOUND", message="Makale bulunamadı.", details={"paper_id": paper_id})
            pv_rows = conn.execute("SELECT * FROM paper_variables WHERE paper_id = ?", (paper_id,)).fetchall()
            rel_rows = conn.execute("SELECT * FROM relationships WHERE paper_id = ? ORDER BY page_number", (paper_id,)).fetchall()
            scale_rows = conn.execute("SELECT * FROM scales WHERE paper_id = ? ORDER BY page_number", (paper_id,)).fetchall()
            claim_rows = conn.execute("SELECT * FROM claims WHERE paper_id = ? ORDER BY page_number", (paper_id,)).fetchall()

        return PaperDetailResponse(
            paper=self._row_to_paper(p_row),
            variables=[self._row_to_paper_variable(r) for r in pv_rows],
            relationships=[self._row_to_relationship(r) for r in rel_rows],
            scales=[self._row_to_scale(r) for r in scale_rows],
            claims=[self._row_to_claim(r) for r in claim_rows],
        )

    def delete_paper(self, paper_id: str) -> None:
        with self.db.connect() as conn:
            existing = conn.execute("SELECT id FROM papers WHERE id = ?", (paper_id,)).fetchone()
            if existing is None:
                raise NotFoundError(error_code="PAPER_NOT_FOUND", message="Silinecek makale bulunamadı.", details={"paper_id": paper_id})
            conn.execute("DELETE FROM claims_fts WHERE paper_id = ?", (paper_id,))
            conn.execute("DELETE FROM papers_fts WHERE paper_id = ?", (paper_id,))
            conn.execute("DELETE FROM papers WHERE id = ?", (paper_id,))

    # --- Faz 7: Citations & External References ---

    def search_papers_for_citations(self, query: str | None, limit: int = 10) -> list[Paper]:
        """Search pool papers for @-autocomplete suggestions (title/author/doi/key/year)."""
        with self.db.connect() as conn:
            if query and query.strip():
                term = f"%{query.strip()}%"
                rows = conn.execute(
                    """
                    SELECT * FROM papers
                    WHERE title LIKE ? OR authors_json LIKE ? OR doi LIKE ?
                       OR citation_key LIKE ? OR CAST(COALESCE(year, '') AS TEXT) LIKE ?
                    ORDER BY year DESC, title COLLATE NOCASE
                    LIMIT ?
                    """,
                    (term, term, term, term, term, limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM papers ORDER BY year DESC, title COLLATE NOCASE LIMIT ?",
                    (limit,),
                ).fetchall()
        return [self._row_to_paper(r) for r in rows]

    def get_paper_by_citation_key(self, citation_key: str) -> Paper | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM papers WHERE citation_key = ?", (citation_key,)
            ).fetchone()
        return self._row_to_paper(row) if row else None

    def get_paper_by_doi(self, doi: str) -> Paper | None:
        normalized = normalize_doi(doi)
        if not normalized:
            return None
        with self.db.connect() as conn:
            rows = conn.execute("SELECT * FROM papers WHERE doi IS NOT NULL").fetchall()
        for row in rows:
            if normalize_doi(row["doi"]) == normalized:
                return self._row_to_paper(row)
        return None

    def find_paper_by_title(self, title: str) -> Paper | None:
        normalized = normalize_title(title)
        if not normalized:
            return None
        with self.db.connect() as conn:
            rows = conn.execute("SELECT * FROM papers").fetchall()
        for row in rows:
            if normalize_title(row["title"]) == normalized:
                return self._row_to_paper(row)
        return None

    def list_all_papers(self) -> list[Paper]:
        with self.db.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM papers ORDER BY citation_key COLLATE NOCASE, created_at, id"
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
        """Fill only NULL metadata fields on a paper from an imported reference."""
        with self.db.connect() as conn:
            conn.execute(
                """
                UPDATE papers
                SET doi = COALESCE(doi, ?),
                    year = COALESCE(year, ?),
                    journal = COALESCE(journal, ?),
                    updated_at = ?
                WHERE id = ?
                """,
                (doi, year, journal, utc_now_iso(), paper_id),
            )

    @staticmethod
    def _row_to_external_reference(row: sqlite3.Row) -> ExternalReference:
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
                "SELECT * FROM external_references ORDER BY citation_key COLLATE NOCASE"
            ).fetchall()
        return [self._row_to_external_reference(r) for r in rows]

    def search_external_references_for_citations(
        self, query: str | None, limit: int = 10
    ) -> list[ExternalReference]:
        """Search unmatched external references for @-autocomplete suggestions."""
        with self.db.connect() as conn:
            if query and query.strip():
                term = f"%{query.strip()}%"
                rows = conn.execute(
                    """
                    SELECT * FROM external_references
                    WHERE matched_paper_id IS NULL
                      AND (
                        title LIKE ? OR authors_json LIKE ? OR doi LIKE ?
                        OR citation_key LIKE ? OR CAST(COALESCE(year, '') AS TEXT) LIKE ?
                      )
                    ORDER BY year DESC, title COLLATE NOCASE
                    LIMIT ?
                    """,
                    (term, term, term, term, term, limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT * FROM external_references
                    WHERE matched_paper_id IS NULL
                    ORDER BY year DESC, title COLLATE NOCASE
                    LIMIT ?
                    """,
                    (limit,),
                ).fetchall()
        return [self._row_to_external_reference(r) for r in rows]

    def find_external_reference(self, *, doi: str | None, title: str) -> ExternalReference | None:
        normalized_doi = normalize_doi(doi)
        normalized_title = normalize_title(title)
        with self.db.connect() as conn:
            rows = conn.execute("SELECT * FROM external_references").fetchall()
        for row in rows:
            if normalized_doi and normalize_doi(row["doi"]) == normalized_doi:
                return self._row_to_external_reference(row)
            if normalized_title and normalize_title(row["title"]) == normalized_title:
                return self._row_to_external_reference(row)
        return None

    def get_external_reference_by_key(self, citation_key: str) -> ExternalReference | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM external_references WHERE citation_key = ?", (citation_key,)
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
                "SELECT * FROM external_references WHERE citation_key = ?", (citation_key,)
            ).fetchone()
            if existing is None:
                conn.execute(
                    """
                    INSERT INTO external_references (
                        id, citation_key, entry_type, title, authors_json, year, journal,
                        doi, url, source_format, raw_entry, matched_paper_id, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(uuid.uuid4()), citation_key, entry_type, title,
                        json.dumps(authors, ensure_ascii=False), year, journal, doi, url,
                        source_format, raw_entry, matched_paper_id, now, now,
                    ),
                )
            else:
                conn.execute(
                    """
                    UPDATE external_references
                    SET entry_type = ?, title = ?, authors_json = ?, year = ?, journal = ?,
                        doi = ?, url = ?, source_format = ?, raw_entry = ?,
                        matched_paper_id = ?, updated_at = ?
                    WHERE citation_key = ?
                    """,
                    (
                        entry_type, title, json.dumps(authors, ensure_ascii=False), year,
                        journal, doi, url, source_format, raw_entry, matched_paper_id, now,
                        citation_key,
                    ),
                )
            row = conn.execute(
                "SELECT * FROM external_references WHERE citation_key = ?", (citation_key,)
            ).fetchone()
        assert row is not None
        return self._row_to_external_reference(row)

    def delete_external_reference(self, reference_id: str) -> None:
        with self.db.connect() as conn:
            existing = conn.execute(
                "SELECT id FROM external_references WHERE id = ?", (reference_id,)
            ).fetchone()
            if existing is None:
                raise NotFoundError(
                    error_code="REFERENCE_NOT_FOUND",
                    message="Referans bulunamadı.",
                    details={"reference_id": reference_id},
                )
            conn.execute("DELETE FROM external_references WHERE id = ?", (reference_id,))

    def taken_citation_keys(self) -> set[str]:
        """All citation keys reserved by pool papers and imported references."""
        with self.db.connect() as conn:
            paper_keys = {
                str(r["citation_key"])
                for r in conn.execute(
                    "SELECT citation_key FROM papers WHERE citation_key IS NOT NULL"
                ).fetchall()
            }
            ref_keys = {
                str(r["citation_key"])
                for r in conn.execute("SELECT citation_key FROM external_references").fetchall()
            }
        return paper_keys | ref_keys

    # --- Variables & Merge ---

    def get_variable(self, variable_id: str) -> Variable:
        with self.db.connect() as conn:
            row = conn.execute("SELECT * FROM variables WHERE id = ?", (variable_id,)).fetchone()
        if row is None:
            raise NotFoundError(error_code="VARIABLE_NOT_FOUND", message="Değişken bulunamadı.", details={"variable_id": variable_id})
        return self._row_to_variable(row)

    def merge_variables(self, source_variable_ids: list[str], target_variable_id: str) -> Variable:
        if target_variable_id in source_variable_ids:
            source_variable_ids = [sid for sid in source_variable_ids if sid != target_variable_id]
        if not source_variable_ids:
            return self.get_variable(target_variable_id)

        now = utc_now_iso()
        with self.db.connect() as conn:
            target_row = conn.execute("SELECT * FROM variables WHERE id = ?", (target_variable_id,)).fetchone()
            if target_row is None:
                raise NotFoundError(
                    error_code="VARIABLE_NOT_FOUND",
                    message="Hedef değişken bulunamadı.",
                    details={"variable_id": target_variable_id},
                )

            aliases: list[str] = json.loads(target_row["aliases_json"] or "[]")
            for src_id in source_variable_ids:
                src_row = conn.execute("SELECT * FROM variables WHERE id = ?", (src_id,)).fetchone()
                if src_row is None:
                    raise NotFoundError(
                        error_code="VARIABLE_NOT_FOUND",
                        message="Birleştirilecek kaynak değişken bulunamadı.",
                        details={"variable_id": src_id},
                    )
                for candidate in [src_row["canonical_name"], src_row["display_label"], *json.loads(src_row["aliases_json"] or "[]")]:
                    if candidate != target_row["canonical_name"] and candidate not in aliases:
                        aliases.append(candidate)

                # paper_variables UNIQUE(paper_id, variable_id, role) çakışmalarını çöz
                src_pvs = conn.execute("SELECT * FROM paper_variables WHERE variable_id = ?", (src_id,)).fetchall()
                for pv in src_pvs:
                    dup = conn.execute(
                        "SELECT id FROM paper_variables WHERE paper_id = ? AND variable_id = ? AND role = ?",
                        (pv["paper_id"], target_variable_id, pv["role"]),
                    ).fetchone()
                    if dup:
                        conn.execute("DELETE FROM paper_variables WHERE id = ?", (pv["id"],))
                    else:
                        conn.execute(
                            "UPDATE paper_variables SET variable_id = ? WHERE id = ?",
                            (target_variable_id, pv["id"]),
                        )

                conn.execute("UPDATE relationships SET source_variable_id = ? WHERE source_variable_id = ?", (target_variable_id, src_id))
                conn.execute("UPDATE relationships SET target_variable_id = ? WHERE target_variable_id = ?", (target_variable_id, src_id))
                conn.execute("UPDATE relationships SET mediator_variable_id = ? WHERE mediator_variable_id = ?", (target_variable_id, src_id))
                conn.execute("UPDATE relationships SET moderator_variable_id = ? WHERE moderator_variable_id = ?", (target_variable_id, src_id))
                conn.execute("UPDATE scales SET variable_id = ? WHERE variable_id = ?", (target_variable_id, src_id))
                conn.execute("DELETE FROM variables WHERE id = ?", (src_id,))

            conn.execute(
                "UPDATE variables SET aliases_json = ?, updated_at = ? WHERE id = ?",
                (json.dumps(aliases), now, target_variable_id),
            )
            updated = conn.execute("SELECT * FROM variables WHERE id = ?", (target_variable_id,)).fetchone()
        assert updated is not None
        return self._row_to_variable(updated)

    # --- Scale & Method Matrix (Tab 2) ---

    def query_scale_matrix(self, filters: ScaleMatrixFilter) -> ScaleMatrixResponse:
        where: list[str] = []
        params: list[Any] = []

        if filters.search and filters.search.strip():
            term = f"%{filters.search.strip()}%"
            where.append(
                "(s.name LIKE ? OR p.title LIKE ? OR COALESCE(v.display_label, '') LIKE ? OR COALESCE(s.original_authors, '') LIKE ?)"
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
            where.append("p.statistical_methods_json LIKE ?")
            params.append(f'%"{filters.statistical_method.strip()}"%')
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
            join_extra = "JOIN project_papers pp ON pp.paper_id = p.id AND pp.project_id = ?"
            join_params.append(filters.project_id)
            if not filters.include_excluded:
                where.append("pp.screening_status != 'excluded'")

        where_sql = ("WHERE " + " AND ".join(where)) if where else ""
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
                ORDER BY ({sort_col} IS NULL) ASC, {sort_col} {sort_dir}, s.name ASC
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
                    WHERE pp.project_id = ? AND pp.screening_status != 'excluded'
                    """,
                    (project_id,),
                ).fetchall()
            else:
                rows = conn.execute("SELECT statistical_methods_json FROM papers").fetchall()
        for r in rows:
            for method in json.loads(r["statistical_methods_json"] or "[]"):
                if isinstance(method, str) and method.strip():
                    key = method.strip()
                    counts[key] = counts.get(key, 0) + 1
        return [
            MethodCountItem(method=k, count=v)
            for k, v in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
        ]

    # --- Graph, Gaps & Contradictions (Tab 1) ---

    def fetch_graph_snapshot(
        self,
        *,
        project_id: str | None = None,
        include_excluded: bool = False,
    ) -> Any:
        from app.services.graph_service import GraphSnapshot

        with self.db.connect() as conn:
            var_rows = conn.execute("SELECT * FROM variables").fetchall()
            if project_id:
                excl_clause = "" if include_excluded else "AND pp.screening_status != 'excluded'"
                pv_rows = conn.execute(
                    f"""
                    SELECT pv.*, p.year
                    FROM paper_variables pv
                    JOIN papers p ON p.id = pv.paper_id
                    JOIN project_papers pp ON pp.paper_id = p.id AND pp.project_id = ? {excl_clause}
                    """,
                    (project_id,),
                ).fetchall()
                rel_rows = conn.execute(
                    f"""
                    SELECT r.*, p.title AS paper_title, p.authors_json, p.year,
                           p.sample_size, p.statistical_methods_json
                    FROM relationships r
                    JOIN papers p ON p.id = r.paper_id
                    JOIN project_papers pp ON pp.paper_id = p.id AND pp.project_id = ? {excl_clause}
                    """,
                    (project_id,),
                ).fetchall()
            else:
                pv_rows = conn.execute(
                    """
                    SELECT pv.*, p.year
                    FROM paper_variables pv
                    JOIN papers p ON p.id = pv.paper_id
                    """
                ).fetchall()
                rel_rows = conn.execute(
                    """
                    SELECT r.*, p.title AS paper_title, p.authors_json, p.year,
                           p.sample_size, p.statistical_methods_json
                    FROM relationships r
                    JOIN papers p ON p.id = r.paper_id
                    """
                ).fetchall()

        return GraphSnapshot(
            variables=[dict(r) for r in var_rows],
            paper_variables=[dict(r) for r in pv_rows],
            relationships=[dict(r) for r in rel_rows],
        )

    def build_graph(
        self,
        *,
        min_paper_count: int = 1,
        direction: RelationshipDirection | None = None,
        year_from: int | None = None,
        year_to: int | None = None,
        variable_ids: list[str] | None = None,
        project_id: str | None = None,
    ) -> GraphResponse:
        from app.services.graph_service import GraphService

        return GraphService(self).build_graph(
            min_paper_count=min_paper_count,
            direction=direction,
            year_from=year_from,
            year_to=year_to,
            variable_ids=variable_ids,
            project_id=project_id,
        )

    def compute_research_gaps(
        self, *, limit: int = 20, min_gap_score: float = 0.0, project_id: str | None = None
    ) -> list[ResearchGap]:
        from app.services.graph_service import GraphService

        return GraphService(self).compute_research_gaps(
            limit=limit, min_gap_score=min_gap_score, project_id=project_id
        )

    def compute_contradictions(
        self, edge_key: str | None = None, *, project_id: str | None = None
    ) -> list[ContradictionCluster]:
        from app.services.graph_service import GraphService

        return GraphService(self).compute_contradictions(edge_key=edge_key, project_id=project_id)

    # --- Style Profiles, Drafts & Audit Findings ---

    def list_style_profiles(self) -> list[StyleProfile]:
        with self.db.connect() as conn:
            rows = conn.execute("SELECT * FROM style_profiles ORDER BY is_active DESC, created_at DESC").fetchall()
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
                conn.execute("UPDATE style_profiles SET is_active = 0")
            conn.execute(
                """
                INSERT INTO style_profiles (
                    id, name, source_files_json, tone, avg_sentence_length,
                    passive_voice_ratio, hedging_phrases_json, transition_phrases_json,
                    citation_style, lexical_preferences_json, system_prompt_summary,
                    is_active, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    profile_id,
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
            row = conn.execute("SELECT * FROM style_profiles WHERE id = ?", (profile_id,)).fetchone()
        assert row is not None
        return self._row_to_style_profile(row)

    def list_drafts(self, *, project_id: str | None = None) -> list[Draft]:
        with self.db.connect() as conn:
            if project_id:
                rows = conn.execute(
                    "SELECT * FROM drafts WHERE project_id = ? ORDER BY updated_at DESC",
                    (project_id,),
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM drafts ORDER BY updated_at DESC").fetchall()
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
                sp = conn.execute("SELECT id FROM style_profiles WHERE id = ?", (style_profile_id,)).fetchone()
                if sp is None:
                    raise NotFoundError(
                        error_code="STYLE_PROFILE_NOT_FOUND",
                        message="Belirtilen stil profili bulunamadı.",
                        details={"style_profile_id": style_profile_id},
                    )
            if project_id:
                proj = conn.execute("SELECT id FROM projects WHERE id = ?", (project_id,)).fetchone()
                if proj is None:
                    raise NotFoundError(
                        error_code="PROJECT_NOT_FOUND",
                        message="Proje bulunamadı.",
                        details={"project_id": project_id},
                    )
            conn.execute(
                """
                INSERT INTO drafts (id, title, content_markdown, style_profile_id, project_id, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (draft_id, title, content_markdown, style_profile_id, project_id, now, now),
            )
            row = conn.execute("SELECT * FROM drafts WHERE id = ?", (draft_id,)).fetchone()
        assert row is not None
        return self._row_to_draft(row)

    def get_draft(self, draft_id: str) -> Draft:
        with self.db.connect() as conn:
            row = conn.execute("SELECT * FROM drafts WHERE id = ?", (draft_id,)).fetchone()
        if row is None:
            raise NotFoundError(error_code="DRAFT_NOT_FOUND", message="Taslak bulunamadı.", details={"draft_id": draft_id})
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
        params.append(draft_id)

        with self.db.connect() as conn:
            existing = conn.execute("SELECT id FROM drafts WHERE id = ?", (draft_id,)).fetchone()
            if existing is None:
                raise NotFoundError(error_code="DRAFT_NOT_FOUND", message="Taslak bulunamadı.", details={"draft_id": draft_id})
            if update_project_id and project_id:
                proj = conn.execute("SELECT id FROM projects WHERE id = ?", (project_id,)).fetchone()
                if proj is None:
                    raise NotFoundError(
                        error_code="PROJECT_NOT_FOUND",
                        message="Proje bulunamadı.",
                        details={"project_id": project_id},
                    )
            conn.execute(f"UPDATE drafts SET {', '.join(fields)} WHERE id = ?", params)
            row = conn.execute("SELECT * FROM drafts WHERE id = ?", (draft_id,)).fetchone()
        assert row is not None
        return self._row_to_draft(row)

    def delete_draft(self, draft_id: str) -> None:
        with self.db.connect() as conn:
            existing = conn.execute("SELECT id FROM drafts WHERE id = ?", (draft_id,)).fetchone()
            if existing is None:
                raise NotFoundError(error_code="DRAFT_NOT_FOUND", message="Silinecek taslak bulunamadı.", details={"draft_id": draft_id})
            conn.execute("DELETE FROM drafts WHERE id = ?", (draft_id,))

    def dismiss_audit_finding(self, finding_id: str, is_dismissed: bool) -> AuditFinding:
        with self.db.connect() as conn:
            existing = conn.execute("SELECT id FROM audit_findings WHERE id = ?", (finding_id,)).fetchone()
            if existing is None:
                raise NotFoundError(
                    error_code="AUDIT_FINDING_NOT_FOUND",
                    message="Denetim bulgusu bulunamadı.",
                    details={"finding_id": finding_id},
                )
            conn.execute(
                "UPDATE audit_findings SET is_dismissed = ? WHERE id = ?",
                (1 if is_dismissed else 0, finding_id),
            )
            row = conn.execute("SELECT * FROM audit_findings WHERE id = ?", (finding_id,)).fetchone()
        assert row is not None
        return self._row_to_audit_finding(row)

    def get_style_profile(self, profile_id: str) -> StyleProfile:
        with self.db.connect() as conn:
            row = conn.execute("SELECT * FROM style_profiles WHERE id = ?", (profile_id,)).fetchone()
        if row is None:
            raise NotFoundError(
                error_code="STYLE_PROFILE_NOT_FOUND",
                message="Stil profili bulunamadı.",
                details={"style_profile_id": profile_id},
            )
        return self._row_to_style_profile(row)

    def get_active_style_profile(self) -> StyleProfile | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM style_profiles WHERE is_active = 1 ORDER BY updated_at DESC LIMIT 1"
            ).fetchone()
        return self._row_to_style_profile(row) if row else None

    def activate_style_profile(self, profile_id: str) -> StyleProfile:
        now = utc_now_iso()
        with self.db.connect() as conn:
            existing = conn.execute("SELECT id FROM style_profiles WHERE id = ?", (profile_id,)).fetchone()
            if existing is None:
                raise NotFoundError(
                    error_code="STYLE_PROFILE_NOT_FOUND",
                    message="Stil profili bulunamadı.",
                    details={"style_profile_id": profile_id},
                )
            conn.execute("UPDATE style_profiles SET is_active = 0")
            conn.execute(
                "UPDATE style_profiles SET is_active = 1, updated_at = ? WHERE id = ?",
                (now, profile_id),
            )
            row = conn.execute("SELECT * FROM style_profiles WHERE id = ?", (profile_id,)).fetchone()
        assert row is not None
        return self._row_to_style_profile(row)

    def get_pool_fingerprint(self) -> str:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT COUNT(*) AS cnt, COALESCE(MAX(updated_at), '') AS latest FROM papers WHERE ingestion_status = 'completed'"
            ).fetchone()
        cnt = int(row["cnt"]) if row else 0
        latest = str(row["latest"]) if row else ""
        return f"{cnt}:{latest}"

    def fetch_critic_evidence_snapshot(self) -> Any:
        from app.services.critic_service import CriticEvidenceSnapshot

        with self.db.connect() as conn:
            papers = conn.execute(
                "SELECT * FROM papers WHERE ingestion_status = 'completed'"
            ).fetchall()
            variables = conn.execute("SELECT * FROM variables").fetchall()
            relationships = conn.execute(
                """
                SELECT r.* FROM relationships r
                JOIN papers p ON p.id = r.paper_id
                WHERE p.ingestion_status = 'completed'
                """
            ).fetchall()
            claims = conn.execute(
                """
                SELECT c.* FROM claims c
                JOIN papers p ON p.id = c.paper_id
                WHERE p.ingestion_status = 'completed'
                """
            ).fetchall()

        return CriticEvidenceSnapshot(
            papers_by_id={r["id"]: dict(r) for r in papers},
            variables=[dict(r) for r in variables],
            relationships=[dict(r) for r in relationships],
            claims=[dict(r) for r in claims],
        )

    def _hydrate_audit_result(self, conn: sqlite3.Connection, row: sqlite3.Row) -> AuditResult:
        finding_rows = conn.execute(
            "SELECT * FROM audit_findings WHERE audit_result_id = ? ORDER BY created_at ASC",
            (row["id"],),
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
                WHERE draft_id = ? AND paragraph_hash = ?
                ORDER BY created_at DESC LIMIT 1
                """,
                (draft_id, paragraph_hash),
            ).fetchone()
            if row is None:
                return None
            return self._hydrate_audit_result(conn, row)

    def save_audit_result(self, result: AuditResult) -> AuditResult:
        with self.db.connect() as conn:
            conn.execute(
                """
                INSERT INTO audit_results (
                    id, draft_id, paragraph_index, paragraph_hash, paragraph_text,
                    overall_status, style_alignment_score, evidence_coverage_score,
                    summary, model_used, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    result.id,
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
                        id, audit_result_id, finding_type, severity, excerpt, explanation,
                        suggestion, related_paper_id, related_claim_id, related_relationship_id,
                        page_number, quote_snippet, is_dismissed, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        f.id,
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
            existing = conn.execute("SELECT id FROM drafts WHERE id = ?", (draft_id,)).fetchone()
            if existing is None:
                raise NotFoundError(error_code="DRAFT_NOT_FOUND", message="Taslak bulunamadı.", details={"draft_id": draft_id})
            rows = conn.execute(
                """
                SELECT * FROM audit_results
                WHERE draft_id = ?
                ORDER BY paragraph_index ASC, created_at DESC
                """,
                (draft_id,),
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

    # --- Faz 9: Projects, PRISMA Screening & Human-in-the-Loop Editing ---

    @staticmethod
    def _row_to_project(row: sqlite3.Row) -> Project:
        keys = set(row.keys())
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
    def _row_to_membership(row: sqlite3.Row) -> ProjectPaperMembership:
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
                f"{self._PROJECT_AGG_SQL} GROUP BY pr.id ORDER BY pr.updated_at DESC, pr.name COLLATE NOCASE"
            ).fetchall()
        return [self._row_to_project(r) for r in rows]

    def get_project(self, project_id: str) -> Project:
        with self.db.connect() as conn:
            row = conn.execute(
                f"{self._PROJECT_AGG_SQL} WHERE pr.id = ? GROUP BY pr.id",
                (project_id,),
            ).fetchone()
        if row is None:
            raise NotFoundError(
                error_code="PROJECT_NOT_FOUND",
                message="Proje bulunamadı.",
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
                INSERT INTO projects (id, name, description, color, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (project_id, name.strip(), description, color or "#935711", now, now),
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
        params.append(project_id)

        with self.db.connect() as conn:
            existing = conn.execute("SELECT id FROM projects WHERE id = ?", (project_id,)).fetchone()
            if existing is None:
                raise NotFoundError(
                    error_code="PROJECT_NOT_FOUND",
                    message="Proje bulunamadı.",
                    details={"project_id": project_id},
                )
            conn.execute(f"UPDATE projects SET {', '.join(updates)} WHERE id = ?", params)
        return self.get_project(project_id)

    def delete_project(self, project_id: str) -> None:
        with self.db.connect() as conn:
            existing = conn.execute("SELECT id FROM projects WHERE id = ?", (project_id,)).fetchone()
            if existing is None:
                raise NotFoundError(
                    error_code="PROJECT_NOT_FOUND",
                    message="Silinecek proje bulunamadı.",
                    details={"project_id": project_id},
                )
            conn.execute("DELETE FROM projects WHERE id = ?", (project_id,))

    def add_paper_to_project(self, project_id: str, paper_id: str) -> ProjectPaperMembership:
        now = utc_now_iso()
        with self.db.connect() as conn:
            if conn.execute("SELECT id FROM projects WHERE id = ?", (project_id,)).fetchone() is None:
                raise NotFoundError(
                    error_code="PROJECT_NOT_FOUND",
                    message="Proje bulunamadı.",
                    details={"project_id": project_id},
                )
            if conn.execute("SELECT id FROM papers WHERE id = ?", (paper_id,)).fetchone() is None:
                raise NotFoundError(
                    error_code="PAPER_NOT_FOUND",
                    message="Makale bulunamadı.",
                    details={"paper_id": paper_id},
                )
            conn.execute(
                """
                INSERT OR IGNORE INTO project_papers (
                    project_id, paper_id, screening_status, screening_note, added_at, updated_at
                ) VALUES (?, ?, 'unscreened', NULL, ?, ?)
                """,
                (project_id, paper_id, now, now),
            )
            conn.execute("UPDATE projects SET updated_at = ? WHERE id = ?", (now, project_id))
            row = conn.execute(
                "SELECT * FROM project_papers WHERE project_id = ? AND paper_id = ?",
                (project_id, paper_id),
            ).fetchone()
        assert row is not None
        return self._row_to_membership(row)

    def remove_paper_from_project(self, project_id: str, paper_id: str) -> None:
        with self.db.connect() as conn:
            if conn.execute("SELECT id FROM projects WHERE id = ?", (project_id,)).fetchone() is None:
                raise NotFoundError(
                    error_code="PROJECT_NOT_FOUND",
                    message="Proje bulunamadı.",
                    details={"project_id": project_id},
                )
            conn.execute(
                "DELETE FROM project_papers WHERE project_id = ? AND paper_id = ?",
                (project_id, paper_id),
            )
            conn.execute("UPDATE projects SET updated_at = ? WHERE id = ?", (utc_now_iso(), project_id))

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
            if conn.execute("SELECT id FROM projects WHERE id = ?", (project_id,)).fetchone() is None:
                raise NotFoundError(
                    error_code="PROJECT_NOT_FOUND",
                    message="Proje bulunamadı.",
                    details={"project_id": project_id},
                )
            if conn.execute("SELECT id FROM papers WHERE id = ?", (paper_id,)).fetchone() is None:
                raise NotFoundError(
                    error_code="PAPER_NOT_FOUND",
                    message="Makale bulunamadı.",
                    details={"paper_id": paper_id},
                )
            existing = conn.execute(
                "SELECT 1 FROM project_papers WHERE project_id = ? AND paper_id = ?",
                (project_id, paper_id),
            ).fetchone()
            if existing is None:
                conn.execute(
                    """
                    INSERT INTO project_papers (
                        project_id, paper_id, screening_status, screening_note, added_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (project_id, paper_id, screening_status.value, cleaned_note, now, now),
                )
            else:
                conn.execute(
                    """
                    UPDATE project_papers
                    SET screening_status = ?, screening_note = ?, updated_at = ?
                    WHERE project_id = ? AND paper_id = ?
                    """,
                    (screening_status.value, cleaned_note, now, project_id, paper_id),
                )
            conn.execute("UPDATE projects SET updated_at = ? WHERE id = ?", (now, project_id))
            row = conn.execute(
                "SELECT * FROM project_papers WHERE project_id = ? AND paper_id = ?",
                (project_id, paper_id),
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
                WHERE project_id = ? AND screening_status = 'excluded'
                GROUP BY reason
                ORDER BY cnt DESC, reason ASC
                """,
                (project_id,),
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

        params.append(paper_id)
        with self.db.connect() as conn:
            existing = conn.execute("SELECT id FROM papers WHERE id = ?", (paper_id,)).fetchone()
            if existing is None:
                raise NotFoundError(
                    error_code="PAPER_NOT_FOUND",
                    message="Makale bulunamadı.",
                    details={"paper_id": paper_id},
                )
            conn.execute(f"UPDATE papers SET {', '.join(updates)} WHERE id = ?", params)
            row = conn.execute("SELECT * FROM papers WHERE id = ?", (paper_id,)).fetchone()
            assert row is not None
            # FTS5 senkronizasyonu
            conn.execute("DELETE FROM papers_fts WHERE paper_id = ?", (paper_id,))
            conn.execute(
                """
                INSERT INTO papers_fts (paper_id, title, abstract, sample_population, study_context)
                VALUES (?, ?, ?, ?, ?)
                """,
                (
                    paper_id,
                    row["title"] or "",
                    row["abstract"] or "",
                    row["sample_population"] or "",
                    row["study_context"] or "",
                ),
            )
            if not row["citation_key"]:
                taken = {
                    str(r["citation_key"])
                    for r in conn.execute(
                        "SELECT citation_key FROM papers WHERE citation_key IS NOT NULL AND id != ?",
                        (paper_id,),
                    ).fetchall()
                }
                base = base_citation_key(
                    json.loads(row["authors_json"] or "[]"), row["year"], row["title"]
                )
                key = disambiguate_citation_key(base, taken)
                conn.execute("UPDATE papers SET citation_key = ? WHERE id = ?", (key, paper_id))
                row = conn.execute("SELECT * FROM papers WHERE id = ?", (paper_id,)).fetchone()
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
            existing = conn.execute("SELECT * FROM scales WHERE id = ?", (scale_id,)).fetchone()
            if existing is None:
                raise NotFoundError(
                    error_code="SCALE_NOT_FOUND",
                    message="Ölçek kaydı bulunamadı.",
                    details={"scale_id": scale_id},
                )
            if updates:
                conn.execute(f"UPDATE scales SET {', '.join(updates)} WHERE id = ?", [*params, scale_id])
            row = conn.execute("SELECT * FROM scales WHERE id = ?", (scale_id,)).fetchone()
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
            existing = conn.execute("SELECT * FROM relationships WHERE id = ?", (relationship_id,)).fetchone()
            if existing is None:
                raise NotFoundError(
                    error_code="RELATIONSHIP_NOT_FOUND",
                    message="İlişki kaydı bulunamadı.",
                    details={"relationship_id": relationship_id},
                )
            if updates:
                conn.execute(
                    f"UPDATE relationships SET {', '.join(updates)} WHERE id = ?",
                    [*params, relationship_id],
                )
            row = conn.execute("SELECT * FROM relationships WHERE id = ?", (relationship_id,)).fetchone()
        assert row is not None
        return self._row_to_relationship(row)

    # --- Faz 10: Kanıtlı Q&A ve Hipotez Önerici Yardımcıları ---

    def list_allowed_paper_ids(self, project_id: str | None = None) -> set[str] | None:
        """Return non-excluded paper IDs for a project, or None for full pool."""
        if not project_id:
            return None
        with self.db.connect() as conn:
            rows = conn.execute(
                """
                SELECT paper_id FROM project_papers
                WHERE project_id = ? AND screening_status != 'excluded'
                """,
                (project_id,),
            ).fetchall()
        return {str(r["paper_id"]) for r in rows}

    def search_claims_fts(
        self,
        query: str,
        *,
        project_id: str | None = None,
        limit: int = 8,
    ) -> list[dict[str, Any]]:
        """Query claims_fts with project scoping and clean LIKE fallback."""
        tokens = [tok.strip(".,!?;:\"'()[]{}").lower() for tok in query.split()]
        tokens = [t for t in tokens if len(t) >= 3][:8]
        if not tokens:
            return []

        join_proj = (
            "JOIN project_papers pp ON pp.paper_id = c.paper_id AND pp.project_id = ? AND pp.screening_status != 'excluded'"
            if project_id
            else ""
        )
        proj_params: list[Any] = [project_id] if project_id else []

        with self.db.connect() as conn:
            rows: list[sqlite3.Row] = []
            fts_expr = " OR ".join(f'"{t.replace(chr(34), "")}"' for t in tokens)
            try:
                rows = conn.execute(
                    f"""
                    SELECT c.*, p.title AS paper_title, p.authors_json, p.year, p.citation_key
                    FROM claims_fts f
                    JOIN claims c ON c.id = f.claim_id
                    JOIN papers p ON p.id = c.paper_id
                    {join_proj}
                    WHERE p.ingestion_status = 'completed'
                      AND claims_fts MATCH ?
                    ORDER BY rank
                    LIMIT ?
                    """,
                    [*proj_params, fts_expr, limit],
                ).fetchall()
            except sqlite3.OperationalError:
                rows = []

            if not rows:
                like_clauses = " OR ".join(
                    "(LOWER(c.claim_text) LIKE ? OR LOWER(COALESCE(c.quote_snippet, '')) LIKE ?)"
                    for _ in tokens[:4]
                )
                like_params: list[Any] = []
                for tok in tokens[:4]:
                    pat = f"%{tok}%"
                    like_params.extend([pat, pat])
                rows = conn.execute(
                    f"""
                    SELECT c.*, p.title AS paper_title, p.authors_json, p.year, p.citation_key
                    FROM claims c
                    JOIN papers p ON p.id = c.paper_id
                    {join_proj}
                    WHERE p.ingestion_status = 'completed'
                      AND ({like_clauses})
                    ORDER BY c.grounding_score DESC, c.confidence_score DESC
                    LIMIT ?
                    """,
                    [*proj_params, *like_params, limit],
                ).fetchall()

        return [dict(r) for r in rows]

    def fetch_gap_context(
        self,
        source_variable_id: str,
        target_variable_id: str,
        *,
        project_id: str | None = None,
    ) -> dict[str, Any]:
        """Gather validated neighborhood, scales, and methods around a research gap pair."""
        src = self.get_variable(source_variable_id)
        tgt = self.get_variable(target_variable_id)
        excl_join = (
            "JOIN project_papers pp ON pp.paper_id = p.id AND pp.project_id = ? AND pp.screening_status != 'excluded'"
            if project_id
            else ""
        )
        proj_params: list[Any] = [project_id] if project_id else []

        with self.db.connect() as conn:
            rel_rows = conn.execute(
                f"""
                SELECT r.*, p.title AS paper_title, p.statistical_methods_json
                FROM relationships r
                JOIN papers p ON p.id = r.paper_id
                {excl_join}
                WHERE r.source_variable_id IN (?, ?) OR r.target_variable_id IN (?, ?)
                """,
                [*proj_params, source_variable_id, target_variable_id, source_variable_id, target_variable_id],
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
                    f"SELECT display_label FROM variables WHERE id IN ({placeholders}) ORDER BY display_label",
                    common_ids,
                ).fetchall()
                bridging_labels = [str(vr["display_label"]) for vr in vrows]

            scale_rows = conn.execute(
                f"""
                SELECT s.*, v.display_label AS variable_label, p.title AS paper_title, p.citation_key
                FROM scales s
                JOIN papers p ON p.id = s.paper_id
                LEFT JOIN variables v ON v.id = s.variable_id
                {excl_join}
                WHERE s.variable_id IN (?, ?)
                ORDER BY
                    CASE WHEN s.grounding_status = 'verified' THEN 0 ELSE 1 END ASC,
                    (s.cronbach_alpha IS NULL) ASC,
                    s.cronbach_alpha DESC,
                    s.name ASC
                LIMIT 8
                """,
                [*proj_params, source_variable_id, target_variable_id],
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

    # --- PDF Sayfa Notlari (Faz 12) ---

    @staticmethod
    def _row_to_paper_note(row: sqlite3.Row) -> PaperNote:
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
                    WHERE paper_id = ? AND page_number = ?
                    ORDER BY created_at DESC
                    """,
                    (paper_id, page_number),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT * FROM paper_notes
                    WHERE paper_id = ?
                    ORDER BY page_number ASC, created_at DESC
                    """,
                    (paper_id,),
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
                INSERT INTO paper_notes (id, paper_id, page_number, quote_text, note_text, color, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    note_id,
                    paper_id,
                    req.page_number,
                    quote,
                    req.note_text.strip(),
                    req.color,
                    now,
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM paper_notes WHERE id = ?", (note_id,)).fetchone()
        assert row is not None
        return self._row_to_paper_note(row)

    def update_paper_note(self, note_id: str, req: PaperNoteUpdateRequest) -> PaperNote:
        with self.db.connect() as conn:
            row = conn.execute("SELECT * FROM paper_notes WHERE id = ?", (note_id,)).fetchone()
            if not row:
                raise NotFoundError(
                    error_code="NOTE_NOT_FOUND",
                    message=f"Sayfa notu bulunamadı: {note_id}",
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
                WHERE id = ?
                """,
                (page_number, quote_text, note_text, color, now, note_id),
            )
            updated = conn.execute("SELECT * FROM paper_notes WHERE id = ?", (note_id,)).fetchone()
        assert updated is not None
        return self._row_to_paper_note(updated)

    def delete_paper_note(self, note_id: str) -> None:
        with self.db.connect() as conn:
            cur = conn.execute("DELETE FROM paper_notes WHERE id = ?", (note_id,))
            if cur.rowcount == 0:
                raise NotFoundError(
                    error_code="NOTE_NOT_FOUND",
                    message=f"Sayfa notu bulunamadı: {note_id}",
                    details={"note_id": note_id},
                )
