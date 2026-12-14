# Release & Code Signing Guide (`v1.0.0+`)

## 1. Publishing a New Desktop Release

GitHub Actions automatically builds the standalone Python PyInstaller sidecar, runs the smoke test (`scripts/smoke_test_sidecar.py`), and publishes installers for **macOS Apple Silicon (`aarch64.dmg`)**, **Windows (NSIS `.exe` / `.msi`)**, and **Linux (`.AppImage` / `.deb` / `.rpm`)** whenever a version tag (`v*`) is pushed:

```bash
# Ensure all version files match (package.json, pyproject.toml, config.py, tauri.conf.json, Cargo.toml, src/version.ts)
git tag v1.0.0
git push origin v1.0.0
```

You can also trigger `.github/workflows/release.yml` manually from the **Actions** tab via **Run workflow**.

---

## 2. Optional Code Signing Secrets

Installers build and work without signing secrets, though macOS Gatekeeper / Windows SmartScreen will show an unverified publisher prompt until signed. To enable full trusted signing, add these Repository Secrets in GitHub (`Settings -> Secrets and variables -> Actions`):

### macOS (Apple Developer ID + Notarization)
- `APPLE_CERTIFICATE`: Base64-encoded `.p12` Developer ID Application certificate.
- `APPLE_CERTIFICATE_PASSWORD`: Password for the `.p12` export.
- `APPLE_SIGNING_IDENTITY`: e.g. `Developer ID Application: Your Name (TEAMID)`.
- `APPLE_ID`: Apple Developer account email.
- `APPLE_PASSWORD`: App-specific password for `notarytool`.
- `APPLE_TEAM_ID`: 10-character Apple Team ID.

### Windows (Authenticode / Trusted Signing)
- Configure a code-signing certificate step or Azure Trusted Signing action inside `.github/workflows/release.yml` before `tauri-apps/tauri-action@v0` so NSIS and MSI installers are signed automatically.

---

## 3. Unsigned Community Build First-Launch Notes

- **macOS Sonoma / Sequoia (`"damaged and can't be opened"`):** Unsigned Apple Silicon `.app` bundles receive the browser `com.apple.quarantine` attribute. Drag the app to **Applications** and run once:
  ```bash
  xattr -cr "/Applications/Academic Research IDE.app"
  ```
- **Windows:** In the SmartScreen prompt, click **More info -> Run anyway**.
