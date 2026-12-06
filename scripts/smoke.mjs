import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";

/**
 * Yalıtılmış PostgreSQL duman testi — `npm run smoke`.
 *
 * 1) DATABASE_URL'den yalnızca yerel bir sunucu kabul eder.
 * 2) personel26_smoke veritabanını silip yeniden oluşturur (her koşu boş şema).
 * 3) Şemayı commit'lenmiş migration'lardan kurar (drizzle-kit migrate).
 * 4) Uygulamayı bu veritabanına bağlı olarak başlatır (scripts/run-with-server.sh).
 * 5) scripts/test-server-smoke.mjs kontrollerini çalıştırır.
 *
 * Böylece duman testi ne geliştiricinin verisine ne de önceki CI adımlarının
 * bıraktığı kayıtlara bağlıdır; kendi verisini kendisi kurar.
 */

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const baseUrlText = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:5432/app_db";

function fail(message, code = 2) {
  console.error(`HATA: ${message}`);
  process.exit(code);
}

let baseUrl;
try {
  baseUrl = new URL(baseUrlText);
} catch {
  fail("DATABASE_URL geçerli bir bağlantı adresi değil.");
}
if (!/^postgres(ql)?:$/.test(baseUrl.protocol)) fail("Yalnızca PostgreSQL destekleniyor (DATABASE_URL).");
if (!LOOPBACK.has(baseUrl.hostname)) {
  fail(
    `Duman testi yalnızca yerel PostgreSQL'e karşı çalışır; DATABASE_URL sunucusu "${baseUrl.hostname}". ` +
      "Uzak/canlı bir veritabanına dokunmamak için durduruldu.",
  );
}

const smokeName = process.env.P26_SMOKE_DB_NAME ?? "personel26_smoke";
if (!/^[a-z0-9_]+$/.test(smokeName)) fail("P26_SMOKE_DB_NAME yalnızca küçük harf, rakam ve alt çizgi içerebilir.");
if (!/(test|smoke)/i.test(smokeName) && process.env.P26_SMOKE_ALLOW_UNSAFE !== "1") {
  fail(
    `"${smokeName}" test veritabanı adına benzemiyor ve her koşuda silinip yeniden oluşturulur. ` +
      "Test/smoke içeren bir ad seçin veya bilinçli olarak P26_SMOKE_ALLOW_UNSAFE=1 verin.",
  );
}
if (!existsSync(path.join(".next", "standalone", "server.js")) && !existsSync(path.join(".next", "BUILD_ID"))) {
  fail("Derlenmiş uygulama bulunamadı. Önce 'npm run build' çalıştırın.");
}
if (!existsSync(path.join("drizzle", "meta", "_journal.json"))) {
  fail("drizzle/ migration klasörü bulunamadı. 'npx drizzle-kit generate' çıktısını commit edin.");
}

const smokeUrl = new URL(baseUrl);
smokeUrl.pathname = `/${smokeName}`;
const adminUrl = new URL(baseUrl);
adminUrl.pathname = "/postgres";

console.log(`Duman testi veritabanı: ${baseUrl.hostname}:${baseUrl.port || "5432"}/${smokeName}`);

async function recreateDatabase() {
  const client = new Client({ connectionString: adminUrl.toString() });
  try {
    await client.connect();
  } catch (error) {
    fail(`PostgreSQL'e bağlanılamadı (${baseUrl.hostname}:${baseUrl.port || 5432}): ${error.message}`, 1);
  }
  try {
    await client.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()", [smokeName]);
    await client.query(`DROP DATABASE IF EXISTS "${smokeName}"`);
    await client.query(`CREATE DATABASE "${smokeName}"`);
  } catch (error) {
    fail(`"${smokeName}" veritabanı yeniden oluşturulamadı: ${error.message}`, 1);
  } finally {
    await client.end().catch(() => {});
  }
}

function migrate() {
  const drizzleKit = path.join("node_modules", ".bin", process.platform === "win32" ? "drizzle-kit.cmd" : "drizzle-kit");
  if (!existsSync(drizzleKit)) fail("drizzle-kit kurulu değil; 'npm install' çalıştırın.");
  const result = spawnSync(drizzleKit, ["migrate"], {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: smokeUrl.toString() },
    shell: process.platform === "win32",
  });
  if (result.status !== 0) fail("Şema migration'ları uygulanamadı.", result.status ?? 1);
}

function runSmoke() {
  const child = spawn("bash", ["scripts/run-with-server.sh", "node scripts/test-server-smoke.mjs"], {
    stdio: "inherit",
    env: {
      ...process.env,
      DATABASE_URL: smokeUrl.toString(),
      SERVER_LOG: process.env.SERVER_LOG ?? "/tmp/personel26-smoke.log",
    },
  });
  child.on("error", (error) => fail(`Duman testi başlatılamadı: ${error.message}`, 1));
  child.on("exit", (code) => process.exit(code ?? 1));
}

await recreateDatabase();
migrate();
runSmoke();
