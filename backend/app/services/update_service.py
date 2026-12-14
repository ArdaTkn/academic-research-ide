from __future__ import annotations

import platform
import re
from typing import Any

import httpx

from app.models.schemas import UpdateCheckResponse

_SEMVER_RE = re.compile(r"^\s*[vV]?(\d+)\.(\d+)\.(\d+)")


def parse_semver(version: str) -> tuple[int, int, int] | None:
    """Parse major.minor.patch from strings like '1.0.0' or 'v1.2.3-rc1'."""
    match = _SEMVER_RE.match(version or "")
    if not match:
        return None
    return (int(match.group(1)), int(match.group(2)), int(match.group(3)))


def is_newer_version(current: str, candidate: str) -> bool:
    """Return True strictly when candidate semver exceeds current semver."""
    cur = parse_semver(current)
    cand = parse_semver(candidate)
    if cur is None or cand is None:
        return False
    return cand > cur


def select_platform_asset_url(
    assets: list[dict[str, Any]],
    *,
    system: str | None = None,
    machine: str | None = None,
) -> str | None:
    """Pick the most appropriate installer asset URL for the host OS and CPU arch."""
    plat = (system or platform.system()).lower()
    arch = (machine or platform.machine()).lower()

    entries: list[tuple[str, str]] = []
    for asset in assets:
        if not isinstance(asset, dict):
            continue
        name = str(asset.get("name") or "")
        url = str(asset.get("browser_download_url") or "")
        if name and url:
            entries.append((name.lower(), url))

    if not entries:
        return None

    def first_matching(*predicates: Any) -> str | None:
        for pred in predicates:
            for lname, url in entries:
                if pred(lname):
                    return url
        return None

    if plat == "darwin":
        is_arm = arch in ("arm64", "aarch64")
        if is_arm:
            return first_matching(
                lambda n: n.endswith(".dmg") and ("aarch64" in n or "arm64" in n),
                lambda n: n.endswith(".dmg"),
            )
        return first_matching(
            lambda n: n.endswith(".dmg") and ("x64" in n or "x86_64" in n or "intel" in n),
            lambda n: n.endswith(".dmg"),
        )

    if plat == "windows":
        return first_matching(
            lambda n: n.endswith("-setup.exe"),
            lambda n: n.endswith(".exe"),
            lambda n: n.endswith(".msi"),
        )

    return first_matching(
        lambda n: n.endswith(".appimage"),
        lambda n: n.endswith(".deb"),
    )


async def check_latest_release(
    current_version: str,
    repo: str,
    *,
    api_base_url: str = "https://api.github.com",
    timeout_sec: float = 5.0,
) -> UpdateCheckResponse:
    """Query GitHub Releases for a newer version; never raises on offline/HTTP errors."""
    clean_repo = (repo or "ArdaTkn/academic-research-ide").strip().strip("/")
    fallback_release_url = f"https://github.com/{clean_repo}/releases"
    endpoint = f"{api_base_url.rstrip('/')}/repos/{clean_repo}/releases/latest"

    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": f"AcademicResearchIDE/{current_version}",
    }

    try:
        async with httpx.AsyncClient(timeout=timeout_sec) as client:
            resp = await client.get(endpoint, headers=headers)
        if resp.status_code == 404:
            return UpdateCheckResponse(
                current_version=current_version,
                latest_version=None,
                update_available=False,
                checked=True,
                release_url=fallback_release_url,
            )
        if resp.status_code >= 400:
            return UpdateCheckResponse(
                current_version=current_version,
                update_available=False,
                checked=False,
                release_url=fallback_release_url,
                error=f"HTTP {resp.status_code}",
            )
        payload = resp.json()
    except Exception as exc:
        return UpdateCheckResponse(
            current_version=current_version,
            update_available=False,
            checked=False,
            release_url=fallback_release_url,
            error=str(exc) or type(exc).__name__,
        )

    if not isinstance(payload, dict):
        return UpdateCheckResponse(
            current_version=current_version,
            update_available=False,
            checked=False,
            release_url=fallback_release_url,
            error="Unexpected response payload",
        )

    tag_name = str(payload.get("tag_name") or "").strip()
    latest_clean = tag_name.lstrip("vV") or None
    html_url = str(payload.get("html_url") or fallback_release_url)
    raw_notes = payload.get("body")
    release_notes = str(raw_notes)[:600].strip() if isinstance(raw_notes, str) and raw_notes.strip() else None
    published_at = str(payload.get("published_at")) if isinstance(payload.get("published_at"), str) else None
    assets = payload.get("assets") if isinstance(payload.get("assets"), list) else []

    download_url = select_platform_asset_url(assets) or html_url
    available = bool(latest_clean and is_newer_version(current_version, latest_clean))

    return UpdateCheckResponse(
        current_version=current_version,
        latest_version=latest_clean,
        update_available=available,
        checked=True,
        release_url=html_url,
        download_url=download_url,
        release_notes=release_notes,
        published_at=published_at,
    )
