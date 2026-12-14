from __future__ import annotations

import io
import json
import shutil
import sqlite3
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from typing import Any

from app.core.config import Settings
from app.core.errors import BadRequestError
from app.core.i18n import Locale, t
from app.db.sqlite import ResearchRepository, SQLiteDatabase, utc_now_iso
from app.db.vector_store import VectorStore
from app.models.schemas import BackupRestoreResponse, BackupSummaryResponse


_ALLOWED_TOP_LEVEL = {"manifest.json", "config.json", "db", "pdfs", "lancedb"}


def _dir_stats(root: Path) -> tuple[int, int]:
    if not root.exists():
        return 0, 0
    file_count = 0
    total_bytes = 0
    for item in root.rglob("*"):
        if item.is_file():
            file_count += 1
            try:
                total_bytes += item.stat().st_size
            except OSError:
                pass
    return file_count, total_bytes


def _is_safe_archive_member(info: zipfile.ZipInfo) -> bool:
    name = info.filename
    if not name or name.startswith("/") or name.startswith("\\"):
        return False
    unix_mode = (info.external_attr >> 16) & 0o170000
    if unix_mode == 0o120000:
        return False
    normalized = name.replace("\\", "/")
    parts = PurePosixPath(normalized).parts
    if not parts or any(p in ("..", "") for p in parts):
        return False
    if parts[0] not in _ALLOWED_TOP_LEVEL:
        return False
    if parts[0] == "db" and normalized not in ("db/", "db/research.db"):
        return False
    return True


def _relocate_pdf_path(raw_path: str, pdfs_dir: Path) -> Path | None:
    if not raw_path:
        return None
    resolved_root = pdfs_dir.resolve()
    direct = Path(raw_path)
    if direct.exists() and direct.is_file():
        try:
            direct.resolve().relative_to(resolved_root)
            return direct
        except ValueError:
            pass

    normalized = raw_path.replace("\\", "/")
    marker = "/pdfs/"
    if marker in normalized:
        rel = normalized.split(marker, 1)[1].lstrip("/")
        candidate = (pdfs_dir / rel).resolve()
        try:
            candidate.relative_to(resolved_root)
            if candidate.exists() and candidate.is_file():
                return candidate
        except ValueError:
            pass

    basename = PurePosixPath(normalized).name
    if basename:
        matches = list(pdfs_dir.rglob(basename))
        if len(matches) == 1 and matches[0].is_file():
            return matches[0]

    if direct.exists() and direct.is_file():
        return direct
    return None


class BackupService:
    """Creates portable ZIP snapshots of SQLite + PDFs + LanceDB and restores them safely."""

    def __init__(
        self,
        *,
        settings: Settings,
        db: SQLiteDatabase,
        repo: ResearchRepository,
        vector_store: VectorStore,
    ) -> None:
        self.settings = settings
        self.db = db
        self.repo = repo
        self.vector_store = vector_store

    def _counts_from_db(self) -> tuple[int, int, int]:
        with self.db.connect() as conn:
            papers = int(conn.execute("SELECT COUNT(*) FROM papers").fetchone()[0])
            projects = int(conn.execute("SELECT COUNT(*) FROM projects").fetchone()[0])
            drafts = int(conn.execute("SELECT COUNT(*) FROM drafts").fetchone()[0])
        return papers, projects, drafts

    def get_summary(self) -> BackupSummaryResponse:
        papers, projects, drafts = self._counts_from_db()
        pdf_count, pdf_bytes = _dir_stats(self.settings.pdfs_dir)
        _, db_bytes = _dir_stats(self.settings.sqlite_path.parent)
        _, lance_bytes = _dir_stats(self.settings.lancedb_dir)
        cfg_bytes = self.settings.config_file.stat().st_size if self.settings.config_file.exists() else 0
        return BackupSummaryResponse(
            paper_count=papers,
            project_count=projects,
            draft_count=drafts,
            pdf_file_count=pdf_count,
            total_size_bytes=pdf_bytes + db_bytes + lance_bytes + cfg_bytes,
            data_dir=str(self.settings.data_dir),
        )

    def create_backup_zip(self) -> tuple[bytes, str]:
        self.settings.ensure_data_dirs()
        papers, projects, drafts = self._counts_from_db()
        pdf_count, _ = _dir_stats(self.settings.pdfs_dir)
        created_at = utc_now_iso()
        stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
        filename = f"academic-research-ide-backup-{stamp}.zip"

        with tempfile.TemporaryDirectory(prefix="research_ide_backup_") as tmp_dir:
            tmp_path = Path(tmp_dir)
            snapshot_db = tmp_path / "research.db"

            src_conn = sqlite3.connect(str(self.settings.sqlite_path), timeout=10.0)
            dst_conn = sqlite3.connect(str(snapshot_db))
            try:
                src_conn.backup(dst_conn)
            finally:
                dst_conn.close()
                src_conn.close()

            buf = io.BytesIO()
            with zipfile.ZipFile(buf, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
                zf.write(snapshot_db, arcname="db/research.db")

                if self.settings.pdfs_dir.exists():
                    for file_path in sorted(self.settings.pdfs_dir.rglob("*")):
                        if file_path.is_file():
                            rel = file_path.relative_to(self.settings.pdfs_dir).as_posix()
                            zf.write(file_path, arcname=f"pdfs/{rel}")

                includes_lancedb = False
                if self.settings.lancedb_dir.exists():
                    for file_path in sorted(self.settings.lancedb_dir.rglob("*")):
                        if file_path.is_file():
                            rel = file_path.relative_to(self.settings.lancedb_dir).as_posix()
                            zf.write(file_path, arcname=f"lancedb/{rel}")
                            includes_lancedb = True

                includes_config = False
                if self.settings.config_file.exists():
                    try:
                        cfg_raw = json.loads(self.settings.config_file.read_text(encoding="utf-8"))
                        if isinstance(cfg_raw, dict):
                            sanitized_cfg = {k: v for k, v in cfg_raw.items() if k != "llm_api_key"}
                            zf.writestr("config.json", json.dumps(sanitized_cfg, indent=2))
                            includes_config = True
                    except Exception:
                        pass

                manifest = {
                    "format_version": 1,
                    "app_version": self.settings.app_version,
                    "created_at": created_at,
                    "paper_count": papers,
                    "project_count": projects,
                    "draft_count": drafts,
                    "pdf_file_count": pdf_count,
                    "includes_pdfs": pdf_count > 0,
                    "includes_lancedb": includes_lancedb,
                    "includes_config": includes_config,
                }
                zf.writestr("manifest.json", json.dumps(manifest, indent=2))

            return buf.getvalue(), filename

    def restore_backup_zip(self, raw_bytes: bytes, *, locale: Locale = "en") -> BackupRestoreResponse:
        if not raw_bytes:
            raise BadRequestError(
                error_code="BACKUP_INVALID_ZIP",
                message=t(locale, "err.backup_invalid_zip"),
            )

        try:
            zf = zipfile.ZipFile(io.BytesIO(raw_bytes), mode="r")
        except zipfile.BadZipFile as exc:
            raise BadRequestError(
                error_code="BACKUP_INVALID_ZIP",
                message=t(locale, "err.backup_invalid_zip"),
            ) from exc

        with zf, tempfile.TemporaryDirectory(prefix="research_ide_restore_") as tmp_dir:
            staging = Path(tmp_dir)
            for info in zf.infolist():
                if not _is_safe_archive_member(info):
                    raise BadRequestError(
                        error_code="BACKUP_UNSAFE_PATH",
                        message=t(locale, "err.backup_unsafe_path"),
                        details={"member": info.filename},
                    )
                if info.is_dir():
                    continue
                normalized = info.filename.replace("\\", "/")
                target = (staging / normalized).resolve()
                try:
                    target.relative_to(staging.resolve())
                except ValueError as exc:
                    raise BadRequestError(
                        error_code="BACKUP_UNSAFE_PATH",
                        message=t(locale, "err.backup_unsafe_path"),
                        details={"member": info.filename},
                    ) from exc
                target.parent.mkdir(parents=True, exist_ok=True)
                with zf.open(info, "r") as src, target.open("wb") as dst:
                    shutil.copyfileobj(src, dst)

            staged_db = staging / "db" / "research.db"
            if not staged_db.exists() or not staged_db.is_file():
                raise BadRequestError(
                    error_code="BACKUP_MISSING_DB",
                    message=t(locale, "err.backup_missing_db"),
                )

            try:
                check_conn = sqlite3.connect(str(staged_db))
                try:
                    integrity = check_conn.execute("PRAGMA integrity_check;").fetchone()
                    if not integrity or str(integrity[0]).lower() != "ok":
                        raise BadRequestError(
                            error_code="BACKUP_CORRUPT_DB",
                            message=t(locale, "err.backup_corrupt_db"),
                        )
                    tables = {
                        row[0]
                        for row in check_conn.execute(
                            "SELECT name FROM sqlite_master WHERE type='table'"
                        ).fetchall()
                    }
                    if "papers" not in tables:
                        raise BadRequestError(
                            error_code="BACKUP_CORRUPT_DB",
                            message=t(locale, "err.backup_corrupt_db"),
                        )
                finally:
                    check_conn.close()
            except BadRequestError:
                raise
            except sqlite3.DatabaseError as exc:
                raise BadRequestError(
                    error_code="BACKUP_CORRUPT_DB",
                    message=t(locale, "err.backup_corrupt_db"),
                ) from exc

            manifest: dict[str, Any] = {}
            manifest_path = staging / "manifest.json"
            if manifest_path.exists():
                try:
                    parsed = json.loads(manifest_path.read_text(encoding="utf-8"))
                    if isinstance(parsed, dict):
                        manifest = parsed
                except Exception:
                    manifest = {}

            self.settings.ensure_data_dirs()
            if self.settings.sqlite_path.exists():
                pre_bak = self.settings.sqlite_path.with_suffix(".db.pre_restore.bak")
                try:
                    shutil.copy2(self.settings.sqlite_path, pre_bak)
                except OSError:
                    pass

            for suffix in ("-wal", "-shm"):
                side_file = Path(f"{self.settings.sqlite_path}{suffix}")
                if side_file.exists():
                    try:
                        side_file.unlink()
                    except OSError:
                        pass

            shutil.copy2(staged_db, self.settings.sqlite_path)

            staged_pdfs = staging / "pdfs"
            restored_pdfs = 0
            if self.settings.pdfs_dir.exists():
                shutil.rmtree(self.settings.pdfs_dir, ignore_errors=True)
            self.settings.pdfs_dir.mkdir(parents=True, exist_ok=True)
            if staged_pdfs.exists():
                shutil.copytree(staged_pdfs, self.settings.pdfs_dir, dirs_exist_ok=True)
                restored_pdfs, _ = _dir_stats(self.settings.pdfs_dir)

            staged_lance = staging / "lancedb"
            if self.settings.lancedb_dir.exists():
                shutil.rmtree(self.settings.lancedb_dir, ignore_errors=True)
            self.settings.lancedb_dir.mkdir(parents=True, exist_ok=True)
            if staged_lance.exists():
                shutil.copytree(staged_lance, self.settings.lancedb_dir, dirs_exist_ok=True)

            staged_cfg = staging / "config.json"
            if staged_cfg.exists():
                try:
                    cfg_data = json.loads(staged_cfg.read_text(encoding="utf-8"))
                    if isinstance(cfg_data, dict):
                        safe_patch = {k: v for k, v in cfg_data.items() if k != "llm_api_key"}
                        if safe_patch:
                            self.settings.save_persisted_overrides(safe_patch)
                except Exception:
                    pass

            self.db.initialize()
            self.repo.backfill_citation_keys()
            self.vector_store.initialize()

            warnings: list[str] = []
            with self.db.connect() as conn:
                rows = conn.execute("SELECT id, title, file_path FROM papers").fetchall()
                for row in rows:
                    old_path = str(row["file_path"] or "")
                    relocated = _relocate_pdf_path(old_path, self.settings.pdfs_dir)
                    if relocated is not None:
                        if str(relocated) != old_path:
                            conn.execute(
                                "UPDATE papers SET file_path = ? WHERE id = ?",
                                (str(relocated), row["id"]),
                            )
                    elif old_path:
                        warnings.append(f"PDF missing for '{row['title']}': {old_path}")

            papers, projects, drafts = self._counts_from_db()
            return BackupRestoreResponse(
                restored_papers=papers,
                restored_projects=projects,
                restored_drafts=drafts,
                restored_pdfs=restored_pdfs,
                backup_created_at=manifest.get("created_at") if isinstance(manifest.get("created_at"), str) else None,
                warnings=warnings,
            )
