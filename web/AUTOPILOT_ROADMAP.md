# Academic Research & Publication Autopilot — Yol Haritası / Roadmap

Bu yol haritası, **Academic Research IDE (Web Edition)** uygulamasını **COPE ve dergi etik kurallarına uygun**, *Human-in-the-Loop* bir **Akademik Araştırma ve Yayın Otopilotu**na dönüştürmek için 5 fazlı olarak tasarlanmıştır.

> **Etik İlke:** Sistem hiçbir zaman sahte deney/anket verisi veya hayali atıf uydurmaz. Üretilen tüm `[@citation_key]` atıfları çalışma alanı kütüphanesine karşı doğrulanır; gerçek ampirik bulguların geleceği yerler açıkça `[AUTHOR: INSERT YOUR EMPIRICAL DATA HERE]` şeklinde işaretlenir.

---

## Fazlar / Phases

### Faz 1 — Otomatik Literatür Toplayıcı & PRISMA Ön Eleme (`POST /api/v1/autopilot/harvest` & `/import`)
- **Ne yapar:** Araştırma konusu / sorusunu alır; **OpenAlex, arXiv, Semantic Scholar ve Europe PMC** üzerinde paralel tarama yapar, çift kayıtları (DOI / başlık) eler, alaka puanı (`0–100`) ve önerilen PRISMA kararı (`included` / `maybe` / `excluded`) üretir.
- **Güvenli OA PDF İndirme:** SSRF korumalı akademik host izin listesi (`https`, private/loopback IP engeli, boyut limiti ve `%PDF-` başlık kontrolü) ile yasal açık erişim PDF'lerini indirip mevcut işleme hattına (`WebIngestionManager`) gönderir; ayrıca tüm seçilen çalışmaları `external_references` tablosuna atıflanabilir olarak kaydeder.

### Faz 2 — Sentez, Literatür Boşluğu & Hipotez Motoru (`POST /api/v1/autopilot/synthesize`)
- **Ne yapar:** Seçili projedeki makale, iddia, ölçek (`Cronbach α`), nedensel ilişki, literatür boşluğu ve çelişkileri birleştirir.
- **Çıktı:** Araştırma boşlukları, çelişen bulgular, önerilen doğrulanmış ölçekler ve test edilebilir 3–5 hipotez (BYOK LLM anahtarı varsa zenginleştirilmiş, yoksa deterministik).

### Faz 3 — Kanıt-Bağlı IMRaD Taslak Asistanı (`POST /api/v1/autopilot/generate-draft`)
- **Ne yapar:** Gerçek kütüphane kaynakları + kullanıcının girdiği araştırma tasarımı/ampirik notlardan **Abstract, Introduction, Literature Review, Methods, Results, Discussion, Limitations & Ethics, References** taslağını oluşturur.
- **Halüsinasyon Koruması:** Üretilen metindeki her `[@key]` çalışma alanındaki gerçek kaynak anahtarlarıyla doğrulanır; uydurma anahtarlar otomatik ayıklanıp raporlanır. Taslak tek tıkla `Taslak` (`DraftCriticTab`) editöründe açılır.

### Faz 4 — Dergi Eşleştirici, Simüle "Reviewer #2" & Cover Letter (`POST /api/v1/autopilot/match-journals` & `/pre-review`)
- **Dergi Eşleştirici:** OpenAlex `/sources` ve `/works` verilerinden konuya uygun gerçek hakemli dergileri ISSN, yayıncı, OA durumu, APC ücreti (`$0 Diamond OA` vurgusu) ve 2 yıllık atıf ortalamasıyla sıralar.
- **Reviewer #2 Ön Denetim:** Taslağın hazırlık skorunu (`0–100`), eksik IMRaD bölümlerini, geçersiz atıfları, güçlü yönleri, majör/minör hakem eleştirilerini, etik kontrol listesini, hedef dergiye özel **Cover Letter** ve **Highlights** maddelerini üretir.

### Faz 5 — Yayın & Arşiv Dağıtımı (Mevcut `Yayınlarım / Publishing Hub`)
- **Zero-Storage BYOK:** Tarayıcıdaki token'larla **Zenodo (DOI)**, **OSF** ve **ORCID**'e doğrudan yükleme; arXiv / bioRxiv / hakemli dergi için hazır `.zip` gönderim paketi; 8 resmi API ile yayın & atıf takibi.
