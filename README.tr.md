<div align="center">

<a href="https://academic-research-ide-web.vercel.app">
  <img src="docs/assets/hero-banner-tr.svg" alt="Academic Research IDE — Canlı Web Uygulaması ve Çevrimdışı Masaüstü" width="100%" />
</a>

<br />

[![Canlı Web Uygulaması](https://img.shields.io/badge/Web%20Uygulamas%C4%B1-Hemen%20Dene-0f766e?style=for-the-badge&logo=vercel&logoColor=white)](https://academic-research-ide-web.vercel.app)
[![Son Sürüm](https://img.shields.io/github/v/release/ArdaTkn/academic-research-ide?style=for-the-badge&color=935711&label=Masa%C3%BCst%C3%BC)](https://github.com/ArdaTkn/academic-research-ide/releases/latest)
[![Kontroller](https://img.shields.io/github/actions/workflow/status/ArdaTkn/academic-research-ide/ci.yml?branch=main&style=for-the-badge&label=Kontroller)](https://github.com/ArdaTkn/academic-research-ide/actions/workflows/ci.yml)
[![Platformlar](https://img.shields.io/badge/Web%20%7C%20Win%20%7C%20macOS%20%7C%20Linux-%C3%9Ccretsiz%20%26%20A%C3%A7%C4%B1k-2b241b?style=for-the-badge)](#nas%C4%B1l-ba%C5%9Flamak-istersiniz)
[![Dil](https://img.shields.io/badge/Aray%C3%BCz-T%C3%BCrk%C3%A7e%20%7C%20English-6b5d4d?style=for-the-badge)](README.md)

<br />

**[Web Uygulamasını Aç](https://academic-research-ide-web.vercel.app)** &nbsp;·&nbsp; **[Masaüstü Uygulamasını İndir (v1.2.1)](https://github.com/ArdaTkn/academic-research-ide/releases/latest)** &nbsp;·&nbsp; **[English Guide (README.md)](README.md)**

</div>

---

## Neden Academic Research IDE?

Tez, sistematik literatür taraması veya akademik makale yazarken onlarca tarayıcı sekmesi, Zotero, ölçek tabloları için Excel, farklı PDF okuyucular ve uydurma kaynak üreten sohbet botları arasında boğulmak çok yaygındır.

**Academic Research IDE tüm araştırma sürecinizi tek, sakin ve düzenli bir çalışma alanında toplar** — ister **hiçbir şey kurmadan doğrudan tarayıcınızdan** (otomatik araştırma otopilotu ve yayın merkeziyle), ister Windows, macOS ve Linux'ta **%100 çevrimdışı masaüstü uygulaması** olarak kullanın.

> [!IMPORTANT]
> **Sıfır Halüsinasyon Kuralı:** Çıkarılan tüm ilişkiler, psikometrik ölçekler, iddialar ve taslak denetim uyarıları **kendi PDF kütüphanenizdeki gerçek sayfa pasajlarına** bağlanır. Eksik istatistikler asla uydurulmaz; boş bırakılır.

---

## Nasıl Başlamak İstersiniz?

Kurulumla uğraşmadan hemen başlamak ve yayın otomasyonlarını kullanmak için **Web Sürümünü**; tamamen çevrimdışı yerel yapay zeka ve dosyaların yalnızca kendi diskinizde durması için **Masaüstü Sürümünü** seçebilirsiniz.

| | Web Sürümü *(Canlı)* | Masaüstü Sürümü *(v1.2.1)* |
|---|---|---|
| **Kime uygun?** | Her cihazdan anında erişim, otomatik literatür tarama & yayın otomasyonu | Maksimum çevrimdışı gizlilik, büyük yerel PDF arşivleri & internetsiz çalışma |
| **Kurulum süresi** | **10 saniye** — indirme gerektirmez | **1 dakika** — tek tık kurulum dosyası (Win / Mac / Linux) |
| **Ücret** | **%100 Ücretsiz** (kalıcı özel bulut veritabanı + PDF kasası) | **%100 Ücretsiz** (yerel SQLite + LanceDB + oto-güncelleme) |
| **Yapay zeka** | **BYOK Bulut AI** (ücretsiz Gemini/Groq anahtarı, OpenAI, OpenRouter — sunucuda saklanmaz) | **Ücretsiz Yerel AI (Ollama)**, Bulut API Anahtarı veya AI'sız Kütüphane Modu |
| **Öne çıkanlar** | **5 Adımlı Araştırma Otopilotu** + **Yayın Merkezi** (ORCID, OpenAlex, Zenodo, OSF, arXiv `.zip`) | **Çevrimdışı Ollama AI**, Zotero İzleme Klasörü, yerel OCR & `.zip` yedekleme |
| **Hemen başla** | **[Web Uygulamasını Aç →](https://academic-research-ide-web.vercel.app)** | **[Kurulum Dosyasını İndir →](https://github.com/ArdaTkn/academic-research-ide/releases/latest)** |

> [!TIP]
> **Web Uygulamasını 10 saniyede denemek ister misiniz?**  
> **[academic-research-ide-web.vercel.app](https://academic-research-ide-web.vercel.app)** adresini açıp herkese açık demo hesabıyla giriş yapabilirsiniz:
> - **E-posta:** `demo@academic-ide.app`
> - **Şifre:** `ResearchDemo2026!`
>
> *Sıfır-Depolama BYOK:* İsteğe bağlı girdiğiniz AI API anahtarı yalnızca kendi tarayıcınızda tutulur; **sunucuda, veritabanında veya loglarda asla saklanmaz**.

---

## 5 Adımlı Akademik Araştırma & Yayın Otopilotu

**Web Sürümünde** yer alan Otopilot, araştırma konunuzu girdiğiniz andan hakem öncesi kontrole ve gönderime hazır pakete kadar tüm süreci adım adım yönetir:

<div align="center">
  <img src="docs/assets/autopilot-flow-tr.svg" alt="5 Adımlı Akademik Araştırma ve Yayın Otopilotu Akışı" width="100%" />
</div>

1. **Tara & PRISMA Ele** — **OpenAlex, arXiv, Semantic Scholar ve Europe PMC** kaynaklarını eşzamanlı tarar, tekrar eden kayıtları otomatik birleştirir, uygunluk puanı çıkarır ve PRISMA eleme kararı sunar.
2. **Açık Erişim PDF'leri İçeri Al** — Uygun açık erişim PDF'lerini tek tıkla özel ve kalıcı kütüphanenize indirir; metni, tabloları ve anlamsal vektörleri otomatik dizinler.
3. **Sentezle & IMRaD Taslağı Üret** — Literatürdeki ana temaları, çelişkileri ve araştırma boşluklarını çıkarır; gerçek `@atıf`larla desteklenen kanıtlı IMRaD taslak bölümleri hazırlar.
4. **Ön-Hakem Denetimi ("2. Hakem")** — Dergiye göndermeden önce 0–100 arası hazırlık puanı, önem derecesine göre eleştiriler (yöntem, eksik kanıt, kurgu) ve somut düzeltme listesi verir.
5. **Paketle & Yayınla** — **arXiv**, **bioRxiv** veya dergi gönderimi için hazır `.zip` paketleri üretir; **Zenodo** / **OSF** yüklemesi ve **ORCID** profiline doğrudan eser aktarımı yapmanızı sağlar.

---

## Tek Bakışta 6 Çalışma Alanı

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>🧭 Araştırma Otopilotu <sub><sup>WEB</sup></sub></h3>
      Sadece konunuzu yazarak taranmış literatür havuzu, açık erişim PDF kütüphanesi, kanıtlı IMRaD taslağı ve 2. Hakem ön-denetim raporu oluşturun.
    </td>
    <td width="50%" valign="top">
      <h3>📊 Genel Bakış Paneli &amp; PRISMA</h3>
      Proje istatistikleri, kanıt dayanak oranı, yıllara göre yayın grafiği, istatistiksel yöntem dağılımı, araştırma boşlukları ve PRISMA eleme özetini takip edin.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🕸️ Kavram, Çelişki &amp; Nöron Haritası</h3>
      Modernize edilen <strong>Nedensel Harita</strong> ve etkileşimli <strong>Nöronal Literatür Haritası</strong> arasında geçiş yapın (zoom, ego-ağ, arama) ve her bağlantıda <strong>Forest Plot mini meta-analizini</strong> görün. <code>.svg</code> / <code>.mmd</code> indirin.
    </td>
    <td width="50%" valign="top">
      <h3>📐 Ölçek &amp; Yöntem Matrisi (APA 7)</h3>
      Ölçekleri Cronbach &alpha;, örneklem büyüklüğü, yıl veya yönteme göre filtreleyin; tek tıkla yayına hazır <strong>APA 7 tablosu</strong> (Word HTML, Markdown, LaTeX) veya <code>.csv</code> kopyalayın.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>✍️ Taslak Editörü, Denetçi &amp; Çıktı</h3>
      Yazarken <code>@</code> ile kanıtlı atıf ekleyin, tıklanabilir PDF sayfa bağlantılarıyla <strong>Hızlı veya Derin Kanıt Denetimi</strong> çalıştırın ve <strong>APA 7, IEEE, Chicago, MLA veya Vancouver</strong> biçiminde <strong>Word (<code>.docx</code>)</strong> / <strong>LaTeX (<code>.tex</code> / <code>.zip</code>)</strong> indirin.
    </td>
    <td width="50%" valign="top">
      <h3>🚀 Yayın Merkezi <sub><sup>WEB</sup></sub></h3>
      ORCID / OpenAlex / Semantic Scholar kimliğinizi girerek makalelerinizin 8 akademik API'deki durumunu kontrol edin, atıf ve açık erişim takibi yapın, Zenodo, OSF, arXiv ve bioRxiv gönderimlerinizi hazırlayın.
    </td>
  </tr>
</table>

---

## Hızlı Başlangıç Rehberi

### Seçenek A — Web'den Anında Kullanın *(İndirme Yok)*
1. **[academic-research-ide-web.vercel.app](https://academic-research-ide-web.vercel.app)** adresini açın.
2. Ücretsiz hesabınızı oluşturun *(veya yukarıdaki demo hesabıyla giriş yapın)*.
3. **İsteğe bağlı:** Yapay zeka sentezi ve taslak denetimi için **Ayarlar**'dan kendi ücretsiz **Gemini** veya **Groq** API anahtarınızı (ya da **OpenAI** / **OpenRouter**) ekleyin. Anahtar girmeden de PDF okuma, not alma, arama ve yayın takibi hemen çalışır.

---

### Seçenek B — Çevrimdışı Masaüstü Uygulamasını Kurun *(Terminal Yok)*

**[GitHub Releases](https://github.com/ArdaTkn/academic-research-ide/releases/latest)** sayfasından bilgisayarınıza uygun kurulum dosyasını indirin:

| Bilgisayar | İndirilecek Dosya | Kurulum Adımı |
|---|---|---|
| **Windows (64-bit)** | `Academic.Research.IDE_1.2.1_x64-setup.exe` *(veya `.msi`)* | Çift tıklayın ve kurulum sihirbazıyla kurun. |
| **macOS (Apple Silicon M1–M4)** | `Academic.Research.IDE_1.2.1_aarch64.dmg` | `.dmg` dosyasını açıp uygulamayı **Uygulamalar**'a sürükleyin. |
| **Linux (Ubuntu / Fedora / Arch)** | `.AppImage`, `.deb` veya `.rpm` | `.AppImage` için *Çalıştırılabilir* izni verin *(veya `.deb`/`.rpm` kurun)*. |

> **Tek Tıkla Uygulama İçi Otomatik Güncelleme (`v1.2.0+`):** Yeni sürümler uygulama içinde **otomatik indirilir, imzası doğrulanır, kurulur ve uygulama yeniden başlar** — macOS'ta sonraki güncellemelerde bir daha `xattr -cr` çalıştırmanız gerekmez.

<details>
<summary><strong>İlk açılış uyarısı mı çıktı? macOS "hasar görmüş ve açılamıyor" / Windows SmartScreen çözümü</strong></summary>

Ücretsiz topluluk sürümleri ücretli Apple/Microsoft sertifikasıyla imzalanmadığı için işletim sistemi ilk açılışta tek seferlik bir güvenlik uyarısı gösterebilir:
- **macOS (`"hasar görmüş ve açılamıyor"` / `"damaged and can't be opened"`):**  
  Tarayıcıdan indirilen imzasız Apple Silicon uygulamalara otomatik karantina etiketi (`com.apple.quarantine`) eklendiği için çıkar (**dosya bozuk değildir**). Uygulamayı **Uygulamalar (`Applications`)** klasörüne sürükledikten sonra Terminal'de tek seferlik şu komutu çalıştırın:
  ```bash
  xattr -cr "/Applications/Academic Research IDE.app"
  ```
  Ardından **Academic Research IDE**'yi normal şekilde açabilirsiniz.
- **Windows (`"Windows bilgisayarınızı korudu"`):** **Ek bilgi** → **Yine de çalıştır** bağlantısına tıklayın.

</details>

<details>
<summary><strong>Masaüstü İlk Açılış Kurulum Sihirbazı (3 Mod)</strong></summary>

Uygulamayı ilk kez açtığınızda ihtiyacınıza uygun modu seçebilirsiniz (istediğiniz zaman **Ayarlar**'dan değiştirilebilir):

| Mod | Kime Uygun? | İnternet / Ücret Gerekir mi? |
|---|---|---|
| **1. Ücretsiz Yerel AI (Ollama)** | PDF'lerden değişken, ölçek ve bulguları bilgisayarınızda %100 gizli çıkarmak için. | **Ücretsiz & Çevrimdışı.** Ollama'yı otomatik tanır, modeli uygulama içinden indirir. |
| **2. Bulut AI (API Anahtarı)** | Daha hafif bilgisayarlarda OpenAI, Gemini, Groq veya OpenRouter ile hızlı analiz için. | **Yalnızca API anahtarı.** Tek tıkla hazır şablonlar. |
| **3. Hızlı Kütüphane Modu (AI Yok)** | Yapay zeka kurmadan PDF okuma, not alma, Zotero aktarımı, `@atıf` ve Word/LaTeX çıktısı için. | **Sıfır kurulum, %100 çevrimdışı.** İstediğiniz zaman AI'a geçebilirsiniz. |

*İpucu:* Kurulum Sihirbazındaki **"3 Makaleli Demo Alanını Yükle"** düğmesiyle çelişkiler, araştırma boşluğu, ölçekler ve örnek taslak içeren hazır bir projeyi 1 saniyede açabilirsiniz.

</details>

> **Intel Mac mi kullanıyorsunuz?** Üst akış Python paketleri (`lancedb`, `pymupdf`) macOS `x86_64` için hazır tekerlek (wheel) yayınlamayı bıraktığından hazır Intel `.dmg` üretilmez. **[Web Sürümünü](https://academic-research-ide-web.vercel.app)** anında kullanabilir veya aşağıdaki geliştirici adımlarıyla kaynak koddan derleyebilirsiniz.

---

## Gizlilik, Veri Güvenliği & Günlük Konfor

- **Araştırmanız Size Ait Kalır:** **Masaüstü Sürümünde** her şey kendi diskinizdedir (`SQLite` + `LanceDB` + `pdfs/`). **Web Sürümünde** her kullanıcı hesabı PostgreSQL RLS ve özel şifreli PDF deposuyla izole edilir; **AI API anahtarlarınız sunucuda asla tutulmaz**.
- **Zotero Geçişi & İzleme Klasörü *(Masaüstü)*:** `.bib` / `.ris` kütüphanelerini bağlı yerel PDF'leriyle birlikte tek adımda aktarın; seçtiğiniz klasöre attığınız PDF'leri arka planda otomatik işlesin.
- **Taranmış PDF Desteği *(Masaüstü)*:** Bilgisayarda `tesseract` varsa otomatik OCR dener; yoksa tek tık **"Taranmış PDF'i Kütüphaneye Kaydet"** ile okuma ve not alma için saklar.
- **Tek Tık `.zip` Yedekleme & Geri Yükleme *(Masaüstü)*:** Tüm kütüphanenizi, PDF'lerinizi, notlarınızı ve dizininizi API anahtarı sızdırmadan yeni bilgisayara taşıyın.
- **Canlı Çift Dil (`TR ↔ EN`):** Arayüzü ve denetim mesajlarını programı kapatmadan Türkçe ve İngilizce arasında anında değiştirin.
- **Konforlu Günlük Akış:** Makaleleri sürükleyip proje etiketine bırakın, Komut Paleti'ni (`Ctrl/Cmd + K`) kullanın, `?` ile kısayolları açın ve silinen öğeleri 5.5 saniye içinde **Geri Al** ile kurtarın.

---

## Sık Sorulan Sorular (SSS)

- **Academic Research IDE gerçekten ücretsiz mi?**  
  Evet — hem **Web** hem **Masaüstü** sürümü tamamen ücretsizdir. Yapay zeka özellikleri için Masaüstünde ücretsiz yerel Ollama modellerini, Web veya Masaüstünde ise ücretsiz Gemini/Groq API anahtarlarını kullanabilirsiniz.
- **Yayınlanmamış makale veya tezlerim gizli mi?**  
  Evet. Masaüstünde siz Bulut AI anahtarı veya DOI araması seçmedikçe hiçbir veri dışarı çıkmaz. Web'de her kullanıcının verileri ve PDF'leri hesaba özel izole edilir; AI API anahtarları yalnızca tarayıcınızda kalır.
- **Web mi yoksa Masaüstü sürümünü mü seçmeliyim?**  
  Kurulumsuzluk, her cihazdan erişim, **5 Adımlı Araştırma Otopilotu** ve **Yayın Merkezi** (ORCID / Zenodo / arXiv) için **Web**'i; %100 çevrimdışı yerel yapay zeka ve yerel disk depolaması için **Masaüstü**'nü seçebilirsiniz.
- **Dili İngilizce ↔ Türkçe değiştirebilir miyim?**  
  Evet — üst bardaki **TR / EN** seçicisiyle istediğiniz an değiştirebilirsiniz.
- **Bir sorun yaşarsam nasıl destek alırım?**  
  Masaüstünde başlangıç ekranındaki **Tanı Raporunu Kopyala** düğmesine basabilir veya her iki sürüm için [Hata Bildirimi şablonumuzla](.github/ISSUE_TEMPLATE/bug_report.md) bildirim açabilirsiniz.

---

<details>
<summary><strong>Geliştiriciler İçin — Mimari, Yerel Kurulum ve Testler</strong></summary>

Depo, **Masaüstü** ve **Web** sürümlerinin birbirini asla etkilememesi için temiz şekilde ayrılmıştır:
- **Masaüstü Sürümü:** `src/`, `src-tauri/`, `backend/` (Tauri v2 + React + FastAPI + SQLite + LanceDB)
- **Web Sürümü:** `web/frontend/`, `web/backend/` (Vercel Services + React/Vite + FastAPI + Supabase PostgreSQL/`pgvector` + private Vercel Blob PDF deposu)

### Masaüstü Yerel Doğrulama
```bash
# Arka uç testleri (çevrimdışı)
cd backend
uv run --frozen pytest

# Ön yüz test ve derleme kontrolleri
cd ..
npm ci
npm run typecheck && npm run test && npm run build

# Sidecar + masaüstü paketleme
npm run build:sidecar
npm run smoke:sidecar
cd src-tauri && cargo check
```

### Web Sürümü Yerel Doğrulama
```bash
# Web arka uç testleri
cd web/backend
uv run pytest -v

# Web ön yüz kontrolleri
cd ../frontend
npm install
npm run typecheck && npm test && npm run build
```

Ek belgeler: [docs/RELEASE_AND_SIGNING.md](docs/RELEASE_AND_SIGNING.md) · [web/AUTOPILOT_ROADMAP.md](web/AUTOPILOT_ROADMAP.md)

</details>

<div align="center">
  <sub>Araştırmacılar, tez yazarları ve meraklı zihinler için özenle geliştirildi. <a href="LICENSE">MIT</a> lisansı altında açık kaynaklıdır.</sub>
</div>
