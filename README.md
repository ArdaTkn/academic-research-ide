[English](README.md) | [Türkçe](README.tr.md)

# Academic Research IDE (`v1.0.0`)

A privacy-first, offline-capable desktop research workbench that helps researchers read PDFs, map empirical variables and contradictions, build psychometric scale matrices, audit academic drafts against real page evidence, and export publication-ready `.docx` / LaTeX manuscripts.

> **No terminal required.** Install the desktop app, choose Local Ollama, a Cloud API key, or **No-AI Library Mode**, and start analyzing papers in minutes.

---

## Download (`v1.0.0`)

Prebuilt installers are published on **[GitHub Releases](https://github.com/ArdaTkn/academic-research-ide/releases/latest)**:

| Platform | Package | Notes |
|---|---|---|
| **Windows (64-bit)** | `.exe` (NSIS Setup) / `.msi` | Double-click installer (`More info -> Run anyway` if SmartScreen appears on unsigned builds) |
| **macOS (Apple Silicon M1–M4)** | `aarch64.dmg` | Drag to Applications (first launch: Right-click -> **Open** if unsigned) |
| **macOS (Intel)** | `x64.dmg` | Drag to Applications (first launch: Right-click -> **Open** if unsigned) |
| **Linux (64-bit)** | `.AppImage` / `.deb` | `chmod +x *.AppImage` or install `.deb` |

---

## 3-Step Quickstart

1. **Choose Your Mode in the Setup Wizard:**
   - **Free Local AI (Ollama):** Detects Ollama automatically and lets you download models (e.g. `qwen2.5:7b-instruct`) inside the app with a progress bar — zero terminal commands.
   - **Cloud AI:** One-click presets for **OpenAI**, **Gemini**, **Groq**, and **OpenRouter**.
   - **Fast Library Mode (No AI):** Immediately open, read, search, annotate PDFs, cite `@keys`, and export Word/LaTeX without any AI setup.
2. **Load Papers or Try the 3-Paper Demo:**
   - Click **"Load 3-Paper Demo Workspace"** in the Setup Wizard to explore a complete project in 1 second, drop local PDFs/folders, or import Zotero `.bib`/`.ris` libraries along with linked local PDFs.
3. **Explore, Audit & Export:**
   - Inspect **Overview Dashboard** KPIs, **Causal & Synaptic Neural Literature Map**, **Scale & Method Matrix** (with one-click APA 7 table export), and **Draft Editor & Critic** (page-grounded audit + OOXML `.docx` / `.tex` export).

---

## Key Features (`v1.0.0`)

- **Strict Grounding & Anti-Hallucination:** Extracted claims, relationships, and scales are tied to verified local PDF page passages; never invents fake DOIs or citations.
- **Workspaces & PRISMA 2020 Screening:** Multi-project scoping (`Included`, `Maybe`, `Excluded` with reasons) plus instant PRISMA summary & methodology copy.
- **Synaptic Neural Literature Map & Meta-Analysis:** Interactive multi-layer graph (`Causal` and `Neural Map` modes) with `semantic_bridge` similarity links, 1-hop/2-hop ego networks, SVG/Mermaid export, and edge Forest Plot meta-analysis.
- **Publication Output:** Inline `[@key]` autocomplete and bibliography formatting in **APA 7, IEEE, Chicago, MLA, and Vancouver**, plus standalone `.docx`, `.tex`, and LaTeX `.zip` bundle export.
- **Desktop Convenience & Safety:** Native OS file/folder pickers, optional local `tesseract` OCR + scanned-PDF library fallback, background watch-folder auto-import, 5.5s Undo on draft/note deletion, portable `.zip` workspace backup/restore, and non-intrusive in-app GitHub Release update alerts.

---

<details>
<summary>For Developers — Build & Run from Source</summary>

### Prerequisites
- Python **3.12+** (with `uv` or `pip`)
- Node.js **20+** & `npm`
- Rust toolchain + [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/)

### Development Setup
```bash
# 1. Backend
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -e . && pip install pytest pytest-asyncio pyinstaller

# 2. Frontend
cd ..
npm ci

# 3. Run verification suites
cd backend && .venv/bin/pytest -q
cd .. && npm run typecheck && npm run test && npm run build
cd src-tauri && cargo check
```

### Build Sidecar + Desktop Bundle
```bash
npm run build:sidecar
npm run smoke:sidecar
npm run tauri build
```

See [docs/RELEASE_AND_SIGNING.md](docs/RELEASE_AND_SIGNING.md) for GitHub Actions CI/Release details and optional code signing setup.

</details>
