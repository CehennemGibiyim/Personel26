import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

/**
 * Personel26 — açılış (bootstrap) sırada nöbet/puantaj verisinin korunduğu testi.
 *
 * Nöbet → puantaj senkronu iki yere dokunur ve ikisinin de davranışı ancak
 * paneli yeniden başlatınca görünür:
 *   • recalcNobetHours(): eski İş Kanunu m.68 kuralıyla yazılmış saatleri yeni
 *     kurala taşır. Bu iş bir KEZ yapılmalıdır; her açılışta yapılırsa
 *     kullanıcının puantaj ekranında elle düzelttiği nöbet saati sessizce
 *     çizelge değerine geri döner.
 *   • repairTimesheetHours(): tek günde fiziksel olarak olanaksız (24 saat üstü,
 *     negatif) saatleri tavana çeker; bu HER açılışta çalışır.
 *
 * Bu yüzden betik, diğer süitlerden farklı olarak sunucuyu kendisi başlatır ve
 * her senaryo için yeniden başlatır (process-içi `seeded` bayrağı sıfırlansın).
 *
 * Senaryolar:
 *   A. Eski kural değeri (8,5) → ilk açılışta yeni kurala (8) göç eder.
 *   B. Aynı satır elle 8,5'e döndürülür → sonraki açılış DOKUNMAZ (göç bitti).
 *   C. Kullanıcı elle 6 saat girer → sonraki açılış 6'yı KORUR.
 *   D. Bozuk saat aralığı (25:00–99:99) ve 74 saatlik satır → 24 saate çekilir.
 *   E. Onarım kalıcıdır: 24 üstü satır her açılışta tavanlanır.
 *
 * Ortam:
 *   DATABASE_URL   sunucunun bağlı olduğu veritabanı (zorunlu)
 *   P26_TEST_PORT  kendi başlattığımız sunucunun portu (varsayılan 3123)
 *   P26_SERVER_JS  standalone server.js yolu (varsayılan .next/standalone/server.js)
 *   P26_SMOKE_ALLOW_UNSAFE=1  adı test/smoke taşımayan veritabanına bilinçli izin
 *
 * Ön koşul: `npm run build` çalıştırılmış olmalı (standalone çıktı; yoksa
 * `next start` kullanılır — en başta bir kez sınanır, düşerse log ile birlikte
 * anlaşılır bir hata verilir).
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.P26_TEST_PORT ?? 3123);
const BASE = `http://127.0.0.1:${PORT}`;
const SERVER_JS = process.env.P26_SERVER_JS ?? path.join(root, ".next", "standalone", "server.js");
const NOBET_RULE_VERSION = "2026-01-nobet-net-saat-v2";

// ── Hedef güvenlik kontrolü ────────────────────────────────────────────────
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("GÜVENLİK: DATABASE_URL gerekli.");
  process.exit(1);
}
let dbName = "";
try {
  dbName = decodeURIComponent(new URL(databaseUrl).pathname.slice(1));
} catch {
  console.error(`GÜVENLİK: DATABASE_URL çözümlenemedi: "${databaseUrl}"`);
  process.exit(1);
}
const looksLikeTest = /test|smoke/i.test(dbName);
if (!looksLikeTest && process.env.P26_SMOKE_ALLOW_UNSAFE !== "1") {
  console.error(
    `GÜVENLİK: "${dbName}" veritabanı test adı taşımıyor. Bu betik veriyi ` +
    `yazar ve siler. Bilinçli iseniz P26_SMOKE_ALLOW_UNSAFE=1 verin.`,
  );
  process.exit(1);
}
/**
 * Sunucuyu iki yoldan biriyle başlatır (scripts/run-with-server.sh ile aynı sıra):
 *   1. `.next/standalone/server.js` — gömülü bağımsız çıktı (önerilen, hızlı)
 *   2. `next start` — standalone yoksa (ör. `npm run pages:build` ardından `.next`
 *      statik dışa aktarımla değiştiğinde) tam derleme üzerinden
 * Standalone bulunamazsa ve derleme de yoksa betik açık bir mesajla durur.
 */
function resolveLaunch() {
  if (existsSync(SERVER_JS)) {
    return { mode: "standalone", command: process.execPath, args: [path.basename(SERVER_JS)], cwd: path.dirname(SERVER_JS) };
  }
  const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
  if (existsSync(path.join(root, ".next", "BUILD_ID")) && existsSync(nextBin)) {
    return { mode: "next start", command: process.execPath, args: [nextBin, "start", "-H", "127.0.0.1", "-p", String(PORT)], cwd: root };
  }
  console.error("HATA: derlenmiş uygulama yok. Önce 'npm run build' çalıştırın.");
  process.exit(1);
}
const launch = resolveLaunch();

let passed = 0;
function check(name, condition, detail = "") {
  assert.ok(condition, detail ? `${name} (${detail})` : name);
  passed++;
  console.log(`PASS ${name}`);
}

const clients = [];
async function stopChildren() {
  for (const child of clients.splice(0)) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    child.kill("SIGTERM");
    const gone = new Promise((resolve) => child.once("exit", resolve));
    if (!(await Promise.race([gone.then(() => true), new Promise((r) => setTimeout(() => r(false), 3000))]))) {
      child.kill("SIGKILL");
    }
  }
}
process.on("exit", () => void stopChildren());

/** Sunucuyu bir kez çalıştırır: açılış + istenen işler + temiz kapanış. */
async function withServer(fn) {
  if (launch.mode === "standalone") {
    // Statik varlıklar standalone çıktısına kopyalanmamışsa kopyala
    // (run-with-server.sh aynı işi yapar; betik tek başına da çalışabilsin).
    const standaloneDir = path.dirname(SERVER_JS);
    const pairs = [
      [path.join(root, ".next", "static"), path.join(standaloneDir, ".next", "static")],
      [path.join(root, "public"), path.join(standaloneDir, "public")],
    ];
    for (const [from, to] of pairs) {
      if (existsSync(from) && !existsSync(to)) {
        mkdirSync(path.dirname(to), { recursive: true });
        cpSync(from, to, { recursive: true });
      }
    }
  }
  const child = spawn(launch.command, launch.args, {
    cwd: launch.cwd,
    env: { ...process.env, DATABASE_URL: databaseUrl, PORT: String(PORT), HOSTNAME: "127.0.0.1", NODE_ENV: "production" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  clients.push(child);
  let log = "";
  child.stdout.on("data", (d) => { log += d; });
  child.stderr.on("data", (d) => { log += d; });

  const started = Date.now();
  while (Date.now() - started < 40_000) {
    if (child.exitCode !== null) break;
    try {
      const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) break;
    } catch { /* henüz hazır değil */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  if (child.exitCode !== null) {
    throw new Error(`Sunucu başlatılamadı (çıkış ${child.exitCode}):\n${log.slice(-1200)}`);
  }

  try {
    return await fn();
  } finally {
    await stopChildren();
  }
}

async function api(pathname, init = {}) {
  const res = await fetch(BASE + pathname, {
    ...init,
    headers: { ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}) },
  });
  const data = await res.json().catch(() => null);
  return { res, data };
}
async function get(pathname) {
  const { res, data } = await api(pathname);
  if (!res.ok) throw new Error(`GET ${pathname}: ${data?.error ?? res.status}`);
  return data;
}

const sql = new Client({ connectionString: databaseUrl });
await sql.connect();

// Sabit, gelecek tarihli günler: diğer süitlerin sorguladığı dönemle çakışmasın.
const MIGRATION_DAY = "2031-03-05";
const MANUAL_DAY = "2031-03-06";
const GARBAGE_DAY = "2031-03-07";

// Test satırlarının ait olacağı personel/servis; açılış sonrasında doldurulur.
let personId = null;
let departmentId = null;

/** Panelin açılış sırası: önce /api/bootstrap (göç + onarım), sonra puantaj. */
async function timesheetAfterBoot() {
  await get("/api/bootstrap");
  const ts = await get(`/api/timesheet?year=2031&month=2&personnel=${personId}&dept=${departmentId}`);
  return Object.fromEntries((ts.entries ?? []).map((e) => [e.entryDate, e.hoursWorked]));
}

async function cleanup() {
  if (!personId) return;
  await sql.query(
    `delete from timesheet_entries where personnel_id = $1 and entry_date >= $2 and entry_date <= $3`,
    [personId, "2031-03-01", "2031-03-31"],
  );
  await sql.query(
    `delete from shift_schedules where personnel_id = $1 and schedule_date >= $2 and schedule_date <= $3`,
    [personId, "2031-03-01", "2031-03-31"],
  );
}

try {
  // ── Hazırlık: paneli bir kez aç, tohumlanmış veriyi al ────────────────────
  console.log("0) Hazırlık: panel açılıyor, örnek veriler tohumlanıyor…");
  await withServer(async () => {
    const boot = await get("/api/bootstrap");
    personId = boot.personnel?.[0]?.id ?? null;
    departmentId = boot.personnel?.[0]?.departmentId ?? boot.departments?.[0]?.id ?? null;
    check("Açılış personel ve servis veriyor", Boolean(personId && departmentId), `personel: ${personId}`);
  });
  if (!personId || !departmentId) throw new Error("Tohumlanmış personel/servis bulunamadı.");

  // Önceki koşudan kalan her şey temizlensin; göç işareti silinerek kurulum
  // "eski kuraldan gelmiş" duruma getirilir.
  await cleanup();
  await sql.query(`delete from schema_versions where id = $1`, [NOBET_RULE_VERSION]);

  // 9 saatlik brüt vardiya: yeni kural 8, eski kural 8,5 saat net üretir.
  await sql.query(
    `insert into shift_schedules (department_id, schedule_date, personnel_id, shift_slot, start_time, end_time)
     values ($1, $2, $3, 'CUSTOM', '08:00', '17:00')`,
    [departmentId, MIGRATION_DAY, personId],
  );
  await sql.query(
    `insert into shift_schedules (department_id, schedule_date, personnel_id, shift_slot, start_time, end_time)
     values ($1, $2, $3, 'CUSTOM', '08:00', '17:00')`,
    [departmentId, MANUAL_DAY, personId],
  );
  // Eski/bozuk kurulumların tipik çıktısı: geçerli HH:MM biçimi ama anlamsız aralık.
  await sql.query(
    `insert into shift_schedules (department_id, schedule_date, personnel_id, shift_slot, start_time, end_time)
     values ($1, $2, $3, 'CUSTOM', '25:00', '99:99')`,
    [departmentId, GARBAGE_DAY, personId],
  );
  // Eski kuralın değeri (8,5) ve 24 saat üstü bozuk kayıt (74).
  await sql.query(
    `insert into timesheet_entries (personnel_id, entry_date, shift_type, hours_worked) values
     ($1, $2, 'NOBET', 8.5), ($1, $3, 'NOBET', 6), ($1, $4, 'NOBET', 74)`,
    [personId, MIGRATION_DAY, MANUAL_DAY, GARBAGE_DAY],
  );

  // ── A) İlk açılış: göç çalışır, tavan uygulanır ──────────────────────────
  console.log("\nA) Göç bekleyen veride ilk açılış…");
  await withServer(async () => {
    const byDate = await timesheetAfterBoot();
    check("Eski kural değeri yeni kurala göç etti (8,5 → 8)", byDate[MIGRATION_DAY] === 8, `bulunan: ${byDate[MIGRATION_DAY]}`);
    check("Olanaksız saat günlük tavana çekildi (74 → 24)", byDate[GARBAGE_DAY] === 24, `bulunan: ${byDate[GARBAGE_DAY]}`);
    const marked = await sql.query(`select 1 from schema_versions where id = $1`, [NOBET_RULE_VERSION]);
    check("Göç sürüm işareti veritabanına düşüldü", marked.rowCount === 1);
  });

  // ── B) İkinci açılış: göç tekrarlanmaz ───────────────────────────────────
  console.log("\nB) Göç sonrasında açılış, elle değerleri bozmamalı…");
  await sql.query(
    `update timesheet_entries set hours_worked = 8.5 where personnel_id = $1 and entry_date = $2`,
    [personId, MIGRATION_DAY],
  );
  await withServer(async () => {
    const byDate = await timesheetAfterBoot();
    check("Göç bir kez çalışır (8,5 olduğu gibi kaldı)", byDate[MIGRATION_DAY] === 8.5, `bulunan: ${byDate[MIGRATION_DAY]}`);
  });

  // ── C) Kullanıcının elle düzelttiği nöbet saati korunur ──────────────────
  console.log("\nC) Puantaj ekranından elle girilen nöbet saati…");
  // İşlem panelin kendi ucuyla yapılır ki gerçek kullanıcı yolu sınansın.
  await withServer(async () => {
    const { res, data } = await api("/api/timesheet", {
      method: "PUT",
      body: JSON.stringify({ personnelId: personId, entryDate: MANUAL_DAY, shiftType: "NOBET", hoursWorked: 5.5 }),
    });
    check("Elle düzeltme panel tarafından kabul edildi", res.ok, `durum ${res.status}: ${data?.error ?? ""}`);
  });
  await withServer(async () => {
    const byDate = await timesheetAfterBoot();
    check("Elle girilen saat açılışta geri yazılmadı (5,5 korundu)", byDate[MANUAL_DAY] === 5.5, `bulunan: ${byDate[MANUAL_DAY]}`);
  });

  // ── D) Onarım her açılışta çalışır ───────────────────────────────────────
  console.log("\nD) Tavan onarımı göçten bağımsız, her açılışta çalışmalı…");
  await sql.query(
    `insert into timesheet_entries (personnel_id, entry_date, shift_type, hours_worked)
     values ($1, $2, 'MANUAL', 40)
     on conflict (personnel_id, entry_date) do update set hours_worked = 40, shift_type = 'MANUAL'`,
    [personId, "2031-03-08"],
  );
  await withServer(async () => {
    const byDate = await timesheetAfterBoot();
    const row = { hoursWorked: byDate["2031-03-08"] };
    check("24 üstü elle kayıt da her açılışta tavanlanır (40 → 24)", row?.hoursWorked === 24, `bulunan: ${row?.hoursWorked}`);
  });
} finally {
  await cleanup();
  await sql.end().catch(() => {});
}

console.log(`\n${passed} açılış/göç kontrolü geçti.`);
