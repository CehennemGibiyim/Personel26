import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

/**
 * Personel26 — yedek bütünlüğü testleri (sunucucu ve veritabanı gerektirmez).
 *
 * "Yedek var" ile "yedek işe yarar" aynı şey değildir. Panel geri yüklemeden
 * önce yedeği denetlemiyordu; bu testler denetleyicinin **gerçek bozulma
 * biçimlerini** yakaladığını kanıtlar:
 *   · `pg_dump` yarıda kesilmiş `.sql` dosyası (disk dolu, güç kesildi,
 *     antivirüs yazmayı böldü) → tamamlanma işareti yok,
 *   · kırpılmış/elle düzenlenmiş JSON yedek → `record_counts` ile dosya
 *     sayımı uyuşmuyor,
 *   · foreign key yetimi → geri yükleme işlemin ortasında patlar,
 *   · ters izin aralığı, eksik tablo, tanımsız kolon.
 *
 * Kaynak TypeScript olduğu için modüller esbuild ile tek dosyaya paketlenir
 * (npm bağımlılıkları dışarıda bırakılır). Böylece test sunucusuz, veritabanısız
 * ve Windows'ta/Linux'ta aynı şekilde koşar.
 *
 * Kullanım: node scripts/test-backup-integrity.mjs
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmpDir = mkdtempSync(path.join(os.tmpdir(), "p26-backup-"));

let passed = 0;
const failures = [];

function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failures.push(name);
    console.log(`  ✗ ${name}${detail ? ` → ${detail}` : ""}`);
  }
}

/** Kesik/gövde dosya örnekleri için pg_dump çıktısı taklidi. */
function dumpBody(tail = "") {
  const lines = ["-- Personel26 SQL yedeği", "BEGIN;", "INSERT INTO personnel VALUES (1);"];
  // Tamamlanma işareti normalde dosyanın en sonundadır.
  lines.push("-- PostgreSQL database dump complete");
  return `${lines.join("\n")}\n${tail}`;
}

async function loadModules() {
  // Paket çıktı deposunun İÇİNDE yazılmalı: `import("drizzle-orm")` gibi dışa
  // bırakılmış npm paketleri ancak böyle çözümlenir (/tmp'de node_modules yok).
  const bundleDir = path.join(root, ".artifacts", "backup-integrity");
  mkdirSync(bundleDir, { recursive: true });
  const outfile = path.join(bundleDir, "bundled.mjs");
  await build({
    stdin: {
      contents: [
        `export * from ${JSON.stringify(path.join(root, "src", "lib", "server", "backup-folder.ts"))};`,
        `export * from ${JSON.stringify(path.join(root, "src", "lib", "server", "verify-backup.ts"))};`,
        `export { BACKUP_TABLES } from ${JSON.stringify(path.join(root, "src", "lib", "server", "backups.ts"))};`,
      ].join("\n"),
      resolveDir: root,
      loader: "ts",
    },
    outfile,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node20",
    // npm paketleri (pg, drizzle) çalıştırma zamanında çekilir: paketlemeye
    // almak gereksiz ve sürüm uyuşmazlığı riski taşır.
    packages: "external",
    logLevel: "silent",
  });
  return import(pathToFileURL(outfile).href);
}

const modules = await loadModules();
const { BACKUP_TABLES, DUMP_COMPLETION_MARKER, dumpLooksComplete, listBackupFiles, verifyBackupPayload } = modules;
assert.equal(typeof dumpLooksComplete, "function", "dumpLooksComplete dışa aktarılmalı");

// ───────────────────────────────────────────────
// 1) .sql dosyası bütünlüğü
// ───────────────────────────────────────────────
console.log("\n· SQL yedeği tamamlanma işareti");
const complete = path.join(tmpDir, "tam.sql");
const cut = path.join(tmpDir, "kesik.sql");
const empty = path.join(tmpDir, "bos.sql");
const huge = path.join(tmpDir, "buyuk-kesik.sql");
const hugeOk = path.join(tmpDir, "buyuk-tam.sql");
const notDump = path.join(tmpDir, "json-degil.txt");

writeFileSync(complete, dumpBody());
// Yarıda kesilmiş: pg_dump son satırı yazamadan süreç ölmüş.
writeFileSync(cut, dumpBody().replace(`${DUMP_COMPLETION_MARKER}\n`, "INSERT INTO timesheet_entries VALUES ("));
writeFileSync(empty, "");
// Marker var ama kuyrukta değil → son 1 KB okunduğu için "eksik" sayılmalı.
writeFileSync(huge, `${dumpBody()}${"x".repeat(4096)}`);
// Gerçek yedek gibi: marker dosyanın sonunda, 4 KB doludan sonra.
writeFileSync(hugeOk, `${"y".repeat(4096)}\n${dumpBody()}`);
writeFileSync(notDump, "bu bir yedek değil");

check("Tam yazılmış .sql doğrulanıyor", dumpLooksComplete(complete) === true);
check("Yarıda kesilmiş .sql reddediliyor", dumpLooksComplete(cut) === false);
check("Boş dosya reddediliyor", dumpLooksComplete(empty) === false);
check("Son 1 KB'ında işaret olmayan büyük dosya reddediliyor", dumpLooksComplete(huge) === false);
check("Kuyruğunda işaret olan büyük dosya doğrulanıyor", dumpLooksComplete(hugeOk) === true);
check("Olmayan dosya yolu hata vermez, eksik sayılır", dumpLooksComplete(path.join(tmpDir, "yok.sql")) === false);

const listed = listBackupFiles(tmpDir);
check("Yedek listesi yalnızca .sql dosyalarını getirir", listed.length > 0 && listed.every((file) => file.name.endsWith(".sql")),
  listed.map((file) => file.name).join(", "));
check("Listelenen yedekler complete alanını taşıyor",
  listed.every((file) => typeof file.complete === "boolean") &&
  listed.find((file) => file.name === "tam.sql")?.complete === true &&
  listed.find((file) => file.name === "kesik.sql")?.complete === false);

// ───────────────────────────────────────────────
// 2) JSON yedeği denetimi
// ───────────────────────────────────────────────
console.log("\n· JSON yedeği içerik denetimi");

/** Tüm zorunlu tabloları olan, içi boş ama biçimi geçerli bir yedek. */
function skeleton() {
  const payload = {};
  for (const key of Object.keys(BACKUP_TABLES)) payload[key] = [];
  payload.app_settings = [{ id: "global", data: {} }];
  return payload;
}

const DEPT = "11111111-1111-4111-8111-111111111111";
const PERSON = "22222222-2222-4222-8222-222222222222";
function withData() {
  const payload = skeleton();
  payload.departments = [{ id: DEPT, name: "Dahiliye", sorumluHemsire: "AYŞE YILDIRIM" }];
  payload.personnel = [{ id: PERSON, name: "AYŞE YILDIRIM", fullName: "Ayşe YILDIRIM", tcNo: "12345678901", personnelType: "HEMSIRE", staffGroup: "SAGLIK" }];
  payload.shift_schedules = [{ id: "33333333-3333-4333-8333-333333333333", departmentId: DEPT, personnelId: PERSON, scheduleDate: "2026-03-04", shiftSlot: "CUSTOM", shiftLabel: "08-16", startTime: "08:00", endTime: "16:00", columnKey: "SABAH" }];
  payload.duty_columns = [{
    id: "44444444-4444-4444-8444-444444444444", departmentId: DEPT, periodYear: 2026, periodMonth: 3,
    staffGroup: "SAGLIK", key: "SABAH", service: "Sabah Servisi", shiftLabel: "08-16", startTime: "08:00", endTime: "16:00",
  }];
  payload.leave_requests = [{ id: "55555555-5555-4555-8555-555555555555", personnelId: PERSON, leaveType: "YILLIK", startDate: "2026-03-10", endDate: "2026-03-12", daysCount: 3, status: "APPROVED" }];
  return payload;
}
const countsOf = (payload) => Object.fromEntries(Object.entries(payload).map(([key, rows]) => [key, rows.length]));

const healthy = verifyBackupPayload(withData(), null);
check("Sağlam yedek doğrulandı", healthy.ok === true, healthy.summary);
check("Doğrulama satır sayısını raporluyor", healthy.rows > 0 && healthy.counts.personnel === 1, JSON.stringify(healthy.counts));

const wrapped = verifyBackupPayload({ format: "personel26", data: withData() }, null);
check("Sarmalanmış (export) biçim de kabul ediliyor", wrapped.ok === true, wrapped.summary);

const missingTable = skeleton();
delete missingTable.personnel;
const noPersonnel = verifyBackupPayload(missingTable, null);
check("Tablosu eksik yedek reddediliyor", noPersonnel.ok === false && /personnel/.test(noPersonnel.errors[0]?.message ?? ""),
  JSON.stringify(noPersonnel.errors).slice(0, 160));

// Sayım mutabakatı: kayıt anında 5 personel denmiş, dosyada 1 var.
const mismatched = verifyBackupPayload(withData(), { personnel: 5 });
check("Kayıt sayımı uyuşmayan yedek reddediliyor",
  mismatched.ok === false && (mismatched.errors ?? []).some((issue) => issue.message.includes("kayıt")),
  JSON.stringify(mismatched.errors).slice(0, 180));

const missingDeclared = verifyBackupPayload(withData(), { shift_swap_requests_extra: 2 });
check("Sayımda olup tabloda olmayan tablo yakalanıyor",
  missingDeclared.ok === false && missingDeclared.errors.some((issue) => issue.message.includes("tabloda hiç yok")),
  JSON.stringify(missingDeclared.errors).slice(0, 180));

// FK yetimi: olmayan personele bağlı puantaj + servis olmayan nöbet.
const orphans = withData();
orphans.timesheet_entries = [{
  id: "66666666-6666-4666-8666-666666666666",
  personnelId: "99999999-9999-4999-8999-999999999999",
  entryDate: "2026-03-05", hoursWorked: 8, shiftType: "MANUAL",
}];
orphans.personnel_departments = [{
  id: "77777777-7777-4777-8777-777777777777",
  personnelId: PERSON, departmentId: "88888888-8888-4888-8888-888888888888",
}];
const orphanVerdict = verifyBackupPayload(orphans, null);
check("Yetim foreign key satırı yakalanıyor",
  orphanVerdict.ok === false && orphanVerdict.errors.some((issue) => issue.message.includes("foreign key")),
  JSON.stringify(orphanVerdict.errors).slice(0, 220));

const reversed = withData();
reversed.leave_requests = [{ ...reversed.leave_requests[0], startDate: "2026-03-20", endDate: "2026-03-10" }];
const reversedVerdict = verifyBackupPayload(reversed, null);
check("Ters izin aralığı yakalanıyor",
  reversedVerdict.ok === false && reversedVerdict.errors.some((issue) => issue.message.includes("bitiş")),
  JSON.stringify(reversedVerdict.errors).slice(0, 180));

// validateBackup tarih kolonlarını Date'e çeviriyor: denetim bunu da kaldırmalı.
const asDate = withData();
asDate.leave_requests = [{ ...asDate.leave_requests[0], startDate: new Date("2026-03-20"), endDate: new Date("2026-03-10") }];
check("Date nesnesine dönüşmüş tarihler de denetleniyor",
  verifyBackupPayload(asDate, null).errors.some((issue) => issue.message.includes("bitiş")));

const unknownColumn = withData();
unknownColumn.personnel = [{ ...unknownColumn.personnel[0], klonlanmisAlan: "x" }];
const unknownVerdict = verifyBackupPayload(unknownColumn, null);
check("Bilinmeyen kolon içeren yedek reddediliyor",
  unknownVerdict.ok === false && unknownVerdict.errors.length === 1, JSON.stringify(unknownVerdict.errors).slice(0, 160));

// Nöbet ataması var ama sütun tanımları yedeğe hiç girmemiş: çizelge boş görünür.
const noColumns = withData();
noColumns.duty_columns = [];
const noColumnVerdict = verifyBackupPayload(noColumns, null);
check("Sütun tanımları eksik yedek uyarı alıyor",
  noColumnVerdict.ok === true && noColumnVerdict.warnings.some((issue) => issue.message.includes("sütun")),
  JSON.stringify(noColumnVerdict.warnings).slice(0, 180));

// Sütun tanımları var ama atanan anahtar onlardan biri değil.
const wrongColumn = withData();
wrongColumn.shift_schedules = [{ ...wrongColumn.shift_schedules[0], columnKey: "YOK" }];
const wrongColumnVerdict = verifyBackupPayload(wrongColumn, null);
check("Yedekte olmayan sütun anahtarına bağlı nöbet uyarı alıyor",
  wrongColumnVerdict.ok === true && wrongColumnVerdict.warnings.some((issue) => issue.message.includes("sütun anahtarı")),
  JSON.stringify(wrongColumnVerdict.warnings).slice(0, 180));

const emptyPersonnel = verifyBackupPayload(skeleton(), null);
check("Personel içermeyen yedek uyarı alıyor",
  emptyPersonnel.ok === true && emptyPersonnel.warnings.some((issue) => issue.message.includes("personel")),
  JSON.stringify(emptyPersonnel.warnings).slice(0, 180));

for (const bad of [null, undefined, "metin", 42, [], { personnel: "satırlar" }]) {
  const verdict = verifyBackupPayload(bad, null);
  check(`Geçersiz girdi (${JSON.stringify(bad) ?? String(bad)}) hata olarak dönüyor`,
    verdict.ok === false && verdict.errors.length >= 1 && typeof verdict.summary === "string");
}

// Tek bir bozuk satır bütün listeyi düşürmemeli: verifyBackupRows toplu kullanılır.
const rowsVerdict = modules.verifyBackupRows([
  { id: "a", filename: "iyi.json", kind: "MANUAL", recordCounts: null, data: withData() },
  { id: "b", filename: "kotu.json", kind: "AUTO", recordCounts: null, data: null },
]);
check("Toplu denetim bozuk satırı ayırır, sağlam satırı korur",
  rowsVerdict.length === 2 && rowsVerdict[0].ok === true && rowsVerdict[1].ok === false &&
  rowsVerdict[1].filename === "kotu.json", JSON.stringify(rowsVerdict.map((row) => row.ok)));

// ───────────────────────────────────────────────
rmSync(tmpDir, { recursive: true, force: true });
rmSync(path.join(root, ".artifacts", "backup-integrity"), { recursive: true, force: true });

console.log("");
if (failures.length) {
  for (const name of failures) console.log(`BAŞARISIZ: ${name}`);
  console.error(`\n${failures.length} yedek bütünlüğü kontrolü BAŞARISIZ (${passed} geçti).`);
  process.exit(1);
}
console.log(`${passed} yedek bütünlüğü kontrolü geçti.`);
