import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Personel26 — sunucu (PostgreSQL) duman testi.
 *
 * Kendi hedefini doğrular: yalnızca yerel bir veritabanına bağlı sunucuya karşı
 * çalışır ve VERİTABANI ADI test/smoke içermelidir. Canlı veriye yazan bir
 * kazara çalıştırmayı bu kontrol engeller.
 *
 * Kapsam:
 *   1. /api/health          → sunucu + veritabanı bağlantısı (JSON sözleşmesi)
 *   2. /api/database        → şema güncellemesi ve tekrar çalıştırılabilirliği
 *   3. /api/bootstrap       → tohumlama (boş veritabanında kendi kendine kurulum)
 *   4. /api/timesheet       → puantaj yazma, güncelleme, okuma, ay sınırı, silme
 *   5. /api/roster(/cell)   → nöbet ızgarası atama, kalıcılık, boşaltma
 *   6. Hata yolları         → 400 doğrulama, 409 grup koruması ve vardiya çakışması
 *   7. Kaynak denetimi      → yabancı Origin ile yazma/silme 403, aynı kaynak çalışır
 *   8. Onay akışı           → 3 aşama + reddedilen talebin tek adımla geri alınamaması
 *   9. Sorgu ekranı         → ikinci faktör (TC + soyad) ve istemci başına hız sınırı
 *
 * Ayarlar:
 *   TEST_BASE_URL       sunucu adresi (varsayılan http://127.0.0.1:3000)
 *   DATABASE_URL        sunucunun bağlı olduğu veritabanı (güvenlik kontrolü için)
 *   P26_SMOKE_ALLOW_UNSAFE=1  test adı taşımayan veritabanına bilinçli izin
 *   P26_SMOKE_ALLOW_REMOTE=1  yerel olmayan adrese bilinçli izin
 *   P26_SMOKE_TIMEOUT_MS       tek istek için üst sınır (varsayılan 10000)
 */

const base = (process.env.TEST_BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const REQUEST_TIMEOUT_MS = Number(process.env.P26_SMOKE_TIMEOUT_MS ?? 10_000);

// Sabit dönem: test her ay aynı günlerle çalışır, takvime bağlı kalmaz.
const YEAR = 2025;
const MONTH = 10; // Kasım (0 tabanlı)
const FIRST_DAY = "2025-11-01";
const LAST_DAY = "2025-11-30"; // ay sınırı: 30 günlük ay
const OVERLAP_DAY = "2025-11-10";
const WRONG_GROUP_DAY = "2025-11-11";
const CSRF_DAY = "2025-11-27";
const VALID_DAY = "2025-11-26"; // doğrulama denemelerinin yazdığı gün
const LEAVE_START = "2025-11-24";
const LEAVE_END = "2025-11-25";
/** Tarayıcının preflight YAPMADIĞI istek biçimi: CSRF denemesinin özü. */
const EVIL_ORIGIN = "https://ornek-kotu-site.example";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function stop(message) {
  console.error(`GÜVENLİK: ${message}`);
  process.exit(1);
}

// ── Hedef güvenlik kontrolü ────────────────────────────────────────────────
{
  let target;
  try {
    target = new URL(base);
  } catch {
    stop(`TEST_BASE_URL geçerli bir adres değil: "${base}"`);
  }
  if (!LOOPBACK.has(target.hostname) && process.env.P26_SMOKE_ALLOW_REMOTE !== "1") {
    stop(
      `Duman testi veri yazar ve siler; yerel olmayan adrese ("${target.hostname}") karşı çalıştırılmaz. ` +
        "Bilinçliyseniz P26_SMOKE_ALLOW_REMOTE=1 verin.",
    );
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    stop(
      "DATABASE_URL tanımlı değil; sunucunun hangi veritabanına bağlı olduğu doğrulanamıyor. " +
        "'npm run smoke' komutu bunu güvenli biçimde ayarlar.",
    );
  }
  let database;
  try {
    database = new URL(databaseUrl);
  } catch {
    stop("DATABASE_URL geçerli bir bağlantı adresi değil.");
  }
  const databaseName = decodeURIComponent(database.pathname.replace(/^\/+/, ""));
  const looksLikeTestDatabase = /(test|smoke)/i.test(databaseName);
  if (!LOOPBACK.has(database.hostname) || !looksLikeTestDatabase) {
    if (process.env.P26_SMOKE_ALLOW_UNSAFE !== "1") {
      stop(
        `Veritabanı "${database.hostname}/${databaseName}" test verisi için ayrılmış görünmüyor. ` +
          "'npm run smoke' ayrı bir test veritabanı oluşturur; gerçekten bu veritabanını kullanacaksanız " +
          "P26_SMOKE_ALLOW_UNSAFE=1 verin.",
      );
    }
    console.warn(`UYARI: test dışı görünen veritabanına yazılıyor: ${database.hostname}/${databaseName}`);
  }
}

let passed = 0;

function check(name, condition, detail = "") {
  assert.ok(condition, detail ? `${name} (${detail})` : name);
  passed++;
  console.log(`PASS ${name}`);
}

/** Zaman aşımlı fetch; sunucu yanıt vermezse adım 20 dakika asılı kalmasın. */
async function fetchWithTimeout(path, init = {}) {
  try {
    return await fetch(base + path, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    const reason = error?.name === "TimeoutError" ? `${REQUEST_TIMEOUT_MS} ms zaman aşımı` : error?.message;
    throw new Error(`${init.method ?? "GET"} ${path}: istek başarısız (${reason})`);
  }
}

/** Başarılı istek: JSON içerik tipi ve gövde sözleşmesi doğrulanır. */
async function request(path, init = {}) {
  const response = await fetchWithTimeout(path, init);
  const contentType = response.headers.get("content-type") ?? "";
  const text = await response.text();
  if (!contentType.includes("application/json")) {
    throw new Error(`${init.method ?? "GET"} ${path}: JSON bekleniyordu, gelen içerik tipi "${contentType || "yok"}"`);
  }
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`${init.method ?? "GET"} ${path}: gövde JSON olarak çözülemedi`);
  }
  if (!response.ok) {
    throw new Error(`${init.method ?? "GET"} ${path}: ${data?.error ?? response.status}`);
  }
  return data;
}

/** Beklenen hata: durum kodu + JSON içerik tipi + { error } gövdesi. */
async function expectError(name, method, path, body, status, messagePart) {
  const response = await fetchWithTimeout(path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
  });
  const contentType = response.headers.get("content-type") ?? "";
  const data = await response.json().catch(() => null);
  check(
    name,
    response.status === status &&
      contentType.includes("application/json") &&
      typeof data?.error === "string" &&
      (messagePart === undefined || data.error.includes(messagePart)),
    `${response.status} ${data?.error ?? ""}`.trim(),
  );
}

/**
 * Yabancı `Origin` ile ve preflight gerektirmeyen `text/plain` gövdeyle istek
 * atar. Tarayıcı bu isteği "simple request" sayar: sunucu `Origin` başlığını
 * denetlemiyorsa istek sessizce uygulanır — korumanın gerçekten çalıştığını
 * ancak bu biçimde doğrulayabiliriz.
 */
async function crossOrigin(method, path, body) {
  const response = await fetchWithTimeout(path, {
    method,
    headers: { "Content-Type": "text/plain", Origin: EVIL_ORIGIN },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  return { status: response.status, data };
}

// ── Temizlik defteri: hata olsa da yazılanları geri al ─────────────────────
const timesheetKeys = new Map();
const rosterCells = new Map();

function trackTimesheet(personnelId, entryDate) {
  timesheetKeys.set(`${personnelId}|${entryDate}`, { personnelId, entryDate });
}

function trackCell(departmentId, date, columnKey) {
  rosterCells.set(`${departmentId}|${date}|${columnKey}`, { departmentId, date, columnKey });
}

async function putTimesheet(personnelId, entryDate, hoursWorked) {
  trackTimesheet(personnelId, entryDate);
  return request("/api/timesheet", {
    method: "PUT",
    body: JSON.stringify({ personnelId, entryDate, shiftType: "MANUAL", hoursWorked }),
  });
}

async function putCell(departmentId, date, columnKey, personnelId) {
  trackCell(departmentId, date, columnKey);
  return request("/api/roster/cell", {
    method: "PUT",
    body: JSON.stringify({ departmentId, date, columnKey, personnelId }),
  });
}

/** Aynı gün çakışan iki sütun bul (gece geçişli 20:00–08:00 çiftleri hariç). */
function findOverlappingColumns(columns) {
  const minutes = (value) => {
    const [hour, minute] = String(value ?? "").split(":").map(Number);
    return hour * 60 + (minute || 0);
  };
  for (const a of columns) {
    for (const b of columns) {
      if (a.key === b.key) continue;
      const aStart = minutes(a.startTime);
      const aEnd = minutes(a.endTime);
      const bStart = minutes(b.startTime);
      const bEnd = minutes(b.endTime);
      if (aEnd <= aStart || bEnd <= bStart) continue; // gece geçişli vardiya
      if (aStart < bEnd && bStart < aEnd) return [a, b];
    }
  }
  return null;
}

try {
  // 1) Sunucu ve veritabanı ────────────────────────────────────────────────
  const health = await request("/api/health");
  check("Sağlık ucu veritabanına bağlı", health?.ok === true);

  // 2) Şema güncellemesi: taze şemada uygulanmalı ve idempotent olmalı ─────
  const schemaBody = JSON.stringify({ action: "update", confirm: "GÜNCELLE" });
  const schema = await request("/api/database", { method: "POST", body: schemaBody });
  check(
    "Şema güncellemesi taze veritabanına uygulandı",
    schema?.ok === true && typeof schema.version === "string" && schema.version.length > 0,
    schema?.version,
  );
  const schemaAgain = await request("/api/database", { method: "POST", body: schemaBody });
  check("Şema güncellemesi tekrar çalıştırılabilir (idempotent)", schemaAgain?.ok === true && schemaAgain.version === schema.version);

  // 3) Tohumlama: boş veritabanı kendi kendine kurulur, ikinci çağrı çoğaltmaz ─
  const boot = await request("/api/bootstrap");
  check(
    "Boş veritabanı örnek servis ve personel ile tohumlandı",
    boot.departments?.length > 0 && boot.personnel?.length > 0,
    `${boot.departments?.length} servis / ${boot.personnel?.length} personel`,
  );
  const bootAgain = await request("/api/bootstrap");
  check(
    "Bootstrap ikinci çağrıda veriyi çoğaltmıyor",
    bootAgain.departments.length === boot.departments.length && bootAgain.personnel.length === boot.personnel.length,
  );

  // 4) Puantaj: yaz → güncelle → oku, ayın ilk ve son günü ────────────────
  const person = boot.personnel.find((p) => p.staffGroup === "SAGLIK") ?? boot.personnel[0];
  const existingTcNo = boot.personnel.map((p) => p.tcNo).find((tc) => /^\d{11}$/.test(tc ?? ""));
  check("TC çakışması testi için örnek kayıt bulundu", Boolean(existingTcNo));
  const created = await putTimesheet(person.id, FIRST_DAY, 7.5);
  check(
    "Puantaj kaydı ayın ilk gününe yazıldı",
    created.entry?.entryDate === FIRST_DAY && created.entry?.hoursWorked === 7.5,
    `${created.entry?.hoursWorked} saat`,
  );

  const updated = await putTimesheet(person.id, FIRST_DAY, 8);
  check(
    "Aynı puantaj hücresi güncellendi",
    updated.entry?.id === created.entry?.id && updated.entry?.hoursWorked === 8,
  );

  const lastDayEntry = await putTimesheet(person.id, LAST_DAY, 6);
  check(
    "Puantaj kaydı ayın son gününe yazıldı",
    lastDayEntry.entry?.entryDate === LAST_DAY && lastDayEntry.entry?.hoursWorked === 6,
  );

  const sheet = await request(`/api/timesheet?year=${YEAR}&month=${MONTH}&personnel=${person.id}`);
  check(
    "Puantaj kayıtları veritabanından okundu",
    sheet.entries.some((entry) => entry.entryDate === FIRST_DAY && entry.hoursWorked === 8) &&
      sheet.entries.some((entry) => entry.entryDate === LAST_DAY && entry.hoursWorked === 6),
  );
  const nextMonth = await request(`/api/timesheet?year=${YEAR}&month=${MONTH + 1}&personnel=${person.id}`);
  check(
    "Ay sınırı taşmıyor (son gün sonraki aya düşmüyor)",
    !nextMonth.entries.some((entry) => entry.entryDate === LAST_DAY),
  );

  await expectError("Eksik alanlı puantaj isteği reddedildi", "PUT", "/api/timesheet", { personnelId: person.id }, 400, "Eksik alan");

  // 5) Nöbet ızgarası: sütunlar, atama, kalıcılık, boşaltma ────────────────
  const dept = boot.departments[0];
  const roster = await request(`/api/roster?dept=${dept.id}&year=${YEAR}&month=${MONTH}`);
  check(
    "Nöbet ızgarası sütunları hazır",
    roster.columns?.length > 0 && roster.columns.every((column) => column.staffGroup === "SAGLIK"),
    `${roster.columns?.length} sütun`,
  );

  const column = roster.columns[0];
  const member = boot.personnel.find(
    (p) => p.staffGroup === column.staffGroup && (p.departmentIds?.includes(dept.id) || p.departmentId === dept.id),
  );
  check("Sütun grubuna uygun personel bulundu", Boolean(member), column.staffGroup);

  const firstAssign = await putCell(dept.id, FIRST_DAY, column.key, member.id);
  check(
    "Nöbet hücresi ayın ilk gününe atandı",
    firstAssign.schedule?.personnelId === member.id &&
      firstAssign.schedule?.columnKey === column.key &&
      firstAssign.schedule?.scheduleDate === FIRST_DAY,
  );

  const lastAssign = await putCell(dept.id, LAST_DAY, column.key, member.id);
  check(
    "Nöbet hücresi ayın son gününe atandı",
    lastAssign.schedule?.personnelId === member.id && lastAssign.schedule?.scheduleDate === LAST_DAY,
  );

  const afterAssign = await request(`/api/roster?dept=${dept.id}&year=${YEAR}&month=${MONTH}&group=${column.staffGroup}`);
  check(
    "Atamalar çizelgede kalıcı",
    [FIRST_DAY, LAST_DAY].every((date) =>
      afterAssign.schedules.some(
        (s) => s.personnelId === member.id && s.scheduleDate === date && s.columnKey === column.key,
      ),
    ),
  );

  const clearedFirst = await putCell(dept.id, FIRST_DAY, column.key, null);
  check("Nöbet hücresi boşaltıldı", clearedFirst.schedule === null && clearedFirst.removed === 1);
  const clearedLast = await putCell(dept.id, LAST_DAY, column.key, null);
  check("Ayın son günündeki hücre de boşaltıldı", clearedLast.schedule === null && clearedLast.removed === 1);

  await expectError("Eksik alanlı hücre isteği reddedildi", "PUT", "/api/roster/cell", { departmentId: dept.id }, 400, "Eksik alan");

  // 6) Hata yolları: grup koruması ve vardiya çakışması ───────────────────
  const supportRoster = await request(`/api/roster?dept=${dept.id}&year=${YEAR}&month=${MONTH}&group=DESTEK`);
  check("Temizlik/destek çizelgesi ayrı sütunlarla geldi", supportRoster.columns?.length > 0, `${supportRoster.columns?.length} sütun`);
  const supportMember = boot.personnel.find(
    (p) => p.staffGroup === "DESTEK" && (p.departmentIds?.includes(dept.id) || p.departmentId === dept.id),
  );
  check("Temizlik/destek grubunda personel bulundu", Boolean(supportMember));

  const supportColumn = supportRoster.columns[0];
  await expectError(
    "Farklı gruptaki personel sütuna atanamıyor (409)",
    "PUT",
    "/api/roster/cell",
    { departmentId: dept.id, date: WRONG_GROUP_DAY, columnKey: supportColumn.key, personnelId: member.id },
    409,
    "farklı gruptaki",
  );
  const afterWrongGroup = await request(`/api/roster?dept=${dept.id}&year=${YEAR}&month=${MONTH}&group=DESTEK`);
  check(
    "Reddedilen grup ataması çizelgeye yazılmadı",
    !afterWrongGroup.schedules.some((s) => s.personnelId === member.id && s.scheduleDate === WRONG_GROUP_DAY),
  );

  const overlapping = findOverlappingColumns(supportRoster.columns);
  check("Çakışma testi için kesişen iki sütun bulundu", Boolean(overlapping));
  const [firstColumn, secondColumn] = overlapping;
  const supportAssign = await putCell(dept.id, OVERLAP_DAY, firstColumn.key, supportMember.id);
  check("Destek personeli ilk sütuna atandı", supportAssign.schedule?.personnelId === supportMember.id);

  await expectError(
    "Aynı gün kesişen ikinci vardiya reddedildi (409)",
    "PUT",
    "/api/roster/cell",
    { departmentId: dept.id, date: OVERLAP_DAY, columnKey: secondColumn.key, personnelId: supportMember.id },
    409,
    "Çakışma",
  );
  const afterConflict = await request(`/api/roster?dept=${dept.id}&year=${YEAR}&month=${MONTH}&group=DESTEK`);
  check(
    "Çakışma denemesi mevcut atamayı bozmadı",
    afterConflict.schedules.some(
      (s) => s.personnelId === supportMember.id && s.scheduleDate === OVERLAP_DAY && s.columnKey === firstColumn.key,
    ) &&
      !afterConflict.schedules.some((s) => s.scheduleDate === OVERLAP_DAY && s.columnKey === secondColumn.key),
  );

  const clearedConflictCell = await putCell(dept.id, OVERLAP_DAY, firstColumn.key, null);
  check("Çakışma testi hücresi boşaltıldı", clearedConflictCell.schedule === null && clearedConflictCell.removed === 1);

  // 7) Kaynak denetimi (CSRF) — panelde oturum olmadığı tek savunma budur ───
  const csrfWrite = await crossOrigin("PUT", "/api/timesheet", {
    personnelId: person.id, entryDate: CSRF_DAY, shiftType: "MANUAL", hoursWorked: 5,
  });
  check(
    "Yabancı kaynaktan puantaj yazma reddedildi (403)",
    csrfWrite.status === 403 && typeof csrfWrite.data?.error === "string",
    `${csrfWrite.status} ${csrfWrite.data?.error ?? ""}`.trim(),
  );
  const afterCsrfWrite = await request(`/api/timesheet?year=${YEAR}&month=${MONTH}&personnel=${person.id}`);
  check(
    "Reddedilen puantaj yazması veritabanına dokunmadı",
    !afterCsrfWrite.entries.some((entry) => entry.entryDate === CSRF_DAY),
  );

  // Aynı kaynak (Origin başlığı yok veya yerel adres) yazmaya devam etmeli:
  // koruma yanlışlıkla panelin kendi isteklerini kilitliyorsa test burada düşer.
  const sameOriginWrite = await putTimesheet(person.id, CSRF_DAY, 4);
  check("Aynı kaynaktan puantaj yazımı çalışıyor", sameOriginWrite.entry?.hoursWorked === 4);

  const backup = await request("/api/backup", { method: "POST" });
  check("Denet için yedek alındı", Boolean(backup?.id), backup?.filename);
  const csrfDelete = await crossOrigin("DELETE", "/api/backup", { ids: [backup.id] });
  check("Yabancı kaynaktan yedek silme reddedildi (403)", csrfDelete.status === 403, String(csrfDelete.status));
  const backupsAfterCsrf = await request("/api/backup");
  check(
    "Reddedilen silme yedeği düşürmedi",
    (backupsAfterCsrf.backups ?? []).some((row) => row.id === backup.id),
  );
  await request("/api/backup", { method: "DELETE", body: JSON.stringify({ ids: [backup.id] }) });
  const backupsAfterOwnDelete = await request("/api/backup");
  check(
    "Aynı kaynaktan yedek silme çalışıyor",
    !(backupsAfterOwnDelete.backups ?? []).some((row) => row.id === backup.id),
  );

  // 7b) Yedek doğrulama: "yedek var" ≠ "yedek işe yarar" ────────────────────
  // Bozuk yedekler ancak geri yükleme gecesinde fark edilir. Bu bölüm hem
  // sağlam yedeğin onaylandığını hem de üç gerçek bozulma biçiminin (kırpılmış
  // satır + sayım uyuşmazlığı, FK yetim satırı, ters izin aralığı) yakalandığını
  // doğrular. Bozuk satırlar doğrudan tabloya yazılır: panel kendi yedeklerini
  // asla bozmaz, ama diske yarıda yazılmış bir yedeği doğrulamak zorundadır.
  const { Pool } = await import("pg");
  const smokePool = new Pool({ connectionString: process.env.DATABASE_URL });
  const corruptIds = [];
  try {
    const good = await request("/api/backup", { method: "POST" });
    check("Doğrulama için yedek alındı", Boolean(good?.id), good?.filename);

    const goodVerify = await request("/api/backup/verify", {
      method: "POST",
      body: JSON.stringify({ id: good.id }),
    });
    check(
      "Sağlam yedek doğrulandı",
      goodVerify.checked === 1 && goodVerify.results?.[0]?.ok === true,
      goodVerify.results?.[0]?.summary,
    );
    check(
      "Doğrulama özeti ayarlara işlendi",
      Boolean(goodVerify.at) && (await request("/api/backup")).lastCheck?.checked >= 1,
    );

    // Dosyadan yükleme akışı: gövde satır içi gönderilince de aynı denetim koşmalı.
    const inlineResponse = await fetchWithTimeout("/api/backup/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: "bos metin", filename: "smoke-inline.json" }),
    });
    const inlineBody = await inlineResponse.json();
    check(
      "Satır içi yedek denetimi bozuk gövdeyi reddediyor",
      inlineResponse.status === 200 && inlineBody.inline === true && inlineBody.ok === false,
      JSON.stringify(inlineBody).slice(0, 160),
    );

    const downloaded = await request(`/api/backup/${good.id}`);
    const payload = downloaded.format === "personel26" ? downloaded.data : downloaded;
    const personnelCount = (payload.personnel ?? []).length;
    check("Yedek gövdesinde personel satırları var", personnelCount > 0, `${personnelCount} satır`);

    // a) Kırpılmış + sayım uyuşmazlığı: son personel satırı silinmiş ama
    //    record_counts hâlâ eski sayıyı gösteriyor.
    const truncated = { ...payload, personnel: (payload.personnel ?? []).slice(0, -1) };
    const inserted = await smokePool.query(
      `INSERT INTO db_backups (filename, kind, record_counts, data)
       VALUES ($1, 'MANUAL', $2::jsonb, $3::jsonb) RETURNING id`,
      [
        "SMOKE-KIRPILMIS.json",
        JSON.stringify({ personnel: personnelCount }),
        JSON.stringify(truncated),
      ],
    );
    corruptIds.push(inserted.rows[0].id);

    // b) FK yetimi + ters izin aralığı: olmayan personele bağlı puantaj/izin.
    const orphanId = "00000000-0000-4000-8000-000000000000";
    const brokenRefs = {
      ...payload,
      timesheet_entries: [...(payload.timesheet_entries ?? []), {
        id: "00000000-0000-4000-8000-000000000001",
        personnelId: orphanId,
        entryDate: FIRST_DAY,
        hoursWorked: 8,
        notes: "smoke",
        shiftType: "MANUAL",
      }],
      leave_requests: [...(payload.leave_requests ?? []), {
        id: "00000000-0000-4000-8000-000000000002",
        personnelId: orphanId,
        leaveType: "YILLIK",
        startDate: LEAVE_END,
        endDate: LEAVE_START,
        status: "APPROVED",
        reason: "smoke",
      }],
    };
    const broken = await smokePool.query(
      `INSERT INTO db_backups (filename, kind, record_counts, data)
       VALUES ($1, 'MANUAL', $2::jsonb, $3::jsonb) RETURNING id`,
      ["SMOKE-FK-YETIMI.json", "{}", JSON.stringify(brokenRefs)],
    );
    corruptIds.push(broken.rows[0].id);

    const clippedVerify = await request("/api/backup/verify", {
      method: "POST",
      body: JSON.stringify({ id: corruptIds[0] }),
    });
    const clipped = clippedVerify.results?.[0];
    check(
      "Kırpılmış yedek reddedildi ve sayım uyuşmazlığı bulundu",
      clipped?.ok === false && (clipped.errors ?? []).some((issue) => issue.message.includes("kayıt")),
      JSON.stringify(clipped?.errors ?? []).slice(0, 180),
    );

    const orphanVerify = await request("/api/backup/verify", {
      method: "POST",
      body: JSON.stringify({ id: corruptIds[1] }),
    });
    const orphan = orphanVerify.results?.[0];
    const orphanErrors = (orphan?.errors ?? []).map((issue) => issue.message);
    check("FK yetimi bulunan yedek reddedildi", orphan?.ok === false, JSON.stringify(orphan?.summary ?? "").slice(0, 160));
    check(
      "Yetim satır foreign key uyarısıyla işaretlendi",
      orphanErrors.some((message) => message.includes("foreign key")),
      JSON.stringify(orphanErrors).slice(0, 220),
    );
    check("Ters izin aralığı yakalandı", orphanErrors.some((message) => message.includes("bitiş")));

    const sweep = await request("/api/backup/verify", { method: "POST", body: "{}" });
    check(
      "Toplu doğrulama bozukları ayrı saydı",
      sweep.failed >= 2 && sweep.ok >= 1,
      `sağlam ${sweep.ok}, bozuk ${sweep.failed}`,
    );

    const listAfterCheck = await request("/api/backup");
    check(
      "Yedek listesi son doğrulamayı taşıyor",
      listAfterCheck.lastCheck?.failed >= 2 && typeof listAfterCheck.lastCheck?.at === "string",
      JSON.stringify(listAfterCheck.lastCheck).slice(0, 160),
    );

    // c) .sql dosya yedeği denetimi: kesik yazılmış kopya tespit edilmeli.
    const folderCheck = await request("/api/backup/folder", {
      method: "POST",
      body: JSON.stringify({ action: "check" }),
    });
    check(
      "SQL dosyası doğrulaması kesik dosyaları ayırdı",
      Array.isArray(folderCheck.truncated) && Array.isArray(folderCheck.files),
      `${folderCheck.checked ?? 0} dosya, ${folderCheck.truncated?.length ?? 0} kesik`,
    );

    await request("/api/backup", { method: "DELETE", body: JSON.stringify({ ids: corruptIds }) });
    const afterCleanup = await request("/api/backup");
    check(
      "Deneme yedekleri temizlendi",
      !corruptIds.some((id) => (afterCleanup.backups ?? []).some((row) => row.id === id)),
    );
  } finally {
    await smokePool.end().catch(() => {});
  }

  // 8) Onay akışı bütünlüğü: üç aşama çalışmalı, ret geri alınamaz ──────────
  const leave = await request("/api/leaves", {
    method: "POST",
    body: JSON.stringify({ personnelId: person.id, leaveType: "YILLIK", startDate: LEAVE_START, endDate: LEAVE_END, reason: "duman" }),
  });
  const leaveId = leave?.leave?.id;
  check("İzin talebi oluşturuldu (PENDING)", Boolean(leaveId) && leave.leave.status === "PENDING");

  const stageOne = await request("/api/leaves", { method: "PATCH", body: JSON.stringify({ id: leaveId, action: "approve-stage", by: "TEST" }) });
  check("Birinci aşama onayı MUDUR'a devrediyor", stageOne?.leave?.approvalStage === "MUDUR" && stageOne.leave.status === "PENDING");
  await request("/api/leaves", { method: "PATCH", body: JSON.stringify({ id: leaveId, action: "approve-stage", by: "TEST" }) });
  const stageThree = await request("/api/leaves", { method: "PATCH", body: JSON.stringify({ id: leaveId, action: "approve-stage", by: "TEST" }) });
  check("Üçüncü aşama onayı talebi sonuçlandırıyor", stageThree?.leave?.status === "APPROVED" && stageThree.leave.approvalStage === "DONE");
  const approvedSheet = await request(`/api/timesheet?year=${YEAR}&month=${MONTH}&personnel=${person.id}`);
  check(
    "Onaylanan izin puantaja işlendi",
    (approvedSheet.entries ?? []).some((entry) => entry.entryDate === LEAVE_START && entry.shiftType === "YILLIK"),
  );

  await request("/api/leaves", { method: "PATCH", body: JSON.stringify({ id: leaveId, action: "reject", by: "TEST", note: "duman ret" }) });
  const revive = await fetchWithTimeout("/api/leaves", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: leaveId, action: "approve-stage", by: "TEST" }),
  });
  const reviveBody = await revive.json().catch(() => null);
  check(
    "Sonuçlanmış talep tek adımda yeniden onaylanamıyor (409)",
    revive.status === 409 && typeof reviveBody?.error === "string",
    `${revive.status} ${reviveBody?.error ?? ""}`.trim(),
  );
  const leavesAfterRevive = await request(`/api/leaves?personnel=${person.id}`);
  const revived = (leavesAfterRevive.leaves ?? []).find((row) => row.id === leaveId);
  check("Reddedilen talebin durumu korundu", revived?.status === "REJECTED", revived?.status);

  await request("/api/leaves", { method: "DELETE", body: JSON.stringify({ id: leaveId }) });
  const leavesAfterDelete = await request(`/api/leaves?personnel=${person.id}`);
  check("Test izin kaydı silindi", !(leavesAfterDelete.leaves ?? []).some((row) => row.id === leaveId));

  // 9) Girdi doğrulama: bozuk değer veritabanına değil yanıt mesajına dönmeli ─
  // Bu kontroller 1. sürümde sessizce veri bozan / ham SQL sızdıran yolları
  // kilitler (rapor: Y-1, Y-2, Y-5, O-5).
  const RAW_SQL = /ERROR:|invalid input syntax|violates|does not exist|relation|failed query/i;

  /** Beklenen 400: JSON gövde + Türkçe mesaj + ham SQL/İç hata sızmamalı. */
  async function expectBadRequest(name, method, path, body, messagePart) {
    const response = await fetchWithTimeout(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => null);
    const leaked = RAW_SQL.test(String(data?.error ?? ""));
    check(
      name,
      response.status === 400 && typeof data?.error === "string" &&
        data.error.includes(messagePart) && !leaked,
      `${response.status} ${data?.error ?? ""}`.trim(),
    );
    return response.status;
  }

  // Puantaj saati: negatif, 24 üstü ve virgüllü girdi
  await expectBadRequest(
    "Negatif puantaj saati reddedildi (400)", "PUT", "/api/timesheet",
    { personnelId: person.id, entryDate: VALID_DAY, shiftType: "MANUAL", hoursWorked: -8 }, "negatif olamaz",
  );
  await expectBadRequest(
    "24 saati aşan puantaj saati reddedildi (400)", "PUT", "/api/timesheet",
    { personnelId: person.id, entryDate: VALID_DAY, shiftType: "MANUAL", hoursWorked: 999 }, "en fazla 24 saat",
  );
  await expectBadRequest(
    "Metne dönüşen puantaj saati reddedildi (400)", "PUT", "/api/timesheet",
    { personnelId: person.id, entryDate: VALID_DAY, shiftType: "MANUAL", hoursWorked: "sekiz" }, "Çalışma saati sayı olmalı",
  );
  const commaHours = await putTimesheet(person.id, VALID_DAY, "7,5");
  check(
    "Virgüllü saat tek ondalığa çevrilip kaydedildi",
    commaHours.entry?.hoursWorked === 7.5,
    String(commaHours.entry?.hoursWorked),
  );
  const afterInvalidHours = await request(`/api/timesheet?year=${YEAR}&month=${MONTH}&personnel=${person.id}`);
  check(
    "Reddedilen puantaj denemeleri gün sayısını bozmadı",
    afterInvalidHours.entries.filter((entry) => entry.entryDate === VALID_DAY).length === 1,
  );

  // Tarih: biçim ve gerçek gün denetimi
  await expectBadRequest(
    "Olmayan gün (30 Şubat) reddedildi (400)", "PUT", "/api/timesheet",
    { personnelId: person.id, entryDate: "2025-02-30", hoursWorked: 8 }, "YYYY-AA-GG",
  );
  await expectBadRequest(
    "GG.AA.YYYY biçimli tarih reddedildi (400)", "PUT", "/api/timesheet",
    { personnelId: person.id, entryDate: "30.11.2025", hoursWorked: 8 }, "YYYY-AA-GG",
  );

  // Kimlik: UUID olmayan personel/personel arama anahtarı
  await expectBadRequest(
    "UUID olmayan personel kimliği reddedildi (400)", "PUT", "/api/timesheet",
    { personnelId: "1234", entryDate: VALID_DAY, hoursWorked: 8 }, "Geçersiz personel numarası",
  );
  await expectBadRequest(
    "UUID olmayan izin talebi reddedildi (400)", "PATCH", "/api/leaves",
    { id: "abc", action: "approve-stage" }, "Geçersiz izin talebi numarası",
  );

  // Dönem: ay 0–11, yıl makar aralıkta
  await expectBadRequest(
    "Ay 12 olan puantaj sorgusu reddedildi (400)", "GET", "/api/timesheet?year=2025&month=12&personnel=" + person.id,
    undefined, "Geçersiz ay",
  );
  await expectBadRequest(
    "Yıl 1800 olan puantaj sorgusu reddedildi (400)", "GET", "/api/timesheet?year=1800&month=10&personnel=" + person.id,
    undefined, "Geçersiz yıl",
  );

  // Vardiya saati: eskiden 74,15 saat üreten "25:00" girdisi
  await expectBadRequest(
    "Geçersiz vardiya saati (25:00) reddedildi (400)", "PATCH", "/api/roster/columns",
    { id: column.id, startTime: "25:00" }, "HH:MM",
  );
  const columnsAfterBadTime = await request(`/api/roster/columns?dept=${dept.id}&year=${YEAR}&month=${MONTH}`);
  const stillSame = (columnsAfterBadTime.columns ?? []).find((c) => c.id === column.id);
  check(
    "Reddedilen vardiya saati sütunu bozmadı",
    stillSame?.startTime === column.startTime && stillSame?.endTime === column.endTime,
    `${stillSame?.startTime}–${stillSame?.endTime}`,
  );

  // Şablon slotları
  await expectBadRequest(
    "Geçersiz slot içeren şablon reddedildi (400)", "POST", "/api/templates",
    { name: "Duman Bozuk Şablon", slots: [{ label: "Kusurlu", startTime: "08:00", endTime: "99:99" }] },
    "HH:MM",
  );
  const templatesAfterBad = await request("/api/templates");
  check(
    "Reddedilen şablon listede oluşmadı",
    !(templatesAfterBad.templates ?? []).some((tpl) => tpl.name === "Duman Bozuk Şablon"),
  );

  // Dönem girdisi (O-5 kalanı): üç yazma ucu yıl/ayı denetlemeden kabul
  // ediyordu — ay 99 gibi bir değer duty_columns'a yazılıp sonra ay hesabını
  // (monthRange) bozan hayalet bir dönem üretirdi.
  await expectBadRequest(
    "Nöbet sütunu için ay 12 reddedildi (400)", "POST", "/api/roster/columns",
    { departmentId: dept.id, year: YEAR, month: 12, service: "Duman Hayalet", startTime: "08:00", endTime: "16:00" },
    "Geçersiz ay",
  );
  await expectBadRequest(
    "Nöbet sütunu için yıl \"abc\" reddedildi (400)", "POST", "/api/roster/columns",
    { departmentId: dept.id, year: "abc", month: MONTH, service: "Duman Hayalet", startTime: "08:00", endTime: "16:00" },
    "Geçersiz yıl",
  );
  await expectBadRequest(
    "Taslak doldurma için ay 99 reddedildi (400)", "POST", "/api/roster/draft",
    { departmentId: dept.id, year: YEAR, month: 99 }, "Geçersiz ay",
  );
  const periodTemplate = await request("/api/templates", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      departmentId: dept.id, name: "Duman Dönem Testi",
      slots: [{ service: "Duman", shiftLabel: "Test", startTime: "08:00", endTime: "16:00" }],
    }),
  });
  const periodTemplateId = periodTemplate.templates?.[0]?.id ?? periodTemplate.template?.id;
  await expectBadRequest(
    "Şablon işleme için ay 13 reddedildi (400)", "POST", "/api/templates/process",
    { templateId: periodTemplateId, departmentId: dept.id, year: YEAR, month: 13 }, "Geçersiz ay",
  );
  if (periodTemplateId) {
    await request("/api/templates", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: periodTemplateId }) });
  }

  // TC Kimlik No
  await expectBadRequest(
    "10 haneli TC reddedildi (400)", "POST", "/api/personnel",
    { name: "Duman Deneme", departmentId: dept.id, tcNo: "1234567890" }, "11 haneli olmalıdır",
  );
  const tcClash = await fetchWithTimeout("/api/personnel", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Duman Deneme", departmentId: dept.id, tcNo: existingTcNo }),
  });
  const tcClashBody = await tcClash.json().catch(() => null);
  check(
    "Başkasına ait TC ile yeni personel reddedildi (409)",
    tcClash.status === 409 && typeof tcClashBody?.error === "string" && !RAW_SQL.test(String(tcClashBody?.error ?? "")),
    `${tcClash.status} ${tcClashBody?.error ?? ""}`.trim(),
  );

  // O-2: okuma uçları hatada JSON dönmeli — boş gövdeli 500 arayüzü
  // `res.json()` içinde patlatıyor ve kullanıcıya "beklenmeyen hata" çıkıyordu.
  await expectBadRequest(
    "Bozuk dönem/servis sorgusu JSON hata döndürüyor (400)", "GET",
    "/api/roster/columns?dept=x&year=1&month=2", undefined, "Geçersiz birim numarası",
  );
  await expectBadRequest(
    "Ay 12 olan sütun sorgusu reddedildi (400)", "GET",
    `/api/roster/columns?dept=${dept.id}&year=${YEAR}&month=12`, undefined, "Geçersiz ay",
  );
  const okColumns = await request(`/api/roster/columns?dept=${dept.id}&year=${YEAR}&month=${MONTH}`);
  check("Geçerli dönem sütun sorgusu çalışıyor", (okColumns.columns ?? []).length > 0, `${okColumns.columns?.length} sütun`);

  const badAvatar = await fetchWithTimeout("/api/personnel/avatar/not-a-uuid");
  await badAvatar.body?.cancel().catch(() => {});
  check("UUID olmayan profil fotoğrafı isteği 404 dönüyor", badAvatar.status === 404, String(badAvatar.status));
  const okAvatar = await fetchWithTimeout(`/api/personnel/avatar/${person.id}`);
  await okAvatar.body?.cancel().catch(() => {});
  check("Gerçek personel fotoğrafı ucu 404/200/304 ile yanıt veriyor", [200, 304, 404].includes(okAvatar.status), String(okAvatar.status));

  // Kimlik listeleri de denenir: UUID olmayan değer inArray() içinde Postgres'i
  // patlatıp ham SQL metnini müşteriye taşıyordu.
  await expectBadRequest(
    "UUID olmayan yedek silme isteği reddedildi (400)", "DELETE", "/api/backup",
    { ids: ["not-a-uuid"] }, "Geçersiz yedek numarası",
  );
  await expectBadRequest(
    "UUID olmayan birim silme isteği reddedildi (400)", "DELETE", "/api/departments",
    { id: "not-a-uuid" }, "Geçersiz birim numarası",
  );
  await expectBadRequest(
    "UUID olmayan duyuru güncellemesi reddedildi (400)", "PATCH", "/api/announcements",
    { id: "not-a-uuid", title: "kırık" }, "Geçersiz duyuru numarası",
  );

  await request("/api/timesheet", { method: "DELETE", body: JSON.stringify({ personnelId: person.id, entryDate: VALID_DAY }) });

  // 11) İzin bakiyesi ve kesişen talep (Y-4 / O-5 kalan kısmı) ──────────────
  const originalBalance = person.annualLeaveBalance ?? 20;
  await request("/api/personnel", {
    method: "PATCH",
    body: JSON.stringify({ id: person.id, annualLeaveBalance: 1 }),
  });
  await expectError(
    "Bakiyeyi aşan yıllık izin reddedildi (409)", "POST", "/api/leaves",
    { personnelId: person.id, leaveType: "YILLIK", startDate: LEAVE_START, endDate: LEAVE_END, reason: "bakiye" },
    409, "bakiye",
  );
  await request("/api/personnel", {
    method: "PATCH",
    body: JSON.stringify({ id: person.id, annualLeaveBalance: originalBalance }),
  });

  const overlapLeave = await request("/api/leaves", {
    method: "POST",
    body: JSON.stringify({ personnelId: person.id, leaveType: "MAZERET", startDate: LEAVE_START, endDate: LEAVE_END, reason: "çakışma ana" }),
  });
  const overlapId = overlapLeave?.leave?.id;
  check("Kesişen izin testi için talep oluşturuldu", Boolean(overlapId));
  const clashDayEnd = `${YEAR}-11-26`; // LEAVE_START/END 24–25 Kasım
  await expectError(
    "Kesişen ikinci izin talebi reddedildi (409)", "POST", "/api/leaves",
    { personnelId: person.id, leaveType: "YILLIK", startDate: "2025-11-25", endDate: clashDayEnd, reason: "çakışma" },
    409, "zaten bir",
  );
  const leavesAfterClash = await request(`/api/leaves?personnel=${person.id}`);
  check(
    "Reddedilen kesişen talep kaydedilmedi",
    !(leavesAfterClash.leaves ?? []).some((row) => (row.reason ?? "").includes("çakışma") && row.id !== overlapId),
  );
  await request("/api/leaves", { method: "DELETE", body: JSON.stringify({ id: overlapId }) });

  // 12) Sorgu ekranında ikinci faktör (Y-4a) ────────────────────────────────
  // TC'yi öğrenmek (eski belge, fotoğraf, sözlü) tek başına yeterli olmamalı:
  // ekranda TC ile sorgu artık soyad doğrulaması ister.
  await expectError(
    "Yalnızca TC ile sorgu reddedildi (400, ikinci faktör zorunlu)", "POST", "/api/personel-lookup",
    { tcNo: "10000000146" }, 400, "soyad",
  );
  await expectError(
    "TC + yanlış soyad reddedildi (400)", "POST", "/api/personel-lookup",
    { tcNo: "10000000146", surname: "YANLISSOYAD" }, 400, "eşleşmedi",
  );
  await expectError(
    "Bozuk TC + soyad kombinasyonu reddedildi (400)", "POST", "/api/personel-lookup",
    { tcNo: "1234", surname: "ÇELİK" }, 400, "11 haneli",
  );
  const secondFactor = await request("/api/personel-lookup", {
    method: "POST",
    body: JSON.stringify({ tcNo: "10000000146", surname: "çelik" }),
  });
  check(
    "TC + doğru soyad sorguyu açıyor (harf duyarsız)",
    Boolean(secondFactor?.person?.name) && Array.isArray(secondFactor.entries),
    JSON.stringify(secondFactor?.person ?? {}).slice(0, 80),
  );

  // 13) Sorgu ekranı hız sınırı (Y-4) ───────────────────────────────────────
  // README uzun süredir "hız sınırlı" diyordu; artık gerçekten sınır var.
  let lookupLimited = null;
  for (let i = 0; i < 40; i++) {
    const res = await fetchWithTimeout("/api/personel-lookup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fullName: "AYŞE ÇELİK" }),
    });
    const text = await res.text(); // gövde bir kez okunur: sonra .json() denenmez
    if (res.status === 429) {
      let body = null;
      try { body = JSON.parse(text); } catch { /* gövde JSON değilse check düşer */ }
      lookupLimited = { retryAfter: res.headers.get("retry-after"), body };
      break;
    }
  }
  check(
    "Art arda sorgular hız sınırına takıyor (429 + Retry-After)",
    Boolean(lookupLimited) && Number(lookupLimited.retryAfter) > 0 && typeof lookupLimited.body?.error === "string",
    lookupLimited ? `Retry-After ${lookupLimited.retryAfter}` : "429 hiç gelmedi (P26_LOOKUP_RATE_LIMIT çok mu yüksek?)",
  );

  // 14) Yazı alanı uzunluğu ve gövde boyutu (O-10) ──────────────────────────
  // Ölçülmüştü: 400.000 karakterlik bir `name` kaydedilebiliyordu ve tek şişik
  // kayıt `GET /api/personnel` yanıtını 1,6 MB'a, her JSON yedeğini 2,3 MB'a
  // taşıyordu. 25 MB'lık bir gövde ise kimliksiz sorgu ucaında okunup
  // çözümeleniyordu. Uzunluklar reddedilir (kırpılmaz); gövde boyutu istek
  // katmanında, gövde hiç okunmadan 413 ile döner.
  const LONG_NAME = "KOCAMIS".repeat(20_000);
  // Karşılaştırma tabanı: eski kurulumlarda kalmış uzun adlar varsa test onu
  // değil, **kendi denemelerinin ürettiği artışı** denetler.
  const longBefore = (await request("/api/personnel")).personnel
    .filter((row) => (row.name ?? "").length > 200).length;
  await expectBadRequest("Aşırı uzun personel adı reddedildi (400)", "POST", "/api/personnel",
    { name: LONG_NAME, departmentIds: [dept.id] }, "en fazla 150");
  await expectBadRequest("Aşırı uzun ad PATCH ile de reddedildi (400)", "PATCH", "/api/personnel",
    { id: person.id, name: LONG_NAME }, "en fazla 150");
  await expectBadRequest("Aşırı uzun duyuru metni reddedildi (400)", "POST", "/api/announcements",
    { title: "duman", body: "B".repeat(120_000), departmentId: dept.id }, "en fazla 20000");
  await expectBadRequest("Aşırı uzun izin gerekçesi reddedildi (400)", "POST", "/api/leaves",
    { personnelId: person.id, leaveType: "YILLIK", startDate: LEAVE_START, endDate: LEAVE_END, reason: "G".repeat(5_000) },
    "en fazla 2000");
  await expectBadRequest("Aşırı uzun şablon etiketi reddedildi (400)", "POST", "/api/templates",
    { departmentId: dept.id, name: "duman", slots: [{ service: "S".repeat(500), shiftLabel: "x", startTime: "08:00", endTime: "16:00" }] },
    "en fazla 160");

  // Reddedilen yazımlar mevcut veriyi değiştirmemiş olmalı.
  const peopleAfterLong = await request("/api/personnel");
  const untouched = peopleAfterLong.personnel.find((row) => row.id === person.id);
  check("Reddedilen uzun ad mevcut kayda dokunmadı", untouched?.name === person.name, `${untouched?.name?.length ?? 0} karakter`);
  const longAfter = peopleAfterLong.personnel.filter((row) => (row.name ?? "").length > 200).length;
  check("Reddedilen uzun ad yeni kayıt üretmedi", longAfter === longBefore, `${longBefore} → ${longAfter}`);

  // Sınır tam üstü kabul edilmeli: duvar yanlış yere örülmedi mi?
  const edgeName = "EDGE".repeat(36) + "ABCDEF"; // tam 150 karakter (36×4+6)
  check("Deneme adı gerçekten 150 karakter", edgeName.length === 150, String(edgeName.length));
  const edgePerson = await request("/api/personnel", {
    method: "POST",
    body: JSON.stringify({ name: edgeName, departmentIds: [dept.id], personnelType: "MEMUR", staffGroup: "DESTEK" }),
  });
  check("150 karakterlik ad kabul ediliyor (sınır üstü değil)", Boolean(edgePerson?.personnel?.id));
  // `hard: true` — paneldeki silme varsayılan olarak **pasifleştirme**dir
  // (personel geçmişi korunur); deneme kaydı geride kalmamalı.
  await request("/api/personnel", { method: "DELETE", body: JSON.stringify({ id: edgePerson.personnel.id, hard: true }) });
  const afterHardDelete = await request("/api/personnel");
  check("Sınır denemesi kaydı kalıcı silindi",
    !afterHardDelete.personnel.some((row) => row.id === edgePerson.personnel.id));

  // Gövde boyutu: 3 MB'lık istek okunmadan reddedilmeli (proxy katmanı).
  const hugeResponse = await fetchWithTimeout("/api/personel-lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fullName: `${"A".repeat(3_000_000)} B` }),
  });
  const hugeBody = await hugeResponse.json().catch(() => null);
  check(
    "Dev gövde okunmadan 413 ile reddediliyor",
    hugeResponse.status === 413 && typeof hugeBody?.error === "string" && hugeBody.error.includes("çok büyük"),
    `${hugeResponse.status} ${hugeBody?.error ?? ""}`.trim(),
  );

  // 16) Toplu yazım yolları (P-2): hücre hücre döngü → tek ifade
  // 13. turda ölçüldü: bir nöbet sütununu yeniden adlandırmak 125.000 satırlık
  // veritabanında **15 saniye** sürüyordu (112 tekil UPDATE + hücre başına 3
  // sorguluk puantaj senkronu) ve bir servisi silmek 4,9 saniye. Döngüler tek
  // ifadeye çevrilirken davranışın **birebir** aynı kaldığı burada denetlenir:
  // toplu senkronun yazdığı saat, tek hücrelik yolun yazdığı saatle eşitolmalı.
  {
    const DAY_A = `${YEAR}-${String(MONTH + 1).padStart(2, "0")}-09`;
    const DAY_B = `${YEAR}-${String(MONTH + 1).padStart(2, "0")}-10`;
    const newColumn = await request("/api/roster/columns", {
      method: "POST",
      body: JSON.stringify({
        departmentId: dept.id, year: YEAR, month: MONTH, staffGroup: column.staffGroup,
        service: "Toplu test", shiftLabel: "Vardiya T", startTime: "08:00", endTime: "16:00",
      }),
    });
    const colId = newColumn.column?.id;
    check("Toplu test sütunu oluşturuldu", Boolean(colId), JSON.stringify(newColumn).slice(0, 120));

    // (a) Tek hücrelik yoldan iki atama — puantaj saatini çekirdek fonksiyon yazar.
    await putCell(dept.id, DAY_A, newColumn.column.key, member.id);
    const beforeHours = (await request(`/api/timesheet?year=${YEAR}&month=${MONTH}&personnel=${member.id}`))
      .entries.find((row) => row.entryDate === DAY_A);
    check("Hücre ataması puantaja tekil yoldan yazıldı",
      beforeHours?.shiftType === "NOBET" && Number(beforeHours.hoursWorked) > 0,
      JSON.stringify(beforeHours ?? null).slice(0, 120));

    // (b) Sütun saatlerini **toplu** yoldan değiştir (tek UPDATE + toplu senkron).
    const renamed = await request("/api/roster/columns", {
      method: "PATCH", body: JSON.stringify({ id: colId, startTime: "07:00", endTime: "17:00" }),
    });
    check("Sütun saatleri toplu yolla güncellendi", renamed.column?.startTime === "07:00",
      JSON.stringify(renamed).slice(0, 120));

    const schedulesAfter = (await request(`/api/roster?dept=${dept.id}&year=${YEAR}&month=${MONTH}&group=${column.staffGroup}`))
      .schedules.filter((row) => row.columnKey === newColumn.column.key);
    check("Bağlı tüm nöbetler yeni saatleri aldı (tek ifade, atlanan satır yok)",
      schedulesAfter.length >= 1 && schedulesAfter.every((row) => row.startTime === "07:00" && row.endTime === "17:00"),
      schedulesAfter.map((row) => `${row.scheduleDate} ${row.startTime}-${row.endTime}`).join(", "));

    // (c) Eşdeğerlik: aynı sütuna **yeni** atanan gün (tekil yol) ile toplu
    // senkronun güncellediği gün aynı saati taşımalı.
    await putCell(dept.id, DAY_B, newColumn.column.key, member.id);
    const entriesAfter = (await request(`/api/timesheet?year=${YEAR}&month=${MONTH}&personnel=${member.id}`)).entries;
    const hoursA = Number(entriesAfter.find((row) => row.entryDate === DAY_A)?.hoursWorked ?? -1);
    const hoursB = Number(entriesAfter.find((row) => row.entryDate === DAY_B)?.hoursWorked ?? -1);
    check("Toplu senkron, tekil senkronla aynı saati yazıyor",
      hoursA > 0 && hoursA === hoursB, `gün A=${hoursA} gün B=${hoursB}`);
    check("Saat değişimi puantaja yansıdı (8s → 9s+ farkı)",
      hoursA !== Number(beforeHours.hoursWorked), `önce ${beforeHours.hoursWorked} sonra ${hoursA}`);

    // (d) Sütunu sil: bağlı nöbetler ve NOBET puantajları toplu düşmeli.
    const removedColumn = await request("/api/roster/columns", {
      method: "DELETE", body: JSON.stringify({ id: colId }),
    });
    check("Sütun ve bağlı atamaları silindi",
      removedColumn.removedAssignments >= 1, JSON.stringify(removedColumn).slice(0, 120));
    const entriesFinal = (await request(`/api/timesheet?year=${YEAR}&month=${MONTH}&personnel=${member.id}`)).entries;
    check("Silinen sütunun puantaj kayıtları da kalktı (bozuk saat bırakmadı)",
      ![DAY_A, DAY_B].some((date) => entriesFinal.some((row) =>
        row.entryDate === date && row.shiftType === "NOBET")),
      entriesFinal.filter((row) => [DAY_A, DAY_B].includes(row.entryDate)).map((r) => `${r.entryDate}:${r.shiftType}`).join(", "));

    // (e) Servis silmenin toplu personel aktarımı: kişi ana servisini
    // kaybedince köprüdeki diğer servisine taşınmalı (döngüde değil, tek ifade).
    const secondDept = await request("/api/departments", { method: "POST", body: JSON.stringify({ name: "Duman İkinci Servis" }) });
    const secondDeptId = secondDept.department?.id ?? secondDept.id;
    check("İkinci servis açıldı", Boolean(secondDeptId), JSON.stringify(secondDept).slice(0, 120));
    const reassignPerson = await request("/api/personnel", {
      method: "POST",
      body: JSON.stringify({
        name: "Duman Aktarim", departmentIds: [dept.id, secondDeptId],
        personnelType: "MEMUR", staffGroup: "DESTEK",
      }),
    });
    const movedPersonId = reassignPerson.personnel?.id;
    // Ana servis ikinci servis olacak şekilde düzeltiliyor (silinecek olan o).
    await request("/api/personnel", { method: "PATCH", body: JSON.stringify({ id: movedPersonId, departmentId: secondDeptId }) });
    const beforeDelete = (await request("/api/personnel")).personnel.find((row) => row.id === movedPersonId);
    await request("/api/departments", { method: "DELETE", body: JSON.stringify({ id: secondDeptId }) });
    const afterDelete = (await request("/api/personnel")).personnel.find((row) => row.id === movedPersonId);
    check("Silinen servisin personeli köprüdeki diğer servise aktarıldı",
      beforeDelete?.departmentId === secondDeptId && afterDelete?.departmentId === dept.id,
      `${beforeDelete?.departmentId} → ${afterDelete?.departmentId}`);
    check("Aktarılan personel kaydı silinmedi (yetim üretmedi)", Boolean(afterDelete));
    await request("/api/personnel", { method: "DELETE", body: JSON.stringify({ id: movedPersonId, hard: true }) });
  }

  // 17) Okuma yolları (P-8, P-9): filtresiz tablo dökümü yok, servis
  // filtresi sunucuda çözülüyor, köprü atamaları kümenin parçası.
  // 14. turda ölçüldü: `/api/leaves` filtresiz çağrıldığında tüm tabloyu
  // (4.800 kayıt / 2.638 KB) indiriyordu ve **boş bir servisin ekranı** diğer
  // servislerin izinlerini gösteriyordu. P-9: aynı uçlardaki `filter` döngüsü
  // personel × atama sayısıyla çarpıyordu (5.000 kişide ~30 milyon karşılaştırma).
  {
    // Bu bölüm yazma yapıyor; bir kontrol düştüğünde dışarıdaki `finally`
    // çalışmaz, o yüzden temizlik burada kendi try/finally'sinde duruyor.
    let deptLeaveId = null, bridgeLeaveId = null, bridgePersonId = null, otherDeptId = null;
    try {
    const noFilter = await request("/api/leaves");
    check("Filtresiz izin isteği tüm tabloyu döndürmüyor",
      Array.isArray(noFilter.leaves) && noFilter.leaves.length === 0,
      `${noFilter.leaves?.length ?? "?"} kayıt`);
    const emptyList = await request("/api/leaves?personnel=");
    check("Boş personel listesi tüm tabloyu döndürmüyor",
      emptyList.leaves?.length === 0, JSON.stringify(emptyList).slice(0, 80));

    const deptLeave = await request("/api/leaves", {
      method: "POST",
      body: JSON.stringify({ personnelId: member.id, leaveType: "MAZERET", startDate: LEAVE_START, endDate: LEAVE_END, reason: "dept filtresi" }),
    });
    deptLeaveId = deptLeave?.leave?.id ?? null;
    check("Servis filtresi testi için izin talebi açıldı", Boolean(deptLeaveId),
      JSON.stringify(deptLeave).slice(0, 120));

    const byPersonnel = await request(`/api/leaves?personnel=${member.id}`);
    check("personnel= filtresi talebi getiriyor (geriye uyum)",
      (byPersonnel.leaves ?? []).some((row) => row.id === deptLeaveId),
      `${byPersonnel.leaves?.length} kayıt`);

    const byDept = await request(`/api/leaves?dept=${dept.id}`);
    check("dept= filtresi aynı talebi sunucu tarafında buluyor",
      (byDept.leaves ?? []).some((row) => row.id === deptLeaveId),
      `${byDept.leaves?.length} kayıt`);

    // Küme, istemcideki `personnelInDepartment` kuralıyla aynı olmalı.
    const bootData = await request("/api/bootstrap");
    const deptStaff = new Set((bootData.personnel ?? [])
      .filter((row) => row.departmentId === dept.id || (row.departmentIds ?? []).includes(dept.id))
      .map((row) => row.id));
    const outside = [...new Set((byDept.leaves ?? []).map((row) => row.personnelId))]
      .filter((id) => !deptStaff.has(id));
    check("dept filtresi yalnızca servisin aktif personelini kapsıyor",
      outside.length === 0, `taşan: ${outside.join(", ")}`);

    // Ana servisi başka olan ama **köprüden** bu servise bağlı personel de
    // kapsamda olmalı (istemci kuralı departmentIds'e de bakıyor).
    const otherDept = await request("/api/departments", { method: "POST", body: JSON.stringify({ name: "Duman Kopru Servisi" }) });
    otherDeptId = otherDept.department?.id ?? otherDept.id;
    const bridgePerson = await request("/api/personnel", {
      method: "POST",
      body: JSON.stringify({ name: "Duman Kopru Izin", departmentIds: [otherDeptId], personnelType: "MEMUR", staffGroup: "DESTEK" }),
    });
    bridgePersonId = bridgePerson.personnel?.id ?? null;
    const bridgePatch = await request("/api/personnel", {
      method: "PATCH", body: JSON.stringify({ id: bridgePersonId, departmentIds: [otherDeptId, dept.id] }),
    });
    // Yalnızca köprü ataması gönderilen PATCH eskiden 500 üretiyordu
    // ("No values to set"): ana departman değişmiyorsa güncellenecek alan yok.
    check("Yalnızca köprü ataması gönderen PATCH başarısız olmuyor",
      (bridgePatch.personnel?.departmentIds ?? []).length === 2,
      JSON.stringify(bridgePatch.personnel?.departmentIds ?? []));
    const bridgeLeave = await request("/api/leaves", {
      method: "POST",
      body: JSON.stringify({ personnelId: bridgePersonId, leaveType: "MAZERET", startDate: LEAVE_START, endDate: LEAVE_END, reason: "köprü izni" }),
    });
    bridgeLeaveId = bridgeLeave?.leave?.id ?? null;
    check("Köprü testi için izin talebi açıldı", Boolean(bridgeLeaveId),
      JSON.stringify(bridgeLeave).slice(0, 120));
    const byDeptAfterBridge = await request(`/api/leaves?dept=${dept.id}`);
    check("Köprüden bağlı personelin izni de dept filtresinde görünüyor",
      (byDeptAfterBridge.leaves ?? []).some((row) => row.id === bridgeLeaveId),
      `${byDeptAfterBridge.leaves?.length} kayıt`);
    const byOtherDept = await request(`/api/leaves?dept=${otherDeptId}`);
    check("Ana servisi diğer olan kişinin izni orada da görünüyor",
      (byOtherDept.leaves ?? []).some((row) => row.id === bridgeLeaveId),
      `${byOtherDept.leaves?.length} kayıt`);
    const otherWithoutMine = await request(`/api/leaves?dept=${otherDeptId}`);
    check("Başka servisin izni dept filtresine sızmıyor",
      !(otherWithoutMine.leaves ?? []).some((row) => row.id === deptLeaveId),
      (otherWithoutMine.leaves ?? []).map((row) => row.id).join(", "));

    // P-9: gruplama Map'e geçince köprü listesi davranışı değişmemeli.
    // Karşılaştırma için bootstrap **sonradan** okunur: köprü satırı bu
    // bölümde eklendi, bölüm başındaki okuma eski hâli taşır.
    const peopleList = await request("/api/personnel");
    const bootAfter = await request("/api/bootstrap");
    const bridgeRow = peopleList.personnel.find((row) => row.id === bridgePersonId);
    const bootBridgeRow = (bootAfter.personnel ?? []).find((row) => row.id === bridgePersonId);
    check("Çok servisli kişinin köprü listesi her iki uçta aynı",
      JSON.stringify([...(bridgeRow?.departmentIds ?? [])].sort()) ===
      JSON.stringify([...(bootBridgeRow?.departmentIds ?? [])].sort()) &&
      (bridgeRow?.departmentIds ?? []).includes(dept.id) && (bridgeRow?.departmentIds ?? []).includes(otherDeptId),
      `personnel=${JSON.stringify(bridgeRow?.departmentIds ?? [])} bootstrap=${JSON.stringify(bootBridgeRow?.departmentIds ?? [])}`);
    const memberRow = peopleList.personnel.find((row) => row.id === member.id);
    check("Tek servisli kişinin köprü listesi boş değil ve servis id'sini taşıyor",
      (memberRow?.departmentIds ?? []).length >= 1 && (memberRow?.departmentIds ?? []).includes(dept.id) ===
      (memberRow?.departmentId === dept.id || (memberRow?.departmentIds ?? []).includes(dept.id)),
      JSON.stringify(memberRow?.departmentIds ?? []));

    // Hata yolları: bozuk girdi veritabanına değil yanıta dönmeli.
    await expectError("UUID olmayan dept filtresi reddedildi", "GET", "/api/leaves?dept=abc", undefined, 400);
    await expectError("UUID olmayan personel id reddedildi", "GET", "/api/leaves?personnel=henus-kim", undefined, 400);
    expectError("400 üstü id filtresi reddediliyor", "GET",
      `/api/leaves?personnel=${Array.from({ length: 401 }, () => "00000000-0000-0000-0000-000000000000").join(",")}`,
      undefined, 400, "dept");
    const unknownDept = await request("/api/leaves?dept=00000000-0000-0000-0000-000000000000");
    check("Olmayan servis boş liste veriyor (tüm tablo değil)",
      unknownDept.leaves?.length === 0, JSON.stringify(unknownDept).slice(0, 80));

    // Temizlik (asıl): normal akışta burada silinir; finally yalnızca
    // bir kontrol düştüğünde artan kayıtları toplar.
    for (const id of [deptLeaveId, bridgeLeaveId]) {
      if (id) await request("/api/leaves", { method: "DELETE", body: JSON.stringify({ id }) });
    }
    if (bridgePersonId) await request("/api/personnel", { method: "DELETE", body: JSON.stringify({ id: bridgePersonId, hard: true }) });
    if (otherDeptId) await request("/api/departments", { method: "DELETE", body: JSON.stringify({ id: otherDeptId }) });
    const afterCleanup = await request(`/api/leaves?dept=${dept.id}`);
    check("Filtre test izinleri temizlendi",
      !(afterCleanup.leaves ?? []).some((row) => [deptLeaveId, bridgeLeaveId].includes(row.id)),
      (afterCleanup.leaves ?? []).map((row) => row.reason ?? row.id).join(" | ").slice(0, 120));
    deptLeaveId = null; bridgeLeaveId = null; bridgePersonId = null; otherDeptId = null;
    } finally {
      for (const id of [deptLeaveId, bridgeLeaveId]) {
        if (id) await request("/api/leaves", { method: "DELETE", body: JSON.stringify({ id }) }).catch(() => {});
      }
      if (bridgePersonId) await request("/api/personnel", { method: "DELETE", body: JSON.stringify({ id: bridgePersonId, hard: true }) }).catch(() => {});
      if (otherDeptId) await request("/api/departments", { method: "DELETE", body: JSON.stringify({ id: otherDeptId }) }).catch(() => {});
    }
  }

  // 15) Harici kopya (O-12): hedef doğrulama, kopyalama ve SHA-256 kanıtı ───
  // Yedekler veritabanıyla aynı makinede duruyordu; disk arızası ikisini
  // birlikte götürür. Bu bölüm üç şeyi kanıtlar: göreli hedef **reddedilir**
  // (yanlış diske yazma riski), kopya gerçekten diske yazılır ve sağlama
  // toplamı doğrulanır, hedef kaldırılınca kopyalar **silinmez**.
  const mirrorRoot = mkdtempSync(path.join(os.tmpdir(), "p26-mirror-"));
  const mirrorTarget = path.join(mirrorRoot, "harici");
  try {
    const folderBefore = await request("/api/backup/folder");
    check("Yedek klasörü bilgisi harici kopya alanını taşıyor",
      folderBefore.mirror && typeof folderBefore.mirror.configured === "boolean" &&
      "exists" in folderBefore.mirror && "last" in folderBefore.mirror,
      JSON.stringify(folderBefore.mirror ?? null).slice(0, 120));

    await expectBadRequest("Göreli harici kopya hedefi reddedildi (400)", "POST", "/api/backup/folder",
      { action: "set-mirror", folder: "yedekler" }, "mutlak");
    await expectBadRequest("Hedefsiz kopyalama reddedildi (400)", "POST", "/api/backup/folder",
      { action: "mirror" }, "seçili değil");

    const setMirror = await request("/api/backup/folder", {
      method: "POST", body: JSON.stringify({ action: "set-mirror", folder: mirrorTarget }),
    });
    check("Harici hedef kabul edildi ve klasör oluşturuldu",
      setMirror.ok === true && setMirror.folder === mirrorTarget && existsSync(mirrorTarget),
      JSON.stringify(setMirror).slice(0, 160));
    check("Yazma denemesi hedefte iz bırakmadı",
      existsSync(mirrorTarget) && !readdirSync(mirrorTarget).includes(".personel26-yazma-denemesi"),
      existsSync(mirrorTarget) ? readdirSync(mirrorTarget).join(", ") : "hedef yok");

    const mirrored = await request("/api/backup/folder", {
      method: "POST", body: JSON.stringify({ action: "mirror" }),
    });
    const summary = mirrored.summary ?? {};
    check("Harici kopya en az bir doğrulanmış dosya üretti",
      mirrored.ok === true && summary.verified >= 1 && summary.failed.length === 0,
      JSON.stringify(summary).slice(0, 200));
    const mirroredFiles = existsSync(path.join(mirrorTarget, "json"))
      ? readdirSync(path.join(mirrorTarget, "json")) : [];
    check("Kopya hedef diskte gerçekten duruyor", mirroredFiles.length >= 1, mirroredFiles.join(", "));
    check("Kopyalanan dosya boş değil",
      mirroredFiles.every((name) => statSync(path.join(mirrorTarget, "json", name)).size > 50),
      mirroredFiles.map((name) => `${name}:${statSync(path.join(mirrorTarget, "json", name)).size}`).join(", "));

    // Sağlama doğrulaması: kopyalardan birini boz, ikinci çalıştırma bunu
    // "eşleşmiyor" diye yakalamalı (sessiz yarım yazım senaryosu).
    const tamperTarget = path.join(mirrorTarget, "json", mirroredFiles[0]);
    const stored = JSON.parse(readFileSync(tamperTarget, "utf8"));
    writeFileSync(tamperTarget, JSON.stringify(stored) + " ", "utf8");
    const remirror = await request("/api/backup/folder", {
      method: "POST", body: JSON.stringify({ action: "mirror" }),
    });
    const brokenName = path.basename(tamperTarget);
    // Bozuk kopya baytları kaynakla eşleşmediği için **yeniden yazılır**;
    // sonuç doğrulanmış olmalı — asıl amaç "bozuğun fark edilmesi".
    check("Bozulmuş kopya ikinci çalıştırmada onarıldı",
      remirror.summary?.failed?.length === 0 &&
      readFileSync(path.join(mirrorTarget, "json", brokenName), "utf8") === JSON.stringify(stored, null, 2),
      JSON.stringify(remirror.summary?.failed ?? []).slice(0, 160));

    const statusAfter = await request("/api/backup/folder");
    check("Son kopya özeti arayüzde görünüyor",
      statusAfter.mirror?.configured === true && statusAfter.mirror?.exists === true &&
      typeof statusAfter.mirror?.last?.at === "string" && statusAfter.mirror.last.verified >= 1,
      JSON.stringify(statusAfter.mirror ?? null).slice(0, 200));

    // Hedefi kaldırmak kopyaları silmemeli (kullanıcı diski söktüğünde
    // "yedeklerim gitti" paniği yaratmamak için bilinçli tercih).
    const cleared = await request("/api/backup/folder", {
      method: "POST", body: JSON.stringify({ action: "set-mirror", folder: "" }),
    });
    check("Hedef kaldırılınca ayar sıfırlanır, kopyalar kalır",
      cleared.ok === true && !cleared.folder && readdirSync(path.join(mirrorTarget, "json")).length >= 1,
      JSON.stringify(cleared).slice(0, 140));
    const statusCleared = await request("/api/backup/folder");
    check("Kaldırılan hedef arayüzde configured:false",
      statusCleared.mirror?.configured === false, JSON.stringify(statusCleared.mirror ?? null).slice(0, 140));
  } finally {
    rmSync(mirrorRoot, { recursive: true, force: true });
  }

  // 10) Temizlik: test kayıtları geride kalmamalı ─────────────────────────
  await request("/api/timesheet", { method: "DELETE", body: JSON.stringify({ personnelId: person.id, entryDate: FIRST_DAY }) });
  await request("/api/timesheet", { method: "DELETE", body: JSON.stringify({ personnelId: person.id, entryDate: LAST_DAY }) });
  const afterDelete = await request(`/api/timesheet?year=${YEAR}&month=${MONTH}&personnel=${person.id}`);
  check(
    "Test puantaj kayıtları temizlendi",
    ![FIRST_DAY, LAST_DAY].some((date) => afterDelete.entries.some((entry) => entry.entryDate === date)),
  );
  await expectError("Eksik alanlı silme isteği reddedildi", "DELETE", "/api/timesheet", { personnelId: person.id }, 400, "Eksik alan");

  console.log(`\n${passed} sunucu (PostgreSQL) duman kontrolü geçti.`);
} finally {
  for (const { departmentId, date, columnKey } of rosterCells.values()) {
    await fetchWithTimeout("/api/roster/cell", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ departmentId, date, columnKey, personnelId: null }),
    }).catch(() => {});
  }
  for (const { personnelId, entryDate } of timesheetKeys.values()) {
    await fetchWithTimeout("/api/timesheet", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ personnelId, entryDate }),
    }).catch(() => {});
  }
}
