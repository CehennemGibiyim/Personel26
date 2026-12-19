# Personel26 — Hata / Risk İnceleme Raporu

> **Durum (19.12.2026):** K-1, K-2 ve Y-3 **düzeltildi** (commit `cbb4784`).
> Düzeltme sonrası: `tsc` 0 hata, `eslint` 0 hata, `next build` + `pages-build` başarılı,
> `test-server-smoke` **44 kontrol** (14 yenisi CSRF + onay akışı), `test-settings-api` 21,
> `test-backup-roundtrip` 29, `test-custom-groups` 79, `pages-smoke-test` 75 — hepsi geçti.
> Kalan bulgular (Y-1, Y-2, Y-4, Y-5, O-1…O-5, D-1…D-5) aşağıda "açık" olarak duruyor.

**Tarih:** 19 Aralık 2026 · **Dal:** `arena/526fcedd-personel26` · **Base commit:** `61ff868`
**Kapsam:** Statik analiz (tsc, ESLint), üretim derlemesi (sunuculu + GitHub Pages statik),
depo testlerinin çalıştırılması ve canlı sunucuya karşı yazılmış bağımsız uç-durum yoklamaları.

---

## 1. Sağlık durumu — yeşil olan şeyler

| Kontrol | Komut | Sonuç |
|---|---|---|
| TypeScript | `npx next typegen && npx tsc --noEmit` | ✅ 0 hata (112 dosya / ~16.8k satır) |
| ESLint | `npm run lint` | ✅ 0 hata, 0 uyarı |
| Üretim derlemesi | `npm run build` | ✅ başarılı, `.next/standalone/server.js` üretiliyor |
| Statik (Pages) derleme | `node scripts/pages-build.mjs` | ✅ `_site/` hazır (14.9 MB WASM dâhil) |
| Sunucu duman testi | `node scripts/test-server-smoke.mjs` | ✅ 30/30 |
| API/veritabanı testleri | `node scripts/test-settings-api.mjs` | ✅ 21/21 |
| Yedek–geri yükleme | `node scripts/test-backup-roundtrip.mjs` | ✅ 29/29 |
| Özel grup akışı | `node scripts/test-custom-groups.mjs` | ✅ 79/79 |
| Pages köprüsü | `node scripts/pages-smoke-test.mjs` | ✅ 75/75 |
| Şema tutarlılığı | `src/db/schema.ts` ↔ `drizzle/0000_baseline.sql` ↔ `windows/schema.sql` ↔ `public/database/personel26-schema.sql` | ✅ 16 tablo, kolonlar birebir aynı |

Ayrıca tarih–saat hesaplarında klasik UTC tuzağı **yok**: `applyLeaveToTimesheet`,
`warnings.ts` ve `weekKey` gün anahtarlarını `T00:00:00Z` + `getUTC*` + `toISOString` ile
bilinçli olarak UTC sabitliyor. Yedek geri yüklemede path traversal koruması
(`path.basename` + uzantı denetimi) doğru kurulmuş. `.npmrc` içindeki `allow-remote=root`
gerçek ve doğru bir npm ayarı (npm ≥ 11.15); kendi `xlsx` URL bağımlılığına izin verip
bağımlılık içindeki URL'leri kesiyor.

**Toplam: depo testleri + Pages dumanı = 234 otomatik kontrol geçti.** Bu testlerin
hiçbiri düşmedi; aşağıdaki bulgular test kapsamının dışındaki yollardandır.

---

## 2. Kritik

### K-1 · Yabancı kaynaktan (CSRF) veri silme/yazma — ✅ DÜZELTİLDİ
`requireSameOrigin` yalnızca 6 uçta var (`personnel/import`, `database`, `settings`,
`backup/[id]`, `backup/folder`, `update/*`). **15 yazan uçta hiç yok:**

`announcements (POST/PATCH/DELETE)`, `backup (POST/DELETE)`, `departments (POST/PATCH/DELETE)`,
`leaves (POST/PATCH/DELETE)`, `overrides (PUT)`, `personnel (POST/PATCH/DELETE)`,
`roster/cell (PUT)`, `roster/columns (POST/PATCH/DELETE)`, `roster/draft (POST)`,
`schedules (POST/PATCH/DELETE)`, `swaps (POST/PATCH/DELETE)`, `templates (POST/PATCH/DELETE)`,
`templates/apply (POST)`, `templates/process (POST)`, `timesheet (PUT/DELETE)`.

**Kanıt (canlı sunucuda doğrulandı):** `Origin: https://kotu-site.example` ve
`Content-Type: text/plain` ile gönderilen bir `DELETE /api/backup` isteği **200 döndü ve
yedek kaydını sildi**. `text/plain` "simple request" olduğu için tarayıcı preflight yapmaz;
`Content-Type: application/json` gereksinimi tek başına savunma değildir.

**Etki:** Kurum bilgisayarında panel açıkken, ziyaret edilen herhangi bir web sayfası
puantaj/nöbet/izin verilerini değiştirebilir, yedekleri silebilir. (CORS başlığı yok,
saldırgan yanıtı *okuyamaz* — ancak yazabilir/silebilir.)

**Çözüm:** Mutating tüm uçların ilk satırına `requireSameOrigin(request)` ekleyin
(veya bir `middleware.ts` ile `/api/**` üzerinde PUT/PATCH/POST/DELETE'u merkezi denetleyin).

### K-2 · `pg.Pool` için hata yakalayıcı yok → panel süreci çökebilir — ✅ DÜZELTİLDİ
`src/db/index.ts:12-16` havuzu oluşturuyor ama `pool.on("error", …)` dinleyicisi tanımlı değil.
`pg` dokümantasyonu: boştaki (idle) bir client hata verdiğinde Pool `error` olayı yayar ve
**yakalayıcı yoksa hata `uncaughtException` olarak fırlatılır.**
Windows paketinde PostgreSQL panel tarafından yönetildiği için (uykuya geçme, servis
yeniden başlatma, güncelleme sırasında Postgres durdurma) bu senaryo gerçekçidir ve
sonucu "Personel26'ya ulaşılamıyor" olur.

**Kanıt:** İnceleme sırasında sunucu günlüğüne `⨯ uncaughtException: error: …` yansıdı
(bu tetikleyici yerel test köprümüzden geldi; eksik olan savunma gerçek).

**Çözüm:**
```ts
pool.on("error", (err) => console.error("[db] boşta bağlantı hatası:", err.message));
```

---

## 3. Yüksek

### Y-1 · Puantaj saatlerinde alt/üst sınır yok
`src/app/api/timesheet/route.ts:35` — `Number(hoursWorked) || 0`.
**Kanıt:** `PUT /api/timesheet {hoursWorked:-8}` → **kayıt `-8` olarak yazıldı**;
`999` → `999` yazıldı. Haftalık/aylık toplamlar ve Excel çıktısı bu değeri olduğu gibi kullanır.
(`NaN`/metin → 0'a düşürülmesi doğru.)
**Çözüm:** `0 ≤ saat ≤ 24` aralık kontrolü + `entryDate` için `^\d{4}-\d{2}-\d{2}$` ve
gerçek tarih doğrulaması; geçersizse 400 + kullanıcı dilinde mesaj.

### Y-2 · Vardiya saatleri doğrulanmıyor → tek günde 74,15 saat
`src/lib/server/roster.ts:63` (`addColumn`) ve `src/lib/server/roster.ts:85` (`updateColumn`)
`startTime`/`endTime` değerini **biçim denetimi olmadan** kaydediyor;
`src/lib/shared.ts:333` (`normalizeTemplateColumns`) de aynısını yapıyor.
**Kanıt (uçtan uca):** `startTime:"25:00", endTime:"99:99"` ile şablon oluştur →
`POST /api/templates/apply` → nöbet sütunu oluşur → hücreye atama →
**puanjanta `74,15` saat yansır** ve CSV/Excel çıktısına taşınır.
Arayüz `<input type="time">` kullandığı için elle zor; ancak API, Pages köprüsü ve
şablon/Excel ile gelen veri üzerinden ulaşılabilir.
**Çözüm:** `parseShiftRange` içinde `^([01]\d|2[0-3]):[0-5]\d$` doğrulaması ve
`addColumn`/`updateColumn`/`normalizeTemplateColumns` çağrılarında ortak bir
`isValidClock()` bekçisi.

### Y-3 · Reddedilen izin tek adımda yeniden onaylanabiliyor (onay akışı ihlali) — ✅ DÜZELTİLDİ
`src/app/api/leaves/route.ts:44` (`approve-stage`) durum kontrolü yapmıyor;
`src/lib/shared.ts:452` `nextStage("DONE") → "DONE"` döndürüyor.
**Kanıt:** onayla(3 adım) → REJECT → tek `approve-stage` → **durum yeniden `APPROVED`**,
aşama `DONE`. Yani Müdür reddettikten sonra herhangi bir istemci/ekran tek tıkla
onaya döndürebiliyor; üstelik izin puantaja tekrar yazılıyor.
**Çözüm:** `if (current.status !== "PENDING") return 400`; `approvalStage === "DONE"` iken
onay adımı reddedilsin; izin bakiyesi/düşümü de buna göre korunsun.

### Y-4 · `personel-lookup`: ikinci faktör yok ve hız sınırı yok
`src/app/api/personel-lookup/route.ts:71` — "yalnızca TC" modu, TC'yi bilen herkese
o kişinin **nöbet, izin (gerekçe dâhil), puantaj ve bakiye** verisini veriyor.
Ayrıca README "şifresiz … (TC + soyad doğrulamalı, **hız sınırlı**)" diyor;
**deponun hiçbir yerinde hız sınırı yok** (grep: `rate-limit|throttle` → 0 sonuç).
**Kanıt:** art arda 30 istek → hepsi `200`.
**Ek risk:** `tcNo` için veritabanında **unique kısıtı yok**; `POST /api/personnel`
mükerrer TC'yi kabul ediyor (içe aktarma route'u ise mükerrer TC'yi "duplicate" sayıyor —
iki yol tutarsız). Bu durumda sorgu `.limit(2)/limit(5)` ile **ilk eşleşeni** döndürdüğünden
bir kişi başkasının kaydını görebilir.
**Çözüm:** (a) TC+soyad veya TC+doğum tarihi gibi ikinci faktörü zorunlu tutun;
(b) IP bazlı basit bir hız sınırı (ör. 10 istek/dk) ekleyin;
(c) `personnel.tcNo`'ya unique index + `POST/PATCH /api/personnel`'de 11 hane ve
mükerrerlik kontrolü (`personnel-import.ts:38`'deki TC doğrulaması yeniden kullanılabilir).

### Y-5 500 yanıtları ham SQL ve iç hata metnini müşteriye sızdırıyor
**Kanıt:** `POST /api/leaves {startDate:"2027-02-30"}` →
`500 {"error":"Failed query: insert into \"leave_requests\" (\"id\", \"personnel_id\", … params: "}`;
`GET /api/timesheet?year=abc` → aynı biçimde tam sorgu metni;
bozuk JSON gövdesi → `500 {"error":"Expected property name or '}' in JSON at position 1"}`.
Bu metinler arayüzde kırmızı uyarı olarak **son kullanıcıya** gösteriliyor.
**Çözüm:** Route'ları iki katmana ayırın: beklenen girdi hataları → 400 + Türkçe mesaj;
bilinmeyen hatalar → jenerik mesaj + ayrıntı yalnızca `console.error` ile sunucu günlüğüne.
Ortak bir `apiError(e, fallbackMsg)` yardımcı fonksiyonu 20'yi aşkın `catch` bloğunda
tek satıra iner.

---

## 4. Orta

### O-1 · Dokümante edilen npm betikleri `package.json`'da yok
`npm run pages:build`, `npm run pages:serve`, `npm run pages:test` — `WEB-YAYINLAMA.md:55-63`,
`next.config.ts:13`, `scripts/pages-build.mjs:15-16,165`, `scripts/pages-serve.mjs:5,24`
dosyalarında geçiyor; **`package.json` betiklerinde tanımlı değil** →
"Missing script: pages:build" hatası veriyor.
**Çözüm:**
```json
"pages:build": "node scripts/pages-build.mjs",
"pages:serve": "node scripts/pages-serve.mjs",
"pages:test":  "node scripts/pages-smoke-test.mjs"
```

### O-2 · 9 okuma ucu `try/catch` dışına bırakmış → JSON olmayan 500
`announcements (GET)`, `backup (GET)`, `backup/[id] (GET)`, `backup/folder (GET)`,
`personnel (GET)`, `personnel/avatar/[id] (GET)`, `roster/columns (GET)`, `swaps (GET)`,
`templates (GET)`, `update/status (GET)`.
**Kanıt:** `GET /api/roster/columns?dept=x&year=1&month=2` → `500` ve **boş gövde**
(istemci `res.json()` içinde patlar, kullanıcı "beklenmeyen hata" görür).
`GET /api/personnel/avatar/abc` de aynı. UUID parametre doğrulaması
`backup/[id]` route'unda var; diğerlerinde yok — deseni tümüne taşıyın.

### O-3 · `dependencies` içindeki geliştirme araçları
`puppeteer` (yalnızca `scripts/*-browser.mjs` ve `e2e-local.mjs`) ve `esbuild`
(yalnızca `scripts/pages-build.mjs` / `scripts/lib/bridge-bundle.mjs`) **prod**
bağımlılıklarında duruyor. README'yı izleyen bir geliştirici `npm install` çalıştırdığında
gereksiz yere ~180 MB Chrome indirir; CI bunu `PUPPETEER_SKIP_DOWNLOAD=1` ile örtüyor.
**Çözüm:** ikisini `devDependencies`'e taşıyın.

### O-4 · CI `npm install` kullanıyor, `npm ci` değil
`pages.yml`, `validation.yml`, `windows-test.yml`, `windows-release.yml` → `npm install`.
Kilit dosyası yok sayılabilir/arşivlenebilir ve `next: ^16.3.7` gibi caretlar sürüm
kaymasına izin verir (inceleme sırasında `node_modules` 16.4.5 → 16.5.3'e kaydı;
`package-lock.json` 16.4.5 sabitliyor). Üretim paketi üreten bir iş akışında bu
gereksiz bir değişken.
**Çözüm:** workflow'larda `npm ci`; `next`'i de kilit sürümünde sabitleyin.
Ayrıca `package.json`'a `"engines": { "node": ">=24" }` ekleyin (README Node 24+ diyor,
zorlayan bir şey yok).

### O-5 · Girdi doğrulama boşlukları (verisi bozuk ama sessiz kayıtlar)
- `POST /api/leaves`: var olmayan `personnelId` → 500; `leaveType` serbest metin
  (`KEYFI` kabul edildi); aynı personelin **kesişen izinleri** engellenmiyor;
  `annualLeaveBalance` bakiyesi kontrol edilmiyor.
- `POST /api/personnel`: TC doğrulaması/mükerrerlik yok (bkz. Y-4).
- `POST /api/templates`: `slots` içeriği doğrulanmadan jsonb olarak saklanıyor (bkz. Y-2).

---

## 5. Düşük / kozmetik

- **D-1** `package.json` → `"name": "nextjs-postgresql-template"`. Şablon artığı;
  Windows paket adıyla/`ProductNames` ile uyumsuz. Ayrıca `"version": "1.8.6"`
  sürümün tek kaynağı olmaya devam etsin diye `next.config.ts` iyi bir iş çıkarmış.
- **D-2** README özellik satırında "örnek veriler (3 servis, **15 personel**…)" deniyor;
  tohumlama artık **25–27 personel** (DESTEK grubu eklenmiş) üretiyor.
- **D-3** `OKU-BENI.txt` bir zip taşıma iş akışını anlatıyor ("GITHUB'DAN SILINECEK:
  `drizzle.config.json`") ve depoda ölü dosya olarak duruyor; güncel kurulum
  dokümanlarıyla çelişiyor. Silmek ya da README'ya taşımak en doğrusu.
- **D-4** README'deki clone adresi `https://github.com/KULLANICI/personel26.git`
  şablonunda kalıyor; `app-info.ts` gerçek depoyu (`CehennemGibiyim/Personel26`) biliyor.
- **D-5** `next start`, `output: "standalone"` ile uyumsuz uyarısı veriyor;
  `scripts/run-with-server.sh` zaten `.next/standalone/server.js`'i tercih ediyor —
  tek satırla uyarı kaldırılabilir.

---

## 6. Önerilen düzeltme sırası

1. ~~**Hemen:** tüm mutating route'lara kaynak denetimi (K-1) + `pool.on("error")` (K-2).~~
   **YAPILDI** — `src/lib/server/guard.ts` ve `src/db/index.ts` (commit `cbb4784`).
2. **Bu haftada:** saat/veri doğrulama katmanı — `isValidClock`, `isValidIsoDate`,
   `0 ≤ saat ≤ 24`, `tcNo` 11 hane + unique index (Y-1, Y-2, Y-4, O-5).
3. ~~**Bu haftada:** `approve-stage` durum bekçisi.~~ **YAPILDI** — artık yalnızca
   `PENDING` talep onaylanır (409). Kalan iş: izin **bakiyesi** kontrolü (Y-4 ile birlikte).
4. **Kısa vadede:** ortak `apiError()` ile hata metni sızıntısını kesme (Y-5) ve
   eksik `try/catch` + UUID doğrulaması (O-2).
5. **Bakım:** `pages:*` betikleri, `devDependencies` düzeni, `npm ci` + `engines` (O-1…O-4),
   doküman tazeliği (D-1…D-5).
6. ~~**Test borçlusu:**~~ **KISMEN YAPILDI** — K-1 ve Y-3 için 14 regresyon kontrolü
   `scripts/test-server-smoke.mjs` içine eklendi (30 → 44). Y-1, Y-2, Y-4 ve Y-5
   kontrolleri hâlâ eklenmeyi bekliyor.

---

## 7. Doğrulama ortamı ve sınırlandırmalar (dürüst not)

- Sunucu tarafı testler gerçek bir PostgreSQL yerine **PGlite 0.5.17 (PostgreSQL 17/18 WASM)**
  TCP köprüsüyle (`pglite-server`) yapıldı; gömulu `.next/standalone/server.js`
  çalıştırıldı ve `TZ=Europe/Istanbul` kullanıldı. Uygulama mantığı/API sonuçları bu
  ortamda geçerlidir; `pg` sürücüsüne özgü tuhaflıklar (ör. "portal … does not exist")
  köprünün sınırlamasıdır, **proje hatası olarak raporlanmamıştır**.
- **Tarayıcı testleri çalıştırılamadı** (17 betik): sandbox'ta Chrome ikonu yok ve
  indirme adresine ağ izni yok. `validation.yml` bu testleri gerçek Chrome ile koşuyor;
  arayüz tarafındaki bulgular bu raporda **yer almıyor**.
- `xlsx` bağımlılığı `cdn.sheetjs.com` adresinden geliyor; sandbox yalnızca
  `github.com / registry.npmjs.org / pypi.org` gibi birkaç anaftara izin veriyor.
  Araçları koşabilmek için `package.json`'da geçici olarak registry sürümüne çevrildi;
  **`package.json` ve `package-lock.json` inceleme sonunda orijinal hâline geri
  yüklendi** (`git status` temiz). Depo kodunda hiçbir değişiklik yapılmadı.
- Yoklama betikleri `.artifacts/` altında (gitignore kapsamında, depoya girmez):
  `pglite-tcp.mjs`, `probe.mjs`, `probe2.mjs`, `probe3.mjs`.
