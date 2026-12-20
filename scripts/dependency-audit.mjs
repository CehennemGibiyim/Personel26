#!/usr/bin/env node
/**
 * Personel26 — bağımlılık güvenlik taraması (npm audit sarmalayıcısı).
 *
 * **Neden gerekli?** Depoda `dependabot.yml` var, ama GitHub tarafında
 * "Dependabot alerts / security updates" ayarı kapalı (10. ve 11. turda API
 * `HTTP 403` verdi — sandbox token'ı `administration:write` taşımıyor, bu adım
 * kullanıcıda). Ayar kapalıyken depo **hiçbir güvenlik sinyali üretmiyor**:
 * riskli bir sürüm ancak biri elle `npm audit` koşarsa fark edilirdi.
 * Bu betik o boşluğu kapatır: `npm audit` çıktısını ürün/geliştirme
 * ayrımıyla okur, GitHub'a özet + anotasyon olarak yazar ve **ürün
 * bağımlılıklarında** sorun varsa işi düşürür.
 *
 * Neden ayrı betik, workflow içinde ham `npm audit` değil?
 *   · Ham çıktı "18 vulnerabilities" diye bağırır ama **18'in tamamı
 *     dev araçlarındadır** (puppeteer, esbuild, typescript-eslint…). Ürüne
 *     giren 12 paket temiz. CI'ı neyin düşüreceği net yazılmalı.
 *   · Politika tek yerde dursun: yerelde de aynı komut koşulsun.
 *   · Ham log Actions dışında okunamıyor (günlük kısıtlı blob'a yönlendiriyor);
 *     **anotasyon ve step summary** okunabiliyor — 8. turda `ci-suite.sh`
 *     ile doğrulanmıştı.
 *
 * Kullanım:
 *   node scripts/dependency-audit.mjs [--scope prod|dev|all] [--fail-on never|low|moderate|high|critical]
 *   node scripts/dependency-audit.mjs --json audit.json      # mevcut çıktıyı yorumla
 *   node scripts/dependency-audit.mjs --check-alerts         # Dependabot ayarı açık mı?
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";

const args = process.argv.slice(2);
const argValue = (name, fallback = null) => {
  const index = args.indexOf(name);
  if (index >= 0 && args[index + 1]) return args[index + 1];
  const inline = args.find((a) => a.startsWith(`${name}=`));
  return inline ? inline.slice(name.length + 1) : fallback;
};
const has = (name) => args.includes(name);

const SCOPE = argValue("--scope", "prod");
const FAIL_ON = argValue("--fail-on", "low");
const SEVERITY_ORDER = ["info", "low", "moderate", "high", "critical"];

/** Koşulacak `npm audit` bayrakları. */
function auditArgs(scope) {
  const base = ["audit", "--json"];
  if (scope === "prod") return [...base, "--omit=dev"];
  if (scope === "dev") return [...base, "--only=dev"];
  return base;
}

function runAudit(scope) {
  const jsonFile = argValue("--json");
  if (jsonFile) {
    if (!existsSync(jsonFile)) fail(`JSON bulunamadı: ${jsonFile}`);
    return JSON.parse(readFileSync(jsonFile, "utf8"));
  }
  const result = spawnSync("npm", auditArgs(scope), { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  // npm audit, sorun bulduğunda 1 ile çıkar; çıktı yine de geçerlidir.
  if (result.error) fail(`npm audit çalıştırılamadı: ${result.error.message}`);
  const text = result.stdout || "";
  try {
    return JSON.parse(text);
  } catch {
    fail(`npm audit JSON üretmedi (çıkış ${result.status}): ${(text || result.stderr).slice(0, 300)}`);
  }
}

function fail(message) {
  console.error(`HATA: ${message}`);
  process.exit(1);
}

/** `via` dizisinden güvenlik danışımlarını (advisory) toplar. */
function advisoriesOf(entry) {
  const out = [];
  for (const via of entry?.via ?? []) {
    if (typeof via === "string") out.push({ name: via, title: null, severity: null, url: null });
    else if (via && typeof via === "object") {
      out.push({
        name: via.name ?? "?",
        title: via.title ?? null,
        severity: via.severity ?? null,
        url: via.url ?? null,
      });
    }
  }
  return out;
}

/** GitHub'a anotasyon bas (ham log okunamasın diye). */
function annotate(level, message) {
  if (level === "error") console.log(`::error title=Bağımlılık güvenliği::${message}`);
  else if (level === "warning") console.log(`::warning title=Bağımlılık güvenliği::${message}`);
  else console.log(`::notice title=Bağımlılık güvenliği::${message}`);
}

function summaryMarkdown(scopeLabel, data, rows) {
  const counts = data?.metadata?.vulnerabilities ?? {};
  const lines = [
    `### ${scopeLabel}`,
    "",
    `| Bilgi | Düşük | Orta | Yüksek | Kritik | Toplam |`,
    `| --- | --- | --- | --- | --- | --- |`,
    `| ${counts.info ?? 0} | ${counts.low ?? 0} | ${counts.moderate ?? 0} | ${counts.high ?? 0} | ${counts.critical ?? 0} | ${counts.total ?? 0} |`,
    "",
  ];
  if (!rows.length) {
    lines.push("Bilinen güvenlik açığı yok.", "");
    return lines.join("\n");
  }
  lines.push("| Paket | Etki | Sürüm aralığı | Açık |", "| --- | --- | --- | --- |");
  for (const row of rows) {
    const title = row.advisories.map((a) => a.title).filter(Boolean).join("; ") || "bağımlılık zinciri";
    lines.push(`| \`${row.name}\` | ${row.severity} | ${row.range ?? "?"} | ${title.replace(/\|/g, "/")} |`);
  }
  lines.push("");
  return lines.join("\n");
}

/** Betiğin kendisi bağımlılıksız (node:fs/child_process) — köprü/ürün koduna dokunmaz. */
function rowsOf(data) {
  const vulns = data?.vulnerabilities ?? {};
  return Object.entries(vulns)
    .map(([name, entry]) => ({
      name,
      severity: entry?.severity ?? "info",
      range: entry?.range ?? null,
      advisories: advisoriesOf(entry),
    }))
    .sort((a, b) => SEVERITY_ORDER.indexOf(b.severity) - SEVERITY_ORDER.indexOf(a.severity) || a.name.localeCompare(b.name));
}

// ───────────────────────────────────────────────
// Mod: Dependabot uyarıları depo ayarında açık mı?
// ───────────────────────────────────────────────
if (has("--check-alerts")) {
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  // Denetim yalnız Actions'ta koşar: geliştirme ortamında kurumsal vekil/TLS
  // zinciri api.github.com doğrulamasını düşürebilir ve "kapalı" yanıltıcı olur.
  if (process.env.GITHUB_ACTIONS !== "true") {
    console.log("Dependabot denetimi atlandı: yalnızca GitHub Actions'ta koşar (yerelde ağ/CA farkı yanıltıcı olabilir).");
    process.exit(0);
  }
  if (!repo || !token) {
    console.log("Dependabot denetimi atlandı: GITHUB_REPOSITORY/GH_TOKEN yok.");
    process.exit(0);
  }
  const url = `https://api.github.com/repos/${repo}/dependabot/alerts?per_page=1&state=open`;
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, "User-Agent": "personel26-dependency-audit", Accept: "application/vnd.github+json" },
    });
    if (res.status === 403) {
      annotate("warning", "Dependabot uyarıları depo ayarında KAPALI (HTTP 403). Settings → Code security and analysis → \"Dependabot alerts\" ve \"Dependabot security updates\" kutularını açın; bu iş akışı o zamana kadar tek güvenlik sinyaliniz.");
    } else if (res.ok) {
      const list = await res.json();
      annotate("notice", `Dependabot uyarıları açık: ${Array.isArray(list) ? list.length : 0} açık uyarı listelendi.`);
    } else {
      annotate("warning", `Dependabot uyarıları okunamadı (HTTP ${res.status}).`);
    }
  } catch (error) {
    const cause = error?.cause?.message ? ` (${error.cause.message})` : "";
    annotate("warning", `Dependabot uyarıları denetlenemedi: ${error?.message ?? String(error)}${cause}`);
  }
  process.exit(0);
}

// ───────────────────────────────────────────────
// Mod: npm audit raporu
// ───────────────────────────────────────────────
const scopeLabel = SCOPE === "prod"
  ? "Ürün bağımlılıkları (dependencies — Windows paketi ve Pages sürümüne girer)"
  : SCOPE === "dev"
    ? "Geliştirme bağımlılıkları (devDependencies — yalnızca derleme/bilgisayar ortamı)"
    : "Tüm bağımlılıklar";

const data = runAudit(SCOPE);
const rows = rowsOf(data);
const counts = data?.metadata?.vulnerabilities ?? {};
const threshold = SCOPE === "dev" ? "never" : FAIL_ON;

console.log(`\n${scopeLabel}`);
if (!rows.length) {
  console.log("  ✓ Bilinen güvenlik açığı yok.");
} else {
  for (const row of rows) {
    const titles = row.advisories.map((a) => a.title).filter(Boolean);
    console.log(`  · ${row.name} [${row.severity}] ${row.range ? `(${row.range})` : ""}${titles.length ? ` — ${titles[0]}` : ""}`);
  }
}
console.log(`  Sayım: bilgi ${counts.info ?? 0} · düşük ${counts.low ?? 0} · orta ${counts.moderate ?? 0} · yüksek ${counts.high ?? 0} · kritik ${counts.critical ?? 0}`);

// GitHub adım özetine yaz (koşu sayfasında okunabilsin).
const stepSummary = process.env.GITHUB_STEP_SUMMARY;
if (stepSummary) {
  try {
    appendFileSync(stepSummary, summaryMarkdown(scopeLabel, data, rows), "utf8");
  } catch (error) {
    console.log(`  (adım özeti yazılamadı: ${error?.message ?? error})`);
  }
}

// Anotasyonlar: ürün bağımlılıkları ciddiye alınır, dev araçları bilgilendirir.
const worst = SEVERITY_ORDER.filter((s) => (counts[s] ?? 0) > 0).pop() ?? null;
if (rows.length) {
  if (SCOPE === "prod") {
    annotate(worst === "high" || worst === "critical" ? "error" : "warning",
      `Ürün bağımlılıklarında ${counts.total ?? 0} açık (en ağır: ${worst}). Bu paketler Windows kurulumuna ve Pages sürümüne giriyor.`);
  } else if (SCOPE === "dev") {
    annotate("warning", `Geliştirme bağımlılıklarında ${counts.total ?? 0} açık (en ağır: ${worst}). Ürüne girmiyor; derleme ortamını ilgilendirir.`);
  } else {
    annotate("warning", `Bağımlılıklarda ${counts.total ?? 0} açık (en ağır: ${worst}). Ürün/geliştirme ayrımı için iki kapsamı ayrı koşurun.`);
  }
} else {
  annotate("notice", `${scopeLabel}: bilinen güvenlik açığı yok.`);
}

if (threshold === "never") {
  console.log("\nPolitika: bu kapsam işi düşürmez (bilgilendirme).");
  process.exit(0);
}
const limit = SEVERITY_ORDER.indexOf(threshold);
const worstIndex = worst ? SEVERITY_ORDER.indexOf(worst) : -1;
if (worstIndex >= limit && limit >= 0) {
  console.error(`\nBAŞARISIZ: ${scopeLabel} kapsamında en az "${threshold}" seviyesinde açık var.`);
  process.exit(1);
}
console.log("\nPolitika karşılandı: ürün bağımlılıklarında eşik aşılmadı.");
