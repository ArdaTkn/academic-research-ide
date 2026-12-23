# Academic Research IDE — Ücretsiz Web Sürümü Dağıtım Rehberi / Free Web Deployment Guide

Bu klasör (`web/`), masaüstü Tauri uygulamasından **tamamen izole** çalışan çok kullanıcılı ve **BYOK (Bring Your Own Key)** mimarili Web sürümünü içerir.
Kök dizindeki masaüstü dosyalarına (`src/`, `src-tauri/`, `backend/`) dokunulmaz.

This folder (`web/`) contains the **fully isolated**, multi-user **BYOK** web edition. Desktop files remain untouched.

---

## Tek Konteyner Dağıtım / Single-Container Deploy (Railway + Supabase Auth)

Kök dizindeki [Dockerfile](./Dockerfile), hem React/Vite arayüzünü (`web/frontend`) hem FastAPI sunucusunu (`web/backend`) tek imajda paketler ve çalışma zamanında yalnızca genel (public) Supabase bilgilerini `window.__WEB_RUNTIME_CONFIG__` üzerinden enjekte eder:

- **Railway Root Directory:** `/web`
- **Dockerfile Path:** `Dockerfile`
- **Healthcheck Path:** `/api/v1/health`
- **Persistent Volume (isteğe bağlı, SQLite + PDF için):** `/app/data`
- **Zorunlu env değişkenleri:** `WEB_APP_ENV=production`, `WEB_AUTH_MODE=supabase`, `WEB_SUPABASE_URL`, `WEB_SUPABASE_ANON_KEY`, `WEB_CORS_ORIGINS` (ve Postgres için opsiyonel `WEB_DATABASE_URL` + `WEB_SUPABASE_SERVICE_ROLE_KEY`).

---

## Ücretsiz Altyapı Mimarisi / 100% Free-Tier Stack

| Katman / Layer | Sağlayıcı / Provider | Ücretsiz Plan / Free Tier | Görevi / Role |
|---|---|---|---|
| **Veritabanı, Auth & PDF Depolama** | **Supabase** (Free) | 500 MB Postgres (`pgvector`) + 1 GB Storage + 50k MAU Auth | Kullanıcı hesapları, izole tablolar (RLS), vektör arama ve PDF dosyaları |
| **Backend API** | **Render Free** veya **Hugging Face Spaces (Docker)** | 512 MB RAM (Render) / 16 GB RAM & uyumasız seçenek (HF Spaces) | FastAPI (`web/backend`), PDF işleme ve geçici BYOK LLM yönlendirmesi |
| **Frontend SPA** | **Vercel** veya **Cloudflare Pages** (Free) | Sınırsız statik + küresel CDN | React + Vite (`web/frontend`), BYOK anahtarını yalnızca tarayıcı `localStorage` içinde saklar |

> **Zero-Storage BYOK Güvenliği:** Kullanıcının girdiği Gemini / OpenAI / Groq / OpenRouter API anahtarı veritabanına yazılmaz; yalnızca tarayıcıda tutulur ve her istekte `X-LLM-Api-Key` başlığıyla geçici olarak iletilir.

---

## Adım 1: Supabase Kurulumu / Step 1: Supabase Setup

1. [Supabase](https://supabase.com/) üzerinde ücretsiz yeni bir proje oluşturun.
2. **SQL Editor** ekranını açın ve [schema_postgres.sql](./backend/app/db/schema_postgres.sql) dosyasının tamamını yapıştırıp çalıştırın (**Run**).
   - Bu şema `vector` (pgvector) eklentisini açar, 18 tabloyu `user_id` bazlı `UNIQUE(user_id, ...)` kısıtlarıyla kurar ve tüm tablolarda Row Level Security (RLS) politikalarını etkinleştirir.
3. **Storage -> Buckets** bölümünden `papers` adında **Private (Public kapalı)** bir bucket oluşturun.
4. **Authentication -> Providers** altından **Email** ve isteğe bağlı **Google OAuth** girişini etkinleştirin. **Authentication -> URL Configuration** kısmına Vercel/Cloudflare site adresinizi (`Site URL` ve `Redirect URLs`) ekleyin.
5. **Project Settings** altından şu bilgileri alın:
   - **Database -> Connection string (Transaction Pooler, port `6543`)** -> `WEB_DATABASE_URL`
   - **API -> Project URL** -> `WEB_SUPABASE_URL` ve `VITE_SUPABASE_URL`
   - **API -> `anon` `public` key** -> `VITE_SUPABASE_ANON_KEY`
   - **API -> `service_role` secret** (yalnızca backend!) -> `WEB_SUPABASE_SERVICE_ROLE_KEY`
   - **API -> JWT Settings -> JWT Secret** (veya JWKS otomatik doğrulama) -> `WEB_SUPABASE_JWT_SECRET`

---

## Adım 2: Backend Dağıtımı / Step 2: Deploy Backend (Render Free veya HF Spaces)

### Seçenek A — Render Free (`render.yaml` ile)
1. GitHub deponuzu Render'a bağlayın ve **New -> Web Service** veya **Blueprint** ile [render.yaml](./backend/render.yaml) dosyasını seçin (veya Root Directory: `web/backend`, Runtime: **Docker**, Plan: **Free**).
2. Ortam değişkenlerini (`Environment Variables`) girin:
   ```env
   WEB_APP_ENV=production
   WEB_AUTH_MODE=supabase
   WEB_DATABASE_URL=postgresql://postgres.<ref>:<pass>@aws-0-<region>.pooler.supabase.com:6543/postgres
   WEB_SUPABASE_URL=https://<ref>.supabase.co
   WEB_SUPABASE_JWT_SECRET=<jwt-secret>
   WEB_SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
   WEB_SUPABASE_STORAGE_BUCKET=papers
   WEB_CORS_ORIGINS=https://<proje-adiniz>.vercel.app
   WEB_MAX_PDF_UPLOAD_MB=20
   WEB_MAX_PAPERS_PER_USER=100
   WEB_MAX_USER_STORAGE_MB=150
   ```
3. Sağlık kontrolü `/api/v1/health` adresinde `200 OK` döndüğünde hazırsınız. (Not: Render Free 15 dakika boşta kalınca uyur; ilk açılışta Frontend bekleme ekranı kullanıcıya ~30sn uyanma mesajı gösterir.)

### Seçenek B — Hugging Face Spaces (Docker, daha fazla RAM)
1. HF Spaces üzerinde **Docker (Blank)** Space açın ve `web/backend/` içeriğini yükleyin (port: `7860` ise env olarak `PORT=7860` ekleyin; `Dockerfile` `${PORT:-8000}` değerini otomatik kullanır).
2. Aynı `WEB_*` değişkenlerini Space Settings -> **Variables and secrets** altına ekleyin.

---

## Adım 3: Frontend Dağıtımı / Step 3: Deploy Frontend (Vercel veya Cloudflare Pages)

1. [Vercel](https://vercel.com/) veya Cloudflare Pages üzerinde projeyi içe aktarın:
   - **Root Directory:** `web/frontend`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
   - ([vercel.json](./frontend/vercel.json) SPA yönlendirme kurallarını otomatik uygular.)
2. Ortam değişkenlerini tanımlayın:
   ```env
   VITE_API_BASE_URL=https://<backend-adresiniz>.onrender.com/api/v1
   VITE_AUTH_MODE=supabase
   VITE_SUPABASE_URL=https://<ref>.supabase.co
   VITE_SUPABASE_ANON_KEY=<anon-public-key>
   ```
3. Deploy tamamlandıktan sonra Vercel/Cloudflare URL'ini kopyalayıp Backend'deki `WEB_CORS_ORIGINS` ve Supabase'deki **Redirect URLs** ayarlarına ekleyin.

---

## Yerel Geliştirme / Local Development (Masaüstünü Etkilemeden)

### Web Backend (`http://127.0.0.1:8780`)
```bash
cd web/backend
uv sync --python 3.12
uv run uvicorn app.main:app --reload --port 8780
```
*(Varsayılan `WEB_AUTH_MODE=dev` ve boş `WEB_DATABASE_URL` ile yerel SQLite `data/web_dev.db` kullanılır; Supabase hesabı olmadan hemen çalışır.)*

### Web Frontend (`http://127.0.0.1:5173`)
```bash
cd web/frontend
npm install
npm run dev
```

### Masaüstü Uygulaması (Değişmedi / Unchanged)
Kök dizindeki `npm run tauri:dev`, `npm test` ve `cd backend && uv run pytest` komutları eskisi gibi bağımsız çalışmaya devam eder.
