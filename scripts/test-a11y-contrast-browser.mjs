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
// Stillendirilmiş panelin kural sayısı yerelde ölçüldü (aşağıdaki kapı bu
// sayının çok altında bir değeri altyapı hatası sayar).
const CSS_RULES_MIN = Number(process.env.P26_CSS_RULES_MIN || 300);
const argv = process.argv.slice(2);
const WRITE = argv.includes("--write");
// --top ayrımı: indexOf -1 iken argv[0] (ör. "--write") Number()'a gidip NaN
// üretiyordu; slice(0, NaN) boş kaldığı için DOM ihlallerinin dökümü hiç
// basılmıyordu. Yalnızca bayrak verilmişse okunur, 0 = tamamı.
const topIndex = argv.indexOf("--top");
const topRaw = topIndex >= 0 ? Number(argv[topIndex + 1]) : NaN;
const TOP = Number.isFinite(topRaw) ? Math.max(0, topRaw) : 12;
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

  // Statik yığın (CSS/JS chunk) hatası ölçümü zehirler; sessiz kalmasın.
  const failedAssets = [];
  page.on("response", (res) => {
    const url = res.url();
    if (res.status() >= 400 && (url.includes("/_next/static/") || url.endsWith(".css"))) {
      failedAssets.push(`${res.status()} ${url.split("/").slice(-1)[0]}`);
    }
  });

  context = "açılış";
  await page.goto(base, { waitUntil: "networkidle0", timeout: 45000 });
  const state = await panelState(page, { timeout: 15000 });

  /* Ölçüm geçerlilik kapısı: CSS yüklenmezse her metin rgb(0,0,0) kalır ve
     binlerce SAHTE ihlal ürer (bayat bir sunucuya karşı doğrulandı: 1748 sahte
     ihlal, 1 stil sayfası, 10 kural). Stil yokluğu bir kontrast bulgusu değil,
     altyapı hatasıdır — öyle raporlanır. */
  context = "stil doğrulaması";
  const css = await page.evaluate(() => {
    let rules = 0;
    for (const sheet of document.styleSheets) {
      try { rules += sheet.cssRules?.length ?? 0; } catch { rules += 0; }
    }
    return { sheets: document.styleSheets.length, rules, bodyColor: getComputedStyle(document.body).color };
  });
  console.log(`stil: ${css.sheets} sayfa · ${css.rules} kural · body ${css.bodyColor} · bozuk yığın ${failedAssets.length}`);
  if (css.rules < CSS_RULES_MIN || failedAssets.length) {
    await snapshot("basliksiz");
    annotate("error", `Stillendirilmemiş sayfa: ${css.sheets} stil sayfası, ${css.rules} kural (en az ${CSS_RULES_MIN}), body ${css.bodyColor}` +
      (failedAssets.length ? ` · yüklenemeyen yığın: ${failedAssets.slice(0, 5).join(", ")}` : "") + " — kontrast ölçümü geçersiz.");
  }
  assert.ok(css.rules >= CSS_RULES_MIN, `sayfa stillendirilmedi (${css.rules}/${CSS_RULES_MIN} kural, ${failedAssets.length} bozuk yığın) — ölçüm geçersiz`);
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

  /* Yinelenebilirlik kapısı: yürürlükteki tema sunucudaki ayarlardan gelir ve
     bölüm gezinmesinin sonucu ona bağlıdır. Doğrulandı: tema sabitlenmeden
     koşan iki yerel koşum 1032 ve 961 ihlal üretti — fark ölçüm gürültüsüydü,
     bulgu değil. Gezinme öncesinde tema varsayılana çekilir. */
  context = "tema sabitleme";
  const settingsView = await request("/api/settings");
  const settingsBody = settingsView.data?.settings;
  assert.ok(settingsBody, `/api/settings okunamadı (HTTP ${settingsView.response.status}) — tema sabitlenemiyor`);
  /* themeAuto AÇIKKEN tema işletim sistemi tercihini izler; headless Chrome
     "light" bildirir ve gezinme istemsizce açık temada ölçülür (doğrulandı:
     kayıtlı tema original iken html[data-p26-theme]=cloud). Ölçüm sabit olsun
     diye ikisi birden yazılır. */
  if (settingsBody.theme !== "original" || settingsBody.themeAuto !== false) {
    const put = await request("/api/settings", {
      method: "PUT",
      body: JSON.stringify({ ...settingsBody, theme: "original", themeAuto: false }),
    });
    assert.ok(put.response.ok, `tema varsayılana sabitlenemedi (HTTP ${put.response.status})`);
    await page.goto(base, { waitUntil: "networkidle0", timeout: 45000 });
    await page.waitForSelector("aside nav button", { timeout: 20000 });
    await page.addScriptTag({ path: join(process.cwd(), "scripts", "lib", "contrast-dom.js") });
    /* TemaLoader önce localStorage'ı (eski tema) uygular, sunucu ayarını
       ardından getirir; tek seferlik okuma ara anı görür (doğrulandı:
       data-p26-theme=cloud). Bu yüzden beklenir. */
    let applied = null;
    try {
      await page.waitForFunction(() => document.documentElement.dataset.p26Theme === "original", { timeout: 9000 });
    } catch { /* aşağıdaki assert bildirir */ }
    applied = await page.evaluate(() => document.documentElement.dataset.p26Theme ?? null);
    assert.equal(applied, "original", `tema uygulanmadı: html[data-p26-theme=${applied}] (ThemeLoader sunucu ayarını yansıtmadı)`);
  }
  console.log(`PASS gezinme öncesi tema: original (kayıtlı: ${settingsBody.theme ?? "?"} · themeAuto ${settingsBody.themeAuto})`);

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

/* Kök neden kümeleri: yüzlerce ihlal tek tek değil, seçici bazında okunur.
   CI günlüğüne bu düşer; P26_A11Y_DUMP=<yol> ile tam liste de yazılır. */
const GROUPS = (() => {
  const index = argv.indexOf("--groups");
  const raw = index >= 0 ? Number(argv[index + 1]) : NaN;
  return Number.isFinite(raw) ? Math.max(1, raw) : 15;
})();
const bySelector = new Map();
for (const item of problems) {
  let group = bySelector.get(item.selector);
  if (!group) {
    group = { selector: item.selector, count: 0, worst: Infinity, example: item, scopes: new Set(), sizes: new Set(), texts: [], gradient: false };
    bySelector.set(item.selector, group);
  }
  group.count += 1;
  if (item.value < group.worst) { group.worst = item.value; group.example = item; }
  if (item.gradient) group.gradient = true;
  group.sizes.add(`${Math.round(item.size)}px/${item.weight}`);
  group.scopes.add(item.scope);
  if (group.texts.length < 3 && !group.texts.includes(item.text)) group.texts.push(item.text);
}
const groupList = [...bySelector.values()].sort((a, b) => b.count - a.count || a.worst - b.worst);
console.log(`\n── kök neden kümeleri: ${groupList.length} seçici ──`);
for (const group of groupList.slice(0, GROUPS)) {
  const e = group.example;
  console.log(`  ${String(group.count).padStart(4)}x ${fmtRatio(group.worst)} ${group.gradient ? "[gradyan] " : ""}${group.selector}  ${[...group.sizes].join(",")}  «${group.texts.join(" / ")}»  [${e.fg.join(",")} / ${e.bg.join(",")}] · ${group.scopes.size} kapsam`);
}

if (process.env.P26_A11Y_DUMP) {
  writeFileSync(process.env.P26_A11Y_DUMP, JSON.stringify({
    at: new Date().toISOString(), base,
    totals: { measured, below: problems.length, critical: critical.length, min: problems.length ? Math.min(...problems.map((p) => p.value)) : null },
    rows,
    groups: groupList.map((group) => ({ selector: group.selector, count: group.count, worst: group.worst, gradient: group.gradient, scopes: [...group.scopes], sizes: [...group.sizes], example: group.example })),
    problems,
  }, null, 2));
  console.log(`tam döküm yazıldı: ${process.env.P26_A11Y_DUMP}`);
}

for (const item of problems.slice(0, TOP)) {
  console.log(`  ${item.scope} ${fmtRatio(item.value)} (gerekli ${fmtRatio(item.needed)}, ${item.size}px/${item.weight}) ${item.gradient ? "[gradyan] " : ""}${item.selector}  «${item.text}»  [${item.fg} / ${item.bg}]`);
}

const baseline = {
  measured, below: problems.length, critical: critical.length,
  min: problems.length ? Math.min(...problems.map((p) => p.value)) : Math.min(...rows.map((r) => r[4]).filter((v) => typeof v === "number")),
};
if (WRITE) {
  let previous = null;
  try { previous = JSON.parse(readFileSync(BASELINE_FILE, "utf8")); } catch { /* ilk taban */ }
  /* --write yeni gözlemi eski zarfın üstüne bindirir; yerel koşum CI'dan
     belirgin düşük çıkınca ortak üst zarfı yanlışlıkla daraltıp workflow'u
     tekrar kırmamalı. Bilerek sıfırlama gerekiyorsa baseline dosyasını
     inceleyip elle düzenleyin. */
  const stored = {
    ...baseline,
    measured: Math.max(baseline.measured, previous?.measured ?? 0),
    below: Math.max(baseline.below, previous?.below ?? 0),
    critical: Math.max(baseline.critical, previous?.critical ?? 0),
    min: Math.min(baseline.min, previous?.min ?? Infinity),
    latestLocal: { ...baseline, run: "yerel Chrome koşumu" },
    tolerance: Number.isFinite(Number(previous?.tolerance)) ? Number(previous.tolerance) : 0.10,
    source: `gözlenen üst zarf + yerel Chrome koşumu; önceki: ${previous?.source ?? "yok"}`,
    at: new Date().toISOString(),
  };
  writeFileSync(BASELINE_FILE, `${JSON.stringify(stored, null, 2)}\n`);
  console.log(`taban zarfı güncellendi: scripts/a11y-contrast-dom-baseline.json → ${JSON.stringify(stored)}`);
} else {
  let stored = null;
  try { stored = JSON.parse(readFileSync(BASELINE_FILE, "utf8")); } catch { /* ilk koşum */ }
  if (!stored) {
    /*
     * Taban yoksa: ölçüm yazdırılır ve adım geçer. Gerçek DOM kontrastı
     * ilk kez ölçüldüğü için "sıfır ihlal" iddiası henüz kurulamadı; sayılar
     * gerçek bir Chrome koşumundan geldiğinde `--write` ile tabana işlenir ve
     * ratchet oradan itibaren zorunludur.
     */
    annotate("warning", `DOM kontrast tabanı yok — ölçülen: ${JSON.stringify(baseline)} ('node scripts/test-a11y-contrast-browser.mjs --write' ile yazılmalı)`);
  } else {
    /* Koşumlar arası fark büyüktür: aynı değişiklik kümesinde CI 9304 çift /
       961 ihlal / 436 kritik, yerel Chrome 8984 çift / 84 ihlal / 1 kritik
       üretti (veri ve Chrome koşumu farklı). Baseline iki ortamın gözlenen
       üst zarfıdır; %10 tolerans küçük dalgalanmaları karşılar. */
    const TOLERANCE = Number.isFinite(Number(stored.tolerance)) ? Number(stored.tolerance) : 0.10;
    const belowLimit = Math.ceil(stored.below * (1 + TOLERANCE));
    const criticalLimit = Math.ceil(stored.critical * (1 + TOLERANCE));
    console.log(`taban: ihlal ${stored.below} (izin ≤${belowLimit}) · kritik ${stored.critical} (izin ≤${criticalLimit}) · en düşük ${stored.min} · tolerans %${Math.round(TOLERANCE * 100)}`);
    assert.ok(problems.length <= belowLimit, `DOM ihlali artmış: taban ${stored.below} + %${Math.round(TOLERANCE * 100)} = ${belowLimit}, ölçülen ${problems.length}`);
    assert.ok(critical.length <= criticalLimit, `DOM kritik (<3:1) artmış: taban ${stored.critical} + %${Math.round(TOLERANCE * 100)} = ${criticalLimit}, ölçülen ${critical.length}`);
    assert.ok(baseline.min >= stored.min - 0.05, `DOM en düşük oran gerilemiş: ${stored.min} → ${baseline.min}`);
    /* HEDEF (kapı değil): kritik sayısı 0 olana kadar raporda izlenir.
       Şu anki kalanlar ölçümlü ve kümelendirilmiş durumdadır — bkz.
       INCELEME-RAPORU.md P-31 (gradient düğme beyaz yazısı, açık tema 9-10px
       etiketleri). Sıfıra inildiğinde bu satır assert.equal'a çevrilmeli. */
    if (critical.length) console.log(`HEDEF: kritik (<3:1) hâlâ ${critical.length} — ratchet kapısı, sıfır hedef değil.`);
  }
}
assert.ok(measured > 500, `yetersiz ölçüm (${measured} çift) — panel düzgün açılmadı mı?`);
console.log("\nGerçek DOM kontrast süiti tamam.");
