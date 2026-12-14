# DECISION_LOG.md — Mimari Kararlar ve Değişiklik Günlüğü

> **Proje:** Academic Research IDE  
> **Format:** `[Tarih] [Faz] [ADR-ID] Başlık — Karar ve Gerekçe`

---

### [2026-11-24] [Faz 0] [ADR-001] Proje Kök Dizini ve Monorepo Düzeni
- **Karar:** Proje `academic-research-ide/` altında tek monorepo olarak yapılandırıldı: `src-tauri/` (Rust/Tauri v2), `src/` (React/TypeScript), `backend/` (Python/FastAPI), çalışma zamanında OS standart uygulama veri dizininde oluşturulan veri katmanı (`ADR-010`) ve `.agent_state/` (ajanlar arası bağlam koruma dosyaları).
- **Gerekçe:** Masaüstü kabuğu, ön yüz ve yerel NLP/veri arka ucunun tek sözleşme (`SCHEMA_AND_CONTRACTS.md`) etrafında eşzamanlı yönetilmesi ve model geçişlerinde dosya keşfinin deterministik olması.

### [2026-11-24] [Faz 0] [ADR-002] Tauri v2 + Yerel Python FastAPI Sidecar Mimarisi
- **Karar:** Masaüstü uygulaması Tauri v2 kabuğu içinde React/TS arayüzü sunar; veri işleme, PDF ayrıştırma, vektör arama ve LLM orkestrasyonu `127.0.0.1` üzerinde çalışan yerel bir Python FastAPI servisi (REST + SSE) üzerinden yürütülür.
- **Gerekçe:** PyMuPDF, pdfplumber, LanceDB ve embedding modelleri Python ekosisteminde olgun ve hızlıdır; Rust/Tauri kabuğu ise düşük bellek ayak izi ve güvenli yerel dosya sistemi erişimi sağlar.

### [2026-11-24] [Faz 0] [ADR-003] Hibrit Yerel Depolama: SQLite (WAL/FTS5) + LanceDB
- **Karar:** İlişkisel veriler (`papers`, `variables`, `relationships`, `scales`, `claims`, `drafts`, `audit_results`) için `PRAGMA journal_mode = WAL;` ve `PRAGMA foreign_keys = ON;` etkinleştirilmiş SQLite + FTS5; anlamsal paragraf/kanıt ve stil aramaları için gömülü LanceDB kullanılır.
- **Gerekçe:** Harici veritabanı sunucusu kurulumu gerektirmez, tamamen yerel (offline-first) çalışır ve tüm araştırma verisi `data/` klasöründen taşınabilir.

### [2026-11-24] [Faz 0] [ADR-004] Katmanlar Arası Tek Tip `snake_case` + UUIDv4 + ISO-8601 UTC
- **Karar:** SQLite sütunları, Pydantic v2 alanları, FastAPI JSON yanıtları ve TypeScript arayüzleri dahil tüm katmanlarda `snake_case` adlandırma, UUIDv4 birincil anahtarlar ve ISO-8601 UTC tarih damgaları kullanılır.
- **Gerekçe:** Farklı LLM modelleri ve alt ajanlar arasındaki geçişlerde alan adı uyumsuzluğunu (`camelCase` ↔ `snake_case`) tamamen ortadan kaldırır.

### [2026-11-24] [Faz 0] [ADR-005] PDF Çıkarım ve Yapılandırılmış LLM Çıktı Stratejisi
- **Karar:** PDF metin çıkarımında sayfa numarası korunarak `PyMuPDF` birincil motor, tablo yoğun sayfalar ve yedek okuma için `pdfplumber` kullanılır. LLM çıkarım katmanı OpenAI-uyumlu yapılandırılmış JSON arayüzünü soyutlar (yerel Ollama / LM Studio öncelikli, kullanıcı isterse harici API anahtarı ile çalışabilir).
- **Gerekçe:** Akademik taslak ve makalelerin gizliliğini yerel LLM desteğiyle korurken, şema doğrulamalı (`PaperExtractionPayload`) deterministik JSON çıktısı garanti edilir.

### [2026-11-24] [Faz 0] [ADR-006] Ön Yüz Kütüphane Seçimleri
- **Karar:** React + TypeScript (strict) + Vite + Tailwind CSS temel alınır. Sekme 1 için `@xyflow/react` + otomatik düzenleme (`dagre`/`elkjs`), Sekme 2 için `@tanstack/react-table`, durum yönetimi için Zustand + TanStack Query kullanılır. Sekme 3 Markdown editörü (CodeMirror 6 vs. TipTap) nihai seçimi Faz 4 başında netleştirilecektir.
- **Gerekçe:** Büyük kavram grafikleri ve çoklu filtreli veri matrisleri için kanıtlanmış, tip-güvenli bileşen ekosistemi.

### [2026-11-24] [Faz 0] [ADR-007] Kanonik Değişken Normalizasyonu ve `paper_variables` Ayrımı
- **Karar:** Kavramlar kanonik `variables` tablosunda (`canonical_name`, `normalized_key`, `aliases_json`) tekilleştirilir; bir makalede hangi rolde (`independent`, `dependent`, `mediator`, `moderator`, `control`, `outcome`) yer aldığı `paper_variables` ara tablosunda tutulur.
- **Gerekçe:** Aynı değişken bir makalede bağımsız, diğer makalede aracı değişken olabilir; ayrıca "Job Satisfaction" ve "Employee Satisfaction" gibi adlandırma farkları grafiği parçalamadan birleştirilebilir olmalıdır.

### [2026-11-24] [Faz 0] [ENV-NOTE] Geliştirme Ortamı Gözlemleri (Faz 1 İçin Not)
- **Gözlem:** Sistemde `Python 3.15.2`, `uv`, `Node v26.13.1`, `npm 11.20.0`, `bun`, `rustc 1.100.0`, `cargo 1.100.0` kurulu olduğu doğrulandı (`pnpm` kurulu değil).
- **Eylem Notu (Faz 1):** Python 3.15 çok yeni olduğu için `lancedb`, `pymupdf` veya `pydantic-core` C/Rust tekerlekleri (wheels) 3.15 için henüz mevcut olmayabilir. Faz 1 başında `[Agent-Backend-NLP]` `uv python pin 3.12` (veya `3.13`) ile sanal ortam oluşturarak derleme hatalarını önlemelidir.

### [2026-11-24] [Faz 1] [ADR-008] İzole Python 3.12 `uv` Ortamı ve Embedding Sağlayıcı Soyutlaması
- **Karar:** `backend/` altında sistem Python 3.15 ortamından tamamen izole şekilde `uv python pin 3.12` (`CPython 3.12.13`) ve `.venv` kuruldu. Vektör gömme katmanı `EmbeddingProvider` protokolüyle soyutlandı (`OpenAICompatibleEmbedder` çalışma zamanı için, `LocalHashEmbedder` çevrimdışı test/yedek kullanım için), ve tüm vektörler LanceDB `paper_chunks` / `style_chunks` tablolarında `float32[384]` olarak standardize edildi.
- **Gerekçe:** Büyük yerel ML paketleri indirmeden hızlı, deterministik test koşumu ve Ollama/LM Studio/OpenAI uyumlu `/embeddings` uç noktalarına esnek bağlanma sağlamak.

### [2026-11-24] [Faz 1] [ADR-009] Fail-Closed Çıkarım Kapısı ve `IngestionJob` / `ApiError` Hata Standardı
- **Karar:** PDF metin çıkarımı (`PDF_CORRUPTED`, `PDF_ENCRYPTED`, `PDF_NO_TEXT_SCANNED`) ve LLM yapılandırılmış çıkarımı (`PaperExtractionPayload` + sayfa numarası sınır denetimi `1 <= page_number <= page_count`) sıkı fail-closed kapıdan geçirilir. Doğrulamadan geçmeyen çıktı asla SQLite veya LanceDB'ye yazılmaz; tüm hatalar `IngestionJob.error_detail`, `papers.ingestion_error` ve `ApiError` zarfı üzerinden şeffaf biçimde raporlanır.
- **Gerekçe:** Akademik araştırmalarda sahte sayfa referansı, uydurulmuş Cronbach's alpha veya kısmi bozuk kayıt birikimini tamamen önlemek.

### [2026-11-24] [Faz 2] [ADR-010] Çoklu Platform Kullanıcı Veri Dizini ve Open-Source Hijyeni
- **Karar:** Kullanıcı verileri (SQLite veritabanı, LanceDB vektörleri, yüklenen PDF'ler, `config.json`) repo dizini içine değil, işletim sisteminin standart uygulama veri dizinine yönlendirilir: macOS `~/Library/Application Support/academic-research-ide`, Windows `%APPDATA%\academic-research-ide`, Linux `$XDG_DATA_HOME/academic-research-ide` (`~/.local/share/academic-research-ide`). Tüm dosya okumaları/yazmaları ve Python sidecar ortamı (`PYTHONUTF8=1`, `PYTHONIOENCODING=utf-8`) UTF-8 zorlar; repo köküne kişisel verileri ve derleme artıklarını dışarıda tutan `.gitignore` eklendi.
- **Gerekçe:** Windows, macOS ve Linux (CachyOS/Hyprland) sistemlerinde taşınabilirlik sağlamak ve GitHub open-source deposunu kişisel veri/sır sızıntısından korumak.

### [2026-11-24] [Faz 2] [ADR-011] Tauri v2 Python FastAPI Sidecar Yaşam Döngüsü ve Dinamik Port Yönetimi
- **Karar:** Tauri v2 Rust çekirdeği uygulama açılışında `127.0.0.1:8765` (meşgul ise dinamik boş port) üzerinde Python FastAPI sidecar sürecini başlatır, `RESEARCH_IDE_DATA_DIR` olarak OS `app_data_dir()` yolunu enjekte eder ve `get_backend_url` Tauri IPC komutuyla arayüze bildirir. Uygulama çıkışında (`RunEvent::ExitRequested`, `RunEvent::Exit` ve `Drop`) arka plan süreci temiz biçimde sonlandırılır.
- **Gerekçe:** Port çakışmalarını önlemek, platformlar arası tutarlı veri yolu sağlamak ve uygulama kapandığında yetim Python/uvicorn süreci bırakmamak.

### [2026-11-24] [Faz 2] [ADR-012] Frontend Durum Mimarisi ve Dayanıklı SSE Takibi
- **Karar:** Sunucu durumu için `@tanstack/react-query`, sekmeler arası paylaşılan istemci seçimleri ve filtreler için genişletilebilir Zustand (`useWorkspaceStore`) kullanılır. `/jobs/{id}/stream` SSE bağlantısı kesilmelere karşı üstel geri çekilmeli yeniden bağlanma + `GET /api/v1/jobs/{id}` yoklama yedeği ile korunur.
- **Gerekçe:** Sekme 2 (Ölçek & Yöntem Matrisi) ile ileride eklenecek Sekme 1 ve Sekme 3 arasında seçili makale/değişken/taslak bağlamını kayıpsız paylaşmak.


### [2026-11-24] [Faz 3] [ADR-013] Sekme 1 Grafik Görselleştirme ve Analitik Motoru
- **Karar:** Sekme 1 görselleştirmesi için `@xyflow/react` ve deterministik yönlendirilmiş yerleşim için `@dagrejs/dagre` seçildi; grafik toplulaştırma, araştırma boşluğu (`gap_score`) ve çelişki kümeleme (`ContradictionCluster`) mantığı `backend/app/services/graph_service.py` servisine taşındı.
- **Gerekçe:** Yönlü akademik ilişki ağlarını büyük grafiklerde dahi akıcı (`React.memo` düğümler + ayrıştırılmış layout memoization) çizebilmek ve literatür boşluğu/çelişki skorlamasını sahte metrik üretmeden yalnızca gerçek veritabanı ilişkileri üzerinden hesaplamak.

### [2026-11-24] [Faz 4] [ADR-014] Sekme 3 Editör ve Hibrit Kanıt/Çelişki Denetim Mimarisi
- **Karar:** Sekme 3 için odaklanılabilir paragraf-indeksli Markdown editörü (`DraftCriticTab`) ve SQLite + LanceDB hibrit çapraz kontrol motoru (`CriticService`, `StyleService`) eklendi. Havuzdaki makalelerde karşılığı bulunmayan iddialar için `related_paper_id = null` ve `page_number = null` tutulur; asla olmayan atıf veya sahte sayfa referansı üretilmez.
- **Gerekçe:** Akademik yazarlıkta kullanıcının kendi stilini (cümle uzunluğu, edilgenlik, hedging/geçiş ifadeleri) korurken yerel makale havuzuyla doğrulanabilir, halüsinasyonsuz kanıt ve çelişki denetimi sağlamak.

### [2026-11-24] [Faz 5] [ADR-015] Çift Dilli (EN/TR) Yerelleştirme ve İngilizce Açık Kaynak Standardı
- **Karar:** Ön yüzde derleme zamanında anahtar eşitliği doğrulanan `src/i18n/` (`en.ts`, `tr.ts`) sözlüğü + `useWorkspaceStore.locale` (`localStorage` + `/api/v1/config` `ui_locale`), arka uçta ise `backend/app/core/i18n.py` (`Accept-Language` başlığı ve açık `locale` parametresi) ile tam `en` / `tr` desteği eklendi. GitHub deposu ana giriş dokümanı (`README.md`) uluslararası açık kaynak standardı olarak İngilizceye çevrildi ve Türkçe eşlikçi olarak `README.tr.md` eklendi.
- **Gerekçe:** Makale metinlerini, alıntıları ve akademik veri yapılarını (`snake_case` JSON sözleşmesi) bozmadan hem uluslararası açık kaynak kullanıcılarına hem Türkçe araştırmacılara tutarlı, halüsinasyonsuz deneyim sunmak.

### [2026-11-24] [Faz 5B] [ADR-016] PyInstaller Standalone Sidecar, Tauri v2 Bundle ve Başlangıç Hazırlık Kapısı
- **Karar:** Python arka ucunu geliştirme `.venv` ortamından bağımsızlaştırmak için `backend/sidecar_main.py`, `backend/sidecar.spec` ve platform hedef üçlüsünü (`rustc -vV`) otomatik algılayan `scripts/build_sidecar.py` oluşturuldu (`PyInstaller --onefile`). `src-tauri/src/lib.rs` geliştirme modunda `.venv` Python veya varsa yerel sidecar'ı, üretim paketinde ise Tauri `externalBin` (`binaries/research-ide-backend`) ikilisini boş yerel portta başlatır; Windows'ta `CREATE_NO_WINDOW` bayrağı, çıkışta ise Unix `SIGTERM`/`SIGKILL` ve Windows `taskkill /PID /T /F` süreç ağacı sonlandırması uygulanır. Ön yüze iki dilli `StartupReadinessGate` eklenerek sidecar `/api/v1/health` hazır olana kadar ilerleme ve hata/tanılama (`get_backend_diagnostics`, `restart_backend`) ekranı sağlanır.
- **Gerekçe:** Son kullanıcının bilgisayarında Python, `uv` veya Rust kurulu olmadan tek tıkla açılan yerel masaüstü uygulaması dağıtabilmek, Windows'ta siyah konsol penceresi ve yetim sidecar süreçlerini önlemek.

### [2026-11-24] [Faz 5B] [ADR-017] `StartupReadinessGate` Efekt İptali Döngüsü Düzeltmesi ve Tauri Üretim Sertleştirmesi
- **Karar:** `src/i18n/index.ts` içindeki `useI18n()` yardımcı fonksiyonları (`t`, `formatNumber`, `formatDate`) `useCallback(..., [locale])` ile memoize edildi; `StartupReadinessGate.tsx` yoklama `useEffect` bağımlılıklarından `t` çıkarıldı, `syncDiagnostics` ile gereksiz state tetiklemeleri engellendi, varsayılan soğuk başlangıç zaman aşımı `45_000` ms'ye yükseltildi ve sidecar `status === "failed"` olduğunda `stderr` günlüklerinin zaman aşımı beklenmeden otomatik açılması sağlandı. Backend `CORSMiddleware` içine `tauri://localhost`, `http(s)://tauri.localhost` ve localhost regex'i eklendi; `BackendState::snapshot()` beklenmedik sidecar çıkışlarını kalıcı `"failed"` durumuna yazar; `sidecar_main.py` içinde deprecated `fitz` yerine `pymupdf` içe aktarılır.
- **Gerekçe:** Üretim `.app` paketinde `getBackendDiagnostics()` çağrısının döndürdüğü yeni nesneyle tetiklenen her render, unmemoize `t` referansını değiştirdiği için `useEffect` temizleme bloğu `/api/v1/health` yanıtı gelmeden önce yoklamayı iptal edip sonsuz döngüye sokuyordu; soğuk başlangıç (`~15s`) ve `tauri://localhost` CORS izniyle birlikte çift tık açılışı kararlı hale getirildi.

### [2026-11-24] [Faz 5B] [ADR-018] Varsayılan Karanlık Mod (Dark-First) & İsteğe Bağlı Aydınlık Mod
- **Karar:** `UiTheme = "dark" | "light"` eklendi; `index.html` açılış anında beyaz flaş oluşmaması için `<html class="dark" data-theme="dark">` + `localStorage` okuyan senkron betik kullanır. `useWorkspaceStore` varsayılan olarak `"dark"` temayla başlar ve `setTheme`/`toggleTheme` aksiyonlarıyla `TopNavBar`, `StartupReadinessGate` ve `SettingsModal` üzerinden anlık olarak Aydınlık/Karanlık geçişi sunar. `src/styles/globals.css` (`html.dark` tasarım tokenları + React Flow karanlık yüzey stilleri) ve `GraphMapTab.tsx` (tema uyumlu arka plan ızgarası ve kenar/boşluk etiketleri) karanlık mod odaklı güncellendi.
- **Gerekçe:** Uzun süreli literatür taraması, kavram grafiği incelemesi ve taslak yazımında göz konforunu artıran karanlık modu standart sunmak, isteyen kullanıcıların da tek tıkla aydınlık moda geçebilmesini sağlamak.

### [2026-11-24] [Faz 6] [ADR-019] Deterministik PyMuPDF Grounding Check ve Split-View PDF Görüntüleyici
- **Karar:** Çıkarılan her `Claim`, `Relationship` ve `Scale` kaydı ingestion sırasında `backend/app/pipeline/grounding.py` ile PyMuPDF sayfa metinlerine karşı deterministik olarak doğrulanır (`grounding_status`: `verified` | `partial` | `unverified`, `grounding_score`, `grounding_note`). Mevcut SQLite veritabanları `SQLiteDatabase.initialize()` içinde idempotent `PRAGMA table_info` sütun göçüyle yükseltilir. Ön yüzde ağır ve Tauri WebView worker kısıtlarına açık harici PDF.js bağımlılığı eklemek yerine backend `GET /api/v1/papers/{id}/page-render` ucu PyMuPDF ile yüksek DPI PNG sayfa görseli ve normalize alıntı vurgulama koordinatları (`PdfHighlightBox`) döner; `PdfReaderPanel` tüm `p. X` tıklamalarında bölünmüş yan panelde o sayfayı açar ve eksik dosya (`PDF_FILE_MISSING`) veya aralık dışı sayfa (`PDF_PAGE_OUT_OF_RANGE`) durumlarını çökmeden iki dilli raporlar.
- **Gerekçe:** LLM halüsinasyonlarını ve yanlış sayfa/alıntı atıflarını uydurma veri üretmeden anında görünür kılmak, ayrıca macOS/Windows/Linux Tauri masaüstü derlemesinde ek tarayıcı worker yapılandırması gerektirmeden kesin piksel/metin vurgulu PDF okuma deneyimi sunmak.

### [2026-11-24] [Faz 7] [ADR-020] Atıf Anahtarı Kalıcılığı, `external_references` Tablosu ve `[@key]` Satır İçi Atıf Sözleşmesi
- **Karar:** Her makaleye ingestion tamamlanırken deterministik `citation_key` (`surnameYYYY`, çakışmada `a`/`b` soneki) atanır ve `papers.citation_key` sütununa kalıcı yazılır; eski veritabanları `_ensure_citation_columns` (DDL öncesi idempotent `ALTER TABLE`) + `backfill_citation_keys()` ile göçtürülür. BibTeX/RIS içe aktarımı PDF'siz kayıtları yeni `external_references` tablosunda saklar ve (1) normalize DOI, (2) normalize başlık sırasıyla havuz makalelerine eşler (`matched_paper_id` + eksik `doi`/`year`/`journal` alanlarını yalnızca NULL ise doldurur). Taslak markdown'ında atıflar `[@key]`, `[@k1; @k2]`, `[@key, p. 45]` biçimiyle işaretlenir; `POST /drafts/{id}/bibliography` bu işaretleri tarayıp makale havuzu + dış referanslardan alfabetik APA 7 kaynakça üretir ve eşleşmeyen anahtarları `unresolved_keys` ile aynen raporlar (uydurma kayıt üretilmez). Ön yüzde `DraftCriticTab` editöründe `@` yazınca `/citations/search` ile otomatik tamamlama açılır (ok tuşları + Enter/Tab seçim, Esc kapatma); BibTeX/RIS dışa aktarım ve `.bib`/`.ris` içe aktarım aynı araç çubuğundan yürütülür.
- **Gerekçe:** Atıf anahtarlarının taslak içinde kalıcı ve kararlı kalması (yeniden hesaplanmaması), Zotero/EndNote ekosistemiyle kayıpsız BibTeX/RIS alışverişi ve kaynakça üretiminde sıfır halüsinasyon garantisi sağlamak.

### [2026-12-08] [Faz 7.5] [ADR-021] Başlangıç Yapılandırma Eşitlemesi, Sağlayıcı/Atıf/Grounding Sertleştirmesi ve UX Güvenlik Korumaları
- **Karar:** `create_app()` içinde `load_persisted_overrides()` ilk istemci inşasından önce çalıştırılır ve `lifespan` içinde `refresh_runtime_providers()` (özel test stub'ları yoksa) aktif LLM/embedder örneklerini yeniler; `build_embedder()` hem başlangıçta hem `PATCH /config` sırasında `local_hash` seçimini dikkate alır. `POST /api/v1/config/test` canlı bağlantı ve model keşfi sunar. `CriticService` içindeki `CITATION_INLINE_RE` Faz 7 `[@key]` ve `[@key, p. N]` tokenlarını tanır; `CitationService` eşleşmemiş `external_references` kayıtlarını `@` önerilerine (`source="external_reference"`) ve BibTeX/RIS dışa aktarımına dahil eder. `grounding.py` Türkçe karakterleri (`ç, ğ, ı, ö, ş, ü, İ`) ve PDF ligatürlerini (`\ufb00`–`\ufb04`) normalize eder; `IngestionManager` toplu yüklemelerde eşzamanlılığı `asyncio.Semaphore(2)` ile sınırlar. Ön yüzde `SettingsModal` sağlayıcı URL ön ayarları + canlı bağlantı testi, `IngestionSidebar` ve `DraftCriticTab` ise iki adımlı satır içi silme onayı sunar.
- **Gerekçe:** Kaydedilmiş ayarların yeniden başlatmada kaybolmamasını, Faz 7 atıf ve dış referans akışlarının denetçi ve dışa aktarım ile tam uyumlu çalışmasını, Türkçe/ligatürlü PDF'lerde doğru grounding skorlamasını ve kazara makale/taslak silinmelerinin önlenmesini sağlamak.

### [2026-12-08] [Faz 8] [ADR-022] Sürüm Görünürlüğü (`0.2.0`), Sürüklenebilir IDE Yerleşimi, Gelişmiş Markdown Editörü & Komut Paleti
- **Karar:** Uygulama sürümü `package.json`, `pyproject.toml`, `config.py`, `tauri.conf.json` ve `Cargo.toml` üzerinde `0.2.0` olarak hizalandı ve Vite `__APP_VERSION__` üzerinden `TopNavBar`, `SettingsModal` ve `StartupReadinessGate` arayüzlerinde görünür hale getirildi. `useWorkspaceStore` kalıcı panel genişliklerini, editör yazı tipini (`sans`/`serif`) ve taslak görünüm modunu (`edit`/`split`/`preview`) `localStorage` altında saklar; `ResizeHandle` sürüklenebilir bölmeleri, `CommandPalette` ise `Cmd/Ctrl + K` evrensel aramasını sağlar. `DraftCriticTab` harici ağır WYSIWYG bağımlılıkları eklemeden aynalı imleç ölçümü (`getTextareaCaretCoords`) ile yüzen `@` atıf menüsü, XSS-güvenli `MarkdownPreview` bileşeni, sıralı "Tümünü Denetle" ve `AuditDrawer` üzerinden tek tıkla "Atıf Ekle" akışı sunar.
- **Gerekçe:** Büyük ekranlarda ve dizüstülerde esnek IDE yerleşimi sağlamak, kullanıcının hangi uygulama sürümünde olduğunu anında görebilmesini garanti etmek ve ek WebView/editör kırılganlıkları yaratmadan zengin akademik yazım deneyimi sunmak.

### [2026-12-08] [Faz 8B] [ADR-023] Tekil Sıcak Akademik Parşömen Teması (Karanlık/Aydınlık Modun Kaldırılması, `v0.2.1`)
- **Karar:** `ADR-018` ile getirilen karanlık/aydınlık tema geçişi kaldırıldı (`UiTheme`, `theme`, `toggleTheme` ve `html.dark` geçersiz kılmaları silindi). Uygulama tekil, göz yormayan **Warm Academic Parchment** (`#F3ECE0` zemin, `#FAF6EE` fildişi paneller, `#2B241B` sepya mürekkep, `#935711` kehribar-bronz vurgu) tasarım sistemiyle `@theme` üzerinden standardize edildi; `TopNavBar` tek satır çakışmasız düzene, `DraftCriticTab` iki katmanlı araç çubuğuna geçirildi ve sürüm `0.2.1` olarak güncellendi.
- **Gerekçe:** Uzun süreli akademik okuma ve yazım oturumlarında soğuk karanlık modun ve sert beyaz parlamanın yarattığı göz yorgunluğunu gidermek, tek bir tutarlı ve modern editoryal arayüz kimliği sunmak ve üst çubuk/editör sıkışıklığını ortadan kaldırmak.

### [2026-12-08] [Faz 9] [ADR-024] Çoklu Çalışma Alanı (Projeler/Koleksiyonlar) & PRISMA 2020 Eleme Kapsamı
- **Karar:** `projects` ve `project_papers` (`screening_status`: `unscreened | included | excluded | maybe`, `screening_note`) tabloları ile `drafts.project_id` sütunu eklendi. Tüm havuz (`project_id=None`) varsayılan ve geriye dönük uyumlu kalırken, aktif bir proje seçildiğinde `/papers`, `/graph`, `/matrix/scales`, `/matrix/methods` ve `/drafts` uçları seçili projeye göre kapsamlanır ve `'excluded'` işaretlenen makaleler Grafik ile Ölçek Matrisi analizlerinden otomatik hariç tutulur. `GET /projects/{id}/prisma` canlı PRISMA 2020 özetini ve gruplanmış dışlama nedenlerini döner.
- **Gerekçe:** Aynı veritabanında birden fazla tez bölümünü, makaleyi veya sistematik derlemeyi birbirine karıştırmadan yönetebilmek ve sistematik derlemeler için şeffaf PRISMA raporlaması sağlamak.

### [2026-12-08] [Faz 9] [ADR-025] İnsan Döngülü (Human-in-the-Loop) Satır İçi Düzenleme ve Manuel Doğrulama
- **Karar:** `PATCH /papers/{id}`, `PATCH /scales/{id}` ve `PATCH /relationships/{id}` uçları eklendi; `PaperDetailDrawer` içinden künye, ölçek psikometrikleri ve ampirik ilişki alanları doğrudan düzenlenebilir hale getirildi. `mark_verified=true` ile kaydedilen ölçek ve ilişkiler `grounding_status='verified'` ve `grounding_score=1.0` olarak işaretlenir; makale güncellemeleri `papers_fts` tam-metin indeksini anlık günceller.
- **Gerekçe:** LLM çıkarım hatalarını PDF'i yeniden işlemeye gerek kalmadan saniyeler içinde düzeltebilmek ve insan doğrulamasını kalıcı kanıt durumuna dönüştürmek.

### [2026-12-08] [Faz 9] [ADR-026] CrossRef & OpenAlex Üzerinden Ücretsiz DOI/Meta Veri Zenginleştirme
- **Karar:** `MetadataService` (`backend/app/services/metadata_service.py`) API anahtarı gerektirmeyen açık CrossRef REST ve OpenAlex REST uçlarını kullanarak `POST /papers/{id}/enrich-metadata` (yalnızca eksik/boş alanları tamamlar; başlık eşleşmesinde `SequenceMatcher >= 0.80` şartı arar) ve `POST /references/lookup-doi` (hızlı DOI'den kaynakça oluşturma) işlemlerini yürütür. Ağ yokluğunda veya eşleşme bulunamadığında `enrich-metadata` 500 fırlatmak yerine `source="none"` döner.
- **Gerekçe:** Yerel PDF'lerde sıkça eksik kalan DOI, dergi adı, yıl, yazar listesi, atıf sayısı ve açık erişim bağlantılarını sıfır maliyetle ve çevrimdışı güvenliğini bozmadan tamamlamak.

### [2026-12-08] [Faz 9] [ADR-027] Faz 11 Yol Haritasına "Nöron Haritası" (Synaptic Neural Literature Map) Eklenmesi
- **Karar:** Kullanıcının önerisi doğrultusunda Faz 11 (`v0.5.0`) kapsamına yapısal Dagre nedensellik grafiğini tamamlayan organik bir **Nöron Haritası (Synaptic Neural Literature Map)** görünümü eklendi. Kavramlar, makaleler ve çekirdek iddialar düğüm (nöron), ortak kavram/atıf ve LanceDB anlamsal yakınlıkları ise ağırlıklı sinaptik bağlantı olarak modellenecek; seçilen düğümden 1. ve 2. derece bağlantılara etkileşimli sinyal yayılımı sağlanacaktır.
- **Gerekçe:** Katı nedensel yönlü grafik (Tab 1) ampirik yol ve çelişki denetimi için idealdir; ancak literatürdeki bütüncül kümelenmeleri, tematik yakınlıkları ve çapraz sıçramaları keşfetmek için nöronal/sinaptik ağ metaforu güçlü bir keşif aracı sunar.

### [2026-12-08] [Faz 10] [ADR-028] Hibrit FTS5 + LanceDB Kanıtlı Literatür Q&A ("Havuzuna Sor")
- **Karar:** `QAService` (`POST /api/v1/qa/ask`) SQLite `claims_fts`, çıkarılmış `relationships` ve LanceDB `paper_chunks` sonuçlarını aktif proje (`screening_status != 'excluded'`) sınırları içinde birleştirip numaralandırılmış `QACitation` listesi çıkarır. `use_llm=true` olduğunda `OpenAICompatibleChatClient` yalnızca bu pasajlara atıf (`[1]`, `[2]`) yaparak yanıt üretir; LLM kapalı veya erişilemez olduğunda çökmeden deterministik çıkarımsal senteze (`extractive` / `extractive_fallback`) düşer.
- **Gerekçe:** Literatür havuzuna doğal dille soru sorarken her cümlenin yerel PDF sayfasına kadar tıklanabilir biçimde doğrulanabilmesini ve çevrimdışı ortamda da yanıt alınabilmesini sağlamak.

### [2026-12-08] [Faz 10] [ADR-029] İki Kademeli Derin Denetçi & `style_chunks` Stil Uyumlu Yeniden Yazım
- **Karar:** `CriticService.audit_paragraph()` için `mode="fast" | "deep"` eklendi; `"deep"` modunda LLM eleştirisinin döndürdüğü `related_paper_id` alanları mutlaka yerel havuz (`papers_by_id`) ile doğrulanır, havuz dışı kimlikler düşürülür. Yeni `POST /drafts/{id}/rewrite` ucu `StyleProfile` ile birlikte LanceDB `style_chunks` koleksiyonundan yazarın kendi geçmiş cümle örneklerini çekerek `[@key]` atıflarını koruyan stil uyumlu öneri üretir; LLM erişilemezse kural tabanlı hedging yumuşatmasına (`rule_fallback`) geçer.
- **Gerekçe:** Mevcut hızlı denetçiyi korurken derin akıl yürütme isteyen araştırmacılara sıfır halüsinasyon güvenlik ağıyla ikinci kademe eleştiri ve doğrudan uygulanabilir yazım desteği sunmak.

### [2026-12-08] [Faz 10] [ADR-030] Araştırma Boşluğu → Hipotez, Aracı & Ölçek Önericisi
- **Karar:** `HypothesisService` (`POST /api/v1/graph/gaps/propose`) seçili araştırma boşluğundaki iki değişken için grafikteki ortak komşuları (`bridging_variables`), SQLite'ta gerçekten kayıtlı en yüksek Cronbach `α` / doğrulanmış ölçekleri ve gözlemlenen istatistiksel yöntemleri toplayıp araştırma soruları + test edilebilir hipotezler (`H1`–`H3`) üretir; ön yüzde **Öneriden Taslak Oluştur** tek tıkla taslak editörüne aktarır.
- **Gerekçe:** Kavram haritasında saptanan boşlukları uydurma ölçek veya literatür üretmeden doğrudan somut araştırma tasarımı ve taslağa dönüştürmek.

### [2026-12-08] [Faz 11] [ADR-031] Nöron Haritası (Synaptic Neural Literature Map) & LanceDB Centroid Köprüleri
- **Karar:** `AnalyticsService.build_neural_map` (`GET /api/v1/graph/neural-map`) SQLite düğümleri (`var:*`, `paper:*`, `claim:*`) ile LanceDB `paper_chunks` gömme vektörlerinden `VectorStore.compute_paper_centroids()` aracılığıyla hesaplanan makaleler arası kosinüs benzerliği köprülerini (`semantic_bridge`) birleştirir. Ön yüzde saf-SVG deterministik halka+yay yerleşimi (`neuralLayout.ts`) ve `NeuralMapCanvas` üzerinde 1. ve 2. derece sinaptik sinyal ateşleme vurgusu uygulanmıştır.
- **Gerekçe:** Ağır ek canvas kütüphaneleri eklemeden hem yapısal hem anlamsal literatür bağlarını tek etkileşimli nöronal ağda göstermek.

### [2026-12-08] [Faz 11] [ADR-032] Sabit-Etkili Forest Plot Mini Meta-Analiz, Ego-Ağ & SVG/Mermaid Dışa Aktarım
- **Karar:** `AnalyticsService.compute_edge_meta_analysis` (`GET /api/v1/graph/meta-analysis`) seçili ilişki kenarı için yalnızca gerçek `effect_size` + `sample_size` kayıtlarını kullanarak ters-varyans birleştirilmiş etki (`pooled_effect`), `%95 CI` ve `Cochran Q` / `I²` hesaplar; farklı etki metrikleri bir aradaysa `mixed_metrics_warning=true` döner. `GraphMapTab` ayrıca düğüm arama, `1-hop | 2-hop` Ego-Ağ, yıl zaman çizelgesi ve harici kütüphanesiz SVG / Mermaid (`.mmd`) dışa aktarım sağlar.
- **Gerekçe:** Makale veya sunumlara doğrudan aktarım sağlarken istatistiksel olarak uyumsuz metriklerin sessizce karıştırılmasını engellemek.

### [2026-12-08] [Faz 11] [ADR-033] Proje Bazlı Genel Bakış (Overview) Araştırma Dashboard'u
- **Karar:** `TopNavBar`, `App` (`Cmd/Ctrl+4`) ve `CommandPalette` üzerine `overview` sekmesi eklendi (`DashboardTab.tsx` → `GET /api/v1/analytics/overview`). Varsayılan açılış sekmesi mevcut çalışma akışını bozmamak için `"matrix"` olarak korunmuştur.
- **Gerekçe:** Aktif araştırma projesinin büyüklüğünü, kanıt dayanak oranını, yıllık yayın dağılımını, yöntem yoğunluğunu ve en öncelikli araştırma boşluklarını tek ekranda özetlemek.

### [2026-12-08] [Faz 12] [ADR-034] Çoklu Atıf Stilleri & Saf-Stdlib OOXML `.docx` / LaTeX Dışa Aktarım
- **Karar:** `citation_utils.py` ve `CitationService` üzerinde `APA 7`, `IEEE`, `Chicago`, `MLA` ve `Vancouver` satır içi + kaynakça biçimlendirmesi eklendi. `ExportService` harici ağır bağımlılık (`python-docx`, `pandoc` vb.) eklemeden Python standart kütüphanesi (`zipfile` + `xml.sax.saxutils`) ile geçerli OOXML `.docx`, derlenebilir `.tex` ve `.tex` + `references.bib` ZIP paketi üretir.
- **Gerekçe:** PyInstaller sidecar paket boyutunu ve kurulum karmaşıklığını artırmadan dergiye/teze doğrudan gönderilebilir yayın çıktısı sağlamak.

### [2026-12-08] [Faz 12] [ADR-035] PDF Tam Metin Arama & Kalıcı Sayfa Notları (`paper_notes`)
- **Karar:** SQLite `paper_notes` tablosu ve `GET /papers/{id}/search` ucu eklendi. Okuyucu panelinde yapılan arama eşleşmeleri sayfaya tıklayınca `openPdfAtPage(..., query)` üzerinden görüntü üzerinde dikdörtgen vurguyla açılır; sayfa notları renk etiketi (`amber`, `sage`, `sky`, `rose`) ve kaynak atıfıyla kopyalama desteği sunar.
- **Gerekçe:** Akademisyenlerin makale içinde anahtar kavram arayıp sayfaya bağlı kalıcı araştırma notları tutabilmesini sağlamak.

### [2026-12-08] [Faz 12] [ADR-036] Örtüşen Pencereli Uzun PDF Çıkarımı & Yerel İzleme Klasörü
- **Karar:** `OpenAICompatibleLLMExtractor` karakter/sayfa eşiğini aşan uzun PDF'leri `split_document_into_windows(..., overlap_pages=1)` ile örtüşen pencerelere ayırır ve `merge_extraction_payloads()` ile değişken, ilişki, ölçek ve iddiaları tekilleştirerek birleştirir. Ayrıca `POST /papers/scan-watch-folder` ucu SHA-256 özetiyle önceden indekslenmiş PDF'leri otomatik atlar.
- **Gerekçe:** Uzun monografi/rapor PDF'lerinde bağlam kesilmesini önlemek ve yerel makale klasöründen tek tıkla artımlı içe aktarım sağlamak.

### [2026-12-08] [Faz 12B] [ADR-037] Tam Ekran Sığdırma & Duyarlı Masaüstü Yerleşim Revizyonu (`v0.6.1`)
- **Karar:** Uygulama kabuğu `h-dvh w-full overflow-hidden`, varsayılan masaüstü penceresi `1280×820` (`minWidth: 960`, `minHeight: 640`), yan paneller `min-w` + `vw` üst sınırlarıyla yeniden dengelendi. `TopNavBar` `h-12` tek satır esnek hizalamaya indirildi; `DraftCriticTab` araçları tek şerit + `Export & Refs` menüsünde toplandı; `GraphMapTab` filtre şeridi açılır-kapanır (`showFilters=false` varsayılan) hale getirildi; `SettingsModal`, `PrismaSummaryModal`, `VariableMergeModal` ve `ProjectManagerModal` `max-h-[88vh]` kaydırılabilir gövdeye kavuştu.
- **Gerekçe:** Küçük dizüstü (`1280×800` / `1366×768`) ve bölünmüş pencerelerde arayüzün ekrandan taşmasını, yatay kaydırma çıkmasını ve modal alt düğmelerinin kesilmesini kalıcı olarak ortadan kaldırmak.

### [2026-12-14] [Faz 13] [ADR-038] Sıfır-Terminal İlk Açılış Sihirbazı, Uygulama İçi Ollama İndirme & 3 Makaleli Demo
- **Karar:** `onboarding_completed=false` durumunda otomatik açılan `OnboardingWizardModal` eklendi; kullanıcı terminal komutu yazmadan Ollama kurulumunu denetleyip model indirebilir (`GET /system/ollama-status`, SSE `POST /system/ollama-pull`), `OpenAI / Gemini / Groq / OpenRouter` hazır ayarlarını seçebilir veya tek tıkla 3 sentetik makaleli demo çalışma alanını (`POST /system/seed-demo`) yükleyebilir.
- **Gerekçe:** Terminal deneyimi olmayan son kullanıcıların kurulumdan ilk analize 2 dakika içinde sıfır engelle ulaşmasını sağlamak.

### [2026-12-14] [Faz 13] [ADR-039] `library_only` Modu, `local_hash` Varsayılanı & `LocalHashEmbedder` Otomatik Yedeği
- **Karar:** Varsayılan `embedding_provider` `"local_hash"` yapıldı ve vektör gömme çağrısı `AppError` üretirse `IngestionManager` otomatik `LocalHashEmbedder` yedeğine düşer. `ai_mode="library_only"` modunda LLM çağrısı atlanarak `build_library_only_payload()` ile PDF metni, kaynakça anahtarı (`citation_key`) ve LanceDB parçaları indekslenip makale `partial` durumunda tamamlanır.
- **Gerekçe:** Yerel veya bulut gömme uç noktası olmayan sistemlerde makale alımının %80 aşamasında çökmesini tamamen önlemek ve AI kurmayan kullanıcılara tam PDF kütüphanesi, not alma ve Word/LaTeX dışa aktarım işlevini anında açmak.

### [2026-12-14] [Faz 14] [ADR-040] Sıfır Ek Sandık ile Doğal OS Dosya Seçiciler & Arka Plan İzleme Klasörü
- **Karar:** `src-tauri/src/lib.rs` içinde harici Rust bağımlılığı eklemeden platforma özgü yerel seçici komutları (`pick_folder`, `pick_pdf_files`, `pick_backup_file`) ve `WatchFolderService` arka plan zamanlayıcısı eklendi; ön yüz `isTauriDesktop()` ile masaüstünde yerel pencere açarken web/test modunda HTML dosya seçiciye düşer.
- **Gerekçe:** Son kullanıcıların elle dosya/klasör yolu yapıştırma zorunluluğunu kaldırmak, ek derleme/sertifika bağımlılığı yaratmamak ve izleme klasörüne bırakılan PDF'leri arka planda otomatik işlemek.

### [2026-12-14] [Faz 14] [ADR-041] WAL-Güvenli Taşınabilir ZIP Yedekleme/Geri Yükleme & PDF Yol Yeniden Bağlama
- **Karar:** `BackupService` canlı SQLite veritabanını `sqlite3.Connection.backup()` ile kilit çatışması olmadan dondurup `pdfs/`, `lancedb/`, `llm_api_key` alanı temizlenmiş `config.json` ve `manifest.json` ile `.zip` paketler; geri yüklemede Zip-Slip + `PRAGMA integrity_check` doğrulamasının ardından farklı kullanıcı/işletim sistemi yollarındaki PDF kayıtlarını yeni `pdfs/` dizinine otomatik yeniden bağlar.
- **Gerekçe:** Araştırmacıların tez ve makale havuzlarını tek dosyayla güvenle yedekleyip başka bir bilgisayara API anahtarı sızdırmadan ve kırık dosya yolu bırakmadan taşıyabilmesi.

### [2026-12-14] [Faz 15] [ADR-042] Opsiyonel `tesseract` OCR, Taranmış PDF Kütüphane Yedeği & Zotero Bağlı PDF Göçü
- **Karar:** `extract_pdf(..., allow_scanned=False)` görsel PDF'lerde sistemde `tesseract` CLI varsa ek Python bağımlılığı gerektirmeden OCR dener; başarısızsa yalnızca `allow_scanned=true` veya `ai_mode="library_only"` iken PDF'i `partial` durumunda kaydeder (varsayılan `PDF_NO_TEXT_SCANNED` korumasını bozmaz). Zotero/Better BibTeX `file` ve RIS `L1`/`L2` yolları da `POST /citations/import` sırasında opsiyonel olarak SHA-256 tekilleştirme ile otomatik kuyruğa alınır.
- **Gerekçe:** Taranmış tez/kitap bölümlerinde kullanıcıyı kilitlememek ve Zotero arşivinden tek adımda hem künye hem yerel PDF aktarımı sağlamak.

### [2026-12-14] [Faz 15] [ADR-043] `React.lazy` Kod Bölme, `sidecar.spec` Ayıklama & 5.5 Sn Geri Al (Undo) Bildirimi
- **Karar:** Sekme, çekmece ve modallar `React.lazy` + `Suspense` ile bölündü, Vite satıcı kütüphaneleri `manualChunks` altında ayrıldı ve `sidecar.spec` kullanılmayan GUI/bilim paketlerini (`scipy`, `PyQt`, vb.) dışladı. Ayrıca `ToastItem.action` üzerinden taslak ve sayfa notu silme işlemlerine 5.5 sn geri alma mekanizması eklendi.
- **Gerekçe:** İlk açılış JS yükünü düşürmek, derlenmiş sidecar boyutunu azaltmak ve yanlışlıkla silinen akademik not/taslakları anında kurtarabilmek.

### [2026-12-14] [Faz 16] [ADR-044] GitHub Actions Çok Platformlu Release Hattı & Sıfır-Sandık Güncelleme Denetleyicisi
- **Karar:** `.github/workflows/release.yml` ile macOS (`arm64` + `x64`), Windows ve Linux için PyInstaller sidecar smoke testi zorunlu kılınarak otomatik Tauri kurulum paketleri üretilir. Uygulama içi güncelleme kontrolü için ek Rust paketi yerine GitHub Releases API (`GET /api/v1/system/update-check`) + strict `http(s)://` izin listeli `open_external_url` Tauri komutu tercih edildi.
- **Gerekçe:** Son kullanıcıların sıfır terminal ile `.dmg`/`.exe`/`.AppImage` kurabilmesini sağlarken harici Rust güncelleme/signing anahtarı olmadan güvenli, çevrimdışı-dostu sürüm bildirimi sunmak.
