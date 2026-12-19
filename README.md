# Personel26 — Puantaj ve Nöbet Yönetim Sistemi

Sağlık kuruluşları için personel, nöbet (vardiya), puantaj, izin ve raporlama
süreçlerini tek panelden yöneten web uygulaması.
**Next.js 16 (App Router) + PostgreSQL (Drizzle ORM)**.

## Özellikler

- **Puantaj** — Hafta sekmeli aylık cetvel; işçi/memur/hemşire sınıflarına göre
  otomatik net saat (İş Kanunu M.68 mola düşümü: 8s→7,5 · 12s→11), kod (G/G2/N/N2/B/İ/R/ÜY)
  veya serbest saat girişi, hafta sonu ×1,5 / bayram ×2 / gece mesaisi özetleri,
  haftalık elle düzeltme, Excel/CSV/PDF çıktısı, imza alanları
- **Nöbet Çizelgesi** — Gün × "Hizmet (Saat)" sütunlu ızgara; sütun ekle/düzenle/sırala,
  her ay kendi düzenini korur, atamalar puantaja anında işlenir, çakışma + 11 saat
  dinlenme uyarıları, izinli personel koruması, dengeli otomatik taslak
- **Vardiya Şablonları** — Sütun düzenini kaydet, tek tıkla "İşle": düzeni kur + ayı
  adil dağıtımla doldur
- **İzin Yönetimi** — 9 izin türü, 3 aşamalı onay akışı (Hemşire → Müdür → Başhekim),
  onaylanan izin puantaja otomatik yansır
- **Personel Yönetimi** — Ekleme/düzenleme, çoklu departman ataması (★ ana departman),
  İşçi/Memur/Hemşire sınıfları, profil fotoğrafı (otomatik 256px kırpma), izin bakiyeleri,
  arama/filtre, Excel çıktısı
- **Analiz & Uyarılar** — Son 6 ay Gini tabanlı adalet skoru + grafikler; 11 saat
  dinlenme, ardışık nöbet, haftalık 45/40 saat ve gece limiti kontrolleri
- **Değişim Talepleri** — Nöbet takası/devri, onayda otomatik uygulanır
- **Yedekleme** — Günlük otomatik + manuel yedek, kapanışta SQL yedeği,
  kurulum klasöründeki `backups` dizini ve klasör yolu, tek tıkla geri yükleme
  (öncesinde güvenlik yedeği), JSON indirme, son 30 yedek
- **`/personel`** — Şifresiz, salt-okunur personel sorgu ekranı (ad soyad **ya da**
  TC + soyad ile; `src/app/personel/page.tsx`). TC tek başına kabul edilmez:
  kimlik numarasını öğrenmek (eski belge, fotoğraf) tüm personelin izin gerekçesini
  ve puantajını dökmeye yetmesin diye ikinci bir doğrulama istenir. İstemci başına
  **hız sınırlı** (varsayılan dakika 25 sorgu; `P26_LOOKUP_RATE_LIMIT` /
  `P26_LOOKUP_WINDOW_MS`).
  ⚠ Soyad güçlü bir faktör değil, bir sayım engelidir: ekran hâlâ şifresizdir ve
  yalnızca sorgulanan kişinin kendi kaydını döndürür. Kalan risk ve gerekçesi için
  bkz. [INCELEME-RAPORU.md](INCELEME-RAPORU.md) (Y-4).

## Geliştirme Ortamı

Gereksinimler: Node.js 24+, PostgreSQL 14+

```bash
git clone https://github.com/CehennemGibiyim/Personel26.git
cd personel26
npm install
cp .env.example .env        # DATABASE_URL'i kendi PostgreSQL'inize göre düzenleyin
npx drizzle-kit push        # tabloları oluşturur
npm run dev                 # http://localhost:3000
```

Üretim: `npm run build && npm start`

> `npm start` akıllı başlatıcıdır (`scripts/start.mjs`): `.next/standalone/server.js`
> varsa **onu** çalıştırır (Windows paketinin ve `scripts/run-with-server.sh`'in yolu;
> statik dosyalar otomatik kopyalanır), yoksa `next start`'a düşer. Böylece
> `output: "standalone"` uyarısı (`⚠ "next start" does not work with "output:
> standalone"`) artık normal akışta görünmez. Doğrudan bağımsız sunucuyu
> başlatmak isterseniz: `npm run start:standalone`.
> Hiç derleme yoksa betik Türkçe bir mesajla çıkar — önce `npm run build`.
> Not: `npm run pages:build` `.next` dizinini statik dışa aktarımla değiştirir ve
> standalone çıktısını kaldırır; sonrasında paneli sunmak için `npm run build` gerekir.

- `next build` artık `DATABASE_URL` olmadan da tamamlanır (CI/Windows paketleme için).
- Uygulamayı **çalıştırırken** veritabanı gerekir: `.env` dosyasında `DATABASE_URL` tanımlayın.
- **GitHub Pages'te panelin tamamı çalışır**: tarayıcı içi PostgreSQL (PGlite/WASM) sayesinde sunucu gerekmez, veriler tarayıcıda (IndexedDB) saklanır. Kurulum: **[WEB-YAYINLAMA.md](WEB-YAYINLAMA.md)**.
- Kurumda birden çok kişi aynı veriyi kullanacaksa Vercel + Neon (sunucu tarafı PostgreSQL) kurulumunu kullanın.
- İlk açılışta örnek veriler (3 servis, 24 personel, 3 vardiya şablonu, 6 aylık nöbet
  geçmişi, 29 resmî tatil) otomatik yüklenir.

## Web'de Yayınlama (GitHub Pages / Vercel)

- **GitHub Pages** → panelin tamamı (sunucusuz; veritabanı tarayıcıda çalışır)
- **Vercel + Neon** → ortak veritabanlı, çok kullanıcılı canlı sistem

Adım adım kurulum: **[WEB-YAYINLAMA.md](WEB-YAYINLAMA.md)**

> ⚠ GitHub Pages'in paneli yayınlaması için depo ayarında **Settings → Pages →
> Build and deployment → Source: `GitHub Actions`** seçili olmalıdır. "Deploy from
> a branch" seçiliyken GitHub yalnızca bu README dosyasını gösterir.

## Windows Paketi (Portable + Kurulum)

Son kullanıcı bilgisayarları için tek tıkla çalışan paket:

```powershell
powershell -ExecutionPolicy Bypass -File windows\paket-olustur.ps1
```

Gömülü çalışma zamanları: Node.js 24.23.0 ve PostgreSQL 16.13-1. Uygulama içi güncellemeler bu çalışma zamanlarını değiştirmez.

Ayrıntılar ve `Personel26-Kurulum.exe` üretimi için:
**[windows/README-WINDOWS.md](windows/README-WINDOWS.md)**

Güncellemeler uygulamanın içinden yapılır: **Ayarlar → Hakkında & Güncelleme**.
Yeni sürüm varsa ara sürümler atlanarak doğrudan kurulur; önce otomatik SQL yedeği
alınır, sorun çıkarsa önceki sürüme dönülür. Aynı ekrandaki **Sürüm notları** kartı
Windows kurulum paketini ve web sürümünü indirmeyi sağlar. Yayınlama ve teknik
ayrıntılar: **[GUNCELLEME.md](GUNCELLEME.md)**

## Proje Yapısı

```
src/
├── app/                # Next.js sayfaları + API route'ları (REST)
│   ├── api/            # timesheet, roster, leaves, personnel, export, backup…
│   └── personel/       # şifresiz personel sorgu ekranı
├── components/         # Puantaj, Nöbet, Şablon, İzin, Personel… sayfaları
├── lib/
│   ├── puantaj-engine.ts   # saat/mola/kod hesap motoru
│   ├── roster-conflicts.ts # çakışma + dinlenme kuralları
│   └── server/             # seed, senkron, dışa aktarma, sütun yönetimi
└── db/schema.ts        # Drizzle ORM şeması (13 tablo)
windows/                # taşınabilir paket + Inno Setup kurulum scriptleri
scripts/                # tarayıcı testleri, arayüz önizleme üretici
```

## Testler

```bash
node scripts/browser-test.mjs            # gerçek Chrome: yükleme + tüm sayfa geçişleri
node scripts/browser-test-clockskew.mjs  # saat farkı senaryosunda hidrasyon güvenliği
```

## Lisans

Kurum içi kullanım için geliştirilmiştir.

## Ayarlar ve toplu aktarım — 1.1.0

Sol menüde **Ayarlar**: kurum bilgileri/logo, korunmuş ana tema + 20 alternatif, Excel/CSV aktarımı, yedekleme ve veritabanı işlemleri, bildirimler ve sistem durumu. Personel Yönetimi içinden de Excel/CSV aktarımı açılabilir.

Ayrıntılar, test komutları ve dağıtım sınırları: **[GELISTIRME-NOTLARI.md](GELISTIRME-NOTLARI.md)**. Windows kurulum/güncelleme/SQL geri yükleme ve Actions testleri: **[windows/README-WINDOWS.md](windows/README-WINDOWS.md)**.

GitHub Pages komutlarını doğrudan `node scripts/pages-build.mjs` ve `node scripts/pages-smoke-test.mjs` ile çalıştırabilirsiniz. Şema değişiminde tarayıcı veritabanının kullanıcı verileri artık otomatik sıfırlanmaz.

Windows testleri Linux geliştirme ortamında çalıştırılmadı; depo GitHub’a gönderildikten sonra gerçek Actions sonuçları ayrıca incelenmelidir. Panel içindeki Windows durumu bu nedenle bekliyor olarak görünür.
