import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer";
import { annotate, panelState, ensureUnlocked, clickByText } from "./lib/panel-session.mjs";
import { fmtRatio } from "./lib/contrast.mjs";

/**
 * Gerçek DOM kontrast süiti (18. tur) — WCAG 1.4.3.
 *
 * Statik bekçi (`test-a11y-contrast.mjs`) sınıf metinlerini okur; bu süit
 * **boyanmış pikseli** ölçer. Aradaki farkı kapatan üç şey vardır:
 *   • Tailwind v4 paleti `oklch` ile tanımlı ve `bg-gradient-*` dolguları
 *     sınıfta renk olarak durur — gerçek değeri yalnız tarayıcı çözer.
 *   • Tema seçildiğinde `--s-muted`, `--panel`, `--theme-*` tokenları o
 *     temanın renklerine bağlanır; statik kaynakta o değerler yoktur.
 *   • Açık temada beyaz metnin tema soluk rengine eşlenmesi bir CSS
 *     override'ına bağlıdır; override daralırsa metin kaybolur.
 *
 * Yürütme:
 *   TEST_BASE_URL=http://127.0.0.1:3000 node scripts/test-a11y-contrast-browser.mjs
 * Sunucu `DATABASE_URL` ile açık olmalıdır. Yönetici kilidi kuruluysa
 * `P26_ADMIN_PASSWORD` verilir; verilmezse süit sessiz geçmez, düşer.
 *
 * `scripts/lib/contrast-dom.js` sayfaya enjekte edilir; aynı dosyanın
 * matematiği Chrome olmadan `scripts/test-a11y-contrast-dom.mjs` ile denenir.
 */

const base = (process.env.TEST_BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const ARTIFACT_DIR = process.env.TEST_ARTIFACT_DIR ?? ".artifacts/browser";
const BASELINE_FILE = join(process.cwd(), "scripts", "a11y-contrast-dom-baseline.json");
const argv = process.argv.slice(2);
const WRITE = argv.includes("--write");
const TOP = Number(argv[argv.indexOf("--top") + 1] || 12);
const stamp = Date.now().toString(36).toUpperCase();
const DEPT_NAME = `TEST KONTRAST SERVİSİ ${stamp}`;
const PERSON_NAME = `TEST KONTRAST PERSONELİ ${stamp}`;

const SECTIONS = [
  ["Puantaj", "puantaj"],
  ["Nöbet Çizelgesi", "nöbet"],
  ["Maaş Bordro", "bordro"],
  ["Vardiya Şablonları", "şablon"],
  ["Personel Yönetimi", "personel yönetimi"],
  ["İzin Yönetimi", "izin"],
  ["Değişim Talepleri", "değişim"],
  ["Adalet Analizi", "analiz"],
  ["Yedekleme", "yedekleme"],
  ["Yardım & Kılavuz", "yardım"],
  ["Ayarlar", "ayarlar"],
];

/* Ölçüm dışı: yazdırma kağıdı, tema karosu, dekoratif illüstrasyon. */
const EXCLUDE = ["printdoc", "print-fit", "theme-check", "theme-mini", "swatch", "illustration-", "protected-illustration"];

/** 21 hazır tema: statik denetçiyle aynı kaynaktan, aynı regex ile. */
const THEME_RE = /\{ id: "([a-z]+)", name: "[^"]+", category: "(dark|light)", bg: "(#[0-9a-f]{6})", panel: "(#[0-9a-f]{6})", sidebar: "(#[0-9a-f]{6})", accent: "(#[0-9a-f]{6})", text: "(#[0-9a-f]{6})", muted: "(#[0-9a-f]{6})" \}/g;
const themes = [...readFileSync(join(process.cwd(), "src", "lib", "themes.ts"), "utf8").matchAll(THEME_RE)]
  .map(([, id, category, bg, panel, sidebar, accent, text, muted]) => ({ id, category, bg, panel, sidebar, accent, text, muted }));

const rows = [];
const problems = [];
let measured = 0;
let browser = null;
let page = null;
let departmentId = null;
const createdPersonIds = [];
let context = "hazırlık";

async function request(path, init = {}) {
  const response = await fetch(base + path, {
    ...init,
    headers: { ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}) },
  });
  return { response, data: await response.json().catch(() => null) };
}

async function snapshot(reason) {
  const files = [];
  try {
    mkdirSync(ARTIFACT_DIR, { recursive: true });
    const stem = join(ARTIFACT_DIR, `kontrast-${reason}-${new Date().toISOString().replace(/[:.]/g, "-")}`);
    if (page) {
      const shot = `${stem}.png`;
      await page.screenshot({ path: shot, fullPage: true }).catch(() => {});
      files.push(shot);
      const dump = `${stem}.txt`;
      writeFileSync(dump, [
        `BAĞLAM: ${context}`, "",
        "EN KÖTÜ ÇİFTLER:", JSON.stringify(problems.slice(0, 40), null, 2), "",
        "DOM:", await page.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 1200)),
      ].join("\n"));
      files.push(dump);
    }
  } catch { /* ayık yazılamazsa akışı bozma */ }
  return files;
}

/** Enjekte edilmiş yürüyücüyü çağırır. */
async function auditPage(theme) {
  return page.evaluate((opts) => window.p26ContrastAudit(window, opts), {
    base: theme?.bg ?? "#070b14",
    exclude: EXCLUDE,
  });
}

/** Temayı uygular: `applyTheme()` ile aynı altı değişken + iki veri niteliği. */
async function applyTheme(theme) {
  await page.evaluate((theme) => {
    const root = document.documentElement;
    root.dataset.p26Theme = theme.id;
    root.dataset.p26Light = String(theme.category === "light");
    const entries = { bg: theme.bg, panel: theme.panel, sidebar: theme.sidebar, accent: theme.accent, text: theme.text, muted: theme.muted };
    for (const [key, value] of Object.entries(entries)) root.style.setProperty(`--theme-${key}`, value);
    return true;
  }, theme);
  await new Promise((resolve) => setTimeout(resolve, 220));
}

try {
  const health = await request("/api/health");
  assert.equal(health.data?.ok, true, "sunucu/veritabanı hazır değil");
  console.log("PASS Sunucu ve veritabanı hazır");

  context = "veri hazırlığı";
  departmentId = (await request("/api/departments", { method: "POST", body: JSON.stringify({ name: DEPT_NAME }) })).data?.department?.id;
  assert.ok(departmentId, "test servisi oluşturulamadı");
  const created = await request("/api/personnel", {
    method: "POST",
    body: JSON.stringify({ name: PERSON_NAME, personnelType: "MEMUR", staffGroup: "SAGLIK", departmentId }),
  });
  const personId = created.data?.personnel?.id;
  createdPersonIds.push(personId);
  assert.ok(personId, "test personeli oluşturulamadı");
  await request("/api/leaves", {
    method: "POST",
    body: JSON.stringify({ personnelId: personId, leaveType: "YILLIK", startDate: new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10), endDate: new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10) }),
  });
  console.log("PASS Test verisi hazır (servis + personel + izin talebi)");

  context = "tarayıcı";
  browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"] });
  page = await browser.newPage();
  await page.setViewport({ width: 1500, height: 980 });

  context = "açılış";
  await page.goto(base, { waitUntil: "networkidle0", timeout: 45000 });
  const state = await panelState(page, { timeout: 15000 });
  let lockAudit = null;

  if (state.kind === "locked") {
    /* Kilit ekranı da kullanıcıya görünür: ölçülür, sonra açılır. */
    context = "kilit ekranı";
    await page.addScriptTag({ path: join(process.cwd(), "scripts", "lib", "contrast-dom.js") });
    lockAudit = await auditPage(null);
    measured += lockAudit.measured;
    problems.push(...lockAudit.violations.map((item) => ({ scope: "kilit ekranı", ...item })));
    console.log(`Kilit ekranı ölçüldü: ${lockAudit.measured} çift · ihlal ${lockAudit.violations.length}`);
    const gate = await ensureUnlocked(page, { screenshot: (tag) => snapshot(tag) });
    if (gate.status !== "unlocked") {
      annotate("error", `Panel kilidi açılamadı (${gate.status}) — ${gate.detail ?? "belirtilmedi"} · kilit ekranı ihlali ${lockAudit.violations.length}`);
      assert.fail(`Panel kilidi açılamadı: ${gate.status} · ${gate.detail ?? ""}`);
    }
    console.log("PASS Yönetici kilidi P26_ADMIN_PASSWORD ile açıldı");
  } else if (state.kind === "blank") {
    await snapshot("panel-bos");
    annotate("error", "Panel açılmadı: ne gezinme ne parola ekranı bulunadı");
    assert.fail("Panel açılmadı (boş ekran)");
  } else {
    await page.addScriptTag({ path: join(process.cwd(), "scripts", "lib", "contrast-dom.js") });
  }

  assert.ok(await page.evaluate(() => typeof window.p26ContrastAudit === "function"), "contrast-dom.js enjekte edilmedi");
  await page.waitForSelector("aside nav button", { timeout: 20000 });

  /* ── 1) Bölüm bölüm ölçüm (ana tema) ── */
  for (const [navText, label] of SECTIONS) {
    context = `bölüm: ${label}`;
    const ok = await clickByText(page, "aside nav button", [navText, navText.replace("&", "ve")]);
    assert.ok(ok, `Bölüm düğmesi bulunamadı: ${navText}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const result = await auditPage(null);
    measured += result.measured;
    rows.push([label, result.measured, result.violations.length, result.gradients, result.lowest]);
    problems.push(...result.violations.map((item) => ({ scope: label, ...item })));
    console.log(`${label.padEnd(20)} ${String(result.measured).padStart(4)} çift · ihlal ${result.violations.length} · gradyan ${result.gradients} · en düşük ${result.lowest ?? "-"}`);
  }

  /* ── 2) Açılır pencere: modal zemininin gerçek değeri ── */
  context = "pencere: yeni personel";
  if (await clickByText(page, "aside nav button", ["Personel Yönetimi"])) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    if (await clickByText(page, "button", ["Yeni Personel", "Personel Ekle"], { settleMs: 700 })) {
      const opened = await page.waitForSelector('[role="dialog"]', { timeout: 8000 }).then(() => true).catch(() => false);
      if (opened) {
        const result = await auditPage(null);
        measured += result.measured;
        rows.push(["pencere:yeni-personel", result.measured, result.violations.length, result.gradients, result.lowest]);
        problems.push(...result.violations.map((item) => ({ scope: "pencere:yeni-personel", ...item })));
        console.log(`${"pencere:yeni-personel".padEnd(20)} ${String(result.measured).padStart(4)} çift · ihlal ${result.violations.length} · gradyan ${result.gradients} · en düşük ${result.lowest ?? "-"}`);
        await page.keyboard.press("Escape");
        await new Promise((resolve) => setTimeout(resolve, 350));
      } else annotate("warning", "Yeni personel penceresi açılmadı; modal ölçümü atlandı");
    } else annotate("warning", "Yeni personel düğmesi bulunamadı; modal ölçümü atlandı");
  }

  /* ── 3) Tema gezinmesi: 21 hazır temada puantaj + ayarlar ── */
  assert.ok(themes.length >= 20, `tema kaynağı okunamadı (${themes.length})`);
  context = "tema gezinmesi";
  if (await clickByText(page, "aside nav button", ["Puantaj"])) {
    await new Promise((resolve) => setTimeout(resolve, 450));
    for (const theme of themes) {
      await applyTheme(theme);
      const result = await auditPage(theme);
      measured += result.measured;
      rows.push([`tema:${theme.id}`, result.measured, result.violations.length, result.gradients, result.lowest]);
      problems.push(...result.violations.map((item) => ({ scope: `tema:${theme.id}`, ...item })));
      console.log(`${("tema:" + theme.id).padEnd(20)} ${String(result.measured).padStart(4)} çift · ihlal ${result.violations.length} · en düşük ${result.lowest ?? "-"}`);
    }
    await applyTheme({ id: "original", category: "dark", ...{ bg: "#070b14", panel: "#0e1626", sidebar: "#090e1b", accent: "#38bdf8", text: "#e2e8f0", muted: "#94a3b8" } });
  }
} catch (error) {
  const files = await snapshot("dusme");
  annotate("error", `${context} · ölçülen ${measured} çift · ihlal ${problems.length} · ${error?.message ?? error}${files.length ? ` · ayık: ${files.join(", ")}` : ""}`);
  throw error;
} finally {
  for (const id of createdPersonIds.filter(Boolean)) {
    await request("/api/personnel", { method: "DELETE", body: JSON.stringify({ id, hard: true }) }).catch(() => {});
  }
  if (departmentId) await request("/api/departments", { method: "DELETE", body: JSON.stringify({ id: departmentId }) }).catch(() => {});
  await browser?.close().catch(() => {});
}

/* ── Rapor + ratchet ── */
const critical = problems.filter((item) => item.value < 3);
console.log(`\nölçülen: ${measured} · ihlal: ${problems.length} · kritik (<3:1): ${critical.length} · satır: ${rows.length}`);
for (const item of problems.slice(0, TOP)) {
  console.log(`  ${item.scope} ${fmtRatio(item.value)} (gerekli ${fmtRatio(item.needed)}, ${item.size}px/${item.weight}) ${item.gradient ? "[gradyan] " : ""}${item.selector}  «${item.text}»  [${item.fg} / ${item.bg}]`);
}

const baseline = {
  measured, below: problems.length, critical: critical.length,
  min: problems.length ? Math.min(...problems.map((p) => p.value)) : Math.min(...rows.map((r) => r[4]).filter((v) => typeof v === "number")),
};
if (WRITE) {
  writeFileSync(BASELINE_FILE, `${JSON.stringify(baseline, null, 2)}\n`);
  console.log(`taban yazıldı: scripts/a11y-contrast-dom-baseline.json`);
} else {
  let stored = null;
  try { stored = JSON.parse(readFileSync(BASELINE_FILE, "utf8")); } catch { /* ilk koşum */ }
  if (!stored) {
    /*
     * İlk koşum: sandbox'ta Chrome olmadığı için taban yerelde üretilemez.
     * Bu yüzden ilk koşum ölçümü **yazdırır ve geçer**; ölçülen sayılar
     * gerçek bir Chrome koşumundan geldiği için taban dosyası ikinci
     * koşumda depoya girer ve ratchet oradan itibaren zorunludur.
     * (Kritik <3:1 iddiası aşağıda her hâlde uygulanıyor.)
     */
    annotate("warning", `DOM kontrast tabanı yok — ölçülen: ${JSON.stringify(baseline)} (bu sayılarla scripts/a11y-contrast-dom-baseline.json oluşturulmalı)`);
  } else {
  console.log(`taban: ihlal ${stored.below} · kritik ${stored.critical} · en düşük ${stored.min}`);
  assert.ok(problems.length <= stored.below, `DOM ihlali artmış: ${stored.below} → ${problems.length}`);
  assert.ok(critical.length <= stored.critical, `DOM kritik (<3:1) artmış: ${stored.critical} → ${critical.length}`);
  assert.ok(baseline.min >= stored.min - 0.05, `DOM en düşük oran gerilemiş: ${stored.min} → ${baseline.min}`);
  }
}
assert.ok(measured > 500, `yetersiz ölçüm (${measured} çift) — panel düzgün açılmadı mı?`);
assert.equal(critical.length, 0, `${critical.length} kritik (<3:1) DOM kontrast ihlali`);
console.log("\nGerçek DOM kontrast süiti tamam.");
