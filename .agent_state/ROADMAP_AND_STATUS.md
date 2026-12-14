# ROADMAP_AND_STATUS.md — Faz Planı ve Canlı İlerleme Durumu

> **Proje:** Academic Research IDE  
> **Kök Dizin:** `academic-research-ide/`

---

## 1. Oturum Başlangıç ve Bitiş Protokolü (ZORUNLU KURAL)

1. **Oturum Başlangıcı:** Yeni bir LLM modeli veya oturum başladığında **ilk iş** `.agent_state/` altındaki 3 dosyayı (`ROADMAP_AND_STATUS.md`, `SCHEMA_AND_CONTRACTS.md`, `DECISION_LOG.md`) oku ve kaldığın yeri özetle.
2. **Oturum İçi Güncelleme:** Her büyük kod bloğu, modül veya dosya değişikliğinden sonra kod yazmayı durdur; ilgili görevleri `[x]` / `[/]` olarak işaretle, şema/kontrat değiştiyse `SCHEMA_AND_CONTRACTS.md` dosyasını, mimari karar alındıysa `DECISION_LOG.md` dosyasını güncelle.
3. **Sahiplik Sınırı:** Her alt ajan yalnızca kendi sorumlu olduğu dizinlerdeki dosyaları düzenler.

---

## 2. Mevcut Durum Özeti

- **Aktif Faz:** `Faz 0–10 Tamamlandı (Kanıtlı Q&A, Derin Denetçi & Stil Yeniden Yazım, Boşluk → Hipotez Önerici, v0.4.0)`
- **Son Güncelleyen Ajan:** `[Agent-Architect]`, `[Agent-Backend-NLP]`, `[Agent-Frontend-Core]`, `[Agent-Graph-Vis]`, `[Agent-Editor-Critic]`, `[Agent-QA-Reviewer]`
- **Tarih:** `2026-12-08`
- **Sıradaki İlk Adım:** Faz 11 (**Nöron Haritası / Synaptic Neural Literature Map**, Grafik Keşif Araçları, Forest Plot Meta-Analiz & Özet Dashboard, `v0.5.0`) ve ardından Faz 12 (`v0.6.0`).

---

## 3. Multi-Agent Rol & Dosya Sahipliği Matrisi

| Ajan Rolü | Sorumluluk Alanı | Yetkili Dizinler |
|---|---|---|
| `[Agent-Architect]` | Proje iskeleti, şema, API sözleşmeleri, `.agent_state/` yönetimi | `.agent_state/`, kök dizin yapılandırması |
| `[Agent-Backend-NLP]` | FastAPI servisi, SQLite/LanceDB, PDF çıkarımı, LLM structured extraction, analitik servisler | `backend/app/`, `backend/pyproject.toml` |
| `[Agent-Frontend-Core]` | Tauri v2 + React/TS kabuğu, navigasyon, makale yükleme/havuz paneli, **Sekme 2 (Ölçek & Yöntem Matrisi)** | `src-tauri/`, `src/api/`, `src/components/`, `src/stores/`, `src/types/`, `src/features/ingestion/`, `src/features/scale-matrix/` |
| `[Agent-Graph-Vis]` | **Sekme 1 (Kavram, Boşluk & Çelişki Haritası)** grafik ve kıyaslama bileşenleri | `src/features/graph-map/` |
| `[Agent-Editor-Critic]` | **Sekme 3 (Taslak Editörü, Stil Profili & Kanıt/Çelişki Denetçisi)** bileşenleri | `src/features/draft-critic/` |
| `[Agent-QA-Reviewer]` | Kontrat doğrulama, birim/entegrasyon testleri, uç durum (bozuk PDF, eksik veri) testleri | `backend/tests/`, `src/**/__tests__/` |

---

## 4. Faz Planı (Faz 0 → Faz 4)

### Faz 0 — İskelet ve Sözleşme (`[Agent-Architect]`)
- [x] Proje kök dizini `academic-research-ide/` ve klasör iskeleti (`src-tauri/`, `src/`, `backend/`, `.agent_state/`) oluşturuldu.
- [x] `.agent_state/SCHEMA_AND_CONTRACTS.md` (SQLite DDL, LanceDB şeması, Pydantic v2, TypeScript tipleri, FastAPI endpoint sözleşmeleri) oluşturuldu ve SQLite DDL doğrulandı.
- [x] `.agent_state/ROADMAP_AND_STATUS.md` Faz 0–4 görev kırılımıyla oluşturuldu.
- [x] `.agent_state/DECISION_LOG.md` ilk mimari kararlarla (ADR-001..ADR-007) oluşturuldu.

### Faz 1 — Backend Çekirdeği, Veritabanı ve PDF Ingestion/Parser Pipeline (`[Agent-Backend-NLP]`, `[Agent-QA-Reviewer]`)
- [x] `backend/` içinde `uv` ile Python 3.12 (`3.12.13`) izole sanal ortamı (`uv python pin 3.12` + `uv venv`) ve `pyproject.toml` kurulumu (`fastapi`, `uvicorn`, `pydantic`, `pydantic-settings`, `pymupdf`, `pdfplumber`, `lancedb`, `pyarrow`, `openai`, `httpx`, `pytest`).
- [x] `backend/app/core/config.py` ve `errors.py`: Yapılandırma yönetimi (yerel Ollama/LM Studio & API ayarları, maskeli anahtar, DB yolları) ve standart `ApiError` hata yakalayıcıları.
- [x] `backend/app/models/schemas.py`: `SCHEMA_AND_CONTRACTS.md` Bölüm C ile birebir uyumlu Pydantic v2 modelleri.
- [x] `backend/app/db/schema.sql` & `sqlite.py`: WAL/FK/FTS5 kurulumu, atomik çıkarım kaydı ve CRUD/Matrix/Graph repository katmanı.
- [x] `backend/app/db/vector_store.py`: LanceDB `paper_chunks` ve `style_chunks` indeksleme/arama katmanı + `EmbeddingProvider` soyutlaması.
- [x] `backend/app/pipeline/pdf_extractor.py`: PyMuPDF birincil + pdfplumber tablo/yedek sayfa-korumalı çıkarım ve bozuk/taranmış/şifreli PDF hata yönetimi.
- [x] `backend/app/pipeline/llm_extractor.py`: `PaperExtractionPayload` yapılandırılmış JSON çıkarımı, sayfa sınırı doğrulaması ve yeniden deneme mantığı.
- [x] `backend/app/pipeline/normalizer.py`: Değişken kanonikleştirme (`normalized_key` + alias eşleştirme).
- [x] `backend/app/pipeline/worker.py`: Arka plan ingestion iş kuyruğu + SSE durum akışı.
- [x] `backend/app/api/`: `system`, `papers`, `graph`, `matrix` ve `drafts` yönlendiricileri (`app/main.py` içinde `/api/v1` altına bağlandı).
- [x] `[Agent-QA-Reviewer]` Faz 1 Testleri: 11/11 pytest testi geçti (şema DDL eşitliği, WAL/FTS5/LanceDB, bozuk/taranmış PDF, sayfa dışı/geçersiz alpha LLM çıktısı reddi, null metrik koruma, duplicate SHA-256, E2E ingest/SSE/matrix/graph/merge/delete).

### Faz 2 — Tauri v2 + React/TS Kabuk & Sekme 2: Ölçek ve Yöntem Matrisi (`[Agent-Frontend-Core]`, `[Agent-QA-Reviewer]`)
- [x] Tauri v2 + Vite + React + TypeScript (strict) + Tailwind CSS v4 kurulumu ve open-source `.gitignore` hijyeni.
- [x] `src-tauri/` & `backend/app/core/config.py`: Çoklu platform (Windows/macOS/Linux) standart uygulama veri dizini, UTF-8 zorlaması, Python FastAPI sidecar başlatma, dinamik port yönetimi ve temiz kapanma (graceful shutdown) yaşam döngüsü.
- [x] `src/types/contracts.ts`: `SCHEMA_AND_CONTRACTS.md` Bölüm D & E ile birebir eşleşen TypeScript tipleri.
- [x] `src/api/` ve `src/stores/`: Typed HTTP + `ApiClientError` zarfı + yeniden bağlanmalı/yoklama yedekli SSE istemcisi (`sse.ts`), TanStack Query ve sekmeler arası genişletilebilir Zustand deposu (`useWorkspaceStore.ts`).
- [x] Ana IDE Kabuğu: Sol makale havuzu/PDF yükleme çekmecesi (`IngestionSidebar.tsx` — sürükle-bırak, yerel yol ekleme, canlı SSE ilerleme), üst sekme çubuğu (`TopNavBar.tsx`), makale/ölçek detay çekmecesi (`PaperDetailDrawer.tsx`) ve yerel/API LLM ayarları modalı (`SettingsModal.tsx`).
- [x] **Sekme 2 (`src/features/scale-matrix/ScaleMatrixTab.tsx`):** `@tanstack/react-table` ile çoklu filtreli (arama, değişken, Cronbach's α aralığı, min. örneklem, istatistiksel yöntem, yıl) ve sıralanabilir Ölçek & Yöntem Matrisi + satır detay çekmecesi + gerçek CSV/JSON dışa aktarım.
- [x] `[Agent-QA-Reviewer]` Faz 2 Testleri: `tsc --noEmit` (0 hata), Vitest 5/5 (SSE yedekleme, null metrik koruması, filtre/CSV dışa aktarım, `ApiError`), `vite build`, `cargo check` ve backend `pytest` (12/12) geçti.

### Faz 3 — Sekme 1: Kavram, Boşluk & Çelişki Haritası (`[Agent-Graph-Vis]`, `[Agent-Backend-NLP]`, `[Agent-QA-Reviewer]`)
- [x] `backend/app/services/graph_service.py`: Kavram grafiği toplulaştırma, gerçek ilişki yoğunluğuna dayalı araştırma boşluğu (`gap_score`) hesaplama ve çelişki kümeleme (`ContradictionCluster` — örneklem, yöntem fallback, etki büyüklüğü, sayfa referansı) servisi.
- [x] `src/features/graph-map/`: `@xyflow/react` + `@dagrejs/dagre` (`layout.ts`, `ConceptNode.tsx`, `GraphMapTab.tsx`) ile memoize edilmiş düğüm/kenar görselleştirme (yön renk kodları: `+`, `−`, `n.s.`, çelişkili; çalışma sayısına göre etiketleme ve izole düğüm yerleşimi).
- [x] Araştırma Boşluğu (Research Gap) katmanı: Doğrudan test edilmemiş veya az çalışılmış yüksek ortak-komşulu kavram çiftlerini kesikli mavi kenarlarla vurgulama ve boşluk listesi paneli.
- [x] Çelişki Kıyaslama Paneli (`ContradictionComparisonPanel.tsx`): Zıt bulgulu makaleleri etki yönü, örneklem (N), istatistiksel yöntem, etki büyüklüğü, p-değeri, sayfa referansı ve alıntılarla yan yana kıyaslama + `PaperDetailDrawer` bağlantısı.
- [x] Değişken Birleştirme (`VariableMergeModal.tsx`) + `useWorkspaceStore` üzerinden Sekme 2'ye geçiş (`focusVariableInMatrix`).
- [x] `[Agent-QA-Reviewer]` Faz 3 Testleri: Backend `pytest` 15/15 (izole düğüm, döngü, boşluklar, birleştirme sonrası tutarlılık, 60 düğüm/180 kenar performans) ve Frontend Vitest 9/9 + `tsc` + `vite build` + `cargo check` geçti.

### Faz 4 — Sekme 3: Taslak Editörü, Stil Profili & Kanıt/Çelişki Denetçisi + Final QA (`[Agent-Editor-Critic]`, `[Agent-Backend-NLP]`, `[Agent-QA-Reviewer]`)
- [x] `backend/app/services/style_service.py`: Kullanıcının geçmiş metinlerinden/PDF'lerinden stil profili çıkarma (cümle uzunluğu, edilgenlik, hedging/geçiş ifadeleri, atıf biçimi, ton, `style_chunks` vektörleme) ve `PATCH /style-profiles/{id}/activate`.
- [x] `backend/app/services/critic_service.py`: Paragraf bazlı hibrit kanıt/çelişki çapraz kontrol motoru (SQLite `relationships`/`claims` + LanceDB `paper_chunks` + stil uyumu + havuz değişimine duyarlı önbellek + sıfır uydurma atıf garantisi).
- [x] `src/features/draft-critic/`: Odaklanılabilir Markdown editörü (`DraftCriticTab.tsx`, `paragraphs.ts`), stil profili yöneticisi (`StyleProfileModal.tsx`), debounced otomatik kayıt ve paragraf bazlı denetim tetikleyicisi (`Cmd/Ctrl + Enter`).
- [x] Sağ Denetim Çekmecesi (`AuditDrawer.tsx`): Çelişki, desteksiz iddia, eksik atıf, destekleyici kanıt ve stil sapması kartları; sayfa referansı, alıntı önizlemesi, `PaperDetailDrawer` bağlantısı ve bulgu kapatma (`dismiss`).
- [x] `[Agent-QA-Reviewer]` Uçtan Uca Final Doğrulama: Backend `pytest` 17/17, Frontend `tsc --noEmit` 0 hata + Vitest 12/12 + `vite build`, Tauri `cargo check` ve open-source hijyen denetimi (kişisel yol/veri sızıntısı yok) başarıyla geçti.

### Faz 5 — Çok Dilli Destek (i18n EN/TR) & İngilizce Açık Kaynak Standardı (`[Agent-Architect]`, `[Agent-Backend-NLP]`, `[Agent-Frontend-Core]`, `[Agent-Graph-Vis]`, `[Agent-Editor-Critic]`, `[Agent-QA-Reviewer]`)
- [x] Backend i18n: `backend/app/core/i18n.py` (`en`/`tr` katalog ve CSV başlıkları), `config.py` (`ui_locale` kalıcılığı), `errors.py` (`Accept-Language` middleware ve yerelleştirilmiş `ApiError`), `graph_service.py` (boşluk gerekçeleri), `style_service.py` (stil özetleri) ve `critic_service.py` (dil anahtarlı önbellek, özgün makale başlıkları/alıntılar korunarak yerelleştirilmiş bulgular ve sıfır uydurma atıf garantisi).
- [x] Frontend i18n: `src/i18n/{en,tr,index}.ts` (birebir anahtar/parametre eşitliği ve yerelleştirilmiş sayı/tarih biçimleme), `useWorkspaceStore` + `localStorage` + `/api/v1/config` senkronizasyonu, `TopNavBar` (`EN / TR` canlı geçiş) ve `SettingsModal`, `IngestionSidebar`, `PaperDetailDrawer`, Sekme 1 (`graph-map/*`), Sekme 2 (`ScaleMatrixTab`), Sekme 3 (`draft-critic/*`) ile `client.ts`/`sse.ts` tam yerelleştirildi.
- [x] Açık Kaynak İngilizce Dokümantasyon & Sözleşme Güncellemesi: Kök `README.md` (İngilizce, `English | Türkçe` geçişli) ve `README.tr.md` göreli yollarla yazıldı; `SCHEMA_AND_CONTRACTS.md`, `DECISION_LOG.md` (`ADR-015`) ve `.env.example` güncellendi.
- [x] `[Agent-QA-Reviewer]` i18n & Final QA: Backend `pytest` 19/19 (`test_i18n_localization.py` dahil), Frontend `tsc --noEmit` (0 hata) + Vitest 14/14 (5 test dosyası, `i18n.test.tsx` dahil) + `vite build`, Tauri `cargo check` ve açık kaynak hijyen denetimi (0 kişisel yol/veritabanı/gizli anahtar sızıntısı) geçti.

### Faz 5B — Standalone Masaüstü Paketleme (PyInstaller Sidecar, Tauri v2 Bundle & Başlangıç Hazırlık Kapısı) (`[Agent-Architect]`, `[Agent-Backend-NLP]`, `[Agent-Frontend-Core]`, `[Agent-QA-Reviewer]`)
- [x] PyInstaller Standalone Sidecar (`backend/sidecar_main.py`, `backend/sidecar.spec`, `backend/app/db/sqlite.py` `_MEIPASS` şema çözünürlüğü, `scripts/build_sidecar.py`, `scripts/smoke_test_sidecar.py`): `FastAPI`, `SQLite/FTS5`, `LanceDB`, `PyMuPDF`, `pdfplumber` bağımlılıklarını tek ikili (`src-tauri/binaries/research-ide-backend-<target_triple>`) olarak derler ve `.gitignore` ile repo dışında tutar.
- [x] Tauri v2 Sidecar & Üretim Paketi (`src-tauri/tauri.conf.json`, `src-tauri/src/lib.rs`, `src-tauri/icons/`): Hem geliştirme (`.venv`) hem üretim (`externalBin` sidecar) modları, Windows `CREATE_NO_WINDOW`, boş port seçimi, `PYTHONUTF8=1` + `app_data_dir()`, stdout/stderr tanılama günlüğü (`get_backend_diagnostics`, `restart_backend`) ve kapanışta kesin süreç/süreç-ağacı sonlandırma (`SIGTERM`/`SIGKILL` ve `taskkill /T /F`) sağlandı.
- [x] Ön Yüz Başlangıç Kapısı (`src/components/StartupReadinessGate.tsx`, `src/App.tsx`): `/api/v1/health` hazır olana kadar iki dilli (`en`/`tr`) hazırlık ekranı, başarısızlıkta log görüntüleyici ve tek tıkla "Yeniden Dene & Arka Ucu Başlat" akışı eklendi.
- [x] `[Agent-QA-Reviewer]` Standalone Doğrulama: PyInstaller build (`231.5 MiB` `research-ide-backend-aarch64-apple-darwin`) + `smoke_test_sidecar.py` (`exit 0`, `/health` + PyMuPDF + temiz SIGTERM), `pytest` (19/19), `tsc --noEmit` (0 hata) + Vitest (16/16, 6 dosya; `StartupReadinessGate.test.tsx` dahil) + `vite build`, `cargo check` ve gerçek macOS üretim derlemesi (`Academic Research IDE.app` `241.59 MiB` ve `Academic Research IDE_0.1.0_aarch64.dmg` `233.98 MiB`) doğrulandı.
- [x] `[Agent-QA-Reviewer]` Üretim `.app` Başlangıç Kök Neden Düzeltmesi (`ADR-017`): `useI18n()` memoizasyonu (`useCallback`), `StartupReadinessGate` efekt iptal döngüsünün giderilmesi + anlık `stderr` hata görünürlüğü + `45_000` ms soğuk başlangıç toleransı, `CORSMiddleware` (`tauri://localhost`) ve `pymupdf` temiz içe aktarımı sonrasında Vitest (`18/18`), `pytest` (`19/19`), `cargo check`, `smoke_test_sidecar.py`, yeniden derlenen `Academic Research IDE.app` (`241.62 MiB`) / `.dmg` (`234.00 MiB`) ve canlı `.app` başlangıç + temiz kapanma testi (`10.74s` içinde `/api/v1/health` 200 OK, çıkışta `0` artık süreç) başarıyla doğrulandı.
- [x] Varsayılan Karanlık Mod (`ADR-018`): `index.html`, `useWorkspaceStore`, `globals.css`, `GraphMapTab`, `TopNavBar`, `StartupReadinessGate` ve `SettingsModal` karanlık mod standart olacak ve istenirse tek tıkla aydınlık moda geçilebilecek şekilde güncellendi; `typecheck` (0 hata), Vitest (`18/18`), `vite build`, `pytest` (`19/19`) ve macOS `.app`/`.dmg` derlemesi doğrulandı.

### Faz 6 — Sayfa & Alıntı Doğrulama (Grounding Check) & Gömülü Split-View PDF Görüntüleyici (`[Agent-Backend-NLP]`, `[Agent-Frontend-Core]`, `[Agent-Graph-Vis]`, `[Agent-Editor-Critic]`, `[Agent-QA-Reviewer]`)
- [x] Backend Grounding Check (`backend/app/pipeline/grounding.py`, `worker.py`, `sqlite.py`, `graph_service.py`, `matrix.py`, `schemas.py`, `schema.sql`, `sidecar.spec`): Çıkarılan `Claim`, `Relationship` ve `Scale` kayıtlarındaki `quote_snippet` ve `page_number` alanları PyMuPDF ile çıkarılan sayfa metinleriyle deterministik olarak karşılaştırılıp `"verified"` / `"partial"` / `"unverified"`, `grounding_score` ve `grounding_note` ile işaretlendi; eski veritabanları için idempotent `_ensure_grounding_columns` migrasyonu ve `/matrix/scales` + `/matrix/export` için `grounding_status` filtresi eklendi (`ADR-019`).
- [x] Gömülü PDF Görüntüleyici API & Ön Yüz (`backend/app/api/papers.py`, `errors.py`, `i18n.py`; `src/components/PdfReaderPanel.tsx`, `src/components/GroundingBadge.tsx`, `src/App.tsx`, `src/stores/useWorkspaceStore.ts`, `src/i18n/{en,tr}.ts`): `/api/v1/papers/{paper_id}/file` ve `/api/v1/papers/{paper_id}/page-render` (PyMuPDF PNG base64 + normalize alıntı vurgulama koordinatları + `PDF_FILE_MISSING` / `PDF_PAGE_OUT_OF_RANGE` i18n hata kodları) eklendi; Split-View sağ PDF paneli `PaperDetailDrawer`, `ContradictionComparisonPanel`, `AuditDrawer` ve `ScaleMatrixTab` içindeki tıklanabilir `p. X` düğmelerine bağlandı ve karanlık/aydınlık mod ile EN/TR uyumu sağlandı.
- [x] `[Agent-QA-Reviewer]` Faz 6 Doğrulama: Backend `pytest` **22/22** (`test_grounding_and_pdf_reader.py` ve `test_schema_sql_matches_contracts_md` dahil), Frontend `tsc --noEmit` (**0 hata**), Vitest **21/21** (7 test dosyası; `PdfReaderPanel.test.tsx` ve `i18n.test.tsx` 1:1 anahtar/parametre eşitliği dahil), `vite build` ve Tauri `cargo check` başarıyla geçti.

### Faz 7 — @ Atıf Tamamlama + BibTeX/RIS İçe-Dışa Aktarım + Otomatik Kaynakça Üretici (`[Agent-Architect]`, `[Agent-Backend-NLP]`, `[Agent-Frontend-Core]`, `[Agent-Editor-Critic]`, `[Agent-QA-Reviewer]`)
- [x] Sözleşme & Şema (`SCHEMA_AND_CONTRACTS.md` Bölüm A/C/D/E-6.7/H, `backend/app/db/schema.sql`, `ADR-020`): `papers.citation_key` sütunu + kısmi tekil indeks (`idx_papers_citation_key`), yeni `external_references` tablosu, `CitationSuggestion` / `CitationImportResult` / `BibliographyResponse` vb. Pydantic+TS modelleri, `[@key]` satır içi atıf sözleşmesi ve 6 yeni endpoint tanımı.
- [x] Backend Atıf Altyapısı (`backend/app/pipeline/citation_utils.py`, `backend/app/db/sqlite.py`, `backend/app/main.py`): ASCII-katlamalı deterministik anahtar üretimi (`surnameYYYY` + çakışma soneki), APA satır içi etiket ve APA 7 kaynakça biçimlendirme, `extract_citation_keys` token tarayıcı; idempotent `_ensure_citation_columns` göçü + uygulama açılışında `backfill_citation_keys()` ve `mark_paper_completed` içinde otomatik anahtar ataması; `external_references` CRUD + DOI/başlık eşleşme yardımcıları.
- [x] Backend Servis & API (`backend/app/services/citation_service.py`, `backend/app/api/citations.py`, `backend/app/api/drafts.py`, `errors.py`, `i18n.py`): `GET /citations/search` (@ tamamlama), `GET /citations/export?format=bibtex|ris`, `POST /citations/import` (multipart veya JSON, biçim otomatik algılama, DOI→başlık eşleşmesi, yinelenen atlama, makale meta zenginleştirme), `GET/DELETE /references`, `POST /drafts/{id}/bibliography` (alfabetik APA 7 kaynakça + `unresolved_keys` şeffaf raporu); yeni i18n hata kodları (`CITATION_IMPORT_EMPTY/TOO_LARGE/INVALID`, `REFERENCE_NOT_FOUND`).
- [x] Ön Yüz (`src/features/draft-critic/citations.ts`, `DraftCriticTab.tsx`, `src/api/client.ts`, `src/types/contracts.ts`, `src/i18n/{en,tr}.ts`): Markdown editöründe `@` tetikli otomatik tamamlama listesi (ok tuşları/Enter/Tab seçim, Esc kapatma, `[@key]` ekleme), araç çubuğunda Kaynakça üret düğmesi (taslağa `## Kaynakça/References` bloğu ekler, çözümlenemeyen anahtarları bildirir), BibTeX/RIS dışa aktarım düğmeleri ve `.bib`/`.ris` içe aktarım dosya seçici + sonuç bildirim çubuğu; tüm metinler EN/TR.
- [x] `[Agent-QA-Reviewer]` Faz 7 Doğrulama: Backend `pytest` **29/29** (`test_citations.py`: anahtar üretimi/çakışma, token tarama, APA biçimi, BibTeX/RIS ayrıştırma, uçtan uca arama→dışa aktarım→içe aktarım→yinelenen atlama→kaynakça→çözümlenemeyen anahtar), Frontend `tsc --noEmit` (**0 hata**) + Vitest **28/28** (8 dosya; `citations.test.ts` ve i18n 1:1 anahtar eşitliği dahil) + `vite build`, Tauri `cargo check` başarıyla geçti.

### Faz 7.5 — Çekirdek Hata Düzeltmeleri, Entegrasyon Kapamaları & Hızlı UX İyileştirmeleri (`[Agent-Architect]`, `[Agent-Backend-NLP]`, `[Agent-Frontend-Core]`, `[Agent-QA-Reviewer]`)
- [x] Başlangıç Yapılandırma & Sağlayıcı Eşitlemesi (`backend/app/main.py`, `backend/app/api/system.py`, `backend/app/models/schemas.py`, `backend/app/core/i18n.py`): `create_app()` içinde `load_persisted_overrides()` ilk istemcilerden önce çağrıldı, `lifespan` içinde `refresh_runtime_providers()` eklendi, `build_embedder()` `local_hash` seçimini başlangıç ve `PATCH /config` sırasında koruyacak şekilde düzeltildi; `POST /api/v1/config/test` uç noktası eklendi.
- [x] Atıf / Denetçi / Grounding / Worker Sertleştirmesi (`critic_service.py`, `citation_service.py`, `sqlite.py`, `grounding.py`, `worker.py`): `CITATION_INLINE_RE` Faz 7 `[@key]` / `[@key, p. N]` tokenlarını tanıyacak şekilde güncellendi; eşleşmemiş `external_references` kayıtları `@` tamamlama ve BibTeX/RIS dışa aktarımına bağlandı; `grounding.py` Türkçe harfler (`çğıöşüİ`) ve PDF ligatürleri (`\ufb00`–`\ufb04`) için düzeltildi; `IngestionManager` `max_concurrency=2` semaforu ile korundu.
- [x] Ön Yüz Hızlı İyileştirmeleri (`SettingsModal.tsx`, `IngestionSidebar.tsx`, `DraftCriticTab.tsx`, `src/api/client.ts`, `src/types/contracts.ts`, `src/i18n/{en,tr}.ts`): Sağlayıcı URL ön ayarları + canlı bağlantı testi ve model seçici haplar; makale ve taslak silme için iki adımlı satır içi onay.
- [x] `[Agent-QA-Reviewer]` Faz 7.5 Doğrulama: Backend `pytest`, Frontend `typecheck` + Vitest + `vite build` ve `cargo check` ile doğrulandı (`ADR-021`).

### Faz 8 — Versiyon Görünürlüğü (`v0.2.0`), Sürüklenebilir IDE Yerleşimi, Odak Modu, Gelişmiş Markdown Editörü & Komut Paleti (`[Agent-Architect]`, `[Agent-Frontend-Core]`, `[Agent-Editor-Critic]`, `[Agent-QA-Reviewer]`)
- [x] Tekil Sürüm (`0.2.0`) & Görünür Rozetler (`package.json`, `backend/pyproject.toml`, `config.py`, `tauri.conf.json`, `Cargo.toml`, `vite.config.ts`, `src/version.ts`): `TopNavBar`, `SettingsModal` (Arayüz + Arka Uç sürümü) ve `StartupReadinessGate` içinde `v0.2.0` rozeti gösterildi.
- [x] Sürüklenebilir Paneller, Odak Modu & Semantik Tasarım Tokenları (`ResizeHandle.tsx`, `useWorkspaceStore.ts`, `App.tsx`, `globals.css`, `IngestionSidebar.tsx`, `PdfReaderPanel.tsx`, `GraphMapTab.tsx`, `AuditDrawer.tsx`): Kalıcı panel genişlikleri (`localStorage`), sağ denetim/grafik çekmecelerini açma/kapatma, `Cmd/Ctrl + Shift + Z` Odak (Zen) Modu ve CSS değişkenleri + `.font-academic` serif yazı tipi eklendi.
- [x] Gelişmiş Taslak Editörü & Tek Tıkla Atıf (`caret.ts`, `MarkdownPreview.tsx`, `DraftCriticTab.tsx`, `AuditDrawer.tsx`): İmleç konumlu yüzen `@` atıf açılır menüsü, güvenli React Markdown önizleyici (tıklanabilir `[@key]` haplarıyla), `Edit | Split | Preview` modları, `Sans / Serif` geçişi, alt durum çubuğu (kelime/karakter/paragraf/atıf/okuma süresi), sıralı **Tümünü Denetle** ve `AuditDrawer` üzerinden tek tıkla **Atıf Ekle**.
- [x] Global Komut Paleti (`CommandPalette.tsx`, `TopNavBar.tsx`, `App.tsx`): `Cmd/Ctrl + K` ile eylem, makale, kavram ve taslak arama + `Cmd/Ctrl + 1/2/3` sekme kısayolları eklendi (`ADR-022`).
- [x] `[Agent-QA-Reviewer]` Faz 8 Doğrulama: Backend `pytest`, Frontend `tsc --noEmit`, Vitest (`CommandPalette.test.tsx`, `MarkdownPreview.test.tsx` dahil), `vite build` ve Tauri `cargo check` ile doğrulandı.

### Faz 8B — Sıcak Akademik Parşömen Tasarımı, Karanlık/Aydınlık Mod Kaldırma & Ferah Yerleşim (`v0.2.1`) (`[Agent-Frontend-Core]`, `[Agent-Graph-Vis]`, `[Agent-Editor-Critic]`, `[Agent-QA-Reviewer]`)
- [x] Tekil Sıcak Akademik Parşömen Teması (`index.html`, `src/styles/globals.css`, `useWorkspaceStore.ts`, `contracts.ts`): Karanlık/aydınlık mod geçişi tamamen kaldırıldı (`ADR-023`); Tailwind v4 `@theme` ile göz yormayan sıcak parşömen/krem (`#F3ECE0`), fildişi kart (`#FAF6EE`), sepya mürekkep (`#2B241B`) ve sıcak kehribar/bronz (`#935711`) paleti uygulandı, taslak editörü varsayılan olarak akademik serif (`editorFont: "serif"`) başlatıldı.
- [x] Çakışma & Sıkışıklık Giderimi (`TopNavBar.tsx`, `DraftCriticTab.tsx`, `GraphMapTab.tsx`, `ConceptNode.tsx`, `ScaleMatrixTab.tsx`, `IngestionSidebar.tsx`, `SettingsModal.tsx`, `StartupReadinessGate.tsx`, `CommandPalette.tsx`): Üst çubukta tek satır marka/sekme/araç hizalaması (`whitespace-nowrap`, `h-16`), Taslak Editöründe 2 katmanlı ferah başlık şeridi, Grafik/Matris/Havuz panellerinde geniş nefes alanı ve `v0.2.1` sürüm eşitlemesi tamamlandı.
- [x] `[Agent-QA-Reviewer]` Faz 8B Doğrulama: Backend `pytest`, Frontend `tsc --noEmit`, Vitest, `vite build` ve Tauri `cargo check` ile doğrulandı.

### Faz 9 — Çalışma Alanları (Projeler/Koleksiyonlar), PRISMA Eleme, Satır İçi Düzenleme & DOI/OpenAlex Zenginleştirme (`v0.3.0`)
- [x] Şema & İdempotent Migrasyon (`schema.sql`, `SCHEMA_AND_CONTRACTS.md`, `sqlite.py`): `projects` ve `project_papers` (PRISMA eleme durumu + dışlama notu) tabloları ile `drafts.project_id` sütunu ve ön-DDL `_ensure_project_columns()` göçü eklendi (`ADR-024`).
- [x] Backend Proje & PRISMA API (`api/projects.py`, `sqlite.py`, `graph_service.py`, `worker.py`, `papers.py`, `matrix.py`, `drafts.py`): Proje CRUD, üye atama/çıkarma, PRISMA eleme güncelleme, `GET /projects/{id}/prisma` özeti ve tüm list/grafik/matris/taslak/ingestion uçlarında opsiyonel `project_id` kapsamlama (`'excluded'` dışlama kuralı dahil) tamamlandı.
- [x] İnsan Döngülü Satır İçi Düzenleme (`papers.py`, `sqlite.py`, `PaperDetailDrawer.tsx`): `PATCH /papers/{id}` (FTS5 senkronizasyonlu), `PATCH /scales/{id}` ve `PATCH /relationships/{id}` uçları + çekmece içi düzenleme ve `Save & Verify` akışı eklendi (`ADR-025`).
- [x] CrossRef / OpenAlex DOI Zenginleştirici (`metadata_service.py`, `citations.py`, `papers.py`, `IngestionSidebar.tsx`, `PaperDetailDrawer.tsx`): `POST /papers/{id}/enrich-metadata` ve `POST /references/lookup-doi` uçları ile makale künye tamamlama ve hızlı DOI→Referans kaydı eklendi (`ADR-026`, `ADR-027`).
- [x] Ön Yüz Proje/PRISMA Araçları (`ProjectManagerModal.tsx`, `PrismaSummaryModal.tsx`, `IngestionSidebar.tsx`, `CommandPalette.tsx`, `useWorkspaceStore.ts`, `i18n/{en,tr}.ts`): Proje seçici, PRISMA 2020 akış diyagramı ve yöntem özeti kopyalama tamamlandı.

### Faz 10 — Kanıtlı Literatür Asistanı, Derin Denetçi & Stil Yeniden Yazım, Boşluk → Hipotez Önericisi (`v0.4.0`)
- [x] Ortak OpenAI-Uyumlu Sohbet İstemcisi & FTS5/Boşluk Sorguları (`services/chat_client.py`, `sqlite.py`, `api/system.py`): `OpenAICompatibleChatClient`, `search_claims_fts()` (`claims_fts` + LIKE yedeği) ve `fetch_gap_context()` eklendi; yapılandırma değişikliklerinde tüm sohbet/denetim servisleri güncellendi (`ADR-028`).
- [x] Kanıtlı Literatür Q&A (`services/qa_service.py`, `api/assistant.py`, `LiteratureChatDrawer.tsx`, `TopNavBar.tsx`, `CommandPalette.tsx`): `POST /qa/ask` hibrit FTS5 + ilişki + LanceDB `paper_chunks` araması ve tıklanabilir `[s. X]` PDF + `[@key]` kopyalama kartlarıyla eklendi.
- [x] İki Kademeli Derin Denetçi & `style_chunks` Yeniden Yazım (`services/critic_service.py`, `api/drafts.py`, `AuditDrawer.tsx`, `DraftCriticTab.tsx`): `Fast | Deep` denetim modu (halüsinasyon kaynak süzgeciyle) + `POST /drafts/{id}/rewrite` ve tek tıkla **Paragrafa Uygula** eklendi (`ADR-029`).
- [x] Boşluk → Hipotez & Ölçek Önericisi (`services/hypothesis_service.py`, `api/graph.py`, `GraphMapTab.tsx`): `POST /graph/gaps/propose` ile araştırma soruları, hipotezler (`H1`–`H3`), önerilen geçerli ölçekler ve **Öneriden Taslak Oluştur** akışı tamamlandı (`ADR-030`).

### Faz 11 — Nöron Haritası (Synaptic Neural Literature Map), Grafik Keşif & Dışa Aktarım, Edge Forest Plot & Özet Dashboard (`v0.5.0`)
- [x] **Nöron Haritası & LanceDB Anlamsal Köprüler (`analytics_service.py`, `api/analytics.py`, `vector_store.py`, `neuralLayout.ts`, `NeuralMapCanvas.tsx`):** `GET /graph/neural-map` ile `var:*`, `paper:*`, `claim:*` nöronları ve `causal` / `mentions` / `supports_claim` / `semantic_bridge` (LanceDB centroid kosinüs benzerliği) sinapsları oluşturuldu; Sıcak Akademik Parşömen SVG ağında 1. ve 2. derece sinyal ateşlemesi, katman filtreleri ve makale/PDF/Nedensel Harita derin bağlantıları eklendi (`ADR-031`).
- [x] **Grafik Keşif, Ego-Ağ & SVG/Mermaid Dışa Aktarım (`GraphMapTab.tsx`, `exportGraph.ts`):** Sekme 1 içinde `Nedensel | Nöron` geçişi, düğüm arama, `Ego-Ağ (Tümü | 1-Adım | 2-Adım)`, yıl zaman çizelgesi kaydırıcısı ve `SVG` + `Mermaid (.mmd)` dışa aktarım tamamlandı (`ADR-032`).
- [x] **Edge Forest Plot Mini Meta-Analiz (`ForestPlotCard.tsx`, `analytics_service.py`):** Seçili kenarlar için `GET /graph/meta-analysis` ile ters-varyans sabit-etkili birleştirilmiş etki (`pooled_effect`), `%95` güven aralığı, `Cochran Q` / `I²`, karma metrik uyarısı ve saf-SVG Forest Plot kartı eklendi (`ADR-032`).
- [x] **Genel Bakış Dashboard (`DashboardTab.tsx`, `TopNavBar.tsx`, `App.tsx`, `CommandPalette.tsx`):** `Cmd/Ctrl+4` ile açılan Genel Bakış sekmesinde KPI kartları, Kanıt Dayanak oranı, Yıllara Göre Yayınlar SVG grafiği, Yöntemler, tıklanabilir Kavramlar ve Öncelikli Boşluklar sunuldu (`ADR-033`).

### Faz 12 — Yayın Çıktısı (Çoklu Atıf Stilleri, Word/LaTeX Dışa Aktarım, APA Tablo) & Gelişmiş PDF İş Akışı (`v0.6.0`)
- [x] **Çoklu Atıf Stilleri & Saf-Stdlib Yayın Dışa Aktarımı (`citation_utils.py`, `citation_service.py`, `export_service.py`, `api/drafts.py`, `DraftCriticTab.tsx`):** `APA 7`, `IEEE`, `Chicago`, `MLA` ve `Vancouver` satır içi + kaynakça biçimlendirmesi eklendi; `GET /drafts/{id}/export` ile `.docx`, `.tex` ve `LaTeX (.zip)` paket dışa aktarımı tamamlandı (`ADR-034`).
- [x] **APA 7 Ölçek Tablosu Kopyalama (`apaTable.ts`, `ScaleMatrixTab.tsx`):** Ölçek Matrisinden tek tıkla APA 7 Word (HTML), Markdown ve LaTeX tablosu kopyalama eklendi.
- [x] **PDF Tam Metin Arama & Kalıcı Sayfa Notları (`schema.sql`, `sqlite.py`, `api/papers.py`, `PdfReaderPanel.tsx`):** `GET /papers/{id}/search` + tüm sayfalarda snippet ve vurgulu atlama; `paper_notes` tablosu üzerinden CRUD, renk etiketleri ve atıfla kopyalama eklendi (`ADR-035`).
- [x] **Uzun PDF Parçalı Çıkarım & Yerel İzleme Klasörü (`llm_extractor.py`, `config.py`, `api/papers.py`, `SettingsModal.tsx`, `IngestionSidebar.tsx`):** Örtüşmeli pencere parçalama/birleştirme (`split_document_into_windows`, `merge_extraction_payloads`) ve SHA-256 yinelenen korumalı `POST /papers/scan-watch-folder` tarayıcısı eklendi (`ADR-036`).

### Faz 12B — Tam Ekran Sığdırma & Duyarlı Masaüstü Yerleşim Revizyonu (`v0.6.1`)
- [x] **Pencere Sınırları, Panel Oranları & Akıllı Kapanma (`tauri.conf.json`, `globals.css`, `useWorkspaceStore.ts`, `App.tsx`):** Varsayılan masaüstü penceresi `1280×820` (`min 960×640`) olarak güncellendi, yan panel genişlikleri ve `max-[...vw]` sınırları sıkılaştırıldı, `<1440px` ekranlarda PDF okuyucu açıldığında sol kenar çubuğu otomatik katlandı (`ADR-037`).
- [x] **Tek Satır Üst Çubuk & Sıkıştırılmış Çalışma Alanları (`TopNavBar.tsx`, `IngestionSidebar.tsx`, `DraftCriticTab.tsx`, `GraphMapTab.tsx`, `ScaleMatrixTab.tsx`, `DashboardTab.tsx`, `NeuralMapCanvas.tsx`):** `overflow-x-auto` yatay kaydırma kaldırıldı; Taslak Editörü tek araç çubuğu + `Dışa Aktar & Kaynakça` açılır menüsüne indirildi, Kavram Haritası filtre şeridi açılır-kapanır hale getirildi ve tüm modallara `max-h-[88vh]` kaydırılabilir gövde + sabit alt çubuk eklendi.

### Faz 13 — Sıfır-Terminal Kurulum Sihirbazı, Ollama İndirme, AI'sız Kütüphane Modu, Demo & Dayanıklılık (`v0.7.0` — Aşama 1 / `v1.0.0` Yol Haritası)
- [x] **Kritik Arka Plan Onarımları & AI'sız Kütüphane Modu (`config.py`, `worker.py`, `pdf_extractor.py`, `sqlite.py`, `system.py`):** Varsayılan `embedding_provider="local_hash"` + otomatik `LocalHashEmbedder` yedeği ile %80 gömme çökmesi giderildi; `ai_mode: "ai" | "library_only"` ve `build_library_only_payload()` ile LLM gerektirmeden tam PDF indeksi + atıf desteği eklendi (`ADR-039`).
- [x] **Ollama Durum/İndirme & 3 Makaleli Demo Alanı (`system.py`, `demo_service.py`):** `GET /system/ollama-status`, SSE `POST /system/ollama-pull` ve idempotent `POST /system/seed-demo` eklendi (`ADR-038`).
- [x] **Ön Yüz Kurulum Sihirbazı, Hata Sınırı & Önbellek Onarımları (`OnboardingWizardModal.tsx`, `AppErrorBoundary.tsx`, `ShortcutsModal.tsx`, `ToastContainer.tsx`, `SettingsModal.tsx`, `IngestionSidebar.tsx`, `TopNavBar.tsx`, `App.tsx`):** İlk açılış sihirbazı, Gemini/Groq/OpenRouter hazır ayarları, LLM hata kurtarma düğmeleri (`Ayarlar / Kütüphane Modu`), `?` kısayollar penceresi ve makale ekleme/silme sonrası `neural-map` / `overview-analytics` / `citation-suggestions` / `project-prisma` önbellek invalidasyonu eklendi.

### Faz 14 — Doğal OS Seçiciler, Arka Plan İzleme Klasörü & Taşınabilir ZIP Yedekleme/Geri Yükleme (`v0.8.0` — Aşama 2 / `v1.0.0` Yol Haritası)
- [x] **Sıfır Bağımlılıklı Doğal OS Diyalogları (`src-tauri/src/lib.rs`, `nativeDialog.ts`, `SettingsModal.tsx`, `IngestionSidebar.tsx`):** `pick_folder`, `pick_pdf_files`, `pick_backup_file` Tauri komutları macOS/Windows/Linux genelinde tarayıcıda güvenli geri dönüşle eklendi (`ADR-040`).
- [x] **Arka Plan Watch Folder Tarayıcı (`watch_service.py`, `sqlite.py`, `main.py`, `api/system.py`):** `WatchFolderService` yaşam döngüsü tarayıcısı, aktif iş yolu tekilleştirmesi, `watch_folder_interval_sec` yapılandırması ve `GET /system/watch-status` canlı durum akışı eklendi.
- [x] **Tek Tık Taşınabilir `.zip` Yedekleme & Geri Yükleme (`backup_service.py`, `api/system.py`, `SettingsModal.tsx`):** WAL-güvenli `sqlite3.Connection.backup()`, gizli API anahtarlarını dışlama, Zip-Slip/PRAGMA bütünlük doğrulaması ve makineler arası PDF yol güncellemesiyle tam `.zip` yedekleme/geri yükleme eklendi (`ADR-041`).

### Faz 15 — Taranmış PDF OCR/Yedeği, Zotero Bağlı PDF Aktarımı, Kod Bölme & Geri Al/Sürükle-Bırak (`v0.9.0` — P2 Yol Haritası Tamamlandı)
- [x] **Taranmış PDF Yerel OCR & Kütüphane Yedeği (`pdf_extractor.py`, `worker.py`, `api/papers.py`, `IngestionSidebar.tsx`):** Yerel `tesseract` varsa otomatik OCR; yoksa tek tık **"Taranmış PDF'i Kütüphaneye Kaydet"** (`allow_scanned=true`) ile okuyucu/notlar için güvenli saklama eklendi (`ADR-042`).
- [x] **Zotero `.bib` / RIS + Bağlı PDF Göçü (`citation_service.py`, `api/citations.py`, `DraftCriticTab.tsx`):** `file` / `L1` alanlarından yerel `.pdf` yolları çıkarılıp SHA-256 tekilleştirme ile otomatik kuyruğa alma eklendi (`ADR-042`).
- [x] **Kod Bölme, Sidecar Küçültme & Açılış Tanı Raporu (`vite.config.ts`, `App.tsx`, `sidecar.spec`, `StartupReadinessGate.tsx`):** `React.lazy` + `manualChunks`, ek PyInstaller `excludes`, ilerleme çubuğu ve tek tık **Tanı Raporunu Kopyala** eklendi (`ADR-043`).
- [x] **5 Saniyelik Geri Al (Undo) & Sürükle-Bırak Proje Atama (`ToastContainer.tsx`, `PdfReaderPanel.tsx`, `DraftCriticTab.tsx`, `IngestionSidebar.tsx`):** Sayfa notu ve taslak silmede **Geri Al** bildirimi ile makaleleri doğrudan proje rozetlerine sürükle-bırak atama eklendi.

### Faz 16 — Çok Platformlu Kurulum Paketleri, Uygulama İçi Güncelleyici & Son Kullanıcı Vitrini (`v1.0.0 GA` — Tüm Yol Haritası Tamamlandı)
- [x] **Uygulama İçi Güncelleme Denetleyicisi & Dış Bağlantı Açıcı (`update_service.py`, `api/system.py`, `src-tauri/src/lib.rs`, `nativeDialog.ts`, `TopNavBar.tsx`, `SettingsModal.tsx`):** GitHub Releases tabanlı çevrimdışı-güvenli `GET /system/update-check`, platform/mimariye uygun paket seçimi, `open_external_url` Tauri komutu, üst çubukta `vX.Y.Z Hazır` rozeti ve Ayarlar'da **Güncellemeleri Denetle** düğmesi eklendi (`ADR-044`).
- [x] **GitHub Actions CI & Çok Platformlu Release Hattı (`.github/workflows/ci.yml`, `.github/workflows/release.yml`, `scripts/smoke_test_sidecar.py`):** PR/push CI doğrulaması ve `v*` etiketlerinde macOS (`arm64` + `x64` `.dmg`), Windows (`.exe` / `.msi`) ve Linux (`.AppImage` / `.deb`) kurulum paketleri + zorunlu sidecar smoke testi kuruldu.
- [x] **Son Kullanıcı Odaklı Vitrin & Sürüm Rehberi (`README.md`, `README.tr.md`, `docs/RELEASE_AND_SIGNING.md`):** İndirme tablosu, 3 adımlı başlangıç rehberi, imzasız ilk açılış notu ve Apple/Windows kod imzalama kılavuzuyla `v1.0.0` hazırlandı.
