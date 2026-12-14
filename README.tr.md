[English](README.md) | [Türkçe](README.tr.md)

# Academic Research IDE (`v1.0.0`)

Akademisyenler ve araştırmacılar için geliştirilen, gizlilik odaklı ve çevrimdışı çalışabilen masaüstü araştırma ortamı: PDF makaleleri okuyup not alın, değişkenler ve literatür çelişkileri arasında harita kurun, ölçek/yöntem matrisi çıkarın, taslağınızı gerçek sayfa kanıtlarıyla denetleyin ve yayına hazır Word (`.docx`) / LaTeX çıktısı alın.

> **Terminal gerektirmez.** Kurulum dosyasını açın; Yerel Ollama, Bulut API veya **AI'sız Kütüphane Modu** seçeneklerinden birini tıklayıp dakikalar içinde çalışmaya başlayın.

---

## İndirme (`v1.0.0`)

Hazır kurulum paketleri **[GitHub Releases](https://github.com/ArdaTkn/academic-research-ide/releases/latest)** sayfasında yayınlanır:

| Platform | Paket | Not |
|---|---|---|
| **Windows (64-bit)** | `.exe` (NSIS Kurulumu) / `.msi` | Çift tıklayıp kurun (imzasız derlemede SmartScreen çıkarsa *Ek bilgi -> Yine de çalıştır*) |
| **macOS (Apple Silicon M1–M4)** | `aarch64.dmg` | Uygulamalar'a sürükleyin (imzasızsa ilk açılışta sağ tık -> **Aç**) |
| **macOS (Intel)** | `x64.dmg` | Uygulamalar'a sürükleyin (imzasızsa ilk açılışta sağ tık -> **Aç**) |
| **Linux (64-bit)** | `.AppImage` / `.deb` | `chmod +x *.AppImage` veya `.deb` paketiyle kurun |

---

## 3 Adımda Hızlı Başlangıç

1. **Kurulum Sihirbazından Modunuzu Seçin:**
   - **Ücretsiz Yerel Yapay Zeka (Ollama):** Bilgisayardaki Ollama'yı otomatik algılar; terminal açmadan uygulama içinden tek tıkla model (ör. `qwen2.5:7b-instruct`) indirir.
   - **Bulut API:** **OpenAI**, **Gemini**, **Groq** ve **OpenRouter** için hazır ayar şablonları.
   - **Hızlı Kütüphane Modu (AI Yok):** Yapay zeka kurulumu yapmadan PDF okuma, tam metin arama, sayfa notları, `@atıf` ekleme ve Word/LaTeX dışa aktarım özelliklerini anında kullanın.
2. **Makale Ekleyin veya 3 Makaleli Demoyu Yükleyin:**
   - Programı 30 saniyede tanımak için sihirbazdaki **"3 Makaleli Demo Alanını Yükle"** düğmesine basın; veya yerel PDF seçin, arka plan izleme klasörü bağlayın ya da Zotero `.bib`/`.ris` dosyanızı bağlı PDF'leriyle birlikte tek adımda aktarın.
3. **Analiz Edin, Denetleyin ve Yayınlayın:**
   - **Genel Bakış Paneli**, **Nedensel & Nöronal Literatür Haritası**, **Ölçek & Yöntem Matrisi** (tek tık APA 7 tablosu) ve **Taslak Editörü & Denetçisi** üzerinden kanıtlı makale taslakları oluşturup `.docx` / `.tex` çıktısı alın.

---

## Öne Çıkan Özellikler (`v1.0.0`)

- **Sıfır Halüsinasyon & Kanıt Bağı:** Tüm bulgu, ilişki ve iddialar yerel PDF sayfalarına dayandırılır; uydurma DOI veya kaynak üretilmez.
- **Projeler & PRISMA 2020 Eleme:** Çoklu çalışma alanları (`Dahil`, `Kararsız`, `Dışlandı` nedenleriyle) ve otomatik PRISMA yöntem özeti.
- **Nöron Haritası & Forest Plot Meta-Analiz:** `Nedensel` ve `Nöron Haritası` görünümleri, LanceDB anlamsal köprüler, 1/2 adımlı ego-ağ, SVG/Mermaid dışa aktarım ve kenar bazlı Forest Plot meta-analiz kartı.
- **Çoklu Atıf Stilleri & Yayın Çıktısı:** **APA 7, IEEE, Chicago, MLA ve Vancouver** biçimlerinde satır içi `@atıf` otomatik tamamlama, `.docx`, `.tex` ve LaTeX `.zip` paket çıktısı.
- **Masaüstü Konforu & Veri Güvenliği:** İşletim sistemine özgü doğal dosya/klasör seçiciler, opsiyonel yerel `tesseract` OCR ve taranmış PDF saklama, arka plan izleme klasörü, 5.5 sn **Geri Al (Undo)** bildirimleri, tek tık `.zip` yedekleme/geri yükleme ve uygulama içi sürüm güncelleme bildirimi.

---

<details>
<summary>Geliştiriciler İçin — Kaynak Koddan Derleme</summary>

### Gereksinimler
- Python **3.12+**
- Node.js **20+** & `npm`
- Rust araç zinciri + Tauri v2 sistem kütüphaneleri

### Geliştirme ve Doğrulama Komutları
```bash
# 1. Arka uç
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -e . && pip install pytest pytest-asyncio pyinstaller

# 2. Ön yüz
cd ..
npm ci

# 3. Tüm test ve derleme kapıları
cd backend && .venv/bin/pytest -q
cd .. && npm run typecheck && npm run test && npm run build
cd src-tauri && cargo check
```

### Sidecar + Kurulum Paketi Derleme
```bash
npm run build:sidecar
npm run smoke:sidecar
npm run tauri build
```

Sürüm etiketleme ve opsiyonel Apple/Windows kod imzalama adımları için [docs/RELEASE_AND_SIGNING.md](docs/RELEASE_AND_SIGNING.md) dosyasına bakın.

</details>
