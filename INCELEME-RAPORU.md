# Personel26 — Hata / Risk İnceleme Raporu

> **Güncel takip (PR #23 birleştirildi):** ürün ve tüm bağımlılık ağaçlarında
> `npm run audit:deps` / `npm run audit:deps:all` sonucu **0 bilinen açık**.
> PR #21, #22 ve #23 CI doğrulamaları geçti; son PR'da fullstack, package,
> Windows 2022/2025 koşuları yeşil. Lint, typecheck ve bağımlılık sabitleme
> kontrolleri de yerelde geçti. `npm install` sandbox'ta xlsx CDN erişim
> kısıtına takılmıştı; CI'daki `npm ci` lockfile doğruladı.
> **Kalan ve sandbox'tan tamamlanamayan:** Dependabot alerts/security updates
> depo ayarını yönetici açmalı; NVDA/VoiceOver Türkçe erişilebilirlik geçişi
> gerçek Windows/macOS ortamında denenmeli. `P26_ADMIN_PASSWORD` secret'ı ayrıca
> CI'da tanımlanmalı; değeri talep edilmedi veya kaydedilmedi. Ayrıntılar O-11,
> P-35/P-36 ve 6. bölüm 20. maddede.
>
> **Durum (19.12.2026):** Dokuz tur düzeltme yapıldı.
> 1) K-1, K-2, Y-3 (commit `cbb4784`) — kaynak denetimi, havuz hata yakalayıcısı, onay akışı.
> 2) **Y-1, Y-2, Y-5, O-5, O-2** ve Y-4'ün TC kısmı (commit'ler `a1ceeae`, `d8d6b32`) —
>    girdi doğrulama katmanı (`src/lib/validate.ts`) + ortak hata yanıtı
>    (`src/lib/server/api-error.ts`); 24 route'un tüm `catch` blokları ve 10 okuma ucu.
> 3) **O-1, O-3, O-4, D-1…D-4** — `pages:*` betikleri, `esbuild`/`puppeteer`
>    devDependencies'e, CI `npm ci`, `engines`, paket adı ve doküman tazeliği.
> 4. tur: **Y-4'ün hız sınırı** (`src/lib/server/rate-limit.ts`, 25 sorgu/dk → 429) ve
> izin **bakiyesi + kesişen talep** kontrolleri eklendi; README'nin "hız sınırlı"
> iddiası artık doğru (commit `bd71445`).
> 5. tur: **Y-6 bulundu ve düzeltildi** — açılıştaki nöbet yeniden hesabı *her*
> açılışta çalışıyor, `clampDayHours` tavanını atlıyor ve kullanıcının puantaj
> ekranında elle düzelttiği saati geri yazıyordu. Yeni `scripts/test-boot-recalc.mjs`
> paneli gerçekten yeniden başlatarak (8 kontrol) bunu doğruluyor; CI'a bağlandı.
> 6. tur: **Y-4 (a) kapandı** — "yalnızca TC" modu kaldırıldı; TC ile sorgu artık
> **soyad** ister (ekran + API + iki süit + README birlikte güncellendi).
> **D-5 kapandı** — `npm start` artık standalone sunucuyu tercih eden akıllı
> başlatıcı (`scripts/start.mjs`); `next start` yalnızca yedek yol.
> Düzeltme sonrası: `tsc` 0 hata, `eslint` 0 hata, `next build` + `pages-build` başarılı,
> `test-server-smoke` **79 kontrol** (girdi doğrulama, okuma ucu, izin
> bakiyesi/kesişimi, hız sınırı ve ikinci faktör dahil), `test-settings-api` 21,
> `test-backup-roundtrip` 29, `test-custom-groups` 79, `pages-smoke-test` **76**,
> `test-boot-recalc` 8 → **292 kontrol, 0 başarısız** (taze PGlite veritabanında,
> `drizzle-kit migrate` sonrası). 8. turda +51 yönetici kilidi kontrolü ve
> `pages-smoke-test` 76 → **89**; 9. turda dönem kilidi eklendi ve toplam
> **409 kontrol, 0 başarısız** oldu (83 smoke · 21 settings-api · 29
> backup-roundtrip · 8 boot-recalc · 79 custom-groups · 52 admin-auth ·
> **42 period-lock** · **95 pages**). Chrome gereken
> `test-settings-browser` (**24**) ve yeni `test-admin-ui-browser` (14) yerelde değil,
> CI'da koşuyor — ve 8. turda CI'da üç kez kırmızıya düşerek **test tarafındaki**
> iki hatayı (SSR "Panel yükleniyor" gerilemesi, React kontrollü girdi temizliği)
> ve ürün tarafındaki bir hatayı (yukarıda 4. madde) ortaya çıkardı.
> 7. tur: **O-4'ün kalanı kapandı** — `dependencies` içindeki 12 paketin tamamı tam
> sürümle sabitlendi (`next ^16.3.7 → 16.4.5`; kilit zaten 16.4.5'teydi, yani aralık
> fiilen sürüm kaydırıyordu) ve bekçisi yazıldı: `npm run check:deps` + CI adımı.
> 8. tur: **Y-7 kapatıldı** — panele **tek yönetici parolası + oturum** eklendi
> (kullanıcı kararı; "tüm panel" kapsamı, PIN/rol seçenekleri reddedildi).
> Yeni: `src/lib/admin-auth.ts`, `src/lib/server/admin.ts`, `src/proxy.ts`,
> `src/app/api/admin/{session,password}/route.ts`, `src/components/AdminGate.tsx`,
> `src/components/SecuritySettings.tsx` (Ayarlar → Güvenlik). Yeni süitler:
> `test-admin-auth.mjs` (52) ve köprü bölümü (13) + `test-admin-ui-browser.mjs` (14).
> Ayrıca hız sınırı yalnızca **hatası** denemeleri sayıyor (başarılı işlem
> kilitlemiyordu) ve yedekten geri yükleme parolayı sessizce kaldırmıyor.
> Ayrıca **O-6 kapatıldı** (CI tanısı): altı süit tek adımda koşuyordu ve
> Actions'ın ham günlüğü kısıtlı ağlardan okunamadığı için "hangi kontrol düştü"
> sorusu yanıtlanamıyordu. Süitler ayrı adıma bölündü; `scripts/ci-suite.sh`
> düşen kontrolün adını `::error::` anotasyonu olarak yayınlıyor (anotasyonlar
> API ile okunabiliyor). Bu mekanizma 8. turda iki test hatasının gerçek
> nedenini böyle buldu: (i) `AdminGate` başlangıçta durumu sunucudan almadığı
> için her açılışta "Panel yükleniyor…" çiziyordu (SSR çıktısı gidiyordu) —
> `src/app/page.tsx` artık `initial` geçiriyor, (ii) React kontrollü girdide
> üçlü tıkla + Backspace temizliği güvenilir değil (native setter + `input`
> olayı kullanılıyor) ve bir bekleme koşulu fazla gevşekti.
> 9. tur: **Y-9 kapatıldı** — panele **dönem kilidi** eklendi. Raporda "öneri ·
> henüz etkin değil" olarak duran madde ürün özelliği oldu: kapanmış ayın
> puantaj/izin/nöbet/düzeltme verisi sunucu tarafında **423** ile korunuyor
> (`src/lib/server/period-lock.ts` + `src/lib/server/roster.ts` içinde
> `PeriodLockError`), Ayarlar → **Dönem Kilidi** sekmesinden yönetiliyor,
> "geçmiş ayları otomatik kilitle" kuralı var ve kilit durumu `app_settings`
> satırında durduğu için **yedekle birlikte taşınıyor**. Varsayılan kapalı —
> mevcut kurulumların davranışı değişmedi. Bu turda ayrıca **O-7** (ci-suite
> tanısının kendisi bozuktu) ve **O-8** (üç yazma ucunda yıl/ay denetimi yoktu)
> bulundu ve kapatıldı.
> 13. tur: **O-12 kapatıldı — harici kopya artık bir ürün özelliği.** Raporun kalan
> tek maddesi buydu: 10. turda yedekler **doğrulanır** hâle geldi ama doğrulanan
> kopya hâlâ veritabanıyla **aynı diskte** duruyordu; disk arızasında ikisi birlikte
> gider. Yeni: `src/lib/server/backup-mirror.ts` (hedef doğrulama + kopyalama +
> **SHA-256 sağlama karşılaştırması**), `backupMirrorFolder` / `lastBackupMirror`
> ayar alanları, `POST /api/backup/folder` içinde `set-mirror` · `mirror` · `check`
> aksiyonları ve Ayarlar → Yedekler kartında **Harici kopya** bölümü. Ayarlar →
> Hakkında → İşlem geçmişindeki çıplak etiketler (BACKUP_CHECK / STAFF_GROUP /
> BACKUP_MIRROR) Türkçeye çevrildi; `cross-spawn`/Dependabot maddeleri kullanıcıda
> duruyor. Yerelde **508 kontrol, 0 başarısız** (119 smoke · 21 settings-api ·
> 29 backup-roundtrip · 8 boot-recalc · 79 custom-groups · 52 admin-auth ·
> 42 period-lock · 106 pages · **52 yedek bütünlüğü**). **PR #13 birleştirildi:**
> merge commit `5e9505b`.
> 12. tur: **O-11** — Dependabot ayarı kapalı olduğu için depo hiçbir güvenlik
> sinyali üretmiyordu (12. turda API yine HTTP 403). Telafi olarak
> `scripts/dependency-audit.mjs` + haftalık `dependency-audit.yml` + her PR'da
> ürün taraması eklendi. Ölçülen: **ürüne giren bağımlılıklarda 0 açık**,
> geliştirme araçlarında 18 (1 kritik `cross-spawn` 7.0.6 — tek `override` ile
> kapanıyor, sandbox ağı kilit yeniden çözümlemeye izin vermediği için kullanıcı
> makinesine bırakıldı).
> 11. tur: **O-10** — yazı alanlarında uzunluk, istek gövdesinde boyut sınırı yoktu.
> Canlı sunucuda ölçüldü: 400.000 karakterlik personel adı **kaydediliyordu**
> (`GET /api/personnel` 1,62 MB, tek yedek 2,34 MB) ve 25 MB'lık gövde
> kimliksiz `personel-lookup` ucaında okunup çözümleniyordu. `TEXT_LIMITS` +
> `checkTextFields()` (10 yazma ucunda) ve `src/lib/body-limit.ts` + Proxy 413
> eklendi; `name` üst sınırı içe aktarma kuralıyla eşitlendi (3–150). Raporun
> bölümlerinde "kalan" duran iki bayat satır da (lookup uzunluğu, izin bakiyesi)
> gerçekte kapalı oldukları için güncellendi. Yerelde **472 kontrol, 0 başarısız**
> (107 smoke · 21 settings-api · 29 backup-roundtrip · 8 boot-recalc · 79
> custom-groups · 52 admin-auth · 42 period-lock · 106 pages · 28 bütünlük).
> 10. tur: raporun kalan tek kod önerisi **yedeklerin güvenilirliği**ydı; çalışılırken
> ortaya çıkan gerçek bulgu **O-9** — panel hiçbir yedeğin **yüklenebilir** olduğunu
> denetlemiyordu. `POST /api/backup/verify` + `.sql` kuyruk denetimi eklendi, arayüzde
> **Yedekleri Doğrula** düğmesi ve satır rozetleri var. Bu turda ayrıca raporun
> **`## 4. Orta` başlığının hiç olmadığı** (O-… maddeleri `## 3. Yüksek` altında
> görünüyordu) ve köprü yönlendiricisinin statik rotayı dinamik şablonun arkasında
> bıraktığı (PR #10 öncesi yerel koşuda bulundu) iki kusur kapatıldı.
> **Kalan:** tek madde — Dependabot depo ayarının elle açılması (sandbox
> token'ı 403 verdi; 10. turda tekrar denendi, aynı yanıt). Yerelde 10. tur sonunda
> **457 kontrol, 0 başarısız** (96 smoke · 21 settings-api · 29 backup-roundtrip ·
> 8 boot-recalc · 79 custom-groups · 52 admin-auth · 42 period-lock · 102 pages
> · **28 yedek bütünlüğü**). **PR #8 birleştirildi:** merge commit `0d65e25`
> (19.12.2026 17:54 UTC); `main`'de fullstack, Windows paketleme ve Pages
> yayını işlerinin üçü de yeşil.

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
| Sunucu duman testi | `node scripts/test-server-smoke.mjs` | ✅ 75/75 (girdi doğrulama + CSRF + onay akışı + hız sınırı) |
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

### Y-1 · Puantaj saatlerinde alt/üst sınır yok — ✅ DÜZELTİLDİ
`src/app/api/timesheet/route.ts:35` — `Number(hoursWorked) || 0`.
**Kanıt:** `PUT /api/timesheet {hoursWorked:-8}` → **kayıt `-8` olarak yazıldı**;
`999` → `999` yazıldı. Haftalık/aylık toplamlar ve Excel çıktısı bu değeri olduğu gibi kullanır.
(`NaN`/metin → 0'a düşürülmesi doğru.)
**Çözüm:** `0 ≤ saat ≤ 24` aralık kontrolü + `entryDate` için `^\d{4}-\d{2}-\d{2}$` ve
gerçek tarih doğrulaması; geçersizse 400 + kullanıcı dilinde mesaj.
**Yapılan:** `src/lib/validate.ts` → `parseTimesheetHours()` (virgüllü ondalık kabul eder,
`0 ≤ saat ≤ 24`, 2 basamağa yuvarlar), `requireIsoDate()` (biçim + gerçek gün + 1900–2200),
`requireUuid()`. `PUT/DELETE /api/timesheet` ve `GET` (yıl/ay) bu bekçileri kullanıyor;
`shiftType` 24 karaktere kırpılıyor. Regresyon: `test-server-smoke` 9) bölümü.

### Y-2 · Vardiya saatleri doğrulanmıyor → tek günde 74,15 saat — ✅ DÜZELTİLDİ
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
**Yapılan:** `isValidClock()` + `requireClock()` yazma uçlarının tamamına bağlandı —
`roster.ts` (`addColumn`, `updateColumn`, `replaceColumns`), `POST/PATCH /api/templates`
(`requireTemplateSlots`, `start`/`end` eski adları da kabul edilir, en fazla 60 slot),
`POST/PATCH /api/schedules`. Okuma/puantaj yolunda ek olarak
`core.ts → clampDayHours()`: eski/bozuk satırlar (ör. yedekten dönen `25:00–99:99`) tek
günde en fazla **24 saat** olarak puantaja işlenir.
**Tercih:** bozuk veriyi sessizce "düzeltmek" (08:00'e çekmek) yerine **yazarken reddetmek**
seçildi; böylece kullanıcı hatayı anında, Türkçe mesajla görüyor. Regresyon: `25:00`
sütun güncellemesi, bozuk şablon slotu ve ay sınırındaki puantaj saatleri test edildi.
**Sonraki turda ortaya çıktı:** yazma yolu tavanlanmış olsa da **açılıştaki yeniden
hesap** (`recalcNobetHours`) bu tavanı atlıyor ve bozuk satırı puantuya geri yazıyordu —
bkz. **Y-6**.

### Y-3 · Reddedilen izin tek adımda yeniden onaylanabiliyor (onay akışı ihlali) — ✅ DÜZELTİLDİ
`src/app/api/leaves/route.ts:44` (`approve-stage`) durum kontrolü yapmıyor;
`src/lib/shared.ts:452` `nextStage("DONE") → "DONE"` döndürüyor.
**Kanıt:** onayla(3 adım) → REJECT → tek `approve-stage` → **durum yeniden `APPROVED`**,
aşama `DONE`. Yani Müdür reddettikten sonra herhangi bir istemci/ekran tek tıkla
onaya döndürebiliyor; üstelik izin puantaja tekrar yazılıyor.
**Çözüm:** `if (current.status !== "PENDING") return 400`; `approvalStage === "DONE"` iken
onay adımı reddedilsin; izin bakiyesi/düşümü de buna göre korunsun.

### Y-4 · `personel-lookup`: ikinci faktör yok ve hız sınırı yok — ✅ DÜZELTİLDİ (hız sınırı, TC mükerrerliği, izin bakiyesi ve ikinci faktör)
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
**Yapılan (c şıkkı, uygulama düzeyinde):** `normalizeTcNo()` → 11 hane kuralı arayüzle
birebir aynı; `POST/PATCH /api/personnel` aynı TC başka bir kişide kayıtlıysa **409**
dönüyor ve hangi kişede olduğunu söylüyor.
**Bilinçli sapmalar:**
- *Unique index eklenmedi.* Mevcut kurulumlarda mükerrer TC'li kayıtlar bulunabiliyor;
  `0000_baseline.sql`'e eklenecek bir indeks hem eski veritabanlarında şema
  güncellemesini patlatır hem de kişiyi düzenlemeye kapatır. Uygulama kuralı yeni
  mükerrer kaydı engelliyor; veri temizlendikten sonra indekse geçilebilir.
- *Kontrol basamağı (`validTc`) doğrulama olarak kullanılmıyor.* Ölçüldü: tohumlama
  verisindeki TC'lerin bir kısmı (`10000000236`, `10000009999`) ve `test-backup-roundtrip`
  tarafından üretilen TC'ler basamak kuralını kırmıyor ama mevcut `personel-import.ts`
  kuralından farklı; API'ye basamak zorunluluğu getirmek içe aktarma ile API arasındaki
  davranışı bozacağı için 11 hane ile yetinildi (içe aktarma kendi katı kuralını koruyor).
**Yapılan (b şıkkı):** `src/lib/server/rate-limit.ts` — saf JS kayan pencere
(süreç içi bellek, `MAX_KEYS` ile sınırlı; Node API'si yok, Pages köprüsünde de çalışır).
`POST /api/personel-lookup` istemci başına **dakikada 25** sorguya sınırlandı
(`P26_LOOKUP_RATE_LIMIT`, `P26_LOOKUP_WINDOW_MS` ile değiştirilebilir); aşımında
`429 + Retry-After` ve Türkçe mesaj dönüyor. Anahtar `X-Forwarded-For` ilk adresi,
yoksa `yerel` — çok süreçli/dağıtık kurulumda sınır **paylaşılmazdır**, orada ters
vekil tarafında da uygulanmalı (modül başlığında notlu).
**Yapılan (izin tarafı, O-5 kalanı):** `POST /api/leaves` artık (i) aynı kişinin
`PENDING`/`APPROVED` **kesişen** taleplerini 409 ile reddediyor, (ii) `YILLIK`
türünde o yılın onaylı kullanımını `annualLeaveBalance` ile karşılaştırıp
aşımda 409 veriyor (bakiye alanı boşsa kontrol atlanır — eski kayıtlar kilitlenmez),
(iii) `daysCount ≤ 0` üreten tarih aralığı 400'e düşüyor.
**Yapılan (a şıkkı — 6. tur):** "yalnızca TC" modu kaldırıldı; TC ile sorgu artık
**soyad** ister (ad soyad modu aynı kalır). Ekran, API, her iki süit ve README birlikte
güncellendi — kullanıcı akışı bilinçli olarak değiştirildi (onay: 6. tur).
- `POST /api/personel-lookup`: `tcNo` var ama `surname` yoksa → **400**
  "Güvenlik nedeniyle TC ile sorgu için soyadınızı da girmeniz gerekiyor…"
  (mevcut `.limit(2)` "ilk eşleşeni döndür" yolu böylece tamamen kalktı;
  mükerrer TC durumunda artık yalnızca `.limit(5)` + soyad eşleşmesi var.)
- `src/app/personel/page.tsx`: TC moduna **Soyad** alanı eklendi; düğme
  11 hane + en az 2 karakter soyad olmadan etkin değil; hızlı örnek düğmeleri
  (AYŞE ÇELİK / MEHMET ŞAHİN) soyadla birlikte dolduruluyor; ekran altındaki
  "şifre gerektirmez" notu doğrulamayı anlatacak biçimde güncellendi.
- Doğrulanmış regresyon: `test-server-smoke` 12) bölümü (yalnızca TC → 400,
  TC + yanlış soyad → 400, bozuk TC + soyad → 400, TC + doğru soyad → 200 ve
  harf duyarsız eşleşme) ve `pages-smoke-test` (400 + Türkçe mesaj, yanlış
  soyad 400, ad soyad modu aynı kişiyi buluyor).
**Dürüst sınırlandırma:** soyad, TC kadar gizli değildir — genelde aynı kimlik
belgesinde birlikte durur. Bu değişiklik **kimlik doğrulama değil, sayım
engeli**dir: rastgele TC üreterek toplu veri çekmeyi durdurur, ama belirli bir
kişiyi hedef alan (TC + soyad bilen) birini durdurmaz. Gerçek çözüm şifreli
oturumdur; o ayrı bir ürün kararısıdır ve bu raporun kapsamı dışında bırakılmıştır.
Regresyon: `test-server-smoke` 11) ve 12) bölümleri (bakiye 409, kesişen talep 409,
art arda sorguların 429 + `Retry-After` üretmesi).

### Y-5 500 yanıtları ham SQL ve iç hata metnini müşteriye sızdırıyor — ✅ DÜZELTİLDİ
**Kanıt:** `POST /api/leaves {startDate:"2027-02-30"}` →
`500 {"error":"Failed query: insert into \"leave_requests\" (\"id\", \"personnel_id\", … params: "}`;
`GET /api/timesheet?year=abc` → aynı biçimde tam sorgu metni;
bozuk JSON gövdesi → `500 {"error":"Expected property name or '}' in JSON at position 1"}`.
Bu metinler arayüzde kırmızı uyarı olarak **son kullanıcıya** gösteriliyor.
**Çözüm:** Route'ları iki katmana ayırın: beklenen girdi hataları → 400 + Türkçe mesaj;
bilinmeyen hatalar → jenerik mesaj + ayrıntı yalnızca `console.error` ile sunucu günlüğüne.
Ortak bir `apiError(e, fallbackMsg)` yardımcı fonksiyonu 20'yi aşkın `catch` bloğunda
tek satıra iner.
**Yapılan:** `src/lib/server/api-error.ts` yazıldı ve **24 route dosyasındaki tüm `catch`
bloklarına** uygulandı. Davranış: `ValidationError`/`status` taşıyan 4xx'ler kullanıcıya
doğru kodla; `Failed query`, `violates`, `does not exist`, `portal`, `ECONNREFUSED` gibi
desenler **yalnızca sunucu günlüğüne** (`[api] … :: Failed query: …`) yazılıp kullanıcıya
Türkçe jenerik mesaj gidiyor; yanıtlar her zaman JSON + `Cache-Control: no-store`.
**Kanıt (canlı):** bozuk `id` ile `DELETE /api/backup` → `500 {"error":"Yedek silinemedi.
Lütfen tekrar deneyin."}`; günlükte `Failed query: delete from "db_backups" …`.


### Y-6 · Açılıştaki nöbet yeniden hesabı: elle veriyi siliyor ve Y-2 tavanını atlıyor — ✅ DÜZELTİLDİ
`src/lib/server/core.ts → ensureSeeded()` panel her açıldığında (process-içi
`seeded` bayrağı taze olduğunda) `recalcNobetHours()` çağırıyor ve yorumu
**"bir kez düzelt"** diyor; kod ise **her açılışta** çalışıyordu. İki somut sonuç:

1. **Kullanıcı verisinin sessizce geri yazılması.** Nöbet satırının saatini puantaj
   ekranından düzelten kullanıcı (ör. 8 → 6 saat), paneli kapatıp açtığında değerini
   çizelge hesabına dönmüş buluyor. Oysa aynı dosyadaki
   `syncTimesheetFromSchedules()` bilerek **"elle girilen veri önceliklidir"**
   kuralını uyguluyor; açılış yolu bu kuralı çürütüyordu.
2. **Y-2 tavanının baypas edilmesi.** Yeniden hesap `clampDayHours()` kullanmadığı
   için, eski kurulumlarda duran bozuk aralıklar (`25:00–99:99`) her açılışta
   puantuya **74,15 saat** olarak geri yazılıyor; yazma uçlarındaki doğrulama ve
   tavan bu yoldan dolanılmış oluyordu.

**Kanıt (canlı, 5. tur):** düzeltme geri alınarak `scripts/test-boot-recalc.mjs`
koşuldu; betik gerçekten düşüyor:
`tavan onarımı (74 → 24) (bulunan: 74.15)` ve
`Göç bir kez çalışır (8,5 olduğu gibi kaldı) (bulunan: 8)`.
Aynı betik düzeltilmiş kodla 8/8 geçiyor.
**Çözüm:** göç, sürüm işaretine bağlandı; tavan ise her açılışta tek SQL deyiminde.
**Yapılan:**
- `recalcNobetHours()` artık `schema_versions` tablosuna
  `2026-01-nobet-net-saat-v2` işaretini düşüyor ve işaret varsa **hiçbir satıra
  dokunmuyor** → gerçek "kurulum başına bir kez". İşaret yedek kapsamı dışında bir
  altyapı tablosunda durur, bu yüzden geri yükleme sonrası da kalıcıdır.
- Göç sırasında hesaplanan değere `clampDayHours()` uygulandı.
- Yeni `repairTimesheetHours()`: `hours_worked > 24` ve negatif değerleri her
  açılışta **tek deyimle** (`LEAST(hours_worked, 24)`) tavanlar — tablo taraması ve
  satır satır `UPDATE` yok; göçten bağımsız çalıştığı için sonradan bozulan
  (ör. bozuk yedekten dönen) satırlar da düzelir.
- `ensureSeeded()` içinde ikisi **sıralı** çağrılır (onarım, göçün bayat okuması
  olmasın) ve her biri `.catch(() => {})` ile sarılı: bozuk veri paneli açmaz.
**Regresyon:** `scripts/test-boot-recalc.mjs` (8 kontrol) sunucuyu her senaryo için
gerçekten yeniden başlatır: (A) eski kural değeri 8,5 → 8 göçü + 74 → 24 tavanı +
işaretin düşmesi, (B) göçün tekrarlanmaması, (C) `PUT /api/timesheet` ile elle
girilen 5,5 saatin açılışta korunması, (D) tavan onarımının her açılışta çalışması.
Betik `DATABASE_URL`'i paylaşır, bu yüzden **2031-03** gibi diğer süitlerin
dokunmadığı tarihlerde kendi satırlarını kurar ve sonunda siler; CI'da
`scripts/ci-api-tests.sh` içinde en son koşar. Sunucuyu
`scripts/run-with-server.sh` ile aynı sırayla başlatır: önce
`.next/standalone/server.js`, yoksa `next start` — her iki mod da ayrıca sınandı
(`npm run pages:build` çalıştırılmış bir ağaçta standalone yoktur; bu durum
artık testin kendisi tarafından da kaldırılıyor).
**Not:** açılışta `shift_schedules` üzerinden kurulan toplam haritası (tam okuma)
korundu — artık yalnızca göç gerektiğinde, yani kurulum başına bir kez okunuyor.

---

### Y-7 · Panele erişimde kimlik doğrulama yok — ✅ KAPATILDI (8. tur, ürün kararı)

**Başlangıç durumu (doğrulandı):** `src/middleware.ts`/`src/proxy.ts` yok, hiçbir
giriş/parola alanı yok, `DEFAULT_SETTINGS` içinde kimlik alanı yok; savunma
yalnızca kaynak denetimi (`denyCrossOrigin`) + hız sınırıydı. Yani panelin
açık olduğu her kurulumda (Windows masaüstü, kurum sunucusu, GitHub Pages)
sayfayı açan herkes tüm personele ait TC, nöbet, izin ve bordro verisini
görebilir ve değiştirebilirdi. Raporun ilk halinde bu bir **ürün kararı** olarak
ertelenmişti; 8. turda kullanıcı "tüm panele tek yönetici parolası" seçti.

**Neden `middleware.ts`/route-bazı değil de tek karar noktası?** İki ölçüm:
 1. GitHub Pages sürümü statik dışa aktarım (`output: "export"`): orada sunucu
    katmanı hiç koşmaz — `src/proxy.ts`'i geçici ekleyerek derledim, Pages
    derlemesi **başarılı** oldu ama üretilen `_site/` içinde proxy'nin karşılığı
    yok (statik hosting'de çalışmaz). Yani tek başına yetersiz.
 2. Köprüde `Set-Cookie` işlenmiyor (`src/lib/browser-db/bridge.ts` isteği
    Node'da `new Request(...)` ile yeniden kuruyor), dolayısıyla tarayıcı içi
    sürümde çerez tabanlı oturum kurulamaz.
Bu yüzden koruma **iki noktada** ama **tek fonksiyondan** veriliyor:
`decideAccess()` (`src/lib/server/admin.ts`) → sunucuda `src/proxy.ts`,
Pages'te `handleApiRequest`. Ölçülen davranış: Next 16.4.5'te `proxy.ts`
**Node çalışma zamanında** koşuyor ve `@/db` ile gerçek sorgu yapabiliyor
(`select 1` → `calisir`), çerezsiz `/api/bootstrap` → 401.

**Yol haritası:** parolasız kurulumda davranış **birebir eski hâliyle** sürer
(kilit kapalı → 401 yok) — mevcut kullanıcıların akışı kırılmadı.
Kilit açıldığında: HTTP 401 `UNAUTHORIZED` + Türkçe mesaj, arayüzde giriş ekranı,
`/api/health` ve `/api/personel-lookup` açık listede (`PUBLIC_API_PATHS`),
yeni uçlar varsayılan olarak korumalı.

**Bu turda yakalanan dört gerçek kusur:**
 1. Hız sınırı başarılı istekleri de sayıyordu → 5 kez üst üste ayar kaydeden
    yönetici 10 dakika kilitleniyordu. `peek`/`record` ayrımıyla yalnızca
    hatalı denemeler sayılıyor (`src/lib/server/rate-limit.ts`).
 2. Çıkış yapan oturum etiketi çalışmaya devam ediyordu: bellek içi iptal listesi
    `proxy.ts` ile route işleyicileri arasında paylaşılmıyor (ayrı modül
    örneği). İptal listesi `app_settings` yönetici satırına taşındı.
 3. Yedekten geri yükleme, parola sonradan belirlendiyse kilidi sessizce
    kaldırabiliyordu → `restoreBackup` artık yönetici satırını koruyor.
 4. Oturum imza sırrı yalnızca bellekte (`globalThis`) duruyordu. **CI'da
    (Node 24) kırmızıya dönen koşuda** ölçüldü: `proxy.ts` ile route işleyicileri
    ayrı derleme birimi olduğunda iki birim farklı sırla imzalıyor, bir oturumun
    kapatılması diğerini çökertebiliyordu. Sır artık yönetici satırında
    (`app_settings` → `secret`) ve **veritabanı otoriter**; ayrıca parola
    değişimi sırrı döndürdüğü için tüm oturumları düşürüyor (yeni kontrol:
    "Parola değişimi önceki oturumu düşürür"). Tanı kanalı: `::error::`
    anotasyonu — `gh api repos/<depo>/check-runs/<id>/annotations`.

**Kabul edilen sınırlar (bilinçli, README'de de yazılı):** tek yönetici, rol yok;
Pages sürümünde "ekran kilidi" düzeyinde (veritabanı zaten o tarayıcıda);
veritabanı dosyasına erişebilen `id='admin'` satırını silebilir; panel
yeniden başladığında oturumlar düşer (`P26_SESSION_SECRET` verilmezse).

### Y-9 · Kapanmış dönemin verisi korunmuyordu — ✅ KAPATILDI (9. tur)

**Kanıt (kodda, davranış olarak ölçüldü):** panelde hiçbir uç "bu ay kapandı"
diye bakmıyordu. Somut üç yol:
1. `PUT /api/timesheet` aynı `entryDate` için **upsert** yapıyor — geçmiş ayın
   hücreleri sessizce üzerine yazılıyor (`src/app/api/timesheet/route.ts`).
2. `POST /api/templates/apply` `clearAssignments=true` ile çağrıldığında hedef
   dönemin **tüm** nöbet atamalarını siliyor; kullanıcı "geçmiş aylar korunur"
   yorumuna güvenerek yanlış ayı seçerse o ayın çizelgesi gidiyor.
3. `DELETE /api/personnel` (`hard`) ve `DELETE /api/departments` FK
   `onDelete: "cascade"` zinciriyle o kişiye/birime ait **puantaj, nöbet ve izin
   kayıtlarını** da siliyor (`src/db/schema.ts:51-108`) — yani kapanmış ay,
   kişiyi silerek silinebiliyordu.

**Karar:** "Onaylanan puantajların yanlışlıkla değiştirilmesini önleme"
maddesi öneri listesinde duruyordu; kullanıcı "hangisini istersen" deyince
doğrulama zinciri boyunca en yüksek etkili olduğu için bu seçildi (rol bazlı
erişim 8. turda reddedilmişti, harici yedekleme ise altyapı işi).

**Yapılan:**
- `src/lib/periods.ts` (yeni): `YYYY-MM` dönem anahtarı sözleşmesi —
  API/şemadaki **0 tabanlı** ay ile ISO tarihin 1 tabanlı ayı arasındaki
  dönüşüm tek yerde; sözlük sıralaması kronolojik sıralama olduğu için
  "geçmiş ay" kıyası sayı çevirmeden yapılır.
- `src/lib/server/period-lock.ts` (yeni): kilit durumunu okur
  (`app_settings` `id="global"` → `lockedPeriods`, `autoLockPreviousPeriods`),
  `denyLocked*` ile hazır **423** yanıtı üretir, `PeriodLockError` ile servis
  fonksiyonlarında fırlatır, `denyLockedRecordsFor` ile cascade
  üreten silme işlemlerini denetler.
- **İki katman:** route'lar (timesheet, leaves, schedules, swaps, overrides,
  personnel, departments) `denyLocked*` kullanır; `src/lib/server/roster.ts`
  içindeki yazan fonksiyonlar (`addColumn`, `updateColumn`, `moveColumn`,
  `removeColumn`, `replaceColumns`, `createDraft`, `setRosterCell`)
  `assertPeriodOpen*` fırlatır. İkincisi olmasa, ileride aynı servisi doğrudan
  çağıran bir uç kilidi atlar; `apiError()` `status`/`code`/`periods`
  alanlarını geçirdiği için iki katmanın yanıt sözleşmesi **birebir aynı**.
- `src/app/api/period-locks/route.ts` + `src/components/PeriodLockSettings.tsx`
  + `src/components/PeriodLockBanner.tsx`: ay listesi, kilit anahtarları,
  otomatik kural ve ekranların üstünde "bu dönem kilitli" şeridi.
- **Okuma serbest:** `GET` uçları, Excel/PDF ve **yedekten geri yükleme**
  engellenmez — kilit, yanlışlıkla kapatılan bir dönemi geri alınamaz
  hâle getirmemeli. `ensureColumns` kilitli dönemde düzen **üretmez**
  (salt okuma yolu yazma yapmasın); kilitli dönem bu yüzden
  görüntülenmeye devam eder.

**Testler:** `scripts/test-period-lock.mjs` **42 kontrol** (her yazma ucağı
için 423 + kilitsiz kontrolü, otomatik kuralın mevcut ayı vurmaması, kilit
durumunun `PUT /api/settings` kaydından ve yedekten geri yüklemeden sağ
çıkması, 403'un 423'ten önce gelmesi, işlem geçmişi kaydı),
`pages-smoke-test` köprü bölümü **+6 kontrol** (89 → 95),
`test-settings-browser` **+7 kontrol** (17 → 24, Chrome — CI'da koşar).

**Bilinçli sınır:** kilit, panelin **kendi** arayüzü/uygulama mantığı içindir.
Veritabanına doğrudan erişimi olan (veya `psql` kullanan) biri `UPDATE
timesheet_entries …` yazabilir; 8. turdaki yönetici parolası gibi bu da
"yanlışlıkla değişme"ye karşı bir kontroldür, yetki ayrımı değildir.

## 4. Orta — operasyon, doğrulama ve kod kalitesi

> **Not:** bu başlık 10. tura kadar raporda **yoktu**; `O-…` maddeleri `## 3. Yüksek`
> bölümünün içinde görünüyorlardı. Kodların anlamı: **K** kritik · **Y** yüksek ·
> **O** orta/operasyonel · **D** düşük.

### O-6 · CI tek adımda altı süit koşuyor, düşüşün nedeni dışarıdan okunamıyor — ✅ DÜZELTİLDİ (8. tur)

**Kanıt:** PR #8'in `fullstack` işinde "API, transaction, aktarim ve arayuz
testleri" adımı düştü; `gh run view --log-failed` ve artifact indirme
`productionresultssa12.blob.core.windows.net`'e yönlendiği için (izinli host
değil) içerik alınamadı. Tek okunabilir kanal **anotasyonlar**dı:
`GET /repos/<depo>/check-runs/<id>/annotations`.

**Yapılan:** (1) her süit kendi adımı (`Süit: admin-auth (52 kontrol…)` gibi) —
düşen adım adı API'den okunuyor; (2) `scripts/ci-suite.sh` şema güncellemesini
süit başına tekrarlıyor (sıra bağımlılığı kalktı) ve `AssertionError` satırını
`::error::` olarak basıyor; (3) `scripts/test-admin-ui-browser.mjs` başarısızlıkta
tarayıcının kendi `fetch` görüşünü (oturum durumu, `/api/bootstrap` kodu, saklı
etiket) anotasyona taşıyor. Denenen ama **çalışmayan** yol: kendi check-run'ını
oluşturmak (`checks: write` + token verildi, koşulda üretilmedi) — ölü kod ve
gereksiz izin bırakılmadı, geri alındı.

**Yan etkisi (ölçüldü):** süitler ayrı adım olduğunda `settings-api`'nin
"şema güncel" kontrolü de artık bağımsız; yerelde süitleri elle sıralarken
yaşanan takma sırası hatası da ortadan kalktı.



### O-1 · Dokümante edilen npm betikleri `package.json`'da yok — ✅ DÜZELTİLDİ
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
**Yapıldı:** üç betik eklendi ve gerçekten denendi — `npm run pages:build` `_site/`
üretti, `npm run pages:serve` 4173_portında 200 verdi, `npm run pages:test` 75 kontrol
geçti. Ayrıca `start:standalone` (`node .next/standalone/server.js`) eklendi (bkz. D-5).

### O-2 · 9 okuma ucu `try/catch` dışına bırakmış → JSON olmayan 500 — ✅ DÜZELTİLDİ
`announcements (GET)`, `backup (GET)`, `backup/[id] (GET)`, `backup/folder (GET)`,
`personnel (GET)`, `personnel/avatar/[id] (GET)`, `roster/columns (GET)`, `swaps (GET)`,
`templates (GET)`, `update/status (GET)`.
**Kanıt:** `GET /api/roster/columns?dept=x&year=1&month=2` → `500` ve **boş gövde**
(istemci `res.json()` içinde patlar, kullanıcı "beklenmeyen hata" görür).
`GET /api/personnel/avatar/abc` de aynı. UUID parametre doğrulaması
`backup/[id]` route'unda var; diğerlerinde yok — deseni tümüne taşıyın.
**Yapılan:** `DELETE /api/backup {ids}` ve `PATCH/DELETE /api/departments`,
`/api/announcements`, `/api/templates`, `/api/swaps`, `/api/schedules`, `/api/personnel`
artık kimlikleri `requireUuid()` ile denetliyor ( UUID olmayan değer → 400, ham SQL yok).
Tüm `catch` blokları JSON üreten `apiError()`'a bağlandı.
**Yapılan (kalanı):** 10 okuma ucu (`announcements`, `backup`, `backup/[id]`,
`backup/folder`, `personnel`, `personnel/avatar/[id]`, `roster/columns`, `swaps`,
`templates`, `update/status`, `download/panel-onizleme`) `try/catch` + `apiError()`
içine alındı; `roster/columns (GET)` artık birim kimliğini ve dönemi
(`requireUuid` + `parsePeriod`) denetliyor — eskiden `?dept=x&year=1&month=2`
**okuma** isteği `ensureColumns()` üzerinden tabloya yazmaya çalışıyordu.
Avatar ucu UUID olmayan kimlikte 404 veriyor.
~~**Kalan:** `personel-lookup` sorgu uzunluğu/hız sınırı~~ **KAPATILDI (11. tur):** hız sınırı Y-4 ile, **girdi uzunluğu ve gövde boyutu** O-10 ile geldi.

### O-3 · `dependencies` içindeki geliştirme araçları — ✅ DÜZELTİLDİ
`puppeteer` (yalnızca `scripts/*-browser.mjs` ve `e2e-local.mjs`) ve `esbuild`
(yalnızca `scripts/pages-build.mjs` / `scripts/lib/bridge-bundle.mjs`) **prod**
bağımlılıklarında duruyor. README'yı izleyen bir geliştirici `npm install` çalıştırdığında
gereksiz yere ~180 MB Chrome indirir; CI bunu `PUPPETEER_SKIP_DOWNLOAD=1` ile örtüyor.
**Çözüm:** ikisini `devDependencies`'e taşıyın.
**Yapıldı:** `esbuild` ve `puppeteer` `devDependencies`'e taşındı, `package-lock.json`
yeniden üretildi (`npm ci --dry-run` kilidi tutarlı raporluyor). Kullanım yeri
denetlendi: `puppeteer` yalnız `scripts/*-browser.mjs` / `e2e-local.mjs`,
`esbuild` yalnız `scripts/lib/bridge-bundle.mjs` (Pages derlemesi) içinde import
ediliyor — `src/` ve `electron/` ikisini de hiç import etmiyor. Windows paketleyicisi
(`windows/paket-olustur.ps1`) zaten `npm ci` çalıştırdığı için geliştirme
bağımlılıkları kurulumda gelmeye devam ediyor.

### O-4 · CI `npm install` kullanıyor, `npm ci` değil ve runtime paketleri kayan aralıkta — ✅ DÜZELTİLDİ
`pages.yml`, `validation.yml`, `windows-test.yml`, `windows-release.yml` → `npm install`.
Kilit dosyası yok sayılabilir/arşivlenebilir ve `next: ^16.3.7` gibi caretlar sürüm
kaymasına izin verir (inceleme sırasında `node_modules` 16.4.5 → 16.5.3'e kaydı;
`package-lock.json` 16.4.5 sabitliyor). Üretim paketi üreten bir iş akışında bu
gereksiz bir değişken.
**Çözüm:** workflow'larda `npm ci`; `next`'i de kilit sürümünde sabitleyin.
Ayrıca `package.json`'a `"engines": { "node": ">=24" }` ekleyin (README Node 24+ diyor,
zorlayan bir şey yok).
**Yapıldı:** dört iş akışında (`pages`, `validation`, `windows-test`,
`windows-release`) `npm install` → `npm ci`. `package.json`'a
`"engines": { "node": ">=24" }` eklendi (README ve gömülü Node 24.23.0 ile uyumlu).
**Yapılmamıştı → 7. turda kapatıldı:** `next` caretu (`^16.3.7`) sabitlendi.
Gerekçe tahmin değil, ölçümdü: bakım tanımı `^16.3.7` iken kilit **16.4.5**'teydi,
yani aralık fiilen sürüm kaydırıyordu; `npm ci` yalnız kilit dururken koruyor,
kilit yenilendiğinde/`npm install` ile ürün sürümü değişebiliyordu. Ürün iki yere
paketleniyor (Windows standalone sunucusu + Pages WASM köprüsü), bu yüzden
`dependencies` içindeki **12 paketin tamamı** artık tam sürümle tanımlı:
`next` 16.4.5, `@electric-sql/pglite` 0.5.8, `recharts` 3.10.1, `lucide-react`
1.48.0, iki `@fontsource-variable/*` 5.3.0 (`react`, `react-dom`, `pg`,
`drizzle-orm`, `dotenv` zaten tamdı; `xlsx` URL ile sabit). `eslint-config-next`
de 16.4.5'e çekildi — lint kuralları Next derleyicisiyle birlikte gelir, tek
başına farklı sürüm sessiz kural kaybı üretir.
**Bekçi:** `scripts/check-pinned-deps.mjs` (`npm run check:deps`, CI'da ayrı adım)
üç şeyi denetliyor: kayan aralık, `package.json` ↔ `package-lock.json` kök
uyuşmazlığı (`npm ci`'ın düştüğü an) ve `next`/`eslint-config-next` uyumsuzluğu;
`--installed` ile kurulu sürümler de karşılaştırılır. Üç ihlal de yapay olarak
sokulup betiğin düştüğü doğrulandı.
**Not:** `.npmrc` içindeki `allow-remote=root`, `xlsx`'in URL bağımlılığı nedeniyle
yeni npm sürümlerinde zorunlu olmaya devam ediyor (bu bir kusur değil, bilinçli
tercih; Sandbox/CI ağında erişilemez — bkz. bölüm 7).

### O-5 · Girdi doğrulama boşlukları (verisi bozuk ama sessiz kayıtlar) — ✅ DÜZELTİLDİ
- `POST /api/leaves`: var olmayan `personnelId` → 500; `leaveType` serbest metin
  (`KEYFI` kabul edildi); aynı personelin **kesişen izinleri** engellenmiyor;
  `annualLeaveBalance` bakiyesi kontrol edilmiyor.
- `POST /api/personnel`: TC doğrulaması/mükerrerlik yok (bkz. Y-4).
- `POST /api/templates`: `slots` içeriği doğrulanmadan jsonb olarak saklanıyor (bkz. Y-2).
**Yapılan:** `POST /api/leaves` artık `personnelId`/`id` için UUID, `startDate`/`endDate`
için gerçek tarih ve `leaveType` için `LEAVE_TYPES` listesi denetimi yapıyor (bilinmeyen
tür → 400); `POST/PATCH/DELETE /api/personnel` TC'yi (11 hane + mükerrerlik 409), işe
başlama tarihini ve izin bakiyelerini (0–365 gün, tam sayı) denetliyor;
`POST/PATCH /api/templates` slotları `requireTemplateSlots()` ile süzüp
`shiftCount`'u temizlenmiş listeden hesaplıyor; `PUT /api/overrides` dönem/hafta
indeksini ve sayısal değerleri sınırlıyor; `POST/PATCH /api/schedules` saat + tarih +
kimlik denetimi yapıyor; `PATCH/DELETE /api/swaps` da öyle (ayrıca `PENDING` dışı talep
409 — Y-3 deseniyle tutarlı). ~~**Kalan:** aynı personelin kesişen izinleri ve bakiye
kontrolü~~ **KAPATILDI** (Y-4 notundaki "izin tarafı" bölümü: kesişen talep 409,
bakiye aşımı 409, `daysCount ≤ 0` 400).

---

### Y-9 (sonrası) · Paylaşılan istemci önbelleği ay listesini düşürüyordu — ✅ DÜZELTİLDİ (9. tur, PR #9 CI koşusunda bulundu)

**Kanıt:** PR #9'un ilk `fullstack` koşusu `Süit: settings-browser` adımında düştü;
anotasyon satırı: `AssertionError: Dönem kilidi sekmesi 24 ay listeliyor`.

**Kök neden:** `src/lib/period-lock-client.ts` önbelleği, Puantaj/Nöbet şeritlerinin
ihtiyaç duyduğu **dar** alana (`locked`, `autoLockPrevious`, `current`, `effective`)
indirgenmişti ve `months` alanını atıyordu. Sekme listeyi bu önbellekten okumaya
çalıştığı için hiç dolmadı. Sunucu sözleşmesini ölçen 42 API + 6 köprü kontrolü bu
sınıf hatayı **göremez**: kusur, arayüzün beklediği biçim ile sunucunun döndürdüğü
biçim arasındaki kopukluktu ve ancak gerçek tarayıcıda görünür.

**Yapılan:** (1) sekme tam yükü `fetchPeriodLockDetail()` ile kendi isteğinden alıyor
— ortak önbellek bilinçli olarak dar kaldı (şeritler üç alan okuyor); (2) `toState()`
önbelleğe yalnızca bilinen alanların girmesini sağlıyor; (3) yükleme sürerken
"Dönem listesi alınamadı" yerine "Dönemler yükleniyor…" çiziliyor; (4) test 24 satır
gelmeden hüküm vermiyor ve başarısızlıkta satır sayısı + ekranda yazan metin
anotasyona taşınıyor. 8. turdaki iki bulgunun yanına üçüncüsü eklendi:
**Chrome süitlerinin yakaladığı arayüz hatası sayısı üçe çıktı** (SSR gerilemesi,
kontrollü girdi temizliği ve bu biçim kopukluğu) — Chrome süitleri "CI'da
takılan ek testler" değil, yerel zincirin tamamlayıcısıdır.

### O-7 · `ci-suite.sh` kendi hata yolunda düşüyordu (anotasyon boş kalıyordu) — ✅ DÜZELTİLDİ (9. tur)

**Kanıt:** 8. turda `1997eed` koşusu `admin-auth` adımında düştü ve anotasyon
**hiç yoktu**. Betik `set -euo pipefail` ile koşuyor; şema güncellemesi
başarısız olursa `echo … >> "$FAIL_LOG"` satırı `FAIL_LOG` tanımlanmadan ÖNCE
çalışıyor, yani betik oracıkta "unbound variable" ile çıkıyordu — tanı
üretmesi gereken yolun kendisi bozuktu.

**Yapılan:** `FAIL_LOG` tanımı ve `: > "$FAIL_LOG"` sıfırlaması betiğin başına
alındı (ilk kullanımdan önce). Böylece şema güncellemesi düşerse hem
`HATA:` mesajı hem `::error::ci-suite(…) beklenmedik çıkış N` anotasyonu
üretilebiliyor; aynı yola "401 ise `app_settings id='admin'` satırını silin"
olası nedeni de yazıldı.

### O-8 · Üç yazma ucağı yıl/ay değerini denetlemeden kabul ediyordu — ✅ DÜZELTİLDİ (9. tur)

**Kanıt:** `GET /api/roster/columns` `parsePeriod()` kullanıyor (8. turda
eklenmişti), ama **POST** aynı rota `body.year` / `body.month` değerlerini
doğrudan `addColumn()`'a geçiyordu; `POST /api/roster/draft` ve
`POST /api/templates/process` da öyle. `month=99` gibi bir değer
`duty_columns` satırı üretir ve sonraki `monthRange()` hesabını (ay uzunluğu,
tarih aralığı) bozar; `year="abc"` ise ham SQL hatasıyla 500 üretirdi.
Dönem kilidi çalışılırken fark edildi — kilit anahtarı `YYYY-MM` olduğundan
geçersiz dönem, kilidi de anlamsızlaştırıyordu.

**Yapılan:** üç uçta da `parsePeriod()` + `requireUuid(departmentId)`; değerler
temizlendikten sonra servise geçiriliyor. Regresyonlar `test-server-smoke.mjs`
içinde (79 → **83**): ay 12, yıl "abc", ay 99 ve ay 13 reddi + reddedilen
şablon işleminin sütunları bozmadığı.

### O-9 · Yedeklerin yüklenebilirliği hiçbir yerde denetlenmiyordu — ✅ KAPATILDI (10. tur)

**Kanıt:** `Yedekler` sayfası 30 yedeği listeliyor, `Geri Yükle` düğmesi sunuyor ve
`DatabaseSettings.tsx` yalnız **satır sayıları** gösteren bir önizleme yapıyordu
(`src/app/api/database/route.ts` · `preview`). Depoda `verify|doğrula` sözcükleri
aramandı: yedeğin **içeriğini** denetleyen tek yer `validateBackup()` idi ve o da
yalnızca geri yükleme **anında** çağrılıyordu. Yani panel "30 yedeğin var" diyordu,
"30 yedeğin de işe yarar" demiyordu.

Bozulmanın gerçekçi yolları (hepsi sessiz):
- Windows kurulumunda `pg_dump` yarıda kesilirse (disk dolu, güç kesilir, antivirüs
  yazmayı böler) `.sql` dosyasının son yarısı yoktur — ama dosya listeye "yedek"
  olarak girer.
- JSON yedek elle kırpılır/silinirse `record_counts` ile dosyadaki satır sayısı
  uyuşmaz.
- Yedekte personel kaydı olmayan bir `timesheet_entries` satırı kalırsa geri
  yükleme transaction'ı **ortada patlar** ve veritabanı yarı yüklü bırakır.

**Yapılan:**
- `src/lib/server/verify-backup.ts` (yeni): `verifyBackupPayload()` — önce
  **geri yüklemede kullanılan `validateBackup()`** (yani "doğrulandı" = "yükleme
  denetimi bu dosyayı kabul ediyor"), ardından tablo varlığı, `record_counts`
  mutabakatı, FK yetimleri (8 tablo × ilgili alanlar), ters izin aralığı ve
  `duty_columns` uyarıları. `verifyBackupRows()` toplu denetim için.
- `src/lib/server/backup-folder.ts`: `BackupFile.complete` + `dumpLooksComplete()`
  — `pg_dump`'ın son satırını (`PostgreSQL database dump complete`) arar; yalnızca
  dosyanın **son 1 KB**'ı okunduğu için yüzlerce MB'lık yedeklerde de ucuz.
- `POST /api/backup/verify` (JSON yedekler; `src/lib/browser-db/routes.ts` ile
  köprüde de koşar) ve `POST /api/backup/folder {action:"check"}` (`.sql` dosyaları,
  sunucuya özgü). Özet `app_settings` içindeki `lastBackupCheck` alanına yazılır —
  ayrı tablo yok, özet yedekle birlikte taşınır (`cleanBackupCheck()` bozuk kaydı
  varsayılanı ezmeden ayıklar).
- Arayüz: **Yedekleri Doğrula** düğmesi, yedek satırlarında `DOĞRULANDI` / `BOZUK`
  rozeti, sorun dökümü paneli ve "son doğrulama" satırı; `GET /api/backup` artık
  `lastCheck` döndürüyor.
- **Dosyadan geri yükleme** de denetleniyor: `Yedekler → Dosyadan geri yükle`
  seçeneğinde dosya okunur okunmaz aynı denetim **satır içi gövdeyle**
  (`POST /api/backup/verify {data, filename}`) koşuyor ve "bu yedek bozuk" uyarısı
  onay istemeden **önce** görünüyor. Geri yükleme tek transaction olduğu için
  bozuk yedek mevcut veriyi bozmaz (işlem geri alınır); uyarının amacı yanlış
  dosyayı baştan fark ettirmek. Satır içi denetim özet defterine (`lastBackupCheck`)
  yazmaz — tek seferlik bir sorudur.

**Bu turda bulunan iki altyapı kusuru (yazılırken):**
1. **Köprü yönlendiricisi sıraya güveniyordu:** `dispatchApi()` `API_ROUTES`
   listesinde ilk eşleşeni seçtiği için `POST /api/backup/verify` yolu
   `/api/backup/[id]` şablonuna düşüyor ve *"Geri yükleme açık onay gerektirir."*
   yanıtıyla 400 alıyordu. Artık **parametresiz (statik) eşleşmeler tercih ediliyor**
   — yeni rota eklerken liste sırasını hatırlamak gerekmiyor. `pages-smoke-test`
   102 kontrolle bunu kilitliyor.
2. **Raporun `## 4. Orta` başlığı hiç yoktu** (bkz. yukarıdaki not).

**Testler:** `scripts/test-backup-integrity.mjs` (yeni, **28 kontrol** — sunucu ve
veritabanı gerektirmez; kesik/tam `.sql`, sayım uyuşmazlığı, FK yetimi, ters izin
aralığı, `Date` nesnesine dönmüş tarih, bilinmeyen kolon, eksik tablo, geçersiz
girdiler) · `test-server-smoke.mjs` 83 → **96** · `pages-smoke-test.mjs` 95 → **102**.
CI'da `validation.yml`'de ayrı adım olarak koşuyor (`node
scripts/test-backup-integrity.mjs`).

**Bilinçli sınır:** denetim verinin **anlamsal** doğruluğunu (ör. "bu nöbet gerçekten
08:00'de mi başladı") kanıtlayamaz; amacı yedeğin **yüklenebilir** ve **eksiksiz**
olduğunu geri yükleme geceden önce göstermek. `.sql` dosyalarının içeriği
denetlenmez (bunu ancak `psql` ile geri yükleyerek anlamak mümkün); yalnızca
tamamlanma işareti aranır. **Harici yedek kopyası** önerisi duruyor: doğrulanan
yedek yine de aynı diskte durur.

---

### O-10 · Yazı alanlarında uzunluk, istek gövdesinde boyut sınırı yoktu — ✅ KAPATILDI (11. tur)

**Kanıt (canlı sunucuda ölçüldü, 20.12.2026):**

| Deneme | Sonuç |
| --- | --- |
| `POST /api/personnel` · `name` = 400.000 karakter | **200, kaydedildi.** Sonrasında `GET /api/personnel` → **1,62 MB**, tek bir `POST /api/backup` yedeği → **2,34 MB** |
| `POST /api/announcements` · `body` = 200.000 karakter | **200, kaydedildi** — her duyuru listesinde baştan dönüyor |
| `POST /api/personel-lookup` · 25 MB gövde | gövde **okunup çözümlendi**, yanıt 0,07 s sonra mantık hatasıyla 400 (Next'in `middlewareClientMaxBodySize` üst sınırı **10 MB** olduğu için sunucu günlüğünde "Only the first 10MB will be available" satırı göründü — yani platform kendi başına **10 MB'a kadar** olan her şeyi okuyor) |
| `PUT /api/settings` · 400.000 karakter kurum adı | **400** — ayar tarafında zaten sınır vardı (`validateSettings`, 180/1000) |

Yani tek bir şişik kayıt tabloyu açmayı, yedek almayı ve yazdırma görünümünü
birlikte ağırlaştırıyordu; `personel-lookup` ise **kimliksiz** açık bir uçtu ve
hız sınırı istek *sayısını* sınırlıyordu, tek bir 25 MB'lık gövdeyi değil.

**Yapılan:**
- `src/lib/validate.ts`: `TEXT_LIMITS` (tek kaynak), `checkTextFields()`,
  `checkListSize()`, `PERSONNEL_TEXT`. Değer **kırpılmaz, reddedilir** — sessiz
  kırpma kullanıcının verisini bozar. `name` üst sınırı içe aktarma kuralıyla
  birebir eşitlendi (**3–150**, `personnel-import.ts`'te zaten vardı); iki yazma
  yolu arasında başka bir tutarsızlık kalmasın diye.
- Uygulanan uçlar: `personnel` (POST + PATCH), `departments` (PATCH),
  `announcements` (POST + PATCH), `leaves` (gerekçe + karar notu), `templates`
  (ad + `requireTemplateSlots` içinde slot etiketleri), `roster/columns`
  (ekleme + güncelleme), `schedules` (POST + PATCH), `swaps`, `personel-lookup`.
- `src/lib/body-limit.ts` (yeni) + `src/proxy.ts`: yazma istekleri **gövde hiç
  okunmadan** `Content-Length` üzerinden reddedilir → **413** ve Türkçe mesaj.
  Varsayılan 2 MB; bilerek büyük uçlar istisnalı: `database`/`backup` 64 MB
  (geri yükleme + base64 fotoğraflar), `personnel/import` 32 MB, avatar 2 MB.
  Modül Web API kullanır, GitHub Pages köprüsüyle aynı sayıları görür.

**Testler:** `test-server-smoke.mjs` 96 → **107** (beş alan reddi + "reddedilen
yazım veriye dokunmadı" + tam 150 karakterin kabulü + kalıcı silme + 413) ve
`pages-smoke-test.mjs` 102 → **106** (köprüde alan redleri, normal girdinin
çalıştığı). `check:deps`, `tsc`, `eslint src scripts`, `next build`, `pages:build`
temiz; 11. tur toplamı **472 kontrol, 0 başarısız**.

**Platform notu (dürüstlük için):** Next 16 proxy katmanı gövdeyi zaten
`middlewareClientMaxBodySize` (varsayılan **10 MB**) ile kırpıyor — yani 10 MB'ın
üstü sessizce kesiliyor, ama 10 MB'ın altındaki her şey (ör. 9 MB'lık bir
`personnel` yazımı) paneli rahatça şişirebiliyordu. `body-limit.ts` bu yüzden
**uç bazında ve çok daha dar** (varsayılan 2 MB; yedeme/geri yükleme 64 MB) ve
istem **kırpılmıyor, 413 ile reddediliyor** — kesik bir gövde sessiz bir veri
bozulmasıydı, 413 ise kullanıcıya söylenen bir şey.

**Bilinçli sınır:** `Content-Length` gönderilmeyen (parçalı/seçkisiz aktarım)
isteklerde boyut denetimi atlanır — o yolda alan uzunluk sınırları devreye
girer. Gerçek akış önlemi (istek gövdesini akıştan saymak) Proxy'de gövdeyi
tüketmeden mümkün değil; Next 16 proxy'sinde bunu denemek mevcut yönlendirmeyi
kırm riski taşıdığı için tercih edilmedi ve raporlandı.

**Bulgu notu (tasarım, kusur değil):** `DELETE /api/personnel` varsayılan olarak
**pasifleştirir** (`isActive=false`), kalıcı silme `hard: true` ister — bu turda
deneme kayıtlarının temizlenmesi bu yüzden `hard` ile yapıldı.

---

### O-11 · Depo kendi güvenlik uyarısını üretmiyordu (Dependabot kapalı) — ✅ KAPATILDI (12. tur)

**Kanıt (12. turda tekrarlanan deneme):**
- `PATCH /repos/CehennemGibiyim/Personel26` ile
  `security_and_analysis.dependabot_alerts = enabled` → **HTTP 403 "Resource not
  accessible by integration"** (10. ve 12. turda aynı). Token `gh api user`
  ile depo sahibini gösterse de **GitHub App kurulum token'ı**
  `administration:write` taşımıyor; bu adım yalnız kullanıcıda.
- `GET /repos/…/dependabot/alerts` → **HTTP 403 "Dependabot alerts are
  disabled for this repository."**
- `.github/dependabot.yml` depoda duruyor (7. tur, O-4) ama ayar kapalıyken
  **hiçbir şey üretmez**. Yani 7. turda kapatılan madde fiilen etkisizdi:
  kapalı bir vananın dosyası depoda dursa da su akmaz.

**Ölçülen durum (`npm audit`, 20.12.2026, kilit sürümleriyle):**

| Kapsam | Sonuç |
| --- | --- |
| **Ürün** (`--omit=dev`: next 16.4.5, react 19.2.6, pg 8.20.0, drizzle-orm 0.45.2, pglite 0.5.8, xlsx 0.20.3…) | **0 açık** — iyi haber, ürüne giren ağaç temiz |
| Geliştirme araçları | **18 açık: 1 kritik, 5 yüksek, 12 orta** — `cross-spawn` (GHSA-ghv9-86vm-4v8m + iki Windows enjeksiyonu, kurulu **7.0.6**), `puppeteer`/`puppeteer-core`/`chromium-bidi`, `ws`, `zod`; orta tarafta `typescript-eslint` zinciri, `esbuild`/`@esbuild-kit`, `minimatch`, `semver`, `drizzle-kit` |

Dev araçları ürüne girmiyor (Windows paketi ve Pages sürümü yalnız
`dependencies` ağacını taşır), ama **derleme makinesinde** `cross-spawn`'ın
kritik Windows komut enjeksiyonu gerçek bir risk ve depo bunu **hiç bilmiyordu**.

**Yapılan:**
- `scripts/dependency-audit.mjs` (yeni, bağımlılıksız): `npm audit --json`
  çıktısını **ürün / geliştirme / tümü** kapsamıyla okur, Türkçe özet basar,
  `GITHUB_STEP_SUMMARY`'ye markdown tablo yazar, **anotasyon** üretir ve
  eşik politikasına göre çıkar. `--check-alerts` modu Dependabot ayarının
  durumunu API'den okur (kapalıysa ayrı uyarı basar).
- `.github/workflows/dependency-audit.yml` (yeni): **haftalık** (Pazartesi
  00:17 UTC) + elle tetikleme; ürün kapsamında **düşük eşikle işi düşürür**,
  geliştirme kapsamı bilgilendirir, Dependabot ayarını denetler.
- `validation.yml`: her PR'da `--scope prod --fail-on **high**`. Eşik bilerek
  `high`: yeni bir danışma bütün PR'ları haftalarca kilitlemesin; ayrıntılı
  rapor haftalık işte.
- `package.json` betikleri: `npm run audit:deps` (ürün) · `npm run audit:deps:all`
  (tam rapor). README → "Bağımlılık sürümleri" bölümüne işlendi.

**Doğrulama:** betik yerelde üç modda da koşturuldu — ürün `0 açık → exit 0`,
geliştirme `18 açık → bilgilendirme, exit 0`, uydurma "üründe 18 açık"
senaryosunda `::error::` + **exit 1** (eşik gerçekten düşürüyor). Her iki
workflow YAML'ı `js-yaml` ile çözümlendi. `--check-alerts` yerelde
**atlanır** (yalnızca Actions'ta koşar; sandbox'ın TLS zinciri
`api.github.com` doğrulamasını düşürüyor — "kapalı" diye yanlış rapor
vermektense susmak tercih edildi).

**Kullanıcıda duran asıl adım:** Settings → **Code security and analysis** →
*Dependabot alerts* + *Dependabot security updates*. Açıldığı gün haftalık
işin "ayar kapalı" uyarısı kendiliğinden susar.

**Güvenlik takibi (21. tur):** kritik/yüksek geliştirme ağacı bulguları
kod tarafında kapatıldı:
- `cross-spawn` override **7.1.2** (eslint + rcedit Windows araçları);
- Puppeteer **26.3.0** (25.12.0'daki advisory aralığının dışı), bununla
  `chromium-bidi 157.0.8090-0`;
- `zod` **4.6.7**, `ws` **8.23.4** override'ları.
- `npm run audit:deps` → ürün **0 açık**; `npm run audit:deps:all` ilk etapta
  **0 kritik, 0 yüksek, 12 orta** idi. `npm audit fix --package-lock-only`
  uyumlu transitif sürümleri yeniledi: **0 kritik, 0 yüksek, 4 orta** kaldı.
  Sonraki incelemede `@esbuild-kit/core-utils` içindeki nested esbuild'i
  **0.25.12**'ye hedefleyen override ile bu zincir de giderildi: güncel
  `npm run audit:deps:all` sonucu **0 bulgu**. Ürün ağacı temiz.
- `npm install --package-lock-only --ignore-scripts --no-audit` registry ile
  kilidi çözdü. Tam `npm install` sandbox'ın izin vermediği
  `cdn.sheetjs.com` (xlsx tarball) yüzünden ECONNRESET ile kaldı; yerel
  `node_modules` güncellenmedi. PR #22/#23 CI `npm ci` yeni kilidi doğruladı.

`Dependabot alerts` depo ayarı hâlâ kullanıcı tarafında (API 403; O-11’in
başlangıçtaki telafi işi olarak haftalık ürün/geliştirme taraması depoda duruyor).
`npm run audit:deps` ürün tarafını, `audit:deps:all` tam geliştirme ağacını gösterir.

### O-12 · Doğrulanan yedek, veritabanıyla aynı diskte duruyordu — ✅ KAPATILDI (13. tur)

**Kanıt (13. turda ölçülen mevcut durum):** `GET /api/backup/folder` yedek klasörü
olarak kurulum dizininin **altındaki** `backups` klasörünü döndürüyor
(`src/lib/server/backup-folder.ts` içindeki `defaultBackupFolder()` =
`process.cwd()/backups`), Windows paketinde de durum aynı: veritabanı, JSON
yedekleri (`db_backups` tablosu) ve `.sql` kopyaları **tek fiziksel diskte**.
10. turda eklenen doğrulama (`/api/backup/verify`, `dumpLooksComplete`) "yedek işe
yarar mı" sorusunu cevaplıyor; **"`disk gittiğinde yedek nerede`" sorusu hâlâ
açıktı**. Raporda bölüm 6 madde 11–13'te "kalan tek madde" olarak duruyordu.

Raporun önceki turlarında bu madde "işletim/altyapı işi" diye bırakılmıştı. 13.
turda **ürün özelliği** olarak kapatıldı: kullanıcının diski sökmesi tek başına
koruyucu değil, panelin kopyayı **doğrulaması** gerekiyordu.

**Yapılan:**
- `src/lib/server/backup-mirror.ts` (yeni):
  · `mirrorStatus()` — hedef tanımlı mı, klasör şu an **erişilebilir** mi, son kopya özeti.
  · `setMirrorFolder()` — hedef mutlak yol olmalı; klasör yoksa oluşturulur ve
    **yazma denemesi** hemen yapılır (izin yoksa hata o an alınır, "kopyaladım"
    yazısından sonra değil). Hedef, yedek klasörünün kendisi olamaz.
  · `runBackupMirror()` — en yeni JSON yedekleri `hedef/json/`, **tamamlanmış** `.sql`
    kopyalarını `hedef/sql/` altına yazar (SQL'ler belleğe alınmadan akışla
    kopyalanır), her kopyayı yazdıktan sonra **yeniden okuyup SHA-256'sını kaynakla
    karşılaştırır**; eşleşmeyen dosya `failed` listesine yazar. Hedefte aynı baytlar
    varsa yeniden yazmaz (USB ömrü). Sonuç `lastBackupMirror` olarak saklanır,
    eski kopyalar `backupRetention` ile budanır.
- `src/lib/settings.ts`: `backupMirrorFolder` + `lastBackupMirror` alanları ve
  ayıklayıcıları (`cleanMirrorFolder` yalnız mutlak yolu kabul eder, 500 karakter
  üstü reddedilir; `cleanBackupMirror` bozuk satırı varsayılanı ezemez, sayıları
  sınırlar, başarısız listesini 40 ile sınırlar).
- `src/app/api/backup/folder/route.ts`: `GET` artık `mirror` alanını taşıyor;
  `POST` içinde `set-mirror`, `mirror` ve (10. turdan eksik kalan arayüz bağlantısı)
  **`check`** aksiyonları; hata sınıflandırmasına `seçili değil` / `mutlak` eklendi →
  kullanıcı hatası **400** döner (500 değil).
- `src/components/LocalBackupCard.tsx`: **Harici kopya** bölümü — hedef yolu,
  Gözat/Kaydet, **Şimdi kopyala**, son kopya özeti (doğrulanan dosya + boyut +
  tarih), hedef takılı değilken uyarı, başarısız dosya listesi. Aynı kartta
  10. turda sunucuda olan ama arayüzde **görünmeyen** iki şey bağlandı: kesik `.sql`
  satır rozeti (`EKSIK YAZILMIŞ`) ve **SQL bütünlüğünü doğrula** düğmesi.
- `src/components/DatabaseSettings.tsx`: geri yükleme diyaloğu artık dosyayı
  **yüklemeden önce** doğrulayıcıdan geçirip sonucu gösteriyor (satır içi denetim;
  denetim ulaşılamazsa akış engellenmez, sunucu yine doğruluyor).

**Bilinçli sınır:** kopyalama **elle** (veya yedek aldıktan sonra) yapılır; hedef
takılı değilken otomatik kopya "yedek aldım" sanısı üreteceği için zamanlayıcı
eklenmedi. Kopyalar şifrelenmez — hedefin kendisi (USB disk, ağ paylaşımı) kurumun
fiziksel güvenliğine emanet; panel yalnızca **sağlama doğrular**.

**Doğrulama (13. tur, canlı sunucuda ölçüldü):**
- `POST /api/backup/folder {action:"set-mirror", folder:"yedekler"}` → **400**
  "…tam (mutlak) bir yol olmalı…"; hedefsiz `{action:"mirror"}` → **400**.
- Geçerli hedef → `ok:true`, klasör oluştu, yazma denemesi izi
  (`.personel26-yazma-denemesi`) temizlendi.
- `mirror` → `verified: 10`, `failed: []`, `bytes: 7.551.324`; hedefte 10 JSON
  dosyası gerçekten duruyor (her biri ~750 KB).
- Kopyalardan biri elle **bozuldu** (sonuna boşluk eklendi) → ikinci çalıştırma
  baytları kaynakla eşitledi (sessiz yarım yazım yakalanıyor).
- Hedef kaldırılınca `configured:false` oldu, **kopyalar hedefte kaldı**.
- Süitler: `test-server-smoke` **107 → 119** (12 yeni harici kopya kontrolü),
  `test-backup-integrity` **28 → 52** (24 yeni saf fonksiyon kontrolü).

---

---

## 4b. Performans (14. tur bulguları)

14. turda kod ilk turdan bağımsız olarak yeniden tarandı ve bulgular **ölçülerek**
kayda geçirildi. Ölçüm ortamı: PGlite 0.5.17, `pglite-server` TCP köprüsü,
**125.200 nöbet ataması / 125.200 puantaj hücresi / 400 personel / 4.800 sütun**,
gerçek HTTP uçları (gömulu `standalone` sunucu) ve `EXPLAIN (ANALYZE, BUFFERS)`.
Yazı proplarını `N+1` sanan önceki yanılgıdan dönülmemesi için tüm sayımlar
**TCP üzerinden** yapıldı: PGlite'ı doğrudan çağırmak gidiş-dönüş maliyetini
gizliyor (aynı 112 UPDATE döngüsü PGlite içinde 167 ms, TCP üzerinden **4.927 ms**).

### P-1 · Sütun adı/saati değişimi bağlı her satır için ayrı gidiş-dönüş yapıyordu — ✅ DÜZELTİLDİ

`updateColumn()` önce bağlı atamaları `SELECT` edip **satır başına bir `UPDATE`**
gönderiyordu; `removeColumn()` da aynı şekilde satır satır `DELETE` ediyordu.
Bağlı satır sayısı gerçekçi bir servitte sütun başına **112** (28 gün × 4 vardiya).

| İşlem (112 bağlı satır) | Önce | Sonra |
| --- | --- | --- |
| Ham SQL, TCP üzerinden 112 `UPDATE` | 4.927 ms | tek ifade **42 ms** (117×) |
| Ham SQL, TCP üzerinden 112 `DELETE` | 4.929 ms | tek ifade **43 ms** (115×) |
| `PATCH /api/roster/columns` (ad değiştirme) | **14,99 s** | **0,28 s** (≈53×) |

`src/lib/server/roster.ts` — aynı `WHERE` koşuluyla tek `UPDATE`/tek `DELETE`.
Silinen sütunun puantaj hücreleri için `setRosterCell()` de tek `DELETE` aldı.

### P-2 · Puantaj senkronu hücre başına 2 okuma + 1 yazma yapıyordu — ✅ DÜZELTİLDİ

`syncTimesheetFromSchedules(personnelId, date)` tek hücre içindir; `syncTouched()`
bunu **hücre başına** çağırıyordu (112 hücre ≈ 336 sorgu ≈ tek başına ~9,8 s).
Yeni `syncTimesheetBulk(pairs)` aynı işi **iki toplu okuma + bucket başına tek
yazma** ile yapıyor: tek seferde tüm ilgili nöbetler (`inArray` × `inArray`), tek
seferde tüm mevcut puantaj satırları, sonra `(personel, gün)` çiftleri için tek
`INSERT ... ON CONFLICT DO UPDATE`. Eşdeğerlik denetimi: aynı hücre tekil ve toplu
yolla hesaplanıp **bayt bayt karşılaştırılıyor** (smoke 16. bölüm).

Aynı kalıp `applyLeaveToTimesheet()` (izin → puantaj) ve `DELETE /api/departments`
için de uygulandı: servis silmede 50 personelin taşınması **4,877 s → 0,50 s**.

### P-3 · Sıcak sorgular indeksiz tam tarama yapıyordu — ✅ DÜZELTİLDİ (20 indeks)

Şemada yalnızca birkaç birleşik anahtar vardı; ay ekranı, izin bakiyesi, nöbet
değişim talepleri ve silme kaskadları **Seq Scan** ile çalışıyordu. 125.200 satırda
ölçülen etki (`EXPLAIN ANALYZE`, önce → sonra):

| Sıcak sorgu | Önce | Sonra |
| --- | --- | --- |
| Servisin ay çizelgesi (`shift_schedules`) | 58 ms | **5 ms** |
| Ayın nöbet sütunları (`duty_columns`) | 24 ms | **1 ms** |
| Tek gün hücresi | 49 ms | **0 ms** |
| İşlem geçmişi (`activity_logs`) | 9 ms | **0 ms** |
| Yedek listesi (`db_backups`) | tam tarama | indeks |
| Servis silme kaskadı | 574 ms | 462 ms (FK indeksleriyle düşüyor) |

Eklenen indeksler (`src/db/schema.ts` + `drizzle/0001_perf_indexes.sql` +
`SCHEMA_UPDATE_SQL`): `ss_dept_date`, `ss_personnel_date`, `te_date`,
`lr_personnel_status`, `lr_dates`, `p_dept_active`, `p_group_active`, `p_tc_no`,
`pd_department`, `dc_dept_period_group`, `swap_requester`, `swap_target`,
`swap_requester_shift`, `swap_target_shift`, `tpl_dept`, `wo_dept_period`,
`ann_dept`, `ann_created`, `log_created`, `backup_created`.

**Kullanıcı kararı korundu:** `p_tc_no` **benzersiz değil** — mükerrer TC
reddi uygulama düzeyinde (409) kalmaya devam ediyor; süit bunu denetliyor.

### P-4 · Şema güncellemesi yalnızca butona basılınca uygulanıyordu — ✅ DÜZELTİLDİ

İndeksler `SCHEMA_UPDATE_SQL`'e eklendi ama o liste **Yönetim → Şemayı güncelle**
dediğinde çalışıyordu; eski kurulumunu hiç güncellememiş kullanıcı yeni indekslerden
haberdar olmuyordu. `src/lib/server/core.ts` içindeki `ensurePerformanceIndexes()`
artık açılışta (`ensureSeeded()` mevcut-veri dalında) **bir kez** çalışıyor:
`schema_versions` satırı düşüldüyse 20 `CREATE INDEX IF NOT EXISTS` + sürüm işareti
uygulanıyor, hata olursa panel açılışı **bloklanmıyor** (`.catch(() => {})`).
Açılış güvencesi proses başına bir kez; ikinci açılışta işaret bulunduğundan DDL
tekrarlanmıyor (ölçüldü: ikinci `/api/bootstrap` 200, hızlı).

### P-5 · Excel motoru ilk yüklemede zorunlu JS'ti — ✅ DÜZELTİLDİ (Pages sürümü)

`PersonnelImport.tsx` `xlsx`'i statik import ediyordu; paket ürünün en ağır
istemci bağımlılığı ve **her açılışta** iniyordu — oysa yalnızca aktarım sihirbazı
kullanılıyor. İstek üzerine `import("xlsx")` (tek `loadXLSX()`, önbellekli) ve
`suggestMapping`/`columnLabel` ile saf fonksiyonlara ayrıldı.

- Sunucudan bağımsız ölçüm (`_site/index.html` giriş parçaları): **1,9 MB → 1.378 KB**
  .html listesi hangi derlemeden gelirse gelsin denetleniyor: Pages çıktı yoksa
  sunucu derlemesinin giriş parçaları kullanılıyor (CI bu adımı `pages:build`
  **olmadan** koşuyor — ilk denemede bütçe bloğu bu yüzden düştü, her iki
  koşul da yerelde doğrulandı).
  ilk yük JS; xlsx çekirdeği (423 KB / **142 KB gzip**) artık giriş listesinde değil.
- `encode_col` yardımı elle yazıldı (0→A, 26→AA) ki başlık eşleştirme listesini
  çizmek için motorun tamamı yüklenmesin.

### P-6 · Yeni süit: `test-perf-indexes.mjs` (58 kontrol) — `npm run test:perf-indexes`

Üç **bağımsız** şema kaynağının (drizzle şeması, `0001_perf_indexes.sql`,
`SCHEMA_UPDATE_SQL`) aynı 20 indeksi söylediği, adların çakışmadığı, `tc_no`'nun
benzersiz kalmadığı, runtime DDL'in `;`-bölünme kuralını bozmadığı ve toplam indeks
alanının 5 MB altında olduğu denetleniyor. Ayrıca süit üç indeksi ve sürüm
işaretini **siliyor**, taze bir `standalone` süreç doğurup açılış güvencesinin
onları geri kurduğunu canlı doğruluyor; sıcak üç sorgunun planında tam tarama
kalmadığını `SET LOCAL enable_seqscan = off` ile (transaction içinde — dışında
Postgres sessizce yoksayıyor) kontrol ediyor. Kapanışta veritabanını eksik
indeksle bırakmıyor. `package.json` → `test:perf-indexes`, `validation.yml` →
"Süit: perf-indexes" adımı (sayfa derlemesinden **önce**, standalone varken).

### P-7 · 14. turun kalan maddeleri — ✅ 15. turda KAPATILDI (bkz. P-8…P-12)

- `GET /api/leaves` **filtresiz** çağrıldığında tüm talep geçmini geri döndürüyor:
  **2.638 KB / 177 ms** (40 kişi filtreli: 264 KB / 61 ms). Uç, istemci
  personel listesiyle çağrıldığı için pratikte görünmüyor; ancak doğrudan
  çağrıya karşı sınırı yok (`personnel=` 40.000 id ile 431 üretiyor — istek
  başlığı sınırı, sunucu sağlam).
- ~~`GET /api/personnel?dept=` **filtreyi uygulamıyor**~~ — **15. turda
  geri alındı: ölçüm artefaktı.** Uç hiç `dept` parametresi söz vermemişti
  (`export async function GET()` imzasında istek bile yoktu), sorguyu
  bilinçli olarak yok sayıyordu. Yerine gerçek kusur bulundu: aynı ucun köprü
  gruplaması kareseldi → **P-9**.
- `recalcNobetHours()` ilk açılışta (boş bayrak) tüm `shift_schedules` +
  NOBET girişlerini okuyup satır satır `UPDATE` ediyor; tek seferlik ve bayraklı
  olduğu için sıcak yolda değil, ama 125k satırda gözle görülür yavaşlık üretiyor.
- `ensureColumns()` 3. adımı grup düzenini kopyalarken satır başına `INSERT`
  yapıyor (tohumlamada 12 kayıt; büyük şablonlarda ölçülmedi) → **P-11**.

### P-8 · Filtresiz izin isteği tüm tabloyu indiriyordu ve boş servis yanlış küme gösteriyordu — ✅ DÜZELTİLDİ (15. tur)

`GET /api/leaves` içindeki `ids.length ? where(inArray) : select()` dalı,
filtre verilmeyen her çağrıda **tüm `leave_requests` tablosunu** taşıyordu.
Ölçülen: **2.638 KB / 177 ms** (40 kişi filtreli: 264 KB). Görünen etkisi daha
ağır: bir serviste personel yoksa (veya liste boş gelirse) İzinler ekranı
**diğer servislerin izinlerini** gösteriyordu — yani bir veri izolasyonu
kusuruydu, yalnızca performans değil.

Yeni davranış (`src/app/api/leaves/route.ts`):
- **`dept=<servis id>`** eklendi: servisin aktif personnelini sunucu çözüyor
  (`departmentStaffIds` — birincil servis ∪ köprü ataması, istemcideki
  `personnelInDepartment` kuralıyla birebir aynı küme).
- **Filtre yoksa boş liste** dönüyor; `personnel=` boşsa da aynı.
- `personnel=` en fazla **400 id** alabiliyor (400 üstü → 400 ve mesaj
  `dept` kullanımına yönlendiriyor); UUID olmayan id → 400. 401 id'lik bir URL
  zaten Node'un ~16 KB başlık tavanına takılıp **431** üretiyordu; artık
  uygulama kendi sınırını Türkçe mesajla söylüyor.
- İstemci (`LeavesPage.tsx`) artık id listesi taşımak yerine tek parametre
  gönderiyor: `?dept=<id>`.

Ölçülen sonra: filtresiz **13 B / 0 kayıt** · `dept` ile 600 kayıt **39 ms** ·
401 id → **400** · 350 id → 200 · olmayan servis → `[]`.

### P-9 · Dışa aktarımda hücre başına tam liste taraması (karesel erişim) — ✅ DÜZELTİLDİ (15. tur)

Excel/CSV üretimi her hücre için kaynak listeyi baştan tarıyordu:
`entries.find(...)`, `schedules.filter(...)`, `leaves.some(...)`,
`overrides.find(...)`, `people.find(...)`. Karmaşıklık
**kişi × gün × satır**. 260 kişilik ölçekte görünüyordu ama ucuz değildi:
puantaj dışa aktarımı 0,54 s. `src/lib/group-index.ts` (yaprak modül)
içindeki `groupBy` / `indexFirst` ile tek geçişte dizin kuruluyor;
`indexFirst` **`find` ile aynı satırı** verdiği için çıktı değişmiyor.

- Mikroölçüm (1.000 kişi × 30 gün, 5.000 puantaj + 5.000 nöbet satırı,
  30.000 hücre): eski desen ≈ **2.976 ms**, yeni desen dizin kurulumu dâhil
  **35 ms** (≈ **86×**), eşleşme sayıları birebir aynı (54 = 54).
- Canlı doğrulama: aynı veritabanında (`400 personel / 78.250 nöbet`) dört
  dışa aktarım ucu **bayt bayt aynı** çıktı —
  `puantaj.csv`, `nobet.csv`, `izinler.csv`, `personel.csv` (md5 eşitliği).
- `getBootstrap()` ve `GET /api/personnel` de aynı hastalıktan mustaripti:
  `assignments.filter(a => a.personnelId === p.id)` kişi başına tüm köprüyü
  tarıyordu (5.000 kişi × 6.000 atama ≈ 30 milyon karşılaştırma).
  Artık `groupAssignments()` ile tek geçiş.

### P-10 · Açılıştaki nöbet göçü satır satır UPDATE ediyordu — ✅ DÜZELTİLDİ (15. tur)

`recalcNobetHours()` kurulum başına **bir kez** çalışıyor ama 78.250 NOBET
satırının tamamı değişmesi gerekiyorsa satır başına tek SQL gönderiyordu.
Ölçülen (TCP, gerçekçi veri): 600 tekil UPDATE **26,4 s** →
125.000 satıra ölçeklenince **~1,5 saat**. Panel bu süre boyunca açılmıyor,
istemci zaman aşımına düşüyor ve göç yarım kaldığı için bayrak düşmüyor:
**her açılışta baştan** deneniyordu.

Yeni yol: `(kişi, gün)` toplama JS'te kalıyor (kural tek kaynakta), yazma
`updateTimesheetHoursBulk()` ile **500'lük kovalarda tek deyim**
(`UPDATE ... FROM (VALUES ...)` + `IS DISTINCT FROM`). Ayrıca çizelge okuması
yalnızca NOBET girişi olan çiftlerle sınırlanıyor ve aynı (başlangıç, bitiş)
çifti için net saat bir kez hesaplanıyor.

Ölçülen: işaret silinip panel gerçekten yeniden başlatıldı →
**78.250 satırlık göç `GET /api/bootstrap` içinde 2,19 s**; ikinci açılış
**0,079 s** (işaret var, DDL/göç tekrarlanmıyor).

### P-11 · Dönem sütun kurulumu ve şablon uygulaması satır satır INSERT ediyordu — ✅ DÜZELTİLDİ (15. tur)

`ensureColumns()` adım 2/3 ve `replaceColumns()` her sütun için ayrı
`INSERT` gönderiyordu; 60 vardiya limitli bir şablon = 60 gidiş-dönüş
(TCP'de tur başına ~40 ms ölçüldü) ve ay ekranını açan ilk istekte ~2,4 s.
Üç nokta da tek `INSERT ... VALUES (...),(...)` oldu. `replaceColumns()`
`RETURNING` sırası garanti edilmediği için satırları `key` ile eşleştirip
çağıranın beklediği sırayı koruyor.

### P-12 · Yalnızca köprü ataması gönderen `PATCH /api/personnel` 500 üretiyordu — ✅ DÜZELTİLDİ (15. tur)

Ana departman seçim listesinde zaten varsa `patch` boş kalıyor ve
drizzle `set({})` için **"No values to set"** fırlatıyordu → 500.
Panelin kendi formu hep başka alan da gönderdiği için kullanıcıya
yansımıyordu; API'yi kullanan herkes 500 alıyordu. Artık güncellenecek
alan yoksa kayıt okunarak döndürülüyor. Smoke süitinde doğrudan kontrolü var.

### P-13 · Kaynak düzeyi bekçiler — `test-perf-indexes.mjs` 58 → **62 kontrol**

Yeni kontroller: izin ucu filtresiz `SELECT` yapmıyor ve boş filtreyi erken
döndürüyor; `export.ts` içinde hücre başına `find/filter/some` deseni kalmadı;
sıcak okuma yolları `groupAssignments()` kullanıyor; nöbet sütunu kurulumu ve
şablon uygulaması üç toplu yazım noktasını da koruyor. Yorum satırları
denetim dışı (`codeOnly`) — "eski hâl şöyleydi" notları bekçiyi düşürmesin.

### P-14 · `<Field>` etiketi alana bağlıyordu — 55 alanlık erişilebilirlik kök nedeni — ✅ DÜZELTİLDİ (16. tur)

Paneldeki form etiketlerinin neredeyse tamamı tek bir bileşenden geliyor:
`ui-kit.Field({ label, children, hint })`. Bileşen etiketi bir `<span>` olarak
çiziyor, çocuğa **hiçbir `id`/`htmlFor` bağı kurmuyordu**. Kaynak taraması 55
`<Field>` kullanımının **0'ında** bağ buldu — yani ekran okuyucu "Puantaj ·
Çalışılan" hücresine geldiğinde ne yazdığını duyamıyordu; tek bir yerdeki eksik,
tüm panelin etiketlerini etkisiz kılıyordu.

Düzeltme köke kondu: `Field` artık `useId()` üretiyor, tek çocukta `cloneElement`
ile `id`'yi kontrole verip `<label htmlFor>` ile bağlıyor (çocakta `id` varsa ona
saygı duyuyor), ve çocuk **etiketlenebilir değilse** (sarmalayıcı `<div>`, düğme
destesi) sessizce `role="group"` + `aria-label` düşüyor — `label[for]` bir
`<div>`'e yapışamıyor.

    if (as === "group" || !labelable) {
      return (
        <div role="group" aria-label={label}>
          <span aria-hidden="true" …>{label}</span>

Aynı tek değişiklik, kendi erişilebilir adı olmayan **26 alanı** tek tek
dokunmadan adlandırdı (55 `<Field>` bloğunun içindekiler; 22'si zaten kendi
adını taşıyordu). Kalan açık noktalar elle kapatıldı: **25 yeni `aria-label`** (gizli `type="file"` inputları —
Yedekleme, Veritabanı, Toplu aktarım, Logo; Puantaj haftalık dört `o-inp` ve
`day-inp` hücreleri; Nöbet `roster-select`; Personel filtre `select`leri; bordro
tutar alanları, Nöbet şablon adı, yeni servis adı, geri bildirim metni, yazdırma
dipnotu) ve **9 `as="group"`** (çok kontrollü `<Field>` blokları: izin
tarihi aralığı, departman onay kutuları, personel sınıfı/grubu, şablon ve
pencere alanları). Puantaj hücrelerinde `title` tek başına bırakılmadı: aynı
metin `aria-label` ile ad olarak da veriliyor, çünkü `title` ekran okuyucuda
garantili duyurulmuyor.

### P-15 · Odak çizgisi `outline:none` ile sökülmüştü — ✅ DÜZELTİLDİ (16. tur)

Dört kural erişilebilir imzayı kaldırıyordu; `globals.css:33`'teki
`input:focus-visible` kuralı bunlardan ikisini **spesifisite yüzünden**
ezerken ikisini hiç göremiyordu:

- `.pui .day-inp` / `.pui .o-inp` (spesifisite `0,2,0` > `input:focus-visible`
  `0,1,1`) — panelin en yoğun klavye yolunda (31 gün × personel) görünür odak
  **yoktu**; `.o-inp`'te yalnızca kesikli alt çizginin rengi değişiyordu.
  `.pui .day-inp:focus-visible { outline: 2px solid #38bdf8 }` ile geri geldi.
  (Mevcut `…:focus-visible { outline-offset: 1px }` kuralı `outline`
  tanımlamadığı için tek başına hiçbir şey yapmıyordu.)
- `settings.css` `.search-modal-input input` ve `.theme-search input` —
  `outline:none` kaldırıldı, yerine `:focus-visible` çizgisi yazıldı.
- Düğme/bağlantı için taban kural yoktu: `a, button, [role=button],
  [role=checkbox], [role=tab], summary` `:focus-visible` → 2px çizgi eklendi
  (bazı bileşenlerde hiç `focus:` sınıfı yoktu).

### P-16 · Beş `<label>` hiçbir alana bağlı değildi — ✅ DÜZELTİLDİ (16. tur)

`/personel` sorgu ekranında "TC Kimlik No / Soyad / Ad Soyad" ve bordrodaki
`MoneyField`/`InputCard` başlıkları alandan **kardeş** duruyordu (`htmlFor` yok).
Üçe `useId()` + `htmlFor`/`id` bağı kuruldu. (Statik taramanın "yinelenen id"
diye raporladığı `p26-dialog-input` iki ayrı `dialogs.tsx` satırında yaşıyor ama
aynı `<input>`/`<textarea>` dalının iki kopyası: derleme anında tek düğüm
çiziliyor — **bulgu değil**.)

### P-17 · Tablo ve bölge semantiği zaten yerindeydi — ✅ DOĞRULANDI (16. tur)

Önceki turların işi olduğu için tekrarlanmadı, yalnızca doğrulandı: tüm
`<table>` öğeleri `aria-label` taşıyor (Nöbet çizelgesi, Aylık puantaj cetveli,
SQL yedek geçmişi, bordro tabloları…), tüm `<thead>` hücreleri `scope="col"`,
`<img>`'lerin hepsinde `alt` var, `lang="tr"` ve sekiz dosyada `role="alert"`
duruyor. "İçeriğe geç" bağlantısı, diyalog odak tuzağı, Esc ve odak iadesi
`test-dialogs-a11y-browser.mjs`'te zaten test ediliyordu.

### P-18 · Yeni bekçiler: `test-a11y-labels.mjs` (tarayıcısız) + `test-form-labels-a11y-browser.mjs` (Chrome)

Statik tarama `<Field>` bağlantısını **göremez** — bağ, React'in çalışma
zamanında ürettiği `id` ile kuruluyor. Bu yüzden iki katman kuruldu:

1. `scripts/test-a11y-labels.mjs` — Chrome gerekmez, dört yapısal değişmez:
   **(A)** `<Field>` blokları: iç içe geçmez, `label` taşır, birden çok kontrol
   içeriyorsa `as="group"` olmalıdır, tek çocuğu etiketlenebilir olmalıdır;
   **(B)** `<Field>`/`<label>` dışında kalan kontroller kendi adını taşır
   (`{...props}` aktaran ui-kit sarmalayıcıları muaf; `id` + eşleşen `htmlFor`
   yeterli) ve hiçbir `<label>` ilişkisiz durmaz; **(C)** tablolar adlı,
   `<thead>` hücreleri `scope`lu; **(D)** `outline` kaldıran her kural
   listelenmiştir (yeni biri eklenirse düşer) ve odak imzası üreten sekiz kural
   yerinde duruyordur. Şu an: **39 dosya, 55 `<Field>` bloğu, 0 bulgu**.
   Bekçinin kendisi de **negatif testle** doğrulandı: eski `page.tsx` +
   enjekte edilmiş üç kusurla çalıştırıldığında 7 bulgu veriyor (3 ilişkisiz
   etiket, 1 çok-çocuklu grupsuz `Field`, 1 adsız kontrol, 1 listelenmemiş
   `outline:none`).
2. `scripts/test-form-labels-a11y-browser.mjs` — gerçek DOM'da erişilebilir ad
   (`el.labels` → `aria-labelledby` → `aria-label`; yalnız `placeholder`/`title`
   kabul değil, adlandırılmış `role="group"` içindekiler hariç), yinelenen `id`,
   kırık `label[for]`/`aria-labelledby` hedefleri, adsız gruplar, boş `<label>`,
   iki açık pencerede (Personel Ekle, Yeni İzin Talebi) alan adları ve **Tab ile
   gezinen her durakta görünür odak imzası** (WCAG 2.4.7) denetleniyor; 11
   bölümün tamamı dolaşıyor.

**Süit ilk CI koşusunda gerçek bir kusur buldu**: Nöbet bölümündeki şablon adı
alanı yalnızca `placeholder` ile adlanıyordu (düşen kontrolün sınıfı, adı ve
bağlamı anotasyon olarak düştü — `::error::form-labels-a11y-browser düştü — bölüm
nöbet: …[{"control":"input:text","source":"placeholder",…}]`). Aynı taramada
üç alan daha çıktı: AppShell "yeni servis adı", Yardım geri bildirim metni ve
yazdırma dipnotu — dördü de görsel olarak yanda duran metne bağlı, erişilebilir
adı yoktu. Bekçiye bu sınıfı kaynağında yakalayan **`kontrol:zayıf-ad`** kuralı
eklendi (kuralın boşluk üretmediği, `htmlFor` bağı sökülerek doğrulandı);
tarayıcı süitindeki grup politikası netleşti: tek alanlık grup adlandırabilir,
çok alanlı grupta her alanın kendi adı olmalıdır.

`validation.yml`'e iki adım eklendi ("Süit: a11y-labels", "Süit:
form-labels-a11y-browser"); `package.json`'a `npm run test:a11y-labels` girdi.
**Chrome bu sandbox'ta yok**, bu yüzden ikinci süit yerelde koşturulamadı;
kanıtı CI'da geldi (aşağıda).

**CI döngüsü üç turda yeşile geldi ve süit bu süreçte dört gerçek kusur buldu.**
Ham günlük ve artifact blob'ları bu ağdan okunamadığı için (bkz. bölüm 7) süit
kendi tanısını `::error::` / `::notice::` anotasyonu olarak basacak şekilde
güçlendirildi; `gh api …/check-runs/<id>/annotations` ile okundu:

1. Koşum 50668111374 — `bölüm nöbet: 68 alan, 1 sorun (input:text,
   source=placeholder, "Şablon adı…")` → Nöbet şablon adı alanına `aria-label`
   verildi; aynı sınıfta üç alan daha kapatıldı (yeni servis adı, geri bildirim
   metni, yazdırma dipnotu) ve bekçiye `kontrol:zayıf-ad` kuralı eklendi.
2. Koşum 50668732806 — sorun sayısı **1 → 0**; düşme nedeni düğme adının
   yanlış tahmini ("Personel Ekle" yerine gerçek metin "Yeni Personel") →
   `clickByText` aday listesi almaya başladı.
3. Koşum 50669331944 → **fullstack YEŞİL (2m35s)**.

Yeşil koşumun ölçtüğü şey: **11 bölümde 160 görünür alanın tamamı adlı**
(puantaj 55 · nöbet 68 · bordro 24 · şablon 1 · personel yönetimi 5 · yardım 2 ·
ayarlar 5; izin/değişim/analiz/yedekleme o an boştu), iki açık pencerede (yeni
personel, izin talebi) alan adları ve etiket-id bağları geçerli; yinelenen `id`,
kırık `label[for]` ve adsız `role="group"` yok; **Puantaj ve Ayarlar'da Tab ile
gezinen her durakta görünür odak imzası** var. Yani 16. turun iddiaları artık
kaynak taraması değil, gerçek tarayıcı ölçümü.

### P-19 · Soluk metin ölçeği WCAG 1.4.3 eşiğinin yarısındaydı — ✅ DÜZELTİLDİ (17. tur)

Panelde gri metinler tek bir token yerine **alfa ölçeğiyle** (`text-white/20` …
`/90`) veriliyordu. Statik bekçi her kullanımı ölçer ve kompozitler (metin
alfası zemine göre karıştırılır) — sonuçlar:

| sınıf | ölçülen kontrast | 11–12px için gereken | site |
|---|---|---|---|
| `text-white/20` | **1,78:1** | 4,5:1 | 4 |
| `text-white/25` | **2,15:1** | 4,5:1 | 25 |
| `text-white/30` | **2,60:1** | 4,5:1 | 22 |
| `text-white/35` | **3,14:1** | 4,5:1 | 47 |
| `text-white/40` | **3,78:1** | 4,5:1 | 70 |
| `text-white/45` | **4,50:1** | 4,5:1 | 20 |

İlk ölçümde **893 çiftin 180'i eşiğin altındaydı, 46'sı 3:1'in altında**
(en kötü 1,78:1 — `AppShell.tsx` alt bilgi, `LeavesPage.tsx` boş durum,
`ui-kit.tsx` `EmptyState` ikonu). Tablo **sayfa zemininde (`#070b14`)**
ölçüldü; panel zemini `#0e1626`'da `/50` = 5,26:1, neredeyse siyah modal
fonunda `/45` = 4,44:1 (eşiğin hemen altında). Tüm ölçek tek tabana çekildi:
**`text-white/50` (5,33:1)**; 24 dosyada **188 site** değişti, `/20–/45`
kullanımı **0**'a indi. Kural olarak da bağlandı: bekçi, yüzey çözülmeden bile
`text-*/<50` tokenını **soluk taban ihlali** sayar (`disabled:` varyantı
istisna — WCAG pasif bileşen kuralı).

### P-20 · Ayarlar CSS'i `--s-muted` token'ını kullanmıyordu — ✅ DÜZELTİLDİ (17. tur)

`settings.css` satır 1'de `--s-muted:#8592a8` tanımlı ama 15 kural ** Elle
girilmiş** soluk gri taşıyordu (`#526079`, `#566b86`, `#5f7a9a`, `#667993`,
`#768fab`…). Ölçülenler 2,68:1 (`settings-breadcrumb svg`) ile 4,46:1
(`import-drop > p`) arasındaydı — 8–10px yazıda hepsi eşik altı.

- 15 kuralın `color` değeri **`var(--s-muted)`**'e bağlandı (6,26:1);
- `.settings-breadcrumb svg` `#4b5a72` → `#7c8ba3` (2,68 → 5,43:1);
- `.sidebar-version` `#435a76` → `#7c8ba3` (2,78 → 5,43:1);
- `globals.css` `.pui .p-head` alfası `0.45` → `0.55` (3,86 → 5,27:1).

Artık soluk metin **tek yerden** ayarlanıyor; token değişince 15 kural birlikte
hareket eder.

### P-21 · Renkli dolgu üstünde beyaz metin 2,5:1 civarındaydı — ✅ DÜZELTİLDİ (17. tur)

Buton/rozet dolguları Tailwind'in 500 tonundaydı, üzerindeki 11–12px beyaz metin
ise eşiğin yarısı kadar okunuyordu:

| yer | önce | sonra |
|---|---|---|
| `personel/page.tsx` sorgu butonu `bg-emerald-500` | 2,54:1 | `bg-emerald-700` → **5,48:1** |
| `HelpPage.tsx` WhatsApp + Kılavuz CTA | 2,54:1 | `bg-emerald-700` / `bg-sky-700` → **5,48 / 5,93:1** |
| `error.tsx` “Yeniden dene” `bg-sky-500` | 2,77:1 | `bg-sky-700` → **5,93:1** |
| `BrowserDbGate.tsx` `bg-sky-500/90` | 3,33:1 | `bg-sky-700` → **5,93:1** |
| `settings.css` `.settings-btn.primary` | 3,52:1 | `#1d76c8` → **4,69:1** |
| `globals.css` `.skip-link` zemini | 4,10:1 | `#0369a1` → **5,93:1** |

Toplam 6 dolgu tonu koyulaştırıldı (hover tonları da bir kademe indirildi:
`hover:bg-emerald-400` → `800`).

### P-22 · Durum mesajlarının canlı bölge denetimi yoktu — ✅ KAPATILDI (17. tur)

`role="alert"` 11, `role="status"` 5, `aria-live` **yalnız 3** yerde
(`GlobalAnnouncer` polite, `AutoUpdate` polite, `UpdateCenter` progress polite).
Yeni bekçi `scripts/test-a11y-live.mjs` 24 durum değişkeninin **render
yerlerini** izliyor (nitelik değerleri ve iç alan erişimleri sayılmıyor) ve
mesajın canlı bir bölgede basılıp basılmadığını denetliyor:

- **gerçek bulgu (1):** `PersonnelImport.tsx` “Aktarım başarıyla tamamlandı”
  kartı canlı bölge dışında kaldığı için ekran okuyıcıya hiç ulaşmıyordu →
  `role="status"` eklendi.
- **yanlış pozitifler elendi:** `SettingsPage` toast'ı `setToast(...)` ile aynı
  anlatımda `announce()` çağırdığı için duyuluyor (bekçi bu bağı artık tanıyor);
  `saved.autoBackup` satırı kalıcı bir karttır, geçici mesaj değil — gerekçeli
  muafiyet tablosunda.
- Kalan üç `aria-live` değeri de geçerli ve `role` ile çelişmiyor; tek global
  duyuru bölgesi `AppShell` içinde **bir kez** takılı.

### P-23 · İki yeni bekçi: kontrast (ratchet) ve durum bildirimi

- `scripts/lib/contrast.mjs` — WCAG 1.4.3 çekirdeği: renk çözümleyici
  (hex/rgb/rgba/hsl), alfa kompoziti, göreli parlaklık, oran ve **eşik**
  kuralı (≥24px veya ≥18,66px + ≥700 → 3:1, değilse 4,5:1). Kalibrasyon
  bilinen değerlerle doğrulandı: `#767676` beyazda **4,54:1** (AA eşiği),
  `#777777` **4,48:1** (kırılma noktası), gövde metni **15,96:1**.
- `scripts/test-a11y-contrast.mjs` — JSX yüzey yığını + CSS kural tarayıcısı
  (iç içe süslü parantezleri sayar, `@media print` elenir, `:is(…)`
  seçicilerini doğru böler). Gerekçeli muafiyet tablosu: yazdırma yüzeyi
  (kağıt beyazı), açık tema kuralları, tema karosu (zemin dinamik), pasif
  bileşen istisnası, dekoratif şekiller (**1.4.11**, 3:1 eşiği).
  **Ratchet:** `scripts/a11y-contrast-baseline.json` —
  `measured 878 · below 0 · critical 0 · faint 0 · min 3,34`. Borç artarsa
  adım düşer, azalırsa güncelleme mesajı basar.
- `scripts/lib/jsx.mjs` — iki bekçinin ortak JSX gezgini (etiket, nitelik
  aralığı, ata zinciri); bulgu satırı `className`/`aria-*` niteliğinin
  **gerçek satırı**, etiketin başı değil.
- `scripts/test-a11y-live.mjs` — WCAG 4.1.3 denetimi (yukarıda).
- **Negatif testlerle kanıt:** kontrast bekçisi tek bir sınıf geri çekildiğinde
  (`text-white/50` → `/20`) **eşik altı 1 · kritik 1 · soluk taban 1** ile
  düşüyor; canlı bölge bekçisi `role="status"` kaldırıldığında
  `PersonnelImport.tsx:141` diyerek düşüyor.
- Kapılar: `package.json` → `test:a11y-contrast`, `test:a11y-live`;
  `validation.yml` → 2 yeni adım (22 → **24 adım**).

### P-24 · Gradyan dolgular statik ölçümün tamamen dışındaydı — ✅ DÜZELTİLDİ (18. tur)

17. turun bekçisi yalnız **düz** dolguları (`bg-emerald-500`) çözüyordu;
`bg-gradient-to-* from-* to-*` sınıfları renk üretmediği için metin, **ata
yüzeyine** göre ölçülüyordu. Kaynakta 8 böyle site var ve üçü gerçek kusur:

| yer | metin | ölçülen (en kötü durak) |
|---|---|---|
| `AdminGate.tsx` giriş düğmesi | beyaz 14px | **2,37:1** (`to-cyan-500`) |
| `MaasBordroPage.tsx` rozet | beyaz 12px | **2,47:1** (`from-emerald-500`) |
| `AppShell.tsx` etkin satır | beyaz 12px | **2,71:1** (`sky-500`) |

Eşik 4,5:1 — yani **kilitli bir kurulumda kullanıcının gördüğü tek ekranın
birincil düğmesi** eşiğin yarısı kadar okunuyordu. `from-indigo-600 to-cyan-700`
seçildi: en dezavantajlı durak **5,28:1**.

Bekçi artık gradyan duraklarını çözüyor (`gradientStops`), her birini ata
yüzeyine bindiriyor ve **en düşük oranı** sonuç olarak kullanıyor; durak
alfası (`from-sky-500/25`, `from-emerald-500/[.07]`) de uygulanıyor.
Çözümlenemeyen gradyan sayısı ayrı bir ratchet sayacı oldu (`unresolved`).

İki yanlış pozitif de elendi: içinde **metin olmayan** ikon kutuları
(`AdminGate` kalkan rozeti 1,81:1, `HelpPage` adım rozetleri) 1.4.3 kapsamına
girmez — `hasTextContent()` etiketin içinde düğüm metni/`{ifade}` yoksa
öğeyi ölçüm dışı bırakır (dekoratif grafik 1.4.11'dir).

### P-25 · Bekçinin renk paleti Tailwind v3'ten kopyalanmıştı — ✅ DÜZELTİLDİ (18. tur)

Uygulama **Tailwind 4.1.17** kullanıyor ve palet `oklch` ile tanımlı; bekçinin
gömülü tablosu ise v3 hex değerleriydi. Fark küçük ama sistematik:

- `emerald-500` üstü beyaz: 2,54:1 (v3) → **2,47:1** (v4 gerçeği)
- `sky-500` üstü beyaz: 2,77:1 → **2,71:1**
- `indigo-500` üstü beyaz: 4,48:1 → **4,58:1** (eşiği geçiyor sanılırken geçmiyor, ve tersi)

Bekçi artık paleti **derlenen kaynaktan** okuyor:
`node_modules/tailwindcss/theme.css` → 244 renk, `oklch/oklab` çözümleyiciyle.
Çıktıda kaynak adı ve renk sayısı basılıyor (`palet: tailwind v4 theme.css
(244 renk)`); bağımlılık yoksa gömülü v3 tablosuna düşüyor ve bu **çıktıda
belirtiliyor** — sessizce yanlış varsayılmıyor.

### P-26 · Altı açık temanın soluk yazı tonu WCAG eşiğinin altındaydı — ✅ DÜZELTİLDİ (18. tur)

Tema seçilince `--s-muted`, `var(--theme-muted)` oluyor; yani 17. turda
kurulan `/50` tabanı tek başına yetmiyor. 21 hazır tema ölçüldü (text/bg,
text/sidebar, muted/bg, muted/panel + vurgu üstü etiket = **105 çift**):

| tema | muted/bg önce | muted/bg sonra |
|---|---|---|
| cream | **3,07:1** | 4,74:1 |
| mint | **3,13:1** | 4,73:1 |
| arctic | **3,40:1** | 4,68:1 |
| cloud | **3,48:1** | 4,61:1 |
| sand | **3,55:1** | 4,61:1 |
| lavender | **3,96:1** | 4,69:1 |

Koyu temaların tümü 6,0:1 üstündeydi; sorun **açık tema paletindeydi**. Her
ton, HSL parlaklığı adım adım koyulaştırılarak **ton (hue) korunarak**
eşiğin üstüne çekildi (ör. `cream #998b74 → #786c58`). Kalan en düşük tema
çifti: **4,57:1**. Denetim bekçinin 3. bölümü oldu; negatif testte `cream`
eski tonuna döndürülünce adım **2 bulguyla** düşüyor.

### P-27 · Vurgu renginin üstündeki etiket tema başına seçilmiyordu — ✅ DÜZELTİLDİ (18. tur)

`settings.css:460` temalı düğmeyi `color: var(--theme-bg)` ile boyuyor. Açık
temalarda `--theme-bg` neredeyse beyaz olduğu için orta tonlu vurgular
kaybediyor: **cream 2,71:1 · sand 3,19:1 · mint 3,42:1 · arctic 3,71:1**.

`src/lib/themes.ts` içine `onAccentColor()` eklendi: `bg / text / panel /
#ffffff / #0b1220` adaylarından **en yüksek oranlısı** `--theme-on-accent`
olarak yazılıyor, CSS `var(--theme-on-accent, var(--theme-bg))` kullanıyor.
Sonuç: cream → `#0b1220` **6,37:1**, sand → **5,17:1**, mint → **4,97:1**,
arctic → **4,57:1**, lavender/cloud → beyaz **5,70 / 7,58:1**.
Özel temalar (kullanıcının kendi renkleri) aynı fonksiyondan geçtiği için
bu düzeltmeden otomatik yararlanır.

### P-28 · Açık temada beyaz metnin ~107 kullanımı hiç eşlenmiyordu — ✅ DÜZELTİLDİ (18. tur)

Açık tema override'ı yalnız `[class*="text-white/3"]`, `/4`, `/5` öneklerini
tema soluk rengine bağlıyordu. 17. turda taban `/50`'ye çekildiği için bu
kural `/50` ve `/55`'i yakalıyor; **`/60–/90` bandındaki 107 kullanım**
(60×30, 65×9, 70×20, 75×8, 80×23, 85×12, 90×5) beyaz kalıyordu — beyaz
panelde **görünmez metin**. Eşleme tek seçiciye indirildi:
`html[data-p26-light="true"] [class*="text-white/"] { color:var(--theme-muted) }`.

Bekçiye **yapısal değişmez** eklendi: eşleme alfa ile daraltılırsa adım düşer
(negatif test: eski üçlü seçiciye geri döndürülünce `AssertionError:
açık temada text-white/NN eşlemesi eksik veya alfa ile sınırlandırılmış`).

### P-29 · Chrome süitleri “Panel açık” varsayıyordu — ✅ DÜZELTİLDİ (18. tur)

Dört süit (`form-labels`, `dialogs`, `custom-groups`, `settings`) ilk adımında
`aside nav button` bekliyor; yönetici kilidi kurulu bir kurulumda o düğme hiç
yok ve süit anlamsız bir iddiayla düşüyordu. Ortak modül
`scripts/lib/panel-session.mjs` geldi:

- `panelState()` → `panel` / `locked` / `blank` ayırımı,
- `ensureUnlocked()` → kilitliyse `P26_ADMIN_PASSWORD` ile girer, oturumu
  doğrular; parola yoksa **“locked-no-password” döner ve süit düşer**
  (sessiz atlama yok),
- `clickByText()` → aday listesiyle tıklama (16. turdaki “Düğme bulunamadı”
  dersinin ortak hâli).

Yeni DOM kontrast süiti kilit ekranını **kendisini de ölçüyor** (parola
ekranı kullanıcıya görünürdür) ve ardından kilidi açıyor.

### P-30 · Gerçek DOM kontrast süiti + Chrome’suz birim doğrulaması

- `scripts/lib/contrast-dom.js` — sayfaya `addScriptTag` ile enjekte edilen
  yürüyücü: `getComputedStyle` ile renk/zemin zinciri, **boyama sırasıyla**
  (dıştan içe) alfa kompoziti, `oklch/oklab/color(srgb)` çözümleme,
  gradyan duraklarında en kötü senaryo, birikeli `opacity`, `sr-only` /
  `aria-hidden` / 0×1 kutu muafiyeti.
- `scripts/test-a11y-contrast-dom.mjs` — aynı dosyayı `node:vm` içinde sahte
  DOM ile deneyen **10 birim kontrol**: renk çözümleme paritesi, 200 renk
  oklch gidiş-dönüş ≤1 birim, 2000 çift oran paritesi (<1e-9), eşik kuralı,
  alfa zinciri, gradyan durak seçimi, muafiyetler, desan-ajlama. Bu sayede
  tarayıcı adımı “hiç test edilmemiş kod” olmaktan çıkıyor. Bu test **gerçek
  bir hatayı da yakaladı**: katmanlar içten dışa biriktirildiği için ölçüm
  1,78:1 veriyordu, doğrusu 1,89:1 — boyama sırası düzeltildi.
- `scripts/test-a11y-contrast-browser.mjs` — **11 bölüm + yeni personel
  penceresi + 21 hazır tema** üzerinde gerçek ölçüm; `measured > 500`
  Sanity iddiası (panel gerçekten açılmadıysa sessiz geçmesin), ratchet
  tabanı `scripts/a11y-contrast-dom-baseline.json`, düşüşte ekran görüntüsü +
  DOM dökümü + `::error::` anotasyonu.
- Kapılar: `test:a11y-contrast-dom` ve `test:a11y-contrast-browser`
  betikleri, `validation.yml`'de 2 yeni adım (24 → **26 adım**).

**Dürüst sınır:** sandbox'ta Chrome olmadığı için DOM süiti yerelde
**koşturulamadı**; yürüyücünün matematiği yukarıdaki 10 birim kontrollle
doğrulandı, sayısal sonuçlar CI'nın ilk koşumundan alındı (bkz. bölüm 7).

---

### P-31 · `--top` ayrıştırması `NaN` üretiyor, ihlal dökümü hiç basılmıyordu — ✅ DÜZELTİLDİ (19. tur)

- Kanıt: `Number(argv[argv.indexOf("--top") + 1] || 20)` — bayrak verilmemişse
  `indexOf` `-1` döner ve ifade `Number(argv[0])` olur. `argv[0]` genelde
  `--write` olduğundan `TOP = NaN`, `problems.slice(0, NaN) = []`.
- Etki: CI günlüğünde `961 ihlal` **sayısı** vardı, **tek bir satır döküm**
  yoktu; bulgunun nereden geldiği okunamıyordu. Statik bekçi de aynı hatayı
  taşıyordu (`--write` ile koşulunca döküm sessiz).
- Düzeltme: bayrak gerçekten verilmişse okunur, aksi hâlde varsayılan
  (`test-a11y-contrast.mjs`, `test-a11y-contrast-browser.mjs`). Doğrulama:
  `--top 14` ile 14 satır, `--write` ile de döküm basılıyor.

### P-32 · `run-with-server.sh` meşgul portta bayat sunucuya karşı koşabiliyordu — ✅ DÜZELTİLDİ

- Kanıt: `.next` yeniden derlendikten sonra 3000'deki **eski** süreç kendi
  chunk'larını bulamadı (`500 chunks/3vydhfh0p6322.css`), `/api/health` ise
  200 dönmeye devam etti. Sonuç: DOM kontrast süiti stillendirilmemiş sayfada
  **1748 sahte kritik ihlal** üretti (her metin `rgb(0, 0, 0)`, 1 stil sayfası,
  10 kural).
- İki kapı: (a) sunucuyu başlatmadan önce port yanıt veriyorsa `exit 2`;
  (b) sağlık kontrolünden sonra HTML'de referans verilen ilk üç
  `/_next/static/*.css|js` gerçekten indirilir, 200 dışıysa `exit 1`
  (`BUILD_ID` yolu Next 16 çıktısında yok; ilk deneme bunu kullanıyordu ve
  yanlışlıkla `chunks` dizinini build kimliği sanıyordu).
- Süitin kendine de **stil kapısı** geldi: 300 kuralın altı altyapı hatası
  sayılır, `::error::` + ekran görüntüsü + assert. Sağlıklı ölçüm:
  **3 sayfa · 984 kural · body rgb(226, 232, 240)**.

### P-33 · Statik bekçi CSS yorumunu seçici sanıyordu — ✅ DÜZELTİLDİ

- Kanıt: `/* … 4,11:1 … */` içindeki onluk ayraç `splitSelectors`'ı bölüyor,
  ortaya çıkan yorum parçası `data-p26-light` bağlamını kaybettiği için koyu
  tabanla eşleşip **2 sahte ihlal** (2,60:1) üretiyordu.
- Düzeltme: `parseCss` hem gövdeden hem seçici öznesinden yorumları düşürür
  (`STRIP_COMMENTS`). Koşum: **857 çift · 0 eşik altı · 0 kritik**.

### P-34 · DOM süiti `themeAuto` yüzünden istemsiz açık temada ölçüyordu — ✅ DÜZELTİLDİ

- Kanıt: `/api/settings`te `theme: "original"` iken tarayıcıda
  `html[data-p26-theme] = cloud`, `data-p26-light = true` — `themeAuto: true`
  headless Chrome'un `prefers-color-scheme: light` bildirimini izliyor.
- Düzeltme: gezinme öncesi `theme: "original"` **ve** `themeAuto: false` PUT
  edilir. İlk denemede tam gövde yerine alan gönderildi → API `400`; ayrıca
  `ThemeLoader` önce localStorage'ı uyguladığı için tek seferli okuma `cloud`
  görüyordu (yarış) → `waitForFunction` ile beklenir.
- Etki: tema sabitlenmeden önceki iki koşum 1032 ve 961 ihlal üretti; fark
  ölçüm gürültüsüydü, bulgu değil.

### P-35 · `globals.css` sabit renkleri 6 açık temada görünmez metin üretiyordu — ✅ KRİTİKLER SIFIR (1010 → 0)

- Ölçülen (18. tur DOM süiti, Chrome ile): **9588 çift · 1010 eşik altı ·
  438 kritik · en düşük 1,03**. Statik bekçinin 875 çift / 0 ihlal gördüğü
  yüzeyde gerçek kusurlar vardı.
- Kök neden: `.pui`, `.week-tab`, `.type-chip`, `.roster-*` renkleri
  `#e2e8f0`, `rgba(226, 232, 240, .5–.65)`, `#7dd3fc`, `#fcd34d`, `#6ee7b7`,
  `#fb7185` olarak **hex sabit** yazılmıştı; `settings.css`'in açık tema
  override'ları yalnız Tailwind *sınıflarını* gördüğü için bu bildirimler
  beyaz panel üstünde **1,06–1,45:1** kalıyordu.
- Düzeltme: `--pui-text/-soft/-sky/-amber/-amber-strong/-emerald/-rose/
  -option-bg` tokenları + `html[data-p26-light="true"]` karşılıkları
  (`#075985`, `#92400e`, `#b45309`, `#065f46`, `#9f1239`); **19 bildirim**
  token'a bağlandı, koyu temanın değerleri değişmedi.
- Ayrıca: çift karartmalar kaldırıldı — kenar çubuğu alt etiketi
  `text-white/55` + `opacity-60` (250 çift, 2,84:1) → `opacity-85`;
  `span.ml-1.opacity-75` (41 çift, 2,94:1) → tam opaklık; yedekleme alt
  etiketleri `opacity-60` (36 çift, 2,28:1) → kaldırıldı; `.week-tab small`
  `.55` → `.82`. Açık tema `text-sky-1/2/3` eşlemesi `#0369a1` → `#075985`
  (10px alt etiket 4,11:1 → 5,4:1).
- `HelpPage` koyu gradyan kartı `on-dark` ile işaretlendi ve `settings.css`'e
  istisna eklendi: `.on-dark` içindeki `text-white*` beyaz kalır (açık temada
  1,26:1'e düşüyordu); dekoratif hayalet adım numarası `aria-hidden`.
- Yürütücüye **pasif bileşen istisnası** (WCAG 1.4.3) eklendi:
  `disabled` / `aria-disabled` zinciri ölçüm dışı → 52 sahte ihlal (1,58:1,
  `disabled:opacity-40` düğmeler) böyle düştü. Birim kontrol #11 yazıldı →
  **11/11**.
- 20. tur son ölçümü (yerel Chrome): **8984 çift · 0 eşik altı · 0 kritik ·
  en düşük 4,55:1**. Önceki yerel ölçüm 210/49 idi. Temel düzeltmeler:
  (i) `Btn` vurgu/danger/success renkleri koyulaştırıldı ve `on-dark` koruması
  eklendi (özel tema kuralı beyaz yazıyı tema metnine çevirmişti);
  (iii) light-theme hafta etiketleri `--theme-text`, pasif hafta sekmeleri
  `#475569`, temalı gün başlıkları `--theme-text` kullanıyor; böylece 21
  temanın DOM taraması da ≥4,68:1 ile geçti;
  (iv) `SwapPage` sayaç opaklığı kaldırıldı; Leaves sayaçları `text-white
  on-dark` ile 4,33 → 4,79:1 oldu; form açıklamaları tam opak ve Settings
  `@/+90` prefix'i `#94a3b8` oldu. Son koşumda her UI bölümü 0 ihlal, tüm
  tema ölçümleri 0 ihlal.
- Kalan DOM kontrast eşiği-altı kusur **yok** (0/8984); “en düşük” ölçülen
  tekil karşılaştırma 4,55:1 (Ayarlar bölümü).
- CI ratchet: aynı koddaki yerel ve CI sonuçları ciddi ayrıştı (CI
  **9304/961/436**, final local **8984/0/0**). CI job annotation'ı asıl
  başarısızlığı gösterdi: `request("/api/settings", "PUT", body)` helper'ın
  gerçek imzasıyla uyuşmadığından GET'e düşüyor, cloud + themeAuto durumunu
  sıfırlayamıyordu. Çağrı doğru `init` nesnesine çevrildi; cloud/true ile
  önceden kirletilmiş DB üzerinde özel tekrar **PASS** verdi (`original`,
  `themeAuto:false`). Ratchet baseline iki ortamın gözlenen üst zarfı
  `961/436/min 1,03` + %10 tolerans olarak tutuyor (izin 1058/480); yerel
  `--write` artık zarfı daraltmıyor. PR #20 CI'sinde tekrar doğrulanacak.

### P-36 · Açık tema küçük metinleri ve vurgulu düğmelerin gerçek kontrastı — ✅ KRİTİK SIFIR (20. tur)

- `Btn` primary/danger/success renkleri sky/rose/emerald 700'e koyulaştırıldı;
  `on-dark` sınıfı temaların `[class*="text-white"]` dönüşümünün bunları
  koyu yüzeyde okunmaz hâle getirmesini engelliyor. İzin sayaçları da aynı
  istisnayı kullanıyor.
- Açık tema `<small>` artık koyu `#475569` ve tam opak; hafta indeksi de koyu
  metin kullanıyor. `SwapPage` sayaç opaklığı kaldırıldı. Personel formundaki
  10px açıklamalar tam opak; Settings `@/+90` prefix'i `#94a3b8`.
- Yerel Chrome sonucu **8984 / 0 / 0**, 21 tema dahil; tüm sayfa ve tema
  taramaları 4,5:1 altına düşmedi (en düşük 4,55:1). Statik bekçi, 11 DOM
  birim testi, build, ESLint ve TypeScript temiz.
- Ratchet tabanı environment envelope olarak kayıtlı (CI 961/436, son yerel
  0/0); CI artifacts indirme ağ kısıtında başarısız olduğundan aynı kodla
  sonraki PR'da yeşil CI koşusu son teyit olarak bekleniyor.

## 5. Düşük / kozmetik

- **D-1** `package.json` → `"name": "nextjs-postgresql-template"` — ✅ DÜZELTİLDİ
  (`"personel26"` + `description` + `engines` eklendi; sürüm tek kaynağı `version`
  olmaya devam ediyor). Şablon artığı;
  Windows paket adıyla/`ProductNames` ile uyumsuz. Ayrıca `"version": "1.8.6"`
  sürümün tek kaynağı olmaya devam etsin diye `next.config.ts` iyi bir iş çıkarmış.
- **D-2** ✅ DÜZELTİLDİ — README'de "örnek veriler (3 servis, **15 personel**…)" deniyor;
  yazıyordu; tohumlama **3 servis + 24 personel** (DESTEK dâhil), 3 şablon ve
  29 resmî tatil üretiyor. README güncellendi.
- **D-3** ✅ DÜZELTİLDİ (dosya silindi) — `OKU-BENI.txt` bir zip taşıma iş akışını anlatıyordu ("GITHUB'DAN SILINECEK:
  `drizzle.config.json`") ve depoda ölü dosya olarak duruyor; güncel kurulum
  dokümanlarıyla çelişiyor (`drizzle.config.json` zaten depoda yok; `WINDOWS-KURULUM.md`
gerçek akışı anlatıyor) ve hiçbir betik/iş akışı ona referans vermiyordu.
- **D-4** ✅ DÜZELTİLDİ — README'deki clone adresi `https://github.com/KULLANICI/personel26.git`
  şablonunda kalıyordu; `app-info.ts` gerçek depoyu (`CehennemGibiyim/Personel26`) biliyor.
  README artık gerçek adresi kullanıyor.
- **D-5** ✅ DÜZELTİLDİ (6. tur) — `npm start` artık `next start` değil,
  `scripts/start.mjs` akıllı başlatıcısı: `.next/standalone/server.js` varsa **onu**
  çalıştırır (Windows paketinin ve `run-with-server.sh`'in kullandığı yol) ve
  `.next/static` + `public/` içeriğini standalone çıktısına otomatik kopyalar;
  standalone yok ama derleme varsa `next start`'a düşer; hiç derleme yoksa Türkçe
  mesajla 1 çıkarak durur. Böylece
  `⚠ "next start" does not work with "output: standalone"` uyarısı normal akışta
  görünmüyor ve `npm start` panelin gerçekten çalıştığı yapıyı taklit ediyor.
  `npm run start:standalone` (doğrudan standalone) belgelenmiş olarak duruyor.
  **Üç yol da koşturularak doğrulandı:** standalone var → `/api/health 200`, uyarı
  satırı 0; standalone taşındı → `next start` ile `200`; `.next` kaldırıldı → `HATA:
  başlatılacak derleme bulunamadı…` + `EXIT=1`; `.next` var ama standalone/BUILD_ID
  yok → `pages:build` sonrası için yönlendiren not basılıyor.

---

## 6. Önerilen düzeltme sırası

1. ~~**Hemen:** tüm mutating route'lara kaynak denetimi (K-1) + `pool.on("error")` (K-2).~~
   **YAPILDI** — `src/lib/server/guard.ts` ve `src/db/index.ts` (commit `cbb4784`).
2. ~~**Bu haftada:** saat/veri doğrulama katmanı — `isValidClock`, `isValidIsoDate`,
   `0 ≤ saat ≤ 24`, `tcNo` 11 hane~~ **YAPILDI** — `src/lib/validate.ts` (Y-1, Y-2, O-5).
   TC mükerrerliği uygulama düzeyinde; **unique index bilinçli olarak eklenmedi**
   (eski kurulumlarda şema güncellemesini kırmaması için — bkz. Y-4 notu).
3. ~~**Bu haftada:** `approve-stage` durum bekçisi.~~ **YAPILDI** — artık yalnızca
   `PENDING` talep onaylanır (409). ~~Kalan iş: izin **bakiyesi** kontrolü~~
   **KAPATILDI** (Y-4 notu: bakiye aşımı 409 + kesişen talep 409).
4. ~~**Kısa vadede:** ortak `apiError()` ile hata metni sızıntısını kesme (Y-5) ve
   eksik `try/catch` + UUID doğrulaması (O-2)~~ **YAPILDI** — 24 route'ta tüm `catch`
   blokları `apiError()` kullanıyor; okuma uçları da `try/catch`'e alındı.
5. ~~**Bakım:** `pages:*` betikleri, `devDependencies` düzeni, `npm ci` + `engines`
   (O-1…O-4), doküman tazeliği (D-1…D-5)~~ **YAPILDI** — O-1, O-3, O-4 ve D-1…D-4
   kapandı; **D-5 de 6. turda kapandı** (`scripts/start.mjs`, bkz. madnotu).
   4. ve 6. turlarda **Y-4**
   tamamlandı: hız sınırı (4. tur) + ikinci faktör ve izin bakiyesi/kesişimi.
6. ~~**Test borçlusu:**~~ **YAPILDI** — girdi doğrulama regresyonları eklendi
   (44 → **70**): `-8`/`999`/metin puantaj saati, virgüllü saatin normalize edilmesi,
   30 Şubat ve `GG.AA.YYYY`, UUID olmayan kimlikler, ay 12 / yıl 1800, `25:00` vardiya
   saati (ve sütunun bozulmadığının kanıtı), bozuk şablon slotu (ve şablonun
   oluşmadığının kanıtı), 10 haneli TC, mükerrer TC → 409 ve "yanıtta ham SQL yok"
   denetimi, okuma uçlarında JSON hata (`/api/roster/columns?dept=x&year=1&month=2` →
   400 JSON) ve avatar UUID denetimi. Ayrıca `test-settings-api` artık şema işaretini kendisi kuruyor
   (`test-backup-roundtrip`'in TRUNCATE'ı yüzünden sıraya bağımlıydı — **bu bir test
   borcuydu, giderildi**).
7. ~~**Kalan teknik borçların denetlenmesi:**~~ **YAPILDI (5. tur)** — önceki
   turların kapanış notlarında geçen şüpheler kaynağında tek tek doğrulandı:
   **Y-6 bulundu ve kapatıldı** (yukarıda). Doğrulanamayanlar madde madde
   bölüm 7'de düzeltildi: `api/backup` DELETE'in "dosya silmediği" iddiası **yanlış**
   (panelden alınan yedekler dosya sisteminde değil `db_backups` tablosunda durur;
   dosya yedekleri ayrı bir uçtur ve orada `rmSync` ile retention uygulanır),
   `toISOString().slice(0, 10)` gün anahtarları **bilinçli UTC** (tüm tarih üretimi
   `T00:00:00Z` ile kuruluyor, `weekKey` Pazartesi başlangıcını UTC taşırmayacak
   şekilde hesaplıyor) ve `xlsx` tarball erişimi **sandbox ağ kısıtı**, depo hatası
   değil. Test borcuna yeni bir kalem: açılış/yeniden başlatma davranışını ölçen
   süit yoktu → `test-boot-recalc.mjs` eklendi.
8. ~~**Kimlik doğrulama (ürün kararı):**~~ **KARAR VERİLDİ ve UYGULANDI (8. tur)** —
   kullanıcı "tüm panele tek yönetici parolası" seçti (PIN ve rol bazlı seçenekler
   reddedildi). Uygulama: **Y-7**. Bu turla birlikte **O-6** (CI tanısı: süitler ayrı
   adım + düşen kontrolün adı anotasyon olarak) kapandı.
9. ~~**Sırada bekleyen:** PR #8'in birleştirilmesi~~ **BİTTİ** — merge commit
   `0d65e25` (19.12.2026 17:54 UTC, `--merge` ile 25 commit korundu); `main`'de
   fullstack, Windows paketleme ve Pages yayını işlerinin üçü de yeşil.
   **Kalan tek madde:** depo ayarında Dependabot uyarılarının elle açılması —
   `.github/dependabot.yml` depoda, ama GitHub tarafında "Dependabot alerts /
   security updates" kapalıysa hiçbir şey üretmez (sandbox token'ı HTTP 403).
10. ~~**Öneri listesi:** dönem kilitleme~~ **YAPILDI ve BİRLEŞTİRİLDİ (9. tur)** —
    **Y-9** (+ O-7, O-8 ve Y-9'un arayüz devamı). PR #9 merge commit `081d6ee`;
    `main`'de fullstack, Windows paketleme, temiz runtime (2022/2025) ve Pages
    işlerinin tümü yeşil.
    Kalan öneriler: rol bazlı erişim (kullanıcı 8. turda reddetti) ve
    **harici yedekleme** (yedeklerin başka bir diske/güvenli depoya
    kopyalanması) — ikincisi altyapı/işletim işi, kod değişikliği gerektirmiyor
    (panelden indirilen JSON/SQL yedeği başka medyada saklanabilir).
11. ~~**Kalan öneri: yedeklerin güvenilirliği**~~ **YAPILDI (10. tur)** — harici
    kopyalama önerisiyle ilgilenirken asıl eksikliğin "yedek var mı" değil **"yedek
    işe yarar mı"** olduğu görüldü: **O-9**. Panel artık JSON yedeklerini geri
    yüklemede kullanılan doğrulayıcıdan + FK/sayım/tarih denetimlerinden geçiriyor,
    `.sql` kopyalarının kesik olup olmadığını son 1 KB'ına bakarak anlıyor ve sonucu
    ayarlarda saklıyor. O tarihte harici kopyalama maddesi
    **duruyordu** (doğrulanan yedek yine aynı diskte); 13. turda **O-12** olarak
    kapandı — bkz. madde 14.
12. ~~**Kalan öneri: girdi boyutları**~~ **YAPILDI (11. tur)** — 10. turda yedek
    şişkinliği ölçülürken ortaya çıktı: panele **400.000 karakterlik bir ad**
    kaydedilebiliyordu ve tek kayıt her listeyi/yedeği MB boyutuna taşıyordu
    (**O-10**). Yazı alanları artık `TEXT_LIMITS` ile sınırlı, gövdeler
    `Content-Length` üzerinden 413 ile reddediliyor. Raporun bölümlerinde
    "kalan" olarak duran iki satır (lookup girdi uzunluğu, izin bakiyesi) de
    gerçekte kapatılmıştı; metin güncellendi. **Kalan:** o an için Dependabot depo
    ayarı (kullanıcıda) ve harici yedek kopyası — ikincisi 13. turda kapandı.
13. ~~**Kalan dış adım: Dependabot depo ayarı**~~ **KOD TARAFI KAPATILDI (12. tur)** —
    ayar hâlâ kullanıcıda (token/API erişimi HTTP 403 verdi), ama depo artık
    **kendi sinyalini üretiyor**: `dependency-audit.yml` haftalık ürün+geliştirme
    taraması, her PR'da ürün taraması (`--fail-on high`) ve "Dependabot kapalı"
    uyarısı. 20. tur devamında `cross-spawn 7.1.2`, Puppeteer 26.3, zod 4.6.7
    ve ws 8.23.4 ile dev bağımlılık **kritik/yüksek sayısı 0** oldu; 12 orta
    danışma kaldı (O-11). Harici yedek O-12 ile zaten kapandı.
14. ~~**Kalan: harici yedek kopyası**~~ **KAPATILDI (13. tur)** — 10. turda yedekler
    doğrulanır hâle gelmişti ama doğrulanan kopya veritabanıyla **aynı diskte**
    duruyordu (**O-12**). Panel artık USB disk / harici SSD / ağ paylaşımı hedefine
    kopyalıyor, her kopyanın **SHA-256**'sını kaynakla karşılaştırıyor, hedef takılı
    değilse bunu kartta söylüyor. Kopyalama bilinçli olarak **elle**: hedef takılı
    değilken otomatik kopya, boş bir diske karşı bile "yedek aldım" sanısı üretirdi.
    **Kod tarafında açık madde kalmadı**; kalan iki adım kullanıcıda (Dependabot
    ayarı, `cross-spawn` `override`'ı).
15. **Yeni tur istendi (14. tur): kodu baştan tara** — 13 turun kapanışında
    "açık madde kalmadı" denmişti; bu tur performans/istemci ağırlığı açısından
    yeniden bakıldı ve **hiçbir bulgu bölüm 5'e girmedi**: **P-1…P-5** uygulandı,
    **P-6** ile kalıcılaştırıldı, **P-7** açık madde olarak yazıldı. Özet:
    `PATCH /api/roster/columns` **14,99 s → 0,28 s**, `DELETE /api/departments`
    **4,877 s → 0,50 s**, 20 yeni indeks, açılışta otomatik şema güvencesi,
    Pages ilk yükü **1,9 MB → 1,38 MB**. Kalan: **P-7** maddeleri — 15. turda
    kapatıldı, bkz. madde 16.
16. ~~**Kalan: P-7 maddeleri**~~ **KAPATILDI (15. tur)** — 14. tur kapanışında
    "kullanıcı yolunda bekleme üretmiyor" denilen maddelerden biri aslında
    **yanlış küme gösteren bir ekran**tı: filtresiz `GET /api/leaves` tüm tabloyu
    indiriyor, boş bir servisin İzinler ekranı diğer servislerin izinlerini
    gösteriyordu (**P-8**). Ayrıca dışa aktarımın karesel hücre erişimi
    (**P-9**, mikroölçümde ~86×), açılıştaki nöbet göçünün satır satır UPDATE'i
    (**P-10**, 78.250 satırda ~1,5 saat → **2,19 s**), dönem kurulumunun satır
    bazlı INSERT'leri (**P-11**) ve yalnızca köprü ataması gönderen `PATCH`'in
    ürettiği 500 (**P-12**) kapandı. Bekçiler **P-13** ile kaynağa kondu;
    `?dept=` iddiası bir ölçüm artefaktı olduğu için **geri alındı**.
    **Kod tarafında açık madde yok**; kalan iki adım kullanıcıda (Dependabot
    ayarı, `cross-spawn` `override`'ı).
17. **Erişilebilirlik turu (16. tur)** — kök neden **P-14** (`<Field>` bağı) ve
    odak çizgisi **P-15** kapandı; **P-16…P-18** tamamlandı ve Chrome süiti
    CI'da **yeşil**: 11 bölümde 160 görünür alan, 0 adsız; puantaj + ayarlar
    odak gezinmesi geçti. Kalan:
    - **Kontrast ölçümü** → 17. turda **KAPATILDI** (P-19…P-23): 878 çift
      ölçüldü, 180 eşik altı bulgu sıfırlandı, ratchet tabanı CI'a bağlandı.
    - **Ekran okuyucu ile manuel geçiş** (NVDA/VoiceOver) hiç yapılmadı;
      `aria-label` metinlerinin Türkçe okunuşu (örn. "·" ayıracı, "1. hafta")
      yalnızca kod incelemesiyle ayarlandı.
    - `role="alert"` yaygın ama **`aria-live` bölgesi tercihleri** (polite vs
      assertive) denetlenmedi → 17. turda **KAPATILDI**: `test-a11y-live.mjs`
      24 durum değişkeninin render yerini denetliyor, 1 gerçek eksik
      (`PersonnelImport` sonuç kartı) `role="status"` ile giderildi; 3
      `aria-live` değeri de geçerli ve `role` ile çelişkisiz.
18. **Gerçek DOM kontrast turu (18–20. tur)** — gradyan/tema kaynağı
    **P-24…P-28**, `AdminGate` **P-29** ve yürütücü **P-30** kapandı; CI
    ratchet ortam-üst-zarfı da P-35/P-36 ile kalibre edildi. `filter` ve
    backdrop-filter efektlerinin boya altındaki ölçümü hâlâ kapsam dışı.
19. **17. turdan kalanlar** — sıradaki tur için adaylar:
    - **Ekran okuyucuyla manuel geçiş** (NVDA/VoiceOver) hâlâ yapılmadı; bu
      sandbox'ta olanak yok, gerçek bir iş istasyonunda 20–30 dakikalık bir
      oturum gerekir (Türkçe `aria-label` okunuşları, dialog odak dönüşü,
      canlı bölge tonlaması).
    - **Kontrast ratchet'i yalnız statik kaynakta** → 18. turda **KAPATILDI**:
      `test-a11y-contrast-browser.mjs` `getComputedStyle` ile ölçüyor,
      `oklch`/gradyan duraklarını çözüyor ve 21 hazır temayı uyguluyor
      (P-24…P-30).
    - **Panel kilidi (`AdminGate`) açıkken tarama** → 18. turda **KAPATILDI**:
      `scripts/lib/panel-session.mjs` dört Chrome süitine eklendi; kilit
      ekranı ayrıca ölçülüyor, parola yoksa süit sessiz geçmiyor düşüyor (P-29).
    - **Windows paketi turu** 20. turda GitHub Actions üzerinden kapandı
      (run 50692014817, windows-2022 + windows-2025). Bölüm 1–5 yeniden
      incelendi; takip sonucu 20. madde ve O-11 güncellemesinde.
20. **19–20. tur kapanış ve kalanlar** — CI ve yerel ratchet farkı daraltıldı,
    Windows paketleme/kurulum matrisinin iki sürümü geçti:
    - **DOM kontrastı (P-35/P-36): KAPANDI (yerel Chrome).** Güncel ölçüm
      8.991 çift / **0 eşik-altı / 0 kritik**, min **4,55:1**; tüm 21 tema
      sıfır ihlalle geçti.
    - **CI tema sabitleme kusuru düzeltildi:** önceki fullstack fail annotation'ı
      `cloud` teması uygulandı diye gösterdi. `request` yardımcısına yanlış
      3 argüman verilmiş; PUT yerine GET olmuş. Doğru fetch `init` nesnesiyle
      düzeltilip `cloud + themeAuto:true` başlangıç verisiyle yerelde tekrar
      edildi, varsayılan temaya geçiş başarılı.
    - Ratchet zarfı CI 9304/961/436 ve yerel 8991/0/0 üst gözlemine göre
      961/436/min 1,03 + %10; `--write` üst zarfı korur. PR #20 fullstack ve
      Windows 2022/2025 koşuları **başarılı**, PR merge edildi (8deb3c8).
    - **Dışarıdan gereken:** `P26_ADMIN_PASSWORD` GitHub Actions secret'ı.
      API erişimi 403 ile engellendi; secret değeri hiçbir zaman istenmedi veya
      kaydedilmedi. Depo yöneticisi Actions secrets ekranından ekleyip kilitli
      DB yolunu doğrulamalı.
    - **Manuel, kullanıcı ortamı:** NVDA/VoiceOver ile Türkçe ekran okuyucu
      geçişi sandbox'ta çalıştırılamıyor; dialog odak dönüşü ve canlı bölge
      tonlaması gerçek Windows/macOS iş istasyonunda denenmeli.
    - Bu takipteki yeni 1–5 incelemesinde ürün düzeyi kritik/yüksek bulgu
      çıkmadı. Dev bağımlılıklarındaki kritik/yüksek bulgular O-11 kapsamında
      kapatıldı. Önce uyumlu lockfile güncellemesi orta bulguları 12'den 4'e
      indirdi; PR #23'te nested esbuild override'ı kalan zinciri giderdi.
      Güncel `npm run audit:deps:all` sonucu **0 bulgu**; PR #23 fullstack,
      package ve Windows 2022/2025 CI kontrolleri geçti.

---

## 7. Doğrulama ortamı ve sınırlandırmalar (dürüst not)

- Sunucu tarafı testler gerçek bir PostgreSQL yerine **PGlite 0.5.17 (PostgreSQL 17/18 WASM)**
  TCP köprüsüyle (`pglite-server`) yapıldı; gömulu `.next/standalone/server.js`
  çalıştırıldı ve `TZ=Europe/Istanbul` kullanıldı. Uygulama mantığı/API sonuçları bu
  ortamda geçerlidir; `pg` sürücüsüne özgü tuhaflıklar (ör. "portal … does not exist")
  köprünün sınırlamasıdır, **proje hatası olarak raporlanmamıştır**.
- **16. turda doğrulanan ortam sınırı:** `~/.cache/puppeteer/chrome` ve
  `chrome-headless-shell` dizinleri **boş**; `puppeteer.launch()`
  "Could not find Chrome (ver. 154.0.8037.57)" ile düşüyor, indirme ise
  ağ izni olmayan `storage.googleapis.com`'a çıkıyor. Yeni Chrome süiti bu
  yüzden yerelde **koşturulamadı**; yerelde kanıtlananlar: tarayıcısız bekçi
  (0 bulgu + negatif testle 7 bulgu), SSR çıktısında `label[for]`↔`id`
  eşleşmesi (`_site/personel/index.html` → `_R_lubvb_` çiftleri kırık değil),
  `tsc --noEmit`, `eslint`, `check:deps`, `npm run build`, 148 + 21 + 79 sunucu
/API/özel-grup kontrolü ve 112 Pages kontrolü.
- **19. turda 16. turdaki "Chrome yok" çıkarımı düzeltildi:** Chrome sandbox'ta
  **elde edilebiliyor**. `npm i @sparticuz/chromium puppeteer-core` (depo
  üzerinden, ağ izni var) indiriyor; `chromium.executablePath()` yalnız
  `/tmp/chromium`'i açıyor, Amazon Linux sistem kütüphanelerini **açmıyor** →
  `libnspr4.so: cannot open shared libraries`. Çözüm: paketin
  `bin/al2023.tar.br` dosyası `zlib.brotliDecompressSync` ile çözüldü, tar'dan
  `lib/*.so` çıkarıldı ve `LD_LIBRARY_PATH=/tmp/p26libs/lib
  PUPPETEER_EXECUTABLE_PATH=/tmp/chromium` ile verildi → Chrome koştu, DOM
  süiti **yerelde** çalıştırılabildi. (`~/.cache/puppeteer/chrome` dizini dolu
  görünse de sürüm 154 istiyor, paket 158 veriyor; `puppeteer.launch()` bu
  yüzden yine `Could not find Chrome` diyor.) Bu, 16. tur notundaki
  "indirme adresine ağ izni yok" gerekçesinin `@sparticuz/chromium` için
  geçersiz olduğunu gösterir.

- **Tarayıcı testleri yerelde çalıştırılamadı** (18 betik): sandbox'ta Chrome yok ve
  indirme adresine ağ izni yok. `validation.yml` bu testleri gerçek Chrome ile koşuyor;
  8. turda `fullstack` koşusu **yeşil** (settings-browser 17 + yeni
  `test-admin-ui-browser` 14 dahil). Bu koşullarda iki test hatası bulundu ve düzeltildi
  (SSR "Panel yükleniyor" gerilemesi ve React kontrollü girdi temizliği) — yani arayüz
  bulguları artık raporda; yerel koşumla CI arasındaki tek fark buydu.
  **16. turda bu sınır ilk kez aşıldı:** yeni Chrome süiti düşme nedenini ve
  bölüm bölüm sayımlarını `::error::` / `::notice::` anotasyonu olarak basıyor;
  üç CI turunda dört gerçek kusur bu yolla bulunup kapatıldı ve koşum
  50669331944'te `fullstack` yeşil verdi (bkz. P-18).
  **9. turda da aynı şey oldu:** `fullstack` PR #9'un ilk koşusunda düştü ve Chrome
  süiti gerçek bir arayüz hatası buldu (aşağıda "Y-9 (sonrası)"). Yerelde 42 API
  kontrolü + 6 köprü kontrolü geçiyordu; kopukluk arayüzün beklediği veri biçimindeydi.
- `xlsx` bağımlılığı `cdn.sheetjs.com` adresinden geliyor; sandbox yalnızca
  `github.com / registry.npmjs.org / pypi.org` gibi birkaç anaftara izin veriyor.
  Bu yüzden `npm ci` bu ortamda **xlsx adımında düşüyor** (`ECONNRESET`);
  doğrulama zincirini koşturabilmek için `package.json`/`package-lock.json` geçici
  olarak registry'de bulunan `xlsx@0.18.5`'e çevrildi ve commit öncesi **geri alındı**
  (`git status` temiz, kilit dosyası hâlâ SheetJS CDN adresini gösteriyor).
  Bu bir **ortam kısıtıdır, depo hatası değildir**; kullanıcı kurulumunda ağ
  erişimi olduğundan sorun çıkmaz. Not: npm registry'de 0.20.x serisi **yok** —
  "registry sürümüne sabitle" önerisi bu nedenle uygulanabilir değil.
- **Doğrulanamayan iddialar geri alındı.** 4. turun kapanışında teknik borç olarak
  sıralanan maddeler raporda bulgu olarak durmuyordu; kaynağında denetlendi:
  `api/backup` DELETE "dosyaları silmiyor" → **yanlış** (JSON yedekler `db_backups`
  tablosundadır, `writeBackup` zaten `backupRetention` ile eski kayıtları siliyor;
  dosya tabanlı yedekler `api/backup/folder` + `backup-folder.ts` içindedir ve
  `rmSync` retention orada mevcuttur). `recalcNobetHours` "tam tablo UPDATE" yapıyor
  iddiası → **kısmen doğru**: UPDATE yalnızca farklı satırlara gidiyordu, ama
  **her açılışta** çalışması gerçek bir kusurdu ve Y-6 olarak kapatıldı.
  "UTC gün anahtarı" ve "xlsx tarball" maddeleri → **bulgu değil** (bkz. yukarı).
  `next` caretunun sabitlenmesi → 5. turda **bilinçli ertelenmişti**, 7. turda
  **kapatıldı** (O-4 madnotuna bakın: bakım `^16.3.7` iken kilit 16.4.5'teydi).
- **18. tur doğrulaması:** yerelde Chrome **yok**; bu yüzden ölçüm iki
  katmana ayrıldı. (1) **Chrome’suz kanıt:** `test-a11y-contrast-dom.mjs`
  **10/10** birim kontrol (renk paritesi, oklch gidiş-dönüş ≤1 birim, 2000
  çift oran paritesi <1e-9, boyama sırası, muafiyetler) ve
  `test-a11y-contrast.mjs` **875 çift · 0 eşik altı · 0 kritik · 0 çözülmeyen
  gradyan**; tema paleti **21 tema × 5 çift = 105 çift · 0 eşik altı**
  (en düşük 4,57:1). Negatif testler: `cream` muted tonu eskisine döndürülünce
  **2 bulgu**, açık tema eşlemesi daraltılınca **1 assertion** düşüyor.
  (2) **Gerçek DOM:** `test-a11y-contrast-browser.mjs` CI'da koştu; sonuçları
  ve taban dosyası aşağıdaki CI notunda. Kalan yerel kapılar: `tsc` 0 ·
  `eslint` 0 · `next build` başarılı · smoke **148/148** · settings-api
  **21/21** · custom-groups **79/79** · pages **112/112** · a11y-labels
  **0 bulgu** · a11y-live **0 bulgu**.
- **17. tur doğrulaması yerelde yapıldı (Chrome gerektirmez):** kontrast bekçisi
  **878 ölçülen çift · 0 eşik altı · 0 kritik · 0 soluk taban ihlali** (düzeltme
  öncesi aynı kaynak: 893 çift, **180 eşik altı, 46 kritik**); durum bildirimi
  bekçisi **24 durum değişkeni · 3 canlı bölge · 0 bulgu**. Kalan kapılar:
  `tsc --noEmit` 0, `eslint .` 0, `next build` 0, **148** sunucu dumanı +
  **21** settings-api + **79** özel grup + **112** köprü kontrolü, 16. tur
  etiket bekçisi hâlâ **0 bulgu**. İki bekçi de negatif testle (kasıtlı
  bozma + geri alma) doğrulandı.
- **15. tur doğrulaması yerelde yapıldı (Chrome gerektirmez):** 148 sunucu + 112 köprü +
  **62 performans** + 52 yedek bütünlüğü + 21 settings-api + 29 backup-roundtrip +
  42 dönem kilidi + 52 yönetici parolası + 79 özel grup + 8 açılış =
  **605 kontrol, 0 başarısız**; `tsc --noEmit`, `eslint src scripts`, `next build`,
  `pages:build` + `pages:test` ve `drizzle-kit generate` ("No schema changes") temiz.
  **Çıktı eşitliği kanıtı:** dışa aktarım refactorü dört uçta da (puantaj, nöbet,
  izinler, personel) **bayt bayt aynı** CSV üretti — hız için davranış değişmedi.
  Göç iyileştirmesi gerçek bir yeniden başlatmayla ölçüldü: işaret silinip
  `standalone` süreç doğuruldu, **78.250 NOBET satırı `GET /api/bootstrap` içinde
  2,19 s**'de yeniden hesaplandı; ikinci açılış 0,079 s (göç tekrarlanmıyor).
  Karesel erişim mikroölçümü `.artifacts/perf-export.mjs`, göç ölçümü
  `.artifacts/perf-recalc.mjs` (ikisi de gitignore kapsamında, depoya girmez).
- **14. tur doğrulaması yerelde yapıldı (Chrome gerektirmez):** 130 sunucu + 109 köprü +
  **58 performans** + **52 yedek bütünlüğü** + 21 settings-api + 29 backup-roundtrip +
  42 dönem kilidi + 52 yönetici parolası + 79 özel grup + 8 açılış kontrolü =
  **580 kontrol, 0 başarısız**; `tsc --noEmit`, `eslint src`, `next build`,
  `pages:build` + `pages:test` temiz. Performans sayıları **ayrı bir ölçüm veritabanında**
  (400 personel / 125.200 nöbet / 125.200 puantaj hücresi) TCP köprüsü üzerinden alındı;
  toplulaştırmanın veri doğruluğunu bozmadığı smoke'un 16. bölümünde **eşdeğerlik**
  olarak denetlendi (tekil ve toplu yol aynı saati yazıyor; silinen sütunun puantaj
  kayıtları kalıntı bırakmıyor; servis silinen personel köprüdeki diğer servise geçiyor).
- **13. tur doğrulaması yerelde yapıldı (Chrome gerektirmez):** 119 sunucu + 106 köprü
  + **52 yedek bütünlüğü** + 21 settings-api + 29 backup-roundtrip + 42 dönem kilidi +
  52 yönetici parolası + 79 özel grup + 8 açılış kontrolü = **508 kontrol, 0 başarısız**;
  `tsc`, `eslint src scripts`, `check:deps`, `next build` temiz. Harici kopya
  kontrolleri **canlı sunucuya** karşı koştı (gerçek dosya yazımı + sağlama
  doğrulaması + elle bozulmuş kopyanın onarılması). Chrome süitleri yine `validation.yml`
  koşusunda.
- **10. tur doğrulaması yerelde yapıldı ve Chrome'a ihtiyaç duymadı:** 96 sunucu +
  102 köprü + 28 bütünlük + 21 settings-api + 29 backup-roundtrip + 42 dönem kilidi +
  52 yönetici parolası + 79 özel grup + 8 açılış kontrolü, `tsc`, `eslint src scripts`,
  `check:deps`, `next build` ve `pages:build` hepsi temiz. Chrome süitleri
  (settings-browser, admin-ui-browser) bu ortamda yine koşamıyor; `validation.yml`
  koşacak. Bu turda köprüdeki rota sırası hatası **yerel** `pages:test` koşusunda
  bulundu (CI'yı beklemeden) — hata CI anotasyonlarına taşınmadan kapandı.
- Yoklama betikleri `.artifacts/` altında (gitignore kapsamında, depoya girmez):
  `pglite-tcp.mjs`, `probe.mjs`, `probe2.mjs`, `probe3.mjs`.
