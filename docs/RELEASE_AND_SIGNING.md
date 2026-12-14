# Release, Auto-Updater & Code Signing Guide (`v1.2.0+`)

## 1. Publishing a New Desktop Release

GitHub Actions automatically builds the standalone Python PyInstaller sidecar, runs the smoke test (`scripts/smoke_test_sidecar.py`), signs updater archives with ed25519 (`latest.json` + `.sig`), and publishes installers for **macOS Apple Silicon (`aarch64.dmg`)**, **Windows (NSIS `.exe` / `.msi`)**, and **Linux (`.AppImage` / `.deb` / `.rpm`)** whenever a version tag (`v*`) is pushed:

```bash
# Ensure all version files match:
# package.json, src/version.ts, src-tauri/Cargo.toml, src-tauri/tauri.conf.json, backend/app/core/config.py, README.md, README.tr.md
git tag -a v1.2.1 -m "Academic Research IDE v1.2.1"
git push origin v1.2.1
```

You can also trigger `.github/workflows/release.yml` manually from the **Actions** tab via **Run workflow**.

---

## 2. Free In-App Auto-Updater Signing (`tauri-plugin-updater`)

In-app updates use free ed25519 signature verification against GitHub Releases (`releases/latest/download/latest.json`) with zero Apple/Microsoft certificate fees:

- `src-tauri/tauri.conf.json`: sets `"bundle.createUpdaterArtifacts": true` and configures `plugins.updater.pubkey` + `plugins.updater.endpoints`.
- GitHub Repository Secrets:
  - `TAURI_SIGNING_PRIVATE_KEY`: Contents of your ed25519 private key (`tauri signer generate`).
  - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: Password protecting the private key.
- `.github/workflows/release.yml`: passes both secrets + `includeUpdaterJson: true` to `tauri-apps/tauri-action@v0`.

---

## 3. Optional OS Code Signing Secrets (Apple / Microsoft)

Installers build and auto-update without OS publisher certificates, though initial browser downloads trigger macOS Gatekeeper / Windows SmartScreen once. To eliminate initial OS prompts as well, add:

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

## 4. Unsigned Community Build First-Launch Notes

- **macOS Sonoma / Sequoia (`"damaged and can't be opened"`):** Only affects initial browser `.dmg` downloads (subsequent in-app auto-updates avoid browser quarantine). Drag the app to **Applications** and run once:
  ```bash
  xattr -cr "/Applications/Academic Research IDE.app"
  ```
- **Windows:** In the SmartScreen prompt, click **More info -> Run anyway**.
