from __future__ import annotations

from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.db.vector_store import LocalHashEmbedder
from app.main import create_app
from app.services.update_service import is_newer_version, parse_semver, select_platform_asset_url
from tests.conftest import StubLLMExtractor


def test_semver_comparison_and_platform_asset_selection() -> None:
    assert parse_semver("v1.2.3") == (1, 2, 3)
    assert parse_semver("1.0.0-beta.1") == (1, 0, 0)
    assert parse_semver("invalid") is None

    assert is_newer_version("1.0.0", "1.0.1") is True
    assert is_newer_version("1.0.0", "v1.2.0") is True
    assert is_newer_version("1.0.0", "1.0.0") is False
    assert is_newer_version("1.0.0", "0.9.0") is False

    assets = [
        {"name": "Academic-Research-IDE_1.1.0_aarch64.dmg", "browser_download_url": "https://example.com/mac-arm.dmg"},
        {"name": "Academic-Research-IDE_1.1.0_x64.dmg", "browser_download_url": "https://example.com/mac-x64.dmg"},
        {"name": "Academic-Research-IDE_1.1.0_x64-setup.exe", "browser_download_url": "https://example.com/win.exe"},
        {"name": "Academic-Research-IDE_1.1.0_amd64.AppImage", "browser_download_url": "https://example.com/linux.AppImage"},
    ]
    assert select_platform_asset_url(assets, system="Darwin", machine="arm64") == "https://example.com/mac-arm.dmg"
    assert select_platform_asset_url(assets, system="Darwin", machine="x86_64") == "https://example.com/mac-x64.dmg"
    assert select_platform_asset_url(assets, system="Windows", machine="AMD64") == "https://example.com/win.exe"
    assert select_platform_asset_url(assets, system="Linux", machine="x86_64") == "https://example.com/linux.AppImage"


def test_update_check_endpoint_handles_newer_release_and_offline_gracefully(
    temp_settings: Settings,
    local_embedder: LocalHashEmbedder,
) -> None:
    app = create_app(
        settings=temp_settings,
        llm_extractor=StubLLMExtractor(),
        embedder=local_embedder,
    )
    fake_release = {
        "tag_name": "v2.0.0",
        "html_url": "https://github.com/ArdaTkn/academic-research-ide/releases/tag/v2.0.0",
        "body": "Major update with exciting features.",
        "published_at": "2026-12-20T10:00:00Z",
        "assets": [
            {"name": "Academic-Research-IDE_2.0.0_aarch64.dmg", "browser_download_url": "https://example.com/2.0.0.dmg"},
            {"name": "Academic-Research-IDE_2.0.0_x64-setup.exe", "browser_download_url": "https://example.com/2.0.0.exe"},
            {"name": "Academic-Research-IDE_2.0.0_amd64.AppImage", "browser_download_url": "https://example.com/2.0.0.AppImage"},
        ],
    }

    with TestClient(app) as client:
        mock_ok = httpx.Response(
            200,
            json=fake_release,
            request=httpx.Request("GET", "https://api.github.com/repos/ArdaTkn/academic-research-ide/releases/latest"),
        )
        with patch("app.services.update_service.httpx.AsyncClient.get", new=AsyncMock(return_value=mock_ok)):
            resp = client.get("/api/v1/system/update-check")
        assert resp.status_code == 200
        data = resp.json()
        assert data["current_version"] == temp_settings.app_version
        assert data["latest_version"] == "2.0.0"
        assert data["update_available"] is True
        assert data["checked"] is True
        assert data["download_url"]

        # Offline / network failure must return HTTP 200 with checked=False (no crash)
        with patch(
            "app.services.update_service.httpx.AsyncClient.get",
            new=AsyncMock(side_effect=httpx.ConnectError("offline")),
        ):
            off_resp = client.get("/api/v1/system/update-check")
        assert off_resp.status_code == 200
        off_data = off_resp.json()
        assert off_data["update_available"] is False
        assert off_data["checked"] is False
        assert off_data["error"]


def test_github_workflows_exist_with_sidecar_smoke_gate() -> None:
    repo_root = Path(__file__).resolve().parents[2]
    ci_yml = repo_root / ".github" / "workflows" / "ci.yml"
    release_yml = repo_root / ".github" / "workflows" / "release.yml"
    assert ci_yml.exists()
    assert release_yml.exists()
    release_text = release_yml.read_text(encoding="utf-8")
    assert "build_sidecar.py" in release_text
    assert "smoke_test_sidecar.py" in release_text
    assert "tauri-apps/tauri-action" in release_text
