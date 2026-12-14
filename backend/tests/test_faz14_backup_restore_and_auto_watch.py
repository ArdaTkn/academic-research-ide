from __future__ import annotations

import io
import json
import sqlite3
import zipfile
from pathlib import Path

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.db.vector_store import LocalHashEmbedder
from app.main import create_app
from tests.conftest import StubLLMExtractor, make_text_pdf, wait_for_job_sync

_LONG_TEXT = (
    "\nTransformational leadership and psychological safety foster resilient remote teams. "
    "Empirical survey measurements across distributed engineering groups demonstrated "
    "significant positive relationships with work engagement and creative performance. "
    "Methodological controls accounted for tenure, team size, and organisational climate."
)


def test_backup_zip_and_restore_roundtrip_relocates_pdfs_and_strips_api_key(
    temp_settings: Settings,
    local_embedder: LocalHashEmbedder,
    tmp_path: Path,
) -> None:
    app_a = create_app(
        settings=temp_settings,
        llm_extractor=StubLLMExtractor(),
        embedder=local_embedder,
    )
    with TestClient(app_a) as client_a:
        patch_resp = client_a.patch(
            "/api/v1/config",
            json={"llm_api_key": "sk-secret-test-999", "watch_folder_interval_sec": 15},
        )
        assert patch_resp.status_code == 200
        assert patch_resp.json()["watch_folder_interval_sec"] == 15

        seed_resp = client_a.post("/api/v1/system/seed-demo")
        assert seed_resp.status_code == 200

        summary_resp = client_a.get("/api/v1/system/backup/summary")
        assert summary_resp.status_code == 200
        summary = summary_resp.json()
        assert summary["paper_count"] == 3
        assert summary["project_count"] >= 1
        assert summary["draft_count"] >= 1
        assert summary["pdf_file_count"] >= 3
        assert summary["total_size_bytes"] > 0

        backup_resp = client_a.get("/api/v1/system/backup")
        assert backup_resp.status_code == 200
        assert "application/zip" in backup_resp.headers["content-type"]
        zip_bytes = backup_resp.content

    with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
        names = set(zf.namelist())
        assert "manifest.json" in names
        assert "db/research.db" in names
        assert any(n.startswith("pdfs/") for n in names)
        manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
        assert manifest["paper_count"] == 3
        if "config.json" in names:
            cfg_text = zf.read("config.json").decode("utf-8")
            assert "sk-secret-test-999" not in cfg_text

    # Restore onto a brand-new Machine B data directory
    settings_b = Settings(
        data_dir=tmp_path / "machine_b",
        embedding_provider="local_hash",
        embedding_dim=384,
    )
    settings_b.ensure_data_dirs()
    app_b = create_app(
        settings=settings_b,
        llm_extractor=StubLLMExtractor(),
        embedder=local_embedder,
    )
    with TestClient(app_b) as client_b:
        restore_resp = client_b.post(
            "/api/v1/system/restore",
            files={"file": ("backup.zip", zip_bytes, "application/zip")},
        )
        assert restore_resp.status_code == 200
        restored = restore_resp.json()
        assert restored["restored_papers"] == 3
        assert restored["restored_projects"] >= 1
        assert restored["restored_drafts"] >= 1
        assert restored["restored_pdfs"] >= 3
        assert restored["warnings"] == []

        papers_resp = client_b.get("/api/v1/papers")
        assert papers_resp.status_code == 200
        assert papers_resp.json()["total"] == 3

        conn = sqlite3.connect(str(settings_b.sqlite_path))
        try:
            paths = [r[0] for r in conn.execute("SELECT file_path FROM papers").fetchall()]
        finally:
            conn.close()
        assert len(paths) == 3
        machine_b_pdfs = str(settings_b.pdfs_dir.resolve())
        for fp in paths:
            assert Path(fp).exists()
            assert str(Path(fp).resolve()).startswith(machine_b_pdfs)


def test_restore_rejects_zip_slip_and_corrupt_archive(
    temp_settings: Settings,
    local_embedder: LocalHashEmbedder,
) -> None:
    app = create_app(
        settings=temp_settings,
        llm_extractor=StubLLMExtractor(),
        embedder=local_embedder,
    )
    with TestClient(app) as client:
        # 1. Invalid ZIP bytes
        r1 = client.post(
            "/api/v1/system/restore",
            files={"file": ("bad.zip", b"not-a-zip", "application/zip")},
        )
        assert r1.status_code == 400
        assert r1.json()["error_code"] == "BACKUP_INVALID_ZIP"

        # 2. Zip-Slip path traversal
        buf_slip = io.BytesIO()
        with zipfile.ZipFile(buf_slip, "w") as zf:
            zf.writestr("../evil.txt", "pwnd")
        r2 = client.post(
            "/api/v1/system/restore",
            files={"file": ("slip.zip", buf_slip.getvalue(), "application/zip")},
        )
        assert r2.status_code == 400
        assert r2.json()["error_code"] == "BACKUP_UNSAFE_PATH"

        # 3. Missing db/research.db
        buf_missing = io.BytesIO()
        with zipfile.ZipFile(buf_missing, "w") as zf:
            zf.writestr("manifest.json", "{}")
        r3 = client.post(
            "/api/v1/system/restore",
            files={"file": ("missing.zip", buf_missing.getvalue(), "application/zip")},
        )
        assert r3.status_code == 400
        assert r3.json()["error_code"] == "BACKUP_MISSING_DB"

        # 4. Corrupt db/research.db
        buf_corrupt = io.BytesIO()
        with zipfile.ZipFile(buf_corrupt, "w") as zf:
            zf.writestr("db/research.db", b"corrupt-sqlite-bytes")
        r4 = client.post(
            "/api/v1/system/restore",
            files={"file": ("corrupt.zip", buf_corrupt.getvalue(), "application/zip")},
        )
        assert r4.status_code == 400
        assert r4.json()["error_code"] == "BACKUP_CORRUPT_DB"


def test_watch_folder_service_auto_scans_deduplicates_and_reports_status(
    temp_settings: Settings,
    local_embedder: LocalHashEmbedder,
    tmp_path: Path,
) -> None:
    watch_dir = tmp_path / "watch_pdfs"
    watch_dir.mkdir(parents=True, exist_ok=True)
    make_text_pdf(
        watch_dir / "auto_watch_paper.pdf",
        ["Auto Watched Paper\nAuthor One" + _LONG_TEXT, "Results section." + _LONG_TEXT],
    )

    app = create_app(
        settings=temp_settings,
        llm_extractor=StubLLMExtractor(),
        embedder=local_embedder,
    )
    with TestClient(app) as client:
        patch_resp = client.patch(
            "/api/v1/config",
            json={
                "ai_mode": "library_only",
                "watch_folder_path": str(watch_dir),
                "watch_folder_enabled": True,
                "watch_folder_interval_sec": 5,
            },
        )
        assert patch_resp.status_code == 200

        status_resp = client.get("/api/v1/system/watch-status")
        assert status_resp.status_code == 200
        st = status_resp.json()
        assert st["enabled"] is True
        assert st["folder_exists"] is True
        assert st["interval_sec"] == 5

        scan1 = client.post("/api/v1/papers/scan-watch-folder", json={})
        assert scan1.status_code == 200
        s1 = scan1.json()
        assert s1["scanned_files"] == 1
        assert s1["enqueued_count"] + s1["skipped_existing_count"] == 1
        for job in s1["jobs"]:
            wait_for_job_sync(client, job["id"])

        # Subsequent scan must cleanly deduplicate via SHA-256
        scan2 = client.post("/api/v1/papers/scan-watch-folder", json={})
        assert scan2.status_code == 200
        s2 = scan2.json()
        assert s2["enqueued_count"] == 0
        assert s2["skipped_existing_count"] == 1
