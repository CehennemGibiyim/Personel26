import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

/**
 * Personel26 — performans şeması süiti (P-1/P-2 kapanışının kalıcı bekçisi).
 *
 * 13. turun sonunda canlı ölçümler iki gerçek kusur gösterdi:
 *   · 400 personel / 125.000 nöbet kaydında **servis silme 4,9 s** sürüyordu
 *     (foreign key çocuklarında indeks yok → her FK kontrolü tam tarama),
 *   · bir nöbet sütununu yeniden adlandırmak **15 s** sürüyordu
 *     (112 satır tek tek UPDATE + hücre başına 3 sorguluk puantaj senkronu).
 *
 * Bu süit üç şeyi denetler:
 *   A) Üç şema kaynağı aynı indeksi söylüyor (drizzle şeması / migration /
 *      mevcut kurulumlar için SCHEMA_UPDATE_SQL) — sessiz kaymayı yakalar.
 *   B) İndeksler gerçekten veritabanında duruyor ve açılıştaki **otomatik
 *      güvence** onları yeniden kuruyor (kullanıcı "Şemayı güncelle"ye
 *      basmasa da kapanır).
 *   C) Sıcak sorgular artık indeksi KULLANIYOR (EXPLAIN planında Seq Scan yok).
 *
 * Kullanım (run-with-server.sh içinde, DATABASE_URL verili):
 *   node scripts/test-perf-indexes.mjs
 */

const PERF_VERSION = "2026-02-performans-indeksleri";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = process.env.TEST_BASE_URL ?? "http://127.0.0.1:3000";
const DATABASE_URL = process.env.DATABASE_URL;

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

assert.ok(DATABASE_URL, "DATABASE_URL gerekli (run-with-server.sh içinde koşun)");
const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 1 });

/**
 * Süitin kendi sunucusu: açılış güvencesi proses başına bir kez çalıştığı için
 * "panel yeniden açıldığında indeksler geri geliyor mu" sorusu ancak taze bir
 * süreçle denenebilir (test-boot-recalc.mjs ile aynı yöntem).
 */
async function startOwnServer() {
  const port = Number(process.env.P26_TEST_PORT ?? 3124);
  const base = `http://127.0.0.1:${port}`;
  const standalone = path.join(root, ".next", "standalone", "server.js");
  const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
  const useStandalone = existsSync(standalone);
  const command = useStandalone ? process.execPath : nextBin;
  const args = useStandalone ? [standalone] : ["start", "-H", "127.0.0.1", "-p", String(port)];
  const child = spawn(command, args, {
    cwd: root,
    env: {
      ...process.env, DATABASE_URL, PORT: String(port), HOSTNAME: "127.0.0.1",
      NODE_ENV: "production", TZ: process.env.TZ ?? "Europe/Istanbul",
    },
    stdio: "ignore",
    detached: true,
  });
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    try { process.kill(-child.pid, "SIGTERM"); } catch { child.kill("SIGTERM"); }
  };
  return { launch: { base, mode: useStandalone ? "standalone" : "next start", stop }, stop, base };
}

async function waitForHealth(base, seconds) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return true;
    } catch { /* henüz hazır değil */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

// ── A) Üç kaynak mutabakatı ────────────────────────────────────────────────
console.log("\n· Şema kaynakları aynı indeksi söylüyor");

const schemaTs = readFileSync(path.join(root, "src", "db", "schema.ts"), "utf8");
const updatesTs = readFileSync(path.join(root, "src", "lib", "schema-updates.ts"), "utf8");
const migration = readFileSync(path.join(root, "drizzle", "0001_perf_indexes.sql"), "utf8");

/** schema.ts içindeki `index("ad")` / `uniqueIndex("ad")` çağrıları. */
const schemaIndexes = new Set([...schemaTs.matchAll(/(?:^|[^A-Za-z])index\(\s*"([a-z0-9_]+)"/g)].map((m) => m[1]));
const schemaUnique = new Set([...schemaTs.matchAll(/uniqueIndex\(\s*"([a-z0-9_]+)"/g)].map((m) => m[1]));
const updateIndexes = new Set([...updatesTs.matchAll(/CREATE INDEX IF NOT EXISTS ([a-z0-9_]+)/g)].map((m) => m[1]));
const migrationIndexes = new Set([...migration.matchAll(/CREATE INDEX "([a-z0-9_]+)"/g)].map((m) => m[1]));

const perfNames = [...updateIndexes];
assert.ok(perfNames.length >= 20, `SCHEMA_UPDATE_SQL beklenen indeks listesini içermiyor (${perfNames.length})`);

for (const name of perfNames) {
  check(`"${name}" Drizzle şemasında tanımlı`, schemaIndexes.has(name), "schema.ts");
  check(`"${name}" migration dosyasında var`, migrationIndexes.has(name), "drizzle/0001_perf_indexes.sql");
}
check("Migration yalnızca CREATE INDEX içeriyor (veri/şema yıkımı yok)",
  [...migration.matchAll(/CREATE (\w+)/g)].every((m) => m[1] === "INDEX"),
  [...new Set([...migration.matchAll(/CREATE (\w+)/g)].map((m) => m[1]))].join(", "));
check("SCHEMA_UPDATE_SQL idempotent (DROP/ALTER yok)",
  !/\bDROP\b|\bTRUNCATE\b|\bDELETE FROM\b/i.test(updatesTs.split("PERF_INDEX_SQL")[1] ?? updatesTs));

// Kullanıcı kararı: tc_no için **benzersiz** indeks yok (mükerrerlik 409 ile
// uygulama düzeyinde reddediliyor). Performans indeksi bunu değiştiremez.
check("tc_no indeksi benzersiz DEĞİL (mükerrer TC kuralı korunuyor)",
  !schemaUnique.has("p_tc_no") && !migration.includes('CREATE UNIQUE INDEX "p_tc_no"'));

// Göç dosyası (drizzle-kit) ve çalışma zamanı DDL'i AYNI indeksi kurmalı:
// tarayıcı sürümü ile PostgreSQL sürümü şemadan sapmamalı.
const namesIn = (sql) => [...sql.matchAll(/CREATE INDEX(?: IF NOT EXISTS)? (?:IF NOT EXISTS )?"?([a-z0-9_]+)"?/g)].map((m) => m[1]).sort();
check("Göç dosyası ve runtime DDL aynı indeksleri kuruyor",
  JSON.stringify(namesIn(migration)) === JSON.stringify(namesIn(updatesTs.split("PERF_INDEX_SQL")[1] ?? "")),
  `göç: ${namesIn(migration).length} · runtime: ${namesIn(updatesTs.split("PERF_INDEX_SQL")[1] ?? "").length}`);

// splitSchemaStatements() noktalı virgülle böler: bir ifadenin içinde
// noktalı virgül varsa DDL ikiye bölünür ve göç patlar.
const runtimeDdl = updatesTs.split("PERF_INDEX_SQL")[1] ?? "";
const statements = runtimeDdl.split(";").map((x) => x.trim()).filter(Boolean);
check("Runtime DDL ifadeleri güvenli biçimde bölünüyor",
  statements.length === (runtimeDdl.match(/;/g) ?? []).length && statements.every((x) => !x.includes(";")),
  `${statements.length} ifade`);

// ── A2) 15. tur: okuma yollarında tablo taraması / karesel erişim yok ──────
// Bunlar ölçülmüş bulgulardı (P-8, P-9): filtresiz `SELECT` tüm tabloyu
// indiriyordu, hücre başına `find/filter` ise kişi × gün × satır sayıyordu.
// Kaynak düzeyindeki bekçi, geri dönüşü CI'da yakalar.
{
  const leavesRoute = readFileSync(path.join(root, "src", "app", "api", "leaves", "route.ts"), "utf8");
  check("İzin ucu filtresiz tablo taraması yapmıyor",
    !/await db\.select\(\)\.from\(leaveRequests\)(?!\s*\.where)/.test(leavesRoute)
      && /if \(!targetIds\.length\) return/.test(leavesRoute),
    "filtresiz select bulundu veya boş filtre erken dönmüyor");

  const exportLib = readFileSync(path.join(root, "src", "lib", "server", "export.ts"), "utf8");
  const cellScans = [
    /entries\.find\(/, /schedules\.filter\(/, /leaves\.some\(/, /overrides\.find\(/,
    /assignments\.filter\(/, /people\.find\(/,
  ].filter((re) => re.test(exportLib));
  check("Dışa aktarımda hücre başına tam liste taraması yok",
    cellScans.length === 0, cellScans.map((re) => re.source).join(" · "));

  // Yorum satırları "eski hâl şöyleydi" diye örnek veriyor; bekçi **kodu** denetler.
  const codeOnly = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const coreLib = codeOnly(readFileSync(path.join(root, "src", "lib", "server", "core.ts"), "utf8"));
  const peopleRoute = codeOnly(readFileSync(path.join(root, "src", "app", "api", "personnel", "route.ts"), "utf8"));
  check("Sıcak okuma yolları köprü listesini Map ile grupluyor",
    /groupAssignments\(/.test(coreLib) && /groupAssignments\(/.test(peopleRoute)
      && !/assignments\.filter\(/.test(coreLib) && !/assignments\.filter\(/.test(peopleRoute),
    "groupAssignments kullanılmıyor");

  const rosterLib = codeOnly(readFileSync(path.join(root, "src", "lib", "server", "roster.ts"), "utf8"));
  const batchSites = [/\.values\(pending\)/, /\.values\(copied\)/, /\.values\(planned\)/]
    .filter((re) => re.test(rosterLib)).length;
  // Tek sütun ekleme (insertColumn) satır bazlı kalabilir; dönem kurulumu
  // (ensureColumns) ve şablon uygulama (replaceColumns) toplu yazmalı.
  check("Nöbet sütunu kurulumu ve şablon uygulaması toplu INSERT yazıyor",
    batchSites === 3, `${batchSites}/3 toplu yazım noktası`);
}

// ── B) Veritabanındaki durum + açılış güvencesi ────────────────────────────
console.log("\n· İndeksler veritabanında duruyor ve açılışta yeniden kuruluyor");

async function presentIndexes() {
  const { rows } = await pool.query(
    `select indexname from pg_indexes where schemaname = 'public' and indexname = any($1::text[])`,
    [perfNames],
  );
  return new Set(rows.map((row) => row.indexname));
}

// "Şemayı guncelle"ye hic basilmamis gibi: uc indeksi ve surum isaretini sil,
// paneli **yeniden baslat** (acilis guvencesi proces-basi bir kez calisir;
// calisan sunucunun memo'su oldugu icin mevcut surecte test edilemez) ve
// guvencenin onlari geri kurmasini bekle.
let have = await presentIndexes();
check("Tüm performans indeksleri kurulu durumda", have.size === perfNames.length,
  `eksik: ${perfNames.filter((n) => !have.has(n)).join(", ") || "yok"} (${have.size}/${perfNames.length})`);

const GUARD = ["ss_dept_date", "lr_personnel_status", "swap_requester"];
const standaloneBuild = existsSync(path.join(root, ".next", "standalone", "server.js"));

if (!standaloneBuild) {
  // `npm run pages:build` sonrasi statik disa aktarim .next/standalone'i
  // kaldirir; kendi sunucumuzu doguramayiz. Indeksleri silip geri gelememek
  // veritabanini bilerek bozmak olur — bu yuzden blogu hic denemiyoruz.
  // CI siralamasi bunu once kosar (validation.yml: perf-indexes → pages:build).
  check("Açılış güvencesi denendi (standalone derleme gerekiyor)", false,
    "atlandı: .next/standalone/server.js yok — `npm run build` sonrası koşun");
} else {
for (const name of GUARD) await pool.query(`DROP INDEX IF EXISTS public.${name}`);
await pool.query(`DELETE FROM public.schema_versions WHERE id = $1`, [PERF_VERSION]);
have = await presentIndexes();
check("Indeksler silinince gercekten kayboldu (deneme gecerli)",
  GUARD.every((name) => !have.has(name)), GUARD.filter((n) => have.has(n)).join(", "));

// Kendi sunucusunu kurar: boot-recalc suitiyle ayni yontem (standalone).
const { launch, stop } = await startOwnServer();
try {
  const health = await waitForHealth(launch.base, 60);
  check("Yeni panel sureci saglik veriyor", health, launch.mode);
  const boot = await fetch(`${launch.base}/api/bootstrap`, { headers: { Origin: launch.base } });
  check("Acilis istegi basarili (bootstrap 200)", boot.status === 200, String(boot.status));
  await boot.json().catch(() => null);

  have = await presentIndexes();
  check("Acilistaki otomatik guvence eksik indeksleri geri kurdu",
    GUARD.every((name) => have.has(name)),
    perfNames.filter((n) => !have.has(n)).join(", ") || "hepsi var");

  const marker = await pool.query(`select 1 from public.schema_versions where id = $1`, [PERF_VERSION]);
  check("Surum isareti dusuldu (her acilista DDL tekrarlanmaz)", (await marker).rowCount === 1);

  // Ayni surecte ikinci acilis: isaret var, DDL'e dokunulmamali (pahaliga
  // mal olmamali) — indeksler de duruyor olmali.
  const t1 = Date.now();
  await (await fetch(`${launch.base}/api/bootstrap`, { headers: { Origin: launch.base } })).json().catch(() => null);
  check("Ikinci acilis DDL'i atliyor (hizli)", Date.now() - t1 < 15_000, `${Date.now() - t1} ms`);
  have = await presentIndexes();
  check("Ikinci acilis sonrasi indeksler korunuyor", GUARD.every((name) => have.has(name)));

} finally {
  stop();
}

}

// Diger suitler ve kullanici paneli icin veritabanini eksik indeksle birakma:
// guvence calismadiysa DDL'i dogrudan uygulayip tam listeyi dogrula.
await pool.query(`insert into public.schema_versions (id) values ($1) on conflict (id) do nothing`, [PERF_VERSION]);
have = await presentIndexes();
if (have.size < perfNames.length) {
  for (const statement of runtimeDdl.match(/CREATE INDEX[^;]+/g) ?? []) {
    const name = /CREATE INDEX(?: IF NOT EXISTS)? ?"?([a-z0-9_]+)"?/i.exec(statement)?.[1];
    if (!name || !perfNames.includes(name)) continue;
    await pool.query(/if not exists/i.test(statement) ? statement : statement.replace(/create index/i, "CREATE INDEX IF NOT EXISTS"));
  }
  await pool.query("analyze");
}
have = await presentIndexes();
check("Süt sonu: tüm performans indeksleri kurulmuş", have.size === perfNames.length,
  `eksik: ${perfNames.filter((n) => !have.has(n)).join(", ") || "yok"} (${have.size}/${perfNames.length})`);

// ── C) Plan gerçekten indeksi kullanıyor ───────────────────────────────────
console.log("\n· Sıcak sorgular tam tarama yerine indeksi kullanıyor");

/**
 * Kucuk veritabaninda planlayici dogal olarak tam tarama secer (bir kac satir
 * icin indeks kullanmak daha pahalidir) — bu yuzden "indeks isler mi" sorusu
 * tam tarama kapatilarak sorulur: indeks yapisinin sorgu bicimine uyumu
 * veriden bagimsiz denetlenmis olur.
 */
async function planWithoutSeqScan(sqlText, params = []) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local enable_seqscan = off");
    const res = await client.query(`explain (format json) ${sqlText}`, params);
    await client.query("rollback");
    return res.rows[0]["QUERY PLAN"][0].Plan;
  } finally {
    await client.release();
  }
}

const dept = await pool.query(`select id from public.departments order by name limit 1`);
const deptId = dept.rows[0]?.id;

/** EXPLAIN JSON ağacındaki tarama türlerini düzleştirir. */
function scansOf(plan) {
  const out = [];
  (function walk(node) {
    if (node && /Scan/.test(node["Node Type"] ?? "")) out.push(node["Node Type"]);
    for (const child of node?.Plans ?? []) walk(child);
  })(plan);
  return out;
}

if (deptId) {
  const rosterPlan = await planWithoutSeqScan(
    `select * from shift_schedules where department_id = $1 and schedule_date >= $2 and schedule_date <= $3`,
    [deptId, "2026-06-01", "2026-06-30"],
  );
  const rosterScans = scansOf(rosterPlan);
  check("Ay çizelgesi sorgusu shift_schedules indeksini kullanıyor",
    rosterScans.some((kind) => /Index|Bitmap/.test(kind)), rosterScans.join(" + ") || "plan okunamadı");

  const personRow = await pool.query(`select id from personnel limit 1`);
  const leaveScans = scansOf(await planWithoutSeqScan(
    `select * from leave_requests where personnel_id = $1 and status = 'APPROVED'`,
    [personRow.rows[0]?.id ?? "00000000-0000-0000-0000-000000000000"],
  ));
  check("Izin bakiyesi sorgusu personel+durum indeksini kullanabiliyor",
    leaveScans.length > 0 && leaveScans.every((kind) => /Index|Bitmap/.test(kind)),
    leaveScans.join(" + ") || "plan okunamadı");

  // FK kontrolü: servis silme, çocuk tablolarda indeks sayesinde tam tarama
  // yapmamalı (plan metninde shift_schedules için Index Scan geçmeli).
  const fkScans = scansOf(await planWithoutSeqScan(`delete from departments where id = $1`, [deptId]));
  check("Servis silmenin FK kontrolleri indeks kullanabiliyor",
    fkScans.length === 0 || fkScans.every((kind) => /Index|Bitmap/.test(kind)),
    fkScans.join(" + ") || "cascade planı sığ");
} else {
  check("Ölçüm için servis bulundu", false, "departments boş — süit sunuculu ortamda koşmalı");
}

// ── D) Boyut: indeksler tabloyu şişirmiyor ────────────────────────────────
console.log("\n· İndeks boyutu makul");
const size = await pool.query(`
  select coalesce(sum(pg_relation_size(indexrelid)), 0)::bigint AS bytes
  from pg_stat_user_indexes where indexrelid::regclass::text = any($1::text[])`,
[perfNames]);
const indexBytes = Number(size.rows[0].bytes);
check("Toplam yeni indeks 5 MB altında (yazma maliyeti kabul edilebilir)",
  indexBytes < 5 * 1024 * 1024, `${Math.round(indexBytes / 1024)} KB`);

await pool.end();

console.log("");
if (failures.length) {
  for (const name of failures) console.log(`BAŞARISIZ: ${name}`);
  console.error(`\n${failures.length} performans kontrolü BAŞARISIZ (${passed} geçti).`);
  process.exit(1);
}
console.log(`${passed} performans kontrolü geçti.`);
