<div align="center">

# Academic Research IDE

**Your private, offline-ready research desk — from raw PDFs to verified Word & LaTeX drafts.**

[![Latest Release](https://img.shields.io/github/v/release/ArdaTkn/academic-research-ide?style=for-the-badge&color=935711&label=Release)](https://github.com/ArdaTkn/academic-research-ide/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/ArdaTkn/academic-research-ide/ci.yml?branch=main&style=for-the-badge&label=Checks)](https://github.com/ArdaTkn/academic-research-ide/actions/workflows/ci.yml)
[![Platforms](https://img.shields.io/badge/Windows%20%7C%20macOS%20%7C%20Linux-Desktop%20App-2b241b?style=for-the-badge)](#step-1--download--install-no-terminal-required)
[![Languages](https://img.shields.io/badge/Interface-English%20%7C%20T%C3%BCrk%C3%A7e-6b5d4d?style=for-the-badge)](README.tr.md)

**[Download Latest Installer (v1.2.0)](https://github.com/ArdaTkn/academic-research-ide/releases/latest)** &nbsp;·&nbsp; **[Türkçe Rehber (README.tr.md)](README.tr.md)**

</div>

---

## What Is Academic Research IDE?

Conducting a systematic literature review or writing a thesis usually means juggling dozens of browser tabs, Zotero, Excel sheets for scales, separate PDF readers, and AI chat windows that invent fake references.

**Academic Research IDE brings your entire research workflow into one calm, local desktop workspace.** Your PDFs, notes, projects, and drafts stay on your own computer — never uploaded to third-party clouds unless you explicitly connect your own API key.

> **Zero Hallucination Rule:** Every relationship, psychometric scale, claim, and draft audit warning is strictly anchored to verified passages and exact page numbers in **your own PDF library**. Missing statistics are left blank rather than guessed.

```mermaid
flowchart LR
    A["1. Add PDFs or Zotero Library"] --> B["2. Map Concepts, Gaps & Scales"]
    B --> C["3. Write Draft & Audit Against PDFs"]
    C --> D["4. Export Word (.docx) or LaTeX"]
```

---

## Step 1 — Download & Install (No Terminal Required)

Go to the **[Latest Releases Page](https://github.com/ArdaTkn/academic-research-ide/releases/latest)** and pick the file for your computer:

| Computer | Which File to Download | How to Install |
|---|---|---|
| **Windows (64-bit)** | `Academic.Research.IDE_1.2.0_x64-setup.exe` *(or `.msi`)* | Double-click to run the setup wizard. |
| **macOS (Apple Silicon M1–M4)** | `Academic.Research.IDE_1.2.0_aarch64.dmg` | Open the `.dmg` and drag the app into **Applications**. |
| **Linux (Ubuntu / Fedora / Arch)** | `.AppImage`, `.deb`, or `.rpm` | Right-click `.AppImage` -> **Allow Executing** *(or install `.deb` / `.rpm`)*. |

> **Built-In 1-Click Automatic Updates (`v1.2.0+`):** Once you install `v1.2.0`, future releases are downloaded, ed25519-signature verified, installed, and relaunched **automatically inside the app** — and on macOS, subsequent auto-updates won't even require `xattr -cr` again.

> **Using an Intel Mac?** Prebuilt Intel `.dmg` installers are skipped because upstream Python wheels for LanceDB/PyMuPDF dropped `macOS x86_64`. You can run from source via the developer guide below.

<details>
<summary><strong>First-launch warning? macOS "is damaged and can't be opened" / Windows SmartScreen fix</strong></summary>

Because free community releases are not signed with paid Apple/Microsoft certificates, your OS may show a one-time Gatekeeper / SmartScreen check after download:
- **macOS (`"Academic Research IDE" is damaged and can't be opened` or unverified developer):**  
  This happens on macOS Sonoma / Sequoia because browsers attach a `com.apple.quarantine` flag to unsigned Apple Silicon apps (the file is **not** damaged). After dragging the app into **Applications**, run this one-time command in Terminal:
  ```bash
  xattr -cr "/Applications/Academic Research IDE.app"
  ```
  Then open **Academic Research IDE** normally.
- **Windows (`"Windows protected your PC"`):** Click **More info** -> click **Run anyway**.

</details>

---

## Step 2 — Choose How You Want to Work (First Launch Wizard)

The first time you open the app, a **3-option Setup Wizard** walks you through setup with zero terminal commands — you can switch modes anytime in **Settings**:

| Mode | Best For | Internet / Cost Needed? |
|---|---|---|
| **1. Free Local AI (Ollama)** | 100% private automatic extraction of variables, scales, claims & draft auditing on your computer. | **Free & Offline.** Detects Ollama automatically and downloads models (e.g. `qwen2.5:7b-instruct`) right inside the app with a progress bar. |
| **2. Cloud AI (API Key)** | Fast extraction on lighter laptops using your own API key. | **API key only.** One-click presets for **OpenAI**, **Gemini**, **Groq**, and **OpenRouter**. |
| **3. Fast Library Mode (No AI)** | Immediate PDF reading, highlighting/notes, search, Zotero migration, `@citations`, and Word/LaTeX export. | **Zero setup, 100% offline.** Upgrade to AI analysis later with one click. |

> **Want to explore before adding your own papers?** Click **"Load 3-Paper Demo Workspace"** inside the Setup Wizard to open a ready-made study with 3 multi-page papers, a literature contradiction, a research gap, validated scales, and an example draft in 1 second.

---

## Step 3 — Explore the 4 Workspaces

- **Overview Dashboard (`Ctrl/Cmd + 4`):** Project KPIs, grounded-evidence ratio, publication year timeline, statistical methods distribution, top unstudied research gaps, and a guided 3-step empty state for first-time users.
- **Concept, Contradiction & Synaptic Neural Map (`Ctrl/Cmd + 1`):** Switch between the spacious modernized **Causal Graph** and interactive **Neural Literature Map** (mouse-wheel zoom, hover highlights, 1-hop/2-hop ego networks, inline search, and clean floating HUDs), inspect responsive **Forest Plot mini meta-analyses** on any edge, generate testable hypotheses for gaps, or export `.svg` / `.mmd`.
- **Scale & Method Matrix (`Ctrl/Cmd + 2`):** Search and filter validated instruments by Cronbach's $\alpha$, sample size, year, or statistical method — copy an **APA 7 table** (Word HTML, Markdown, or LaTeX) or `.csv` in one click.
- **Draft Editor, Evidence Critic & Publisher (`Ctrl/Cmd + 3`):** Type `@` to insert grounded citations, run **Fast or Deep Evidence Audits** against your library with clickable page jumps, rewrite paragraphs matching your own academic style, and export **`.docx` (Word)**, **`.tex`**, or **LaTeX `.zip`** formatted in **APA 7, IEEE, Chicago, MLA, or Vancouver**.

### Everyday Comfort & Data Safety
- **In-App Auto-Updater (`v1.2.0+`):** One-click signed updates (`Update & Restart`) directly inside the top bar or the 3-tab **Settings** dialog.
- **Zotero Migration:** Import `.bib` / `.ris` libraries along with linked local PDFs in one step.
- **Scanned PDF Support:** Optional automatic local `tesseract` OCR, plus one-click **"Save Scanned PDF to Library"** fallback so image-based scans are never blocked.
- **Auto Watch Folder:** Point to your downloads/papers folder and let the app import new PDFs automatically in the background.
- **1-Click `.zip` Backup & Restore:** Back up or move your entire database, PDFs, notes, and vector index between computers safely (API keys are automatically stripped).
- **Drag-to-Project & 5.5s Undo:** Drag paper cards onto project badges and undo accidental draft/note deletions cleanly.

---

## Frequently Asked Questions (FAQ)

- **Are my unpublished manuscripts or PDFs sent to anyone?**  
  No. Everything is stored locally on your machine in SQLite + LanceDB + your local `pdfs/` folder. External calls only happen if you configure a Cloud LLM key, run CrossRef/OpenAlex DOI lookup, or click **Check Updates**.
- **Can I switch languages?**  
  Yes — click **EN / TR** in the top-right bar anytime to switch the entire interface and audit messages live without restarting.
- **How do I move my library to another laptop?**  
  Open **Settings -> Download Backup (.zip)** on your old computer and **Restore from Backup...** on the new one. All PDF file links are automatically re-mapped.
- **Something failed to start — how do I get help?**  
  Click **Copy Diagnostic Report** on the startup screen (or open an issue using our [Bug Report template](.github/ISSUE_TEMPLATE/bug_report.md)) — no technical log hunting required.

---

<details>
<summary>For Developers — Building & Testing from Source</summary>

### Prerequisites
- Python **3.12+** (`venv` / `uv`)
- Node.js **20+** & `npm`
- Rust toolchain & [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/)

### Local Verification Commands
```bash
# Backend tests (56 tests, 100% offline)
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -e . && pip install pytest pytest-asyncio pyinstaller
pytest -q

# Frontend checks (58 Vitest tests, tsc, code-split Vite build)
cd ..
npm ci
npm run typecheck && npm run test && npm run build

# Tauri sidecar + desktop bundle
npm run build:sidecar
npm run smoke:sidecar
cd src-tauri && cargo check
```

For automated GitHub Actions builds and code-signing secrets, see [docs/RELEASE_AND_SIGNING.md](docs/RELEASE_AND_SIGNING.md).

</details>
