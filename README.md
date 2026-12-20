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
- **Dönem Kilidi** — Kapanmış ayların (bordrosu çıkarılmış dönemlerin) verisi
  sunucu tarafında korunur: kilitli dönemde puantaj, izin, nöbet ve haftalık
  düzeltme yazma/silme işlemleri **423** ile reddedilir; görüntüleme, Excel/PDF
  ve yedekten geri yükleme açık kalır. Ayarlar → **Dönem Kilidi**; "geçmiş ayları
  otomatik kilitle" kuralı mevcuttur. Varsayılan: kapalı (bkz. aşağıdaki bölüm)
- **Yedekleme** — Günlük otomatik + manuel yedek, kapanışta SQL yedeği,
  kurulum klasöründeki `backups` dizini ve klasör yolu, tek tıkla geri yükleme
  (öncesinde güvenlik yedeği), JSON indirme, son 30 yedek,
  **"Yedekleri Doğrula"** denetimi (bkz. aşağıdaki bölüm)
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

## Yönetici parolası ve oturum

Panel **varsayılan olarak şifresizdir** (kurum içi/ağda tek kullanıcı varsayımı).
İsterseniz tüm yönetim panelini tek bir yönetici parolasıyla kilitleyebilirsiniz:

1. Panele girin → **Ayarlar → Güvenlik & Parola** → parolayı belirleyin (en az 6 karakter).
2. Sunucu kurulumunda ilk açılışı otomatikleştirebilirsiniz: `P26_ADMIN_PASSWORD="…" npm start`
   ile başlatırsanız bu değer bir kez kabul edilir, veritabanına özeti yazılır ve
   ortam değişkenini sonradan silebilirsiniz (`.env.example` içinde açıklaması var).

Nasıl çalışır:

| Konu | Davranış |
| --- | --- |
| Saklama | `app_settings` tablosunda `id = "admin"` satırı; **PBKDF2-SHA256, 210.000 tur**. Düz metin parola hiçbir yerde tutulmaz (JSON yedekte de yalnızca özet bulunur). |
| Sunucu / Windows paketi | 12 saat geçerli **HttpOnly, SameSite=Lax** çerez. Karar noktası: `src/proxy.ts`. |
| GitHub Pages (sunucusuz) | Çerez işlenmediği için oturum etiketi `localStorage`'da durur ve köprü her isteğe `x-p26-admin` başlığını ekler. Karar noktası: `src/lib/browser-db/bridge.ts`. |
| Ortak kural | İki karar noktası da `src/lib/server/admin.ts` içindeki `decideAccess` fonksiyonunu kullanır; kurallar ayrışamaz. |
| Arayüz | `src/components/AdminGate.tsx` kilitli durumda tüm panelin yerine giriş ekranını koyar; oturum dolduğunda kendiliğinden kilitlenir. |
| Hız sınırı | Girişte 15 dakikada 10 **hatılı** deneme (429 + `Retry-After`), parola değişiminde 10 dakikada 5. Başarılı işlemler sayacı tüketmez. |
| Parola değişimi | **Tüm oturumlar düşer** — imza sırrı döndürülür, eski çerez/etiket artık kabul edilmez.
| Sır nerede? | `P26_SESSION_SECRET` verilmezse imza sırrı yönetici satırında saklanır (bellekte değil): `proxy.ts` ile route işleyicileri ayrı derleme birimi olabilir ve çok süreçli kurulumda bellek paylaşımı yoktur. |
| Oturumu kapatmak | Etiket sunucu tarafında da iptal edilir (iptal listesi yönetici satırında tutulur; bellek içi değil, çünkü `proxy.ts` route'larla aynı modül örneğini paylaşmaz). |
| Kurtarma | Parola unutulursa: `delete from app_settings where id = 'admin';` (veya Windows kurulumunda veritabanı dosyasını yedekleyip aynı satırı silmek). Veriler silinmez. |

Kapsam dışı (bilinçli):

- **`/personel` sorgu ekranı açıktır** — personelin kendi nöbet/izin bilgisine
  bakması içindir; hız sınırı + TC'ye ek ikinci faktör (soyad) ile korunuyor.
- **`/api/health`** izleme uçları ve **`/api/personel-lookup`** herkese açık listededir
  (`PUBLIC_API_PATHS`). Yeni bir API eklerken bu liste dokunmazsanız **otomatik korumalı** olur.
- Rol/yetki ayrımı ve çok kullanıcı yoktur: tek yönetici, tek parola.
- GitHub Pages sürümünde veritabanı zaten kullanıcının tarayıcısında durduğundan
  kilit bir **ekran kilidi** düzeyindedir; cihazı paylaşan kişiler tarayıcı
  verilerine ulaşabilir. İnternete açık kurulumda HTTPS ve erişim kısıtı yine de gereklidir.
- Panel yeniden başladığında (en azından `P26_SESSION_SECRET` tanımlı değilse)
  oturumlar düşer; tekrar giriş gerekir.

Testler: `scripts/test-admin-auth.mjs` (52 kontrol, HTTP + proxy), `scripts/pages-smoke-test.mjs`
içindeki PGlite bölümü (13 kontrol, köprü) ve `scripts/test-admin-ui-browser.mjs` (giriş ekranı).

## Dönem kilidi

Kurumlar ay kapandıktan sonra o ayın verisine dokunulmasını istemez: tek bir
puantaj hücresi bile izin bakiyesini, gece/fazla mesai toplamını ve bordroyu
değiştirir. Panelde bu koruma **yoktu** — artık var.

**Kullanım:** Ayarlar → **Dönem Kilidi** → ilgili ayın anahtarı (son 24 ay
listelenir). "Geçmiş ayları otomatik kilitle" açılırsa içinde bulunulan ay
dışındaki tüm eski aylar otomatik kilitli sayılır; elle kilitler bunun üstüne
eklenir. Kilit durumu `app_settings` (`id = "global"`) satırında
`lockedPeriods: ["YYYY-MM"]` olarak durur, yani **verilerle birlikte yedeğe
girer** ve geri yüklemede birlikte döner.

**Kilitli dönemde reddedilen işlemler (423 · `code: "PERIOD_LOCKED"`):**

| Uç | Reddedilen işlem |
| --- | --- |
| `PUT/DELETE /api/timesheet` | Puantaj hücresi yazma/silme |
| `POST/PATCH/DELETE /api/leaves` | İzin talebi, onay/red/iptal (puantaja yazar) |
| `POST/PATCH/DELETE /api/schedules` | Nöbet ekleme, taşma, silme |
| `PUT /api/overrides` | Haftalık elle düzeltme |
| `PUT /api/roster/cell` · `POST /api/roster/draft` · `POST /api/roster/columns` | Izgara hücresi, toplu taslak, sütun düzeni |
| `POST /api/templates/apply` · `POST /api/templates/process` | Şablonu kilitli aya uygulama |
| `POST/PATCH /api/swaps` | Takas talebi ve onayda nöbet/puantaj yazımı |
| `DELETE /api/personnel` (`hard`) · `DELETE /api/departments` | Kilitli dönemde kaydı olan kişi/servisi silme (FK `cascade`) |

**Serbest olanlar:** tüm okuma uçları, Excel/CSV/PDF dışa aktarımı ve
**yedekten geri yükleme**. Geri yükleme bilinçli olarak engellenmez — kilitli
bir dönemde iş yapılamaması, kilit yanlışlıkla kapatıldığında verinin
geri alınamamasına dönüşmemeli; ayrıca `restoreBackup` paneli kilitli
bırakmaz (yönetici satırı nasıl korunuyorsa kilit durumu da yedekten gelir).

Denetim **sunucudadır** (`src/lib/server/period-lock.ts`); arayüzde düğme
gizleyerek yetinilmez. Nöbet/sütun yazan `src/lib/server/roster.ts`
fonksiyonları da aynı kuralı `PeriodLockError` ile uygular — yani doğrudan
çağıran yeni bir uç eklenirse kilit kendiliğinden geçerli olur, Route'un
unutacağı bir kontrolle aşılamaz. GitHub Pages sürümünde köprü **aynı route
dosyalarını** koştuğu için kural orada da geçerlidir.

Testler: `scripts/test-period-lock.mjs` (42 kontrol), `pages-smoke-test.mjs` köprü
bölümü (6 kontrol) ve `test-settings-browser.mjs` (7 kontrol, Chrome — yalnızca CI'da
koşar; arayüzdeki veri biçimi kopukluğunu yakalayan da bu süittir).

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

## Bağımlılık sürümleri

`dependencies` içindeki **her** paket tam sürümle sabittir (`"next": "16.4.5"` gibi;
`^`/`~` yok). Neden: bu uygulama iki yere ürün olarak paketleniyor — Windows
taınabilir sürümü (`.next/standalone` sunucusu + gömülü Node) ve GitHub Pages
sürümü (tarayıcıda çalışan PGlite/WASM). Kayan bir aralık, kilit dosyası
yenilendiğinde ya da `npm install` ile bağımlılık ağacı çözümlendiğinde ürüne
sessizce başka bir sürüm sokar; nitekim `next: ^16.3.7` tanımı kilitte 16.4.5'e
kaymıştı. Geliştirme araçları (`devDependencies`) ürüne girmediği için serbesttir —
tek istisna `eslint-config-next`, ki Next'in lint kuralları derleyiciyle birlikte
geldiğinden **`next` ile aynı sürümde** tutulur.

Denetim `npm run check:deps` betiğindedir (CI'da "Bağımlılık sabitliği kontrolü"
adımı): kayan aralık, `package.json` ↔ `package-lock.json` uyuşmazlığı ve
`eslint-config-next`/`next` uyumsuzluğunu yakalar.

Güvenlik tarafında iki otomatik denetim vardır:

```bash
npm run audit:deps        # yalnızca ürün bağımlılıkları (Windows paketi + Pages)
npm run audit:deps:all    # geliştirme araçları dâhil tam rapor
```

- **PR'ların her koşulunda** `validation.yml` ürün bağımlılıklarını tarar ve
  **yüksek/kritik** açıkta işi düşürür.
- **Haftalık** `dependency-audit.yml` (Pazartesi) hem ürün hem geliştirme
  kapsamlarını koşar, sonucu **adım özeti + anotasyon** olarak yayar ve
  depo ayarında **Dependabot uyarıları kapalıysa** ayrı bir uyarı basar —
  `dependabot.yml` depoda duruyor ama GitHub tarafında Settings →
  **Code security and analysis** kutuları açılana kadar depo kendi kendine
  güvenlik uyarısı üretemiyor (API `HTTP 403`, bkz. INCELEME-RAPORU.md O-11).
  Ayar açıldığında o adım kendiliğinden susar.

Yükseltme usulü (ikisini birlikte, tam sürümle):

```bash
npm install next@16.5.3 eslint-config-next@16.5.3 --save-exact
npm run check:deps && npm run typecheck && npm run lint \
  && npm run build && npm run pages:build && npm run smoke
```

## Yedek doğrulama: "yedek var" ≠ "yedek işe yarar"

Panel yedekleri listeliyor ve geri yükleme sunuyor; ama bir yedeğin gerçekten
yüklenebilir olduğunu hiçbir yer kontrol etmiyordu. Gerçek hayatta yedekler şu
biçimlerde bozuk olur ve **ancak geri yükleme gecesinde** anlaşılır:

- `pg_dump` diske yarıda yazar (disk dolu, güç kesilir, antivirüs yazmayı böler)
  → `.sql` dosyasının son yarısı yoktur.
- JSON yedek elle taşınmış/silinmiştir → bir tablo eksik ya da satır sayısı
  yedeğin kendi `record_counts` alanıyla uyuşmaz.
- Yedekte personel kaydı olmayan bir puantaj/izin satırı kalmıştır → geri
  yükleme foreign key yüzünden **ortasında patlar** ve veritabanı yarılı kalır.

`Yedekler` sayfasındaki **Yedekleri Doğrula** düğmesi üçünü de önceden denetler:

| Denetim | Nereden |
| --- | --- |
| Biçim, tablo listesi, kimlikler, kolon adları | geri yüklemede kullanılan `validateBackup()` — aynı kapı |
| `record_counts` ile dosyadaki satır sayısının mutabakatı | `src/lib/server/verify-backup.ts` |
| Foreign key yetimleri (puantaj, izin, atama, nöbet, duyuru…) | `verify-backup.ts` |
| Ters izin tarih aralığı, yedekte olmayan nöbet sütun anahtarı | `verify-backup.ts` (uyarı) |
| `.sql` kopyasının tamamlanma işareti (`PostgreSQL database dump complete`) | `dumpLooksComplete()` — dosyanın yalnızca son 1 KB'ı okunur |

Diske indirilmiş bir yedek dosyası **geri yükleme için seçildiği anda** aynı
denetimden geçer (uygulamaya yazmadan, satır içi istekle).

Sonucun özeti `app_settings` içindeki `lastBackupCheck` alanında durur; sayfa
yenilense de "en son ne zaman doğrulandı" görünür. GitHub Pages sürümünde dosya
yedekleri olmadığı için yalnızca JSON denetimi koşar.

Testler: `scripts/test-backup-integrity.mjs` (52 kontrol, sunucusuz),
`test-server-smoke.mjs` içindeki doğrulama + harici kopya bölümü (12 + 12 kontrol) ve
`pages-smoke-test.mjs` köprü kontrolleri (5 kontrol).

## Harici kopya: yedeği veritabanıyla aynı diskte tutmayın

Doğrulanan bir yedek hâlâ **tek diske** duruyorsa disk arızasında ikisi birlikte
gider. Ayarlar → **Yedekler → Harici kopya** bölümünden bir USB disk, harici SSD
veya ağ paylaşımı klasörü seçin (`E:\Personel26-Yedekler`,
`\\sunucu\paylasim\yedek`, `/mnt/usb/yedek`):

1. **Hedef doğrulanır:** yalnız tam (mutlak) yol kabul edilir; göreli yol
   reddedilir. Klasör yoksa oluşturulur ve **yazma denemesi** hemen yapılır —
   izin sorunu "kopyaladım" yazısından önce ortaya çıkar. Hedef, yedek
   klasörünün kendisi olamaz.
2. **Kopyalanır:** panelden indirilen JSON yedekleriyle aynı biçimde
   `hedef/json/` altına yazılır; Windows kurulumundaki `.sql` kopyaları
   `hedef/sql/` altına **akışla** (belleğe almadan) taşınır. Kesik yazılmış
   `.sql` dosyaları kopyalanmaz — listede **EKSIK YAZILMIŞ** rozetiyle görünür.
3. **Doğrulanır:** her kopya yazıldıktan sonra yeniden okunur ve **SHA-256**
   sağlama toplamı kaynakla karşılaştırılır. Eşleşmeyen dosya "başarısız"
   olarak listelenir; hedefte aynı baytlar zaten varsa gereksiz yere yeniden
   yazılmaz.
4. **Korunur:** son kopyanın tarihi, doğrulanan dosya sayısı ve boyutu
   `app_settings.lastBackupMirror` içinde durur; hedef takılı değilse kart
   "klasör şu an açık değil" diye uyarır. Hedefi kaldırmak **kopyaları silmez**,
   eski kopyalar saklama süresine göre budanır.

Kopyalama bilinçli olarak **elle** yapılır (ilk yedekten sonra bir kez): hedefin
takılı olmadığı bir anda otomatik kopya, boş bir diske karşı bile "yedek aldım"
sanısı üretirdi. Kopyalar şifrelenmez; hedefin fiziksel güvenliği kurumundur.

Sunucu uçları: `POST /api/backup/folder` → `{action:"set-mirror", folder}`,
`{action:"mirror"}` ve `GET /api/backup/folder` içindeki `mirror` alanı.

## Girdi sınırları (uzunluk ve boyut)

Arayüz alanları `maxLength` ile sınırlar; ama API, Excel/CSV içe aktarımı ve
GitHub Pages köprüsü aynı uçlara doğrudan yazar. Bu yüzden **sunucu tarafında**
da sınır vardır — tek savunma arayüz olsaydı 400.000 karakterlik bir ad
kaydedilebilir, tek bir şişik kayıt her liste yanıtını (1,6 MB) ve her JSON
yedekini (2,3 MB) ağırlaştırırdı.

- **Yazı alanları** — `src/lib/validate.ts` · `TEXT_LIMITS` (tek kaynak):
  ad soyad 150 (içe aktarma kuralıyla aynı, 3–150), ünvan 120, telefon 32,
  e-posta 200, adres 1000, yakın iletişim 500, personel notu 5000, servis adı
  120, duyuru başlığı 200 / metni 20000, izin gerekçesi ve karar notu 2000,
  vardiya/hizmet etiketi 160, şablon ve grup adı 120.
  Aşımda istek **kırpılmaz**, **400** ile reddedilir — sessiz kırpma veriyi bozar.
- **İstek gövdesi** — `src/lib/body-limit.ts` + `src/proxy.ts`: yazma istekleri
  gövde **hiç okunmadan** `Content-Length` üzerinden reddedilir → **413**.
  Varsayılan **2 MB**; bilerek büyük uçlar istisnalı: `database` ve `backup`
  64 MB (geri yükleme dosyası, base64 fotoğraflar), `personnel/import` 32 MB,
  `personnel/avatar` 2 MB. `P26_*` ile değiştirilmez; sabittir.
- **Listeler** — servis ataması en fazla 100, bir şablonda en fazla 60 vardiya.
- **Kimliksiz uç** — `POST /api/personel-lookup` hem dakikada 25 sorguyla hem de
  girdi uzunluğuyla (soyad/ad 160) sınırlıdır.

## Performans: sıcak sorgular indeksli, ağır paketler tembel

Panel gerçekçi bir ölçekte (400 personel, **125.200 nöbet ataması**, 125.200
puantaj hücresi) TCP üzerinden ölçüldü. Üç şey bulunup kapatıldı:

1. **Satır satır sorgu (N+1) yok.** Bir vardiyasının adını/saatini değiştirmek
   bağlı **112** nöbet satırı üretiyor; eski yol her satır için ayrı gidiş-dönüş
   yapıyordu. Artık tek `UPDATE`/tek `DELETE` ve toplu puantaj senkronu:
   `PATCH /api/roster/columns` **14,99 s → 0,28 s**, `DELETE /api/departments`
   (50 personel) **4,877 s → 0,50 s**. Sonuçların doğruluğu smoke süitinde
   **eşdeğerlik** olarak denetlenir (tekil ve toplu yol aynı saati yazıyor).
2. **20 yeni indeks** (`src/db/schema.ts` + `drizzle/0001_perf_indexes.sql` +
   `SCHEMA_UPDATE_SQL`): ay çizelgesi 58→5 ms, ayın nöbet sütunları 24→1 ms,
   tek gün hücresi 49→0 ms, işlem geçmişi 9→0 ms. `tc_no` indeksi **benzersiz
   değil** — mükerrer TC reddi bilinçli olarak uygulama düzeyinde (409).
3. **Açılışta otomatik güvence.** İndeksler yalnızca *Yönetim → Şemayı güncelle*
   butonuna basılınca değil, panel **açılırken** de kurulur (`ensurePerformanceIndexes()`);
   `schema_versions` işareti varsa DDL tekrarlanmaz, hata çıkarsa açılış bloklanmaz.
   Windows kurulumunda hiçbir şey yapmanıza gerek yok — eski `data\` klasörünü
   yeni sürümle açmak indeksleri kendiliğinden getirir.

4. **Okuma yolları da toplulaştırıldı.** Excel/CSV üretimi her hücre için
   kaynak listeyi baştan tarıyordu (`entries.find`, `schedules.filter`,
   `leaves.some`) — kişi × gün × satır sayısı kadar iş. Artık tek geçişte
   dizin kuruluyor (1.000 kişi / 30 gün ölçeğinde ~2,9 s → 35 ms) ve
   **çıktı bayt bayt aynı** (dört uçta doğrulandı). `GET /api/leaves`
   filtresiz çağrıldığında tüm tabloyu indiriyordu; artık `?dept=<servis id>`
   ile servis kümesini sunucu çözüyor, filtre yoksa boş liste dönüyor
   (eski hâl boş bir serviste diğer servislerin izinlerini gösteriyordu).

İstemcide de aynı mantık: Excel motoru (`xlsx`, 423 KB / 142 KB gzip) artık
yalnızca **aktarım ekranı açılınca** yükleniyor; GitHub Pages sürümünün ilk
yükü **1,9 MB → 1,38 MB**. Bu bütçe `npm run pages:test` içinde denetlenir,
geriye dönüş (tekrar statik import) CI'da yakalanır.

## Testler

```bash
npm run smoke                      # yalıtılmış boş veritabanı: 148 sunucu kontrolü
bash scripts/run-with-server.sh "bash scripts/ci-api-tests.sh"
                                   # settings-api 21 · backup-roundtrip 29 · settings-browser ·
                                   # admin-ui-browser 14 · boot-recalc 8 · admin-auth 52
                                   # · period-lock 42
bash scripts/run-with-server.sh "node scripts/test-custom-groups.mjs"   # 79 kontrol
node scripts/pages-smoke-test.mjs  # 112 kontrol: tarayıcı içi PGlite köprüsü + ilk yük bütçesi (npm run pages:test)
node scripts/test-backup-integrity.mjs  # 52 kontrol: yedek bütünlüğü (sunucu/veritabanı gerektirmez)
npm run test:perf-indexes          # 62 kontrol: indeks mutabakatı + açılış güvencesi + sorgu planı + okuma yolu bekçileri
node scripts/test-a11y-labels.mjs  # 0 bulgu hedefi: <Field> etiket bağları, adsız kontrol, tablo semantiği, odak çizgisi (tarayıcı gerekmez)
bash scripts/run-with-server.sh "node scripts/test-form-labels-a11y-browser.mjs"
                                   # gerçek Chrome: her bölümdeki görünür alanların erişilebilir adı + klavye odak imzası
node scripts/browser-test.mjs      # gerçek Chrome: yükleme + tüm sayfa geçişleri
node scripts/browser-test-clockskew.mjs  # saat farkı senaryosunda hidrasyon güvenliği
npm run check:deps                 # bağımlılıklar tam sürümle sabit mi?
```

CI'da her test süiti **ayrı adım** olarak koşar ve `scripts/ci-suite.sh` süit
düştüğünde hangi kontrolün öldüğünü `::error::` satırıyla **anotasyon** olarak
yayar. Actions'ın ham günlüğü dışarıdan (ör. kısıtlı ağlarda) okunamazken
anotasyonlar API ile okunabilir:

```bash
gh api repos/CehennemGibiyim/Personel26/check-runs/<id>/annotations --jq '.[].message'
```

PGlite tabanlı süitler (`test-server-smoke`, `test-boot-recalc`, `ci-api-tests.sh`)
`DATABASE_URL` + `TEST_BASE_URL` ile koşar ve veritabanı adının `test`/`smoke`
içermesini ister; farklı adlı bir veritabanında bilinçli çalıştırmak için
`P26_SMOKE_ALLOW_UNSAFE=1` verin.

## Lisans

Kurum içi kullanım için geliştirilmiştir.

## Ayarlar ve toplu aktarım — 1.1.0

Sol menüde **Ayarlar**: kurum bilgileri/logo, korunmuş ana tema + 20 alternatif, Excel/CSV aktarımı, yedekleme ve veritabanı işlemleri, bildirimler ve sistem durumu. Personel Yönetimi içinden de Excel/CSV aktarımı açılabilir.

Ayrıntılar, test komutları ve dağıtım sınırları: **[GELISTIRME-NOTLARI.md](GELISTIRME-NOTLARI.md)**. Windows kurulum/güncelleme/SQL geri yükleme ve Actions testleri: **[windows/README-WINDOWS.md](windows/README-WINDOWS.md)**.

GitHub Pages komutlarını doğrudan `node scripts/pages-build.mjs` ve `node scripts/pages-smoke-test.mjs` ile çalıştırabilirsiniz. Şema değişiminde tarayıcı veritabanının kullanıcı verileri artık otomatik sıfırlanmaz.

Windows testleri Linux geliştirme ortamında çalıştırılmadı; depo GitHub’a gönderildikten sonra gerçek Actions sonuçları ayrıca incelenmelidir. Panel içindeki Windows durumu bu nedenle bekliyor olarak görünür.
