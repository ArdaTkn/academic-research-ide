<div align="center">

# Academic Research IDE

**Özel, çevrimdışı çalışabilen akademik masaüstü araştırma masanız — ham PDF'lerden kanıtlı Word & LaTeX taslaklarına.**

[![Latest Release](https://img.shields.io/github/v/release/ArdaTkn/academic-research-ide?style=for-the-badge&color=935711&label=S%C3%BCr%C3%BCm)](https://github.com/ArdaTkn/academic-research-ide/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/ArdaTkn/academic-research-ide/ci.yml?branch=main&style=for-the-badge&label=Kontroller)](https://github.com/ArdaTkn/academic-research-ide/actions/workflows/ci.yml)
[![Platforms](https://img.shields.io/badge/Windows%20%7C%20macOS%20%7C%20Linux-Masa%C3%BCst%C3%BC-2b241b?style=for-the-badge)](#1-ad%C4%B1m--i%CC%87ndirme-ve-kurulum-terminal-gerekmez)
[![Languages](https://img.shields.io/badge/Aray%C3%BCz-T%C3%BCrk%C3%A7e%20%7C%20English-6b5d4d?style=for-the-badge)](README.md)

**[Son Sürümü İndir (v1.2.0)](https://github.com/ArdaTkn/academic-research-ide/releases/latest)** &nbsp;·&nbsp; **[English Guide (README.md)](README.md)**

</div>

---

## Academic Research IDE Nedir?

Tez veya akademik makale yazarken onlarca sekme, PDF okuyucular, Zotero, ölçek tabloları için Excel ve uydurma kaynak üreten sohbet botları arasında boğulmak çok yaygındır.

**Academic Research IDE tüm literatür tarama ve yazım sürecini tek, sakin ve yerel bir masaüstü uygulamasında toplar.** PDF'leriniz, notlarınız, projeleriniz ve taslaklarınız yalnızca kendi bilgisayarınızda saklanır — siz kendi API anahtarınızı bağlamadıkça hiçbir veriniz dışarı gönderilmez.

> **Sıfır Halüsinasyon Kuralı:** Çıkarılan tüm ilişkiler, ölçekler, iddialar ve taslak denetim uyarıları **kendi PDF kütüphanenizdeki gerçek sayfa pasajlarına** bağlanır. Eksik istatistikler asla uydurulmaz.

```mermaid
flowchart LR
    A["1. PDF veya Zotero Kütüphanesi Ekle"] --> B["2. Kavram, Boşluk & Ölçek Haritası Çıkar"]
    B --> C["3. Taslak Yaz & PDF'lere Göre Denetle"]
    C --> D["4. Word (.docx) veya LaTeX Dışa Aktar"]
```

---

## 1. Adım — İndirme ve Kurulum (Terminal Gerekmez)

**[GitHub Releases](https://github.com/ArdaTkn/academic-research-ide/releases/latest)** sayfasını açın ve bilgisayarınıza uygun kurulum dosyasını indirin:

| Bilgisayar | İndirilecek Dosya | Nasıl Kurulur? |
|---|---|---|
| **Windows (64-bit)** | `Academic.Research.IDE_1.2.0_x64-setup.exe` *(veya `.msi`)* | Çift tıklayın ve kurulum sihirbazıyla kurun. |
| **macOS (Apple Silicon M1–M4)** | `Academic.Research.IDE_1.2.0_aarch64.dmg` | `.dmg` dosyasını açıp uygulamayı **Uygulamalar**'a sürükleyin. |
| **Linux (Ubuntu / Fedora / Arch)** | `.AppImage`, `.deb` veya `.rpm` | `.AppImage` için *Çalıştırılabilir* izni verin *(veya `.deb`/`.rpm` kurun)*. |

> **Tek Tıkla Uygulama İçi Otomatik Güncelleme (`v1.2.0+`):** `v1.2.0` sürümünü bir kez kurduktan sonra sonraki tüm güncellemeler **uygulama içinde otomatik indirilir, imzası doğrulanır, kurulur ve uygulama yeniden başlar** — macOS'ta sonraki oto-güncellemelerde bir daha `xattr -cr` çalıştırmanız gerekmez.

> **Intel Mac mi kullanıyorsunuz?** Üst akış Python paketleri (`lancedb`, `pymupdf`) macOS `x86_64` için hazır tekerlek (wheel) yayınlamayı bıraktığından hazır Intel `.dmg` üretilmez; en alttaki geliştirici adımlarıyla kaynak koddan çalıştırabilirsiniz.

<details>
<summary><strong>İlk açılış uyarısı mı çıktı? macOS "hasar görmüş ve açılamıyor" / Windows SmartScreen çözümü</strong></summary>

Ücretsiz topluluk sürümleri henüz ücretli Apple/Microsoft sertifikasıyla imzalanmadığı için işletim sistemi indirilen uygulamada ilk çalıştırmada bir kez güvenlik uyarısı gösterebilir:
- **macOS (`"damaged and can't be opened"` / `"hasar görmüş ve açılamıyor"` uyarısı):**  
  macOS Sonoma / Sequoia sürümlerinde tarayıcıdan indirilen imzasız Apple Silicon uygulamalara otomatik karantina etiketi (`com.apple.quarantine`) eklendiği için bu uyarı çıkar (**dosya bozuk değildir**). Uygulamayı **Uygulamalar (`Applications`)** klasörüne sürükledikten sonra Terminal'de tek seferlik şu komutu çalıştırın:
  ```bash
  xattr -cr "/Applications/Academic Research IDE.app"
  ```
  Ardından **Academic Research IDE**'yi normal şekilde açabilirsiniz.
- **Windows (`"Windows bilgisayarınızı korudu"`):** **Ek bilgi** -> **Yine de çalıştır** bağlantısına tıklayın.

</details>

---

## 2. Adım — İlk Açılışta Modunuzu Seçin

Uygulama ilk açıldığında sizi terminal kullanmadan çalışan **3 seçenekli Kurulum Sihirbazı** karşılar (istediğiniz zaman **Ayarlar**'dan değiştirebilirsiniz):

| Mod | Kime Uygun? | İnternet / Ücret Gerekir mi? |
|---|---|---|
| **1. Ücretsiz Yerel AI (Ollama)** | PDF'lerden değişken, ölçek ve bulguları bilgisayarınızda tamamen gizli çıkarmak için. | **Ücretsiz & Çevrimdışı.** Ollama'yı otomatik tanır ve modeli (ör. `qwen2.5:7b-instruct`) uygulama içinden tek tıkla indirir. |
| **2. Bulut AI (API Anahtarı)** | Daha hafif bilgisayarlarda kendi API anahtarınızla hızlı analiz için. | **Yalnızca API anahtarı.** **OpenAI**, **Gemini**, **Groq** ve **OpenRouter** hazır şablonlarıyla tek tıkla ayarlanır. |
| **3. Hızlı Kütüphane Modu (AI Yok)** | Yapay zeka kurmadan PDF okuma, not alma, arama, Zotero aktarımı, `@atıf` ve Word/LaTeX çıktısı için. | **Sıfır kurulum, %100 çevrimdışı.** İsterseniz sonradan tek tıkla AI analizine geçebilirsiniz. |

> **Kendi makalelerinizi yüklemeden önce denemek ister misiniz?** Kurulum Sihirbazındaki **"3 Makaleli Demo Alanını Yükle"** düğmesine basın; 3 makaleli, çelişki, araştırma boşluğu, ölçekler ve örnek taslak içeren hazır bir proje 1 saniyede açılsın.

---

## 3. Adım — 4 Ana Çalışma Alanını Keşfedin

- **Genel Bakış Paneli (`Ctrl/Cmd + 4`):** Proje istatistikleri, kanıt dayanak oranı, yıllara göre yayın grafiği, kullanılan yöntemler, öncelikli araştırma boşlukları ve yeni kullanıcılar için 3 adımlı başlangıç rehberi.
- **Kavram, Çelişki & Nöron Haritası (`Ctrl/Cmd + 1`):** Modernize edilen **Nedensel Harita** ile etkileşimli **Nöronal Literatür Haritası** arasında geçiş yapın (tekerlek zoom, hover önizleme, 1/2 adımlı ego-ağ, satır içi arama ve çakışmasız yüzer kontroller); seçili ilişkide duyarlı **Forest Plot meta-analizini** görün, boşluklar için hipotez taslağı üretin veya `.svg` / `.mmd` indirin.
- **Ölçek & Yöntem Matrisi (`Ctrl/Cmd + 2`):** Ölçekleri Cronbach $\alpha$, örneklem büyüklüğü, yıl veya istatistiksel yönteme göre filtreleyin; tek tıkla **APA 7 tablosu** (Word/HTML, Markdown, LaTeX) veya `.csv` kopyalayın.
- **Taslak Editörü, Denetçi & Yayın Çıktısı (`Ctrl/Cmd + 3`):** Yazarken `@` tuşuyla kanıtlı atıf ekleyin, paragrafınızı **Hızlı veya Derin Kanıt Denetçisi** ile kontrol edin, stilinize uygun yeniden yazım alın ve **APA 7, IEEE, Chicago, MLA veya Vancouver** formatında **`.docx` (Word)**, **`.tex`** ya da **LaTeX `.zip`** indirin.

### Günlük Konfor & Veri Güvenliği
- **Uygulama İçi Oto-Güncelleme (`v1.2.0+`):** Üst çubuktan veya 3 sekmeli **Ayarlar** penceresinden imzalı güncellemeleri tek tıkla indirip kurun.
- **Zotero Geçişi:** `.bib` / `.ris` dosyalarını bağlı yerel PDF'leriyle birlikte tek adımda aktarın.
- **Taranmış PDF Desteği:** Bilgisayarda `tesseract` varsa otomatik OCR dener; yoksa tek tık **"Taranmış PDF'i Kütüphaneye Kaydet"** ile okuma ve not alma için saklar.
- **Otomatik İzleme Klasörü:** Belirlediğiniz klasöre attığınız PDF'leri uygulama açıkken arka planda otomatik işler.
- **Tek Tık `.zip` Yedekleme & Geri Yükleme:** Veritabanınızı, PDF'lerinizi ve dizininizi API anahtarı sızdırmadan tek dosyada yedekleyin ve başka bilgisayara taşıyın.
- **Sürükle-Bırak Proje Atama & 5.5 Sn Geri Al:** Makaleleri sürükleyip proje etiketine bırakın; silinen not ve taslakları 5.5 saniye içinde **Geri Al** ile kurtarın (`?` ile tüm kısayolları açabilirsiniz).

---

## Sık Sorulan Sorular (SSS)

- **Yayınlanmamış makale veya tezlerim bir sunucuya gönderiliyor mu?**  
  Hayır. Tüm verileriniz kendi diskinizdeki SQLite + LanceDB veritabanında saklanır. Dış bağlantı yalnızca siz Bulut AI anahtarı girerseniz, DOI aratırsanız veya **Güncellemeleri Denetle** düğmesine basarsanız kurulur.
- **Dili İngilizce ↔ Türkçe değiştirebilir miyim?**  
  Evet — sağ üstteki **EN / TR** seçicisinden programı kapatmadan anında değiştirebilirsiniz.
- **Çalışmalarımı yeni bilgisayara nasıl taşırım?**  
  Eski bilgisayarda **Ayarlar -> Yedeği İndir (.zip)**, yeni bilgisayarda **Yedekten Geri Yükle...** seçeneğini kullanın; tüm PDF yolları otomatik güncellenir.
- **Açılışta bir sorun olursa ne yapmalıyım?**  
  Hata ekranındaki **Tanı Raporunu Kopyala** düğmesine basıp raporu [Hata Bildirimi şablonumuzla](.github/ISSUE_TEMPLATE/bug_report.md) paylaşabilirsiniz.

---

<details>
<summary>Geliştiriciler İçin — Kaynak Koddan Derleme & Testler</summary>

### Gereksinimler
- Python **3.12+** (`venv` / `uv`)
- Node.js **20+** & `npm`
- Rust araç zinciri ve [Tauri v2 sistem paketleri](https://v2.tauri.app/start/prerequisites/)

### Yerel Doğrulama Komutları
```bash
# Arka uç testleri (56 test, %100 çevrimdışı)
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -e . && pip install pytest pytest-asyncio pyinstaller
pytest -q

# Ön yüz test ve derleme kontrolleri
cd ..
npm ci
npm run typecheck && npm run test && npm run build

# Sidecar + masaüstü derleme
npm run build:sidecar
npm run smoke:sidecar
cd src-tauri && cargo check
```

Otomatik sürüm derleme ve kod imzalama ayrıntıları için [docs/RELEASE_AND_SIGNING.md](docs/RELEASE_AND_SIGNING.md) dosyasına bakın.

</details>
