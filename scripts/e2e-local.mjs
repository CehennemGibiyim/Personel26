#!/usr/bin/env node
/**
 * Personel26 — tek komutla yerel E2E: `npm run test:e2e`
 *
 * CI'daki "Fullstack dogrulama" işinin yerelde tekrarlanabilir hâli. Sırayla:
 *   1) .env okunur, DATABASE_URL yalnız yerel bir sunucuya izin verir.
 *   2) Hedef veritabanı yoksa oluşturulur (psql/createdb gerekmez).
 *   3) Derleme yoksa ya da kaynak derlemeden yeniyse `next build` çalışır.
 *   4) Commit'lenmiş migration'lar uygulanır (drizzle-kit migrate).
 *   5) Sunucu başlatılır, /api/health yeşile dönene kadar beklenir.
 *   6) API, arayüz ve tarayıcı testleri sırayla koşar.
 *   7) Tek bir sonuç tablosu basılır; çıkış kodu başarısızlığı yansıtır.
 *
 * Kullanım:
 *   npm run test:e2e
 *   P26_E2E_PORT=3100 DATABASE_URL=postgresql://... npm run test:e2e
 *
 * Ortam değişkenleri:
 *   DATABASE_URL (yerel varsayılan)  test veritabanı; yoksa oluşturulur
 *   P26_E2E_PORT (3000)              sunucu portu
 *   P26_E2E_HOST (127.0.0.1)         sunucunun dinleyeceği adres
 *   P26_E2E_BUILD=1                  kaynak değişmemiş olsa da yeniden derle
 *   P26_E2E_SKIP_BUILD=1             hiç derleme (mevcut .next ile devam)
 *   P26_E2E_ALLOW_UNSAFE=1           "test/e2e" içermeyen veritabanı adına izin ver
 *   PUPPETEER_EXECUTABLE_PATH        Chrome yolu (yoksa puppeteer'ın indirdiği kullanılır)
 *   GITHUB_STEP_SUMMARY             doluysa sonuç tablosu oraya da yazılır
 *
 * Testler kendi verisini oluşturup temizler; yine de üretim veritabanına karşı
 * çalıştırılmamalıdır. Veritabanı adı test/e2e içermiyorsa betik durur.
 */

import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { performance } from "node:perf_hooks";

const require = createRequire(import.meta.url);
try {
  require("dotenv").config({ quiet: true });
} catch {
  // dotenv yoksa ortam değişkenleri olduğu gibi kullanılır.
}

const ROOT = process.cwd();
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const PORT = process.env.P26_E2E_PORT ?? process.env.PORT ?? "3000";
const HOST = process.env.P26_E2E_HOST ?? "127.0.0.1";
const BASE_URL = `http://${HOST}:${PORT}`;
const ARTIFACT_DIR = path.join(".artifacts", "e2e");
const SERVER_LOG = path.join(ARTIFACT_DIR, "server.log");
const DATABASE_URL =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:5432/personel26_e2e";

const results = [];
let server = null;
let serverLogFd = null;

function step(message) {
  console.log(`\n=== ${message} ===`);
}

function fail(message, code = 1) {
  console.error(`\nHATA: ${message}`);
  summarize();
  process.exit(code);
}

function validateDatabaseUrl() {
  let url;
  try {
    url = new URL(DATABASE_URL);
  } catch {
    fail("DATABASE_URL geçerli bir bağlantı adresi değil.");
  }
  if (!/^postgres(ql)?:$/.test(url.protocol)) fail("Yalnızca PostgreSQL destekleniyor (DATABASE_URL).");
  if (!LOOPBACK.has(url.hostname)) {
    fail(
      `Yerel E2E yalnızca yerel PostgreSQL'e karşı çalışır; DATABASE_URL sunucusu "${url.hostname}". ` +
        "Uzak/canlı bir veritabanına dokunmamak için durduruldu.",
    );
  }
  const name = url.pathname.replace(/^\//, "");
  if (!name) fail("DATABASE_URL bir veritabanı adı içermeli.");
  if (!/(test|e2e|smoke|ci)/i.test(name) && process.env.P26_E2E_ALLOW_UNSAFE !== "1") {
    fail(
      `"${name}" test veritabanı adına benzemiyor ve migration uygulanır. ` +
        "Test/e2e içeren bir ad seçin veya bilinçli olarak P26_E2E_ALLOW_UNSAFE=1 verin.",
    );
  }
  return url;
}

async function ensureDatabase(url) {
  const { Client } = require("pg");
  const name = url.pathname.replace(/^\//, "");
  const adminUrl = new URL(url);
  adminUrl.pathname = "/postgres";
  const client = new Client({ connectionString: adminUrl.toString(), connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
  } catch (error) {
    fail(
      `PostgreSQL'e bağlanılamadı (${url.hostname}:${url.port || 5432}): ${error.message}\n` +
        "Yerel bir PostgreSQL başlatın veya DATABASE_URL'i doğru veritabanına yönlendirin.",
    );
  }
  try {
    const found = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
    if (found.rowCount === 0) {
      await client.query(`CREATE DATABASE "${name.replace(/"/g, '""')}"`);
      console.log(`Veritabanı oluşturuldu: ${name}`);
    } else {
      console.log(`Veritabanı hazır: ${name}`);
    }
  } finally {
    await client.end().catch(() => {});
  }
  return name;
}

/** Derlemenin kaynaktan eski olup olmadığını kabaca söyler (mtime karşılaştırması). */
function newestSourceMtime() {
  const roots = ["src", "public", "drizzle"];
  const files = ["next.config.ts", "package.json", "tsconfig.json", "postcss.config.mjs", "tailwind.config.ts"];
  let newest = 0;
  const visit = (target) => {
    let entries;
    try {
      entries = readdirSync(target, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(target, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile()) {
        try {
          const mtime = statSync(full).mtimeMs;
          if (mtime > newest) newest = mtime;
        } catch {
          // okunamayan dosya karşılaştırmayı etkilemez
        }
      }
    }
  };
  for (const root of roots) if (existsSync(root)) visit(root);
  for (const file of files) {
    if (!existsSync(file)) continue;
    const mtime = statSync(file).mtimeMs;
    if (mtime > newest) newest = mtime;
  }
  return newest;
}

function ensureBuild() {
  const buildId = path.join(".next", "BUILD_ID");
  const hasBuild = existsSync(buildId);
  if (process.env.P26_E2E_SKIP_BUILD === "1") {
    if (!hasBuild) fail("P26_E2E_SKIP_BUILD=1 verildi ama .next/BUILD_ID yok. Önce 'npm run build' çalıştırın.");
    console.log("Derleme atlandı (P26_E2E_SKIP_BUILD=1).");
    return;
  }
  const stale = hasBuild && newestSourceMtime() > statSync(buildId).mtimeMs;
  if (hasBuild && !stale && process.env.P26_E2E_BUILD !== "1") {
    console.log("Derleme güncel (.next yeniden kullanılıyor).");
    return;
  }
  console.log(hasBuild ? "Kaynak derlemeden yeni; yeniden derleniyor…" : "Derleme yok; derleniyor…");
  const build = spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build"], {
    stdio: "inherit",
    env: process.env,
    shell: process.platform === "win32",
  });
  if (build.status !== 0) fail("Derleme başarısız.", build.status ?? 1);
}

function migrate() {
  const drizzleKit = path.join("node_modules", ".bin", process.platform === "win32" ? "drizzle-kit.cmd" : "drizzle-kit");
  if (!existsSync(drizzleKit)) fail("drizzle-kit kurulu değil; 'npm install' çalıştırın.");
  const result = spawnSync(drizzleKit, ["migrate"], {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL },
    shell: process.platform === "win32",
  });
  if (result.status !== 0) fail("Şema migration'ları uygulanamadı.", result.status ?? 1);
}

async function waitForHealth(timeoutSeconds = 90) {
  const deadline = Date.now() + timeoutSeconds * 1000;
  while (Date.now() < deadline) {
    if (server?.exitCode !== null && server?.exitCode !== undefined) break;
    try {
      const response = await fetch(`${BASE_URL}/api/health`, { signal: AbortSignal.timeout(2000) });
      if (response.ok) return true;
    } catch {
      // sunucu henüz dinlemiyor
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

function tailServerLog(lines = 40) {
  try {
    const text = require("node:fs").readFileSync(SERVER_LOG, "utf8").trimEnd().split("\n");
    console.error(`\n=== Sunucu logu (son ${lines} satır): ${SERVER_LOG} ===`);
    console.error(text.slice(-lines).join("\n"));
  } catch {
    console.error(`\nSunucu logu okunamadı: ${SERVER_LOG}`);
  }
}

async function startServer() {
  mkdirSync(ARTIFACT_DIR, { recursive: true });
  writeFileSync(SERVER_LOG, "");
  let command;
  let args;
  if (existsSync(path.join(".next", "standalone", "server.js"))) {
    mkdirSync(path.join(".next", "standalone", ".next", "static"), { recursive: true });
    cpSync(path.join(".next", "static"), path.join(".next", "standalone", ".next", "static"), { recursive: true });
    if (existsSync("public")) {
      cpSync("public", path.join(".next", "standalone", "public"), { recursive: true });
    }
    command = process.execPath;
    args = [path.join(".next", "standalone", "server.js")];
  } else {
    command = process.platform === "win32" ? "npx.cmd" : "npx";
    args = ["--no-install", "next", "start", "-H", HOST, "-p", PORT];
  }
  server = spawn(command, args, {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, HOSTNAME: HOST, PORT },
    detached: process.platform !== "win32",
  });
  const append = (chunk) => {
    try {
      appendFileSync(SERVER_LOG, chunk);
    } catch {
      // log yazılamasa da test sonucu değişmez
    }
  };
  server.stdout.on("data", append);
  server.stderr.on("data", append);
  server.on("exit", (code) => {
    if (code !== 0 && code !== null) append(`\n[sunucu ${code} koduyla kapandı]\n`);
  });
  console.log(`Sunucu başlatıldı (pid ${server.pid}): ${BASE_URL}`);
  if (!(await waitForHealth())) {
    tailServerLog();
    fail(`Sunucu ${BASE_URL} adresinde hazır olmadı.`);
  }
  console.log("Sunucu hazır (/api/health).");
}

function stopServer() {
  if (!server || server.exitCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
    return;
  }
  try {
    process.kill(-server.pid, "SIGTERM");
  } catch {
    try {
      server.kill("SIGTERM");
    } catch {
      // süreç zaten kapanmış olabilir
    }
  }
}

/** Sunucuya bağlı ilk adım: bekleyen şema güncellemelerini uygular (CI ile aynı). */
async function applySchemaUpdates() {
  const response = await fetch(`${BASE_URL}/api/database`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "update", confirm: "GÜNCELLE" }),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) {
    fail(`Şema güncellemesi başarısız: HTTP ${response.status} ${await response.text()}`);
  }
}

const SUITES = [
  { name: "API ve ayarlar", script: "scripts/test-settings-api.mjs" },
  { name: "Yedek dönüşü", script: "scripts/test-backup-roundtrip.mjs" },
  { name: "Arayüz (tarayıcı)", script: "scripts/test-settings-browser.mjs" },
  { name: "Güncelleme zaman aşımı (tarayıcı)", script: "scripts/test-update-timeout-browser.mjs" },
  { name: "Özel grup API", script: "scripts/test-custom-groups.mjs" },
  { name: "Özel grup sekmeleri (tarayıcı)", script: "scripts/test-custom-groups-browser.mjs" },
  { name: "GitHub Pages köprüsü", script: "scripts/pages-smoke-test.mjs" },
];

function runSuite(suite) {
  const started = performance.now();
  const child = spawnSync(process.execPath, [suite.script], {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL, TEST_BASE_URL: BASE_URL },
  });
  const seconds = (performance.now() - started) / 1000;
  const ok = child.status === 0;
  results.push({ ...suite, ok, seconds, status: child.status });
  return ok;
}

function summarize() {
  if (results.length === 0) return;
  const lines = ["", "Sonuçlar:", "──────────────────────────────────────────────────────────"];
  for (const result of results) {
    const mark = result.ok ? "GEÇTİ" : "DÜŞTÜ";
    lines.push(`${mark.padEnd(6)} ${result.seconds.toFixed(1).padStart(6)} sn  ${result.name}`);
  }
  const failed = results.filter((result) => !result.ok);
  lines.push("──────────────────────────────────────────────────────────");
  lines.push(
    `${results.length - failed.length}/${results.length} paket geçti` + (failed.length ? ` — düşen: ${failed.map((f) => f.name).join(", ")}` : ""),
  );
  if (failed.length) lines.push(`Tanı dosyaları: ${ARTIFACT_DIR}/ (sunucu: ${SERVER_LOG})`);
  console.log(lines.join("\n"));

  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    const table = [
      "### Yerel E2E — " + (failed.length ? "başarısız" : "başarılı"),
      "",
      "| Paket | Sonuç | Süre |",
      "| --- | --- | --- |",
      ...results.map((r) => `| ${r.name} | ${r.ok ? "başarılı" : "başarısız"} | ${r.seconds.toFixed(1)} sn |`),
      "",
    ];
    try {
      appendFileSync(summaryPath, table.join("\n") + "\n");
    } catch {
      // özet yazılamasa da test sonucu değişmez
    }
  }
}

async function main() {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    console.log(
      [
        "npm run test:e2e — yerel veritabanı, migration, derleme, sunucu ve tüm E2E paketleri.",
        "",
        "Ortam: DATABASE_URL, P26_E2E_PORT, P26_E2E_HOST, P26_E2E_BUILD=1,",
        "       P26_E2E_SKIP_BUILD=1, PUPPETEER_EXECUTABLE_PATH",
      ].join("\n"),
    );
    return 0;
  }

  const url = validateDatabaseUrl();
  step("Veritabanı");
  await ensureDatabase(url);

  step("Derleme");
  ensureBuild();

  step("Migration");
  migrate();

  step("Sunucu");
  await startServer();
  await applySchemaUpdates();

  step("Testler");
  for (const suite of SUITES) {
    console.log(`\n--- ${suite.name}: ${suite.script} ---`);
    if (!runSuite(suite)) {
      tailServerLog();
      break;
    }
  }

  summarize();
  return results.every((result) => result.ok) ? 0 : 1;
}

process.on("SIGINT", () => {
  stopServer();
  process.exit(130);
});
process.on("SIGTERM", () => {
  stopServer();
  process.exit(143);
});

let exitCode = 1;
try {
  exitCode = await main();
} catch (error) {
  console.error(`\nBeklenmeyen hata: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  tailServerLog();
  summarize();
} finally {
  stopServer();
}
process.exit(exitCode);
