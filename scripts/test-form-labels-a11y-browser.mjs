import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer";
import { ensureUnlocked } from "./lib/panel-session.mjs";

/**
 * Personel26 — form ve odak erişilebilirliğini gerçek tarayıcıda dener (16. tur).
 *
 * Kaynak kodu taraması `<Field label=...>` bağlantısını göremez (etiket, React'in
 * `useId()` + `cloneElement` ile çalışma zamanında ürettiği `id` üzerinden
 * bağlanır). Bu betik bu yüzden son ürüne bakar: Chrome ile panevi açar ve DOM
 * üzerinde ölçer.
 *
 * Doğrulananlar:
 *   1. Her görünür `input / select / textarea` öğesinin erişilebilir adı vardır
 *      (`<label for>`, `aria-label`, `aria-labelledby`; yalnız `placeholder` veya
 *      `title` adlandırması kabul edilmez — adlandırılmış bir `role="group"`
 *      içindeki kısa hücreler hariç).
 *   2. Etiket altyapısı bozuk değil: yinelenen `id` yok, `label[for]` ve
 *      `aria-labelledby` hedefleri mevcut, `role="group"` öğelerinin adı var,
 *      içi boş `<label>` yok.
 *   3. `useId()` etiket bağlantısı sunucu/istemci arasında aynı üretiliyor
 *      (hidrasyon hatası ve `label[for]` uyumsuzluğu çıkmıyor).
 *   4. Klavye ile dolaşırken odaklanan her öğenin görünür odak imzası var
 *      (WCAG 2.4.7): 1 px veya kalın, stili çizgili bir `outline` ya da `box-shadow` halkası.
 *   5. Açılan pencerelerdeki (Personel Ekle, Yeni İzin Talebi) alanlar da adlı.
 *
 * Sunucu DATABASE_URL ile çalışıyor olmalıdır; betik HTTP + Chrome kullanır.
 *
 *   TEST_BASE_URL=http://127.0.0.1:3000 node scripts/test-form-labels-a11y-browser.mjs
 */

const base = (process.env.TEST_BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const stamp = Date.now().toString(36).toUpperCase();
const DEPT_NAME = `TEST ETİKET SERVİSİ ${stamp}`;
const PERSON_A = `TEST ETİKET PERSONEL A ${stamp}`;
const ARTIFACT_DIR = process.env.TEST_ARTIFACT_DIR ?? ".artifacts/browser";

/** Denetlenecek bölümler: yan menüdeki düğme metni → okunur ad. */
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

let passed = 0;
let context = "hazırlık";
const stats = { sections: [], controls: 0, problems: 0, walks: [] };

/**
 * Düşen kontrolün adını ve sayım özetini anotasyon olarak basar: Actions ham
 * günlüğü ve artifact'lar bu sandbox/ağdan okunamıyor, anotasyonlar okunabiliyor
 * (bkz. INCELEME-RAPORU.md bölüm 7).
 */
function annotate(level, text) {
  console.log(`::${level}::${text.replace(/\n/g, " ").slice(0, 900)}`);
}
function summarize() {
  return `${context} · denetlenen alan ${stats.controls} · sorunu olan ${stats.problems} · ${stats.sections.map(([name, total, problems]) => `${name}:${total}/${problems}`).join(" ")}`;
}
let browser = null;
let page = null;
const pageErrors = [];
let departmentId = null;
const createdPersonIds = [];
const createdLeaveIds = [];
const failures = [];

function check(name, condition, detail = "") {
  if (!condition) failures.push(`${name}${detail ? ` (${detail})` : ""}`);
  assert.ok(condition, detail ? `${name} (${detail})` : name);
  passed++;
  console.log(`PASS ${name}`);
}

async function request(path, init = {}) {
  const response = await fetch(base + path, {
    ...init,
    headers: { ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}) },
  });
  const data = await response.json().catch(() => null);
  return { response, data };
}

const isoDate = (offsetDays) => {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return date.toISOString().slice(0, 10);
};

/**
 * Görünür form kontrollerinin erişilebilir adını DOM üzerinden çözer.
 * HTML erişilebilir ad sırası: aria-labelledby → etiketler (label) → aria-label
 * → title → placeholder. İlk üçünün dışındakileri "zayıf" sayıyoruz.
 */
async function auditControls(scope = "body") {
  return page.evaluate((scope) => {
    const root = scope === "body" ? document : document.querySelector(scope);
    if (!root) return { total: 0, problems: [] };
    const flat = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
    const byId = (list) => (list ?? "").split(/\s+/).map((id) => document.getElementById(id)).filter(Boolean);
    const nameOf = (el) => {
      const labelled = byId(el.getAttribute("aria-labelledby"));
      if (labelled.length) return { source: "aria-labelledby", name: flat(labelled.map((n) => n.textContent).join(" ")), strong: true };
      const labels = [...(el.labels ?? [])].filter((l) => flat(l.textContent));
      if (labels.length) return { source: "label", name: flat(labels.map((l) => l.textContent).join(" ")), strong: true };
      const own = flat(el.getAttribute("aria-label"));
      if (own) return { source: "aria-label", name: own, strong: true };
      const title = flat(el.getAttribute("title"));
      if (title) return { source: "title", name: title, strong: false };
      const placeholder = flat(el.getAttribute("placeholder"));
      if (placeholder) return { source: "placeholder", name: placeholder, strong: false };
      return { source: "yok", name: "", strong: false };
    };
    const groupName = (el) => {
      const group = el.closest('[role="group"], [role="radiogroup"], [role="table"], fieldset');
      if (!group) return "";
      el.__groupCount = group.querySelectorAll("input, select, textarea").length;
      const labelled = byId(group.getAttribute("aria-labelledby"));
      if (labelled.length) return flat(labelled.map((n) => n.textContent).join(" "));
      const own = flat(group.getAttribute("aria-label"));
      if (own) return own;
      const legend = group.querySelector("legend");
      if (legend && flat(legend.textContent)) return flat(legend.textContent);
      return "";
    };
    const controls = [...root.querySelectorAll("input, select, textarea")].filter((el) => {
      if (el.type === "hidden") return false;
      if (el.closest("[hidden]")) return false;
      return el.getClientRects().length > 0;
    });
    const problems = [];
    for (const el of controls) {
      const found = nameOf(el);
      const group = groupName(el);
      // Yalnızca adlandırılmış grup içindeki (role="group") ve tek satırlık
      // hücre/alın öğeleri zayıf adla kabul eder; diğer her şey güçlü ad ister.
      // Grup tek alanlık bir kutuyu tek başına adlandırabilir; aynı grupta
      // birden fazla alan varsa her birinin kendi adı olmalıdır.
      const aloneInGroup = Boolean(group) && (el.__groupCount ?? 1) <= 1;
      const accepted = found.strong || aloneInGroup || (Boolean(group) && found.source !== "yok");
      if (!accepted) {
        problems.push({
          control: `${el.tagName.toLowerCase()}${el.type ? `:${el.type}` : ""}`,
          cls: flat(typeof el.className === "string" ? el.className.split(" ")[0] : "").slice(0, 28),
          source: found.source,
          name: found.name.slice(0, 40),
          group,
        });
      }
    }
    return { total: controls.length, problems };
  }, scope);
}

/** Etiket altyapısının bütünlüğü: id tekilliği ve kim-neyi-gösteriyor bağları. */
async function structureProblems() {
  return page.evaluate(() => {
    const flat = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
    const seen = new Set();
    const duplicateIds = [];
    document.querySelectorAll("[id]").forEach((el) => {
      const id = el.id;
      if (seen.has(id)) duplicateIds.push(id);
      else seen.add(id);
    });
    const danglingFor = [...document.querySelectorAll("label[for]")]
      .filter((l) => !document.getElementById(l.getAttribute("for")))
      .map((l) => l.getAttribute("for"));
    const danglingLabelledBy = [...document.querySelectorAll("[aria-labelledby]")]
      .flatMap((el) => el.getAttribute("aria-labelledby").split(/\s+/).filter(Boolean)
        .filter((id) => !document.getElementById(id)).map((id) => `${el.tagName.toLowerCase()}#${id}`));
    const anonymousGroups = [...document.querySelectorAll('[role="group"], [role="radiogroup"]')]
      .filter((el) => el.getClientRects().length > 0)
      .filter((el) => !flat(el.getAttribute("aria-label")) && !flat(el.getAttribute("aria-labelledby")) && !el.querySelector("legend"))
      .map((el) => flat(typeof el.className === "string" ? el.className.split(" ")[0] : el.tagName).slice(0, 28));
    const emptyLabels = [...document.querySelectorAll("label")]
      .filter((l) => !l.htmlFor && !l.querySelector("input, select, textarea"))
      .map((l) => flat(l.textContent).slice(0, 28));
    return { duplicateIds, danglingFor, danglingLabelledBy, anonymousGroups, emptyLabels };
  });
}

/** Sekme ile dolaşıp odaklanan her öğenin görünür imzası olup olmadığını ölçer. */
async function focusWalk(maxStops) {
  await page.evaluate(() => {
    document.activeElement?.blur?.();
    window.scrollTo(0, 0);
  });
  const stops = [];
  for (let i = 0; i < maxStops; i++) {
    await page.keyboard.press("Tab");
    const info = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const style = getComputedStyle(el);
      // Chrome'un kendi odak halkası `outline-style: auto` olarak hesaplanır.
      const outlineVisible = style.outlineStyle === "auto"
        || (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 1);
      // Kaydırılabilir kapaklar Chrome'da odaklanabiliyor ve bileşen değil;
      // bunlar imza zorunluluğu dışında tutulur.
      const scroller = !el.matches("input, select, textarea, button, a, [tabindex]")
        && /(auto|scroll)/.test(style.overflowY);
      return {
        tag: el.tagName.toLowerCase(),
        key: (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 26),
        cls: (typeof el.className === "string" ? el.className.split(" ")[0] : "").slice(0, 24),
        outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`,
        ring: style.boxShadow !== "none",
        visible: Boolean(el.getClientRects().length),
        scroller,
        outlineVisible,
      };
    });
    if (!info) break;
    stops.push(info);
  }
  return stops.filter((s) => s.visible);
}

const invisibleStops = (stops) => stops.filter((s) => !s.scroller && !s.outlineVisible && !s.ring);

/**
 * Metnini içeren düğmeyi gerçek kullanıcı gibi bulup tıklar (odak dahil).
 * `text` bir dizi ise adlar sırayla denenir — düğme metni sürümler arasında
 * değişebiliyor ("Yeni Personel" / "Personel Ekle"), böylece tek koşuda tanılı
 * kalıyor.
 */
async function clickByText(selector, text) {
  const candidates = Array.isArray(text) ? text : [text];
  const clicked = await page.evaluate((selector, candidates) => {
    const all = [...document.querySelectorAll(selector)].filter((el) => candidates.some((t) => el.textContent.includes(t)));
    const node = all.find((el) => el.getClientRects().length > 0) ?? all[0];
    if (!node) return false;
    node.focus?.();
    node.click();
    return true;
  }, selector, candidates);
  assert.ok(clicked, `Düğme bulunamadı: ${candidates.join(" / ")}`);
  await new Promise((resolve) => setTimeout(resolve, 450));
}

function writeStepSummary(ok, detail = {}) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  const rows = [
    `| Geçen kontrol | ${passed} |`,
    `| Sonuç | ${ok ? "başarılı" : "başarısız"} |`,
  ];
  if (detail.error) rows.push(`| Hata | ${String(detail.error.message ?? detail.error).replace(/\|/g, "\\|").slice(0, 300)} |`);
  if (failures.length) rows.push(`| Kapanmamış madde | ${failures[0].replace(/\|/g, "\\|").slice(0, 200)} |`);
  try {
    writeFileSync(summaryPath, [
      `### Form etiketi ve odak testi — ${ok ? "başarılı" : "başarısız"}`, "",
      "| Alan | Değer |", "| --- | --- |", ...rows, `| Adres | ${base} |`, "",
    ].join("\n") + "\n", { flag: "a" });
  } catch { /* özet yazılamasa da test sonucu değişmez */ }
}

async function saveFailureArtifacts(error) {
  const files = [];
  try {
    mkdirSync(ARTIFACT_DIR, { recursive: true });
    const stem = join(ARTIFACT_DIR, `etiket-hata-${new Date().toISOString().replace(/[:.]/g, "-")}`);
    if (page) {
      const shot = `${stem}.png`;
      await page.screenshot({ path: shot, fullPage: true }).catch(() => {});
      files.push(shot);
      const dump = `${stem}.dom.txt`;
      writeFileSync(dump, [
        `HATA: ${error?.message ?? error}`, "",
        "AKTİF ÖĞE:", await page.evaluate(() => document.activeElement?.outerHTML?.slice(0, 400) ?? ""), "",
        "SORUNLU KONTROL LİSTESİ:", JSON.stringify(error?.problems ?? [], null, 2), "",
        "KONSOL:", pageErrors.join("\n"),
      ].join("\n"));
      files.push(dump);
    }
  } catch { /* ayıkta yazılamazsa akışı bozma */ }
  return files;
}

try {
  const health = await request("/api/health");
  check("Sunucu ve veritabanı hazır", health.data?.ok === true);

  departmentId = (await request("/api/departments", { method: "POST", body: JSON.stringify({ name: DEPT_NAME }) }))
    .data?.department?.id;
  check("Test servisi oluşturuldu", Boolean(departmentId));
  const created = await request("/api/personnel", {
    method: "POST",
    body: JSON.stringify({ name: PERSON_A, personnelType: "MEMUR", staffGroup: "SAGLIK", departmentId }),
  });
  const personId = created.data?.personnel?.id;
  createdPersonIds.push(personId);
  check("Test personeli oluşturuldu", Boolean(personId));
  const leave = await request("/api/leaves", {
    method: "POST",
    body: JSON.stringify({ personnelId: personId, leaveType: "YILLIK", startDate: isoDate(20), endDate: isoDate(21) }),
  });
  createdLeaveIds.push(leave.data?.leave?.id);
  check("Test izin talebi oluşturuldu", Boolean(leave.data?.leave?.id));

  browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"] });
  page = await browser.newPage();
  await page.setViewport({ width: 1500, height: 980 });
  page.on("pageerror", (error) => pageErrors.push(String(error).slice(0, 220)));

  await page.goto(base, { waitUntil: "networkidle0", timeout: 45000 });
  /* Yönetici kilidi kuruluysa P26_ADMIN_PASSWORD ile açılır; sessiz geçilmez. */
  const panelGate = await ensureUnlocked(page);
  assert.ok(panelGate.status === "open" || panelGate.status === "unlocked",
    `Panel erişilemiyor (${panelGate.status}) — ${panelGate.detail ?? "P26_ADMIN_PASSWORD verin"}`);


  // ── 1-2) Bölüm bölüm etiket ve yapı denetimi ──
  let totalControls = 0;
  for (const [navText, label] of SECTIONS) {
    await clickByText("aside nav button", navText);
    const audit = await auditControls();
    const structure = await structureProblems();
    totalControls += audit.total;
    stats.controls += audit.total;
    stats.problems += audit.problems.length;
    stats.sections.push([label, audit.total, audit.problems.length]);
    context = `bölüm ${label}`;
    check(`${label}: ${audit.total} görünür alanın erişilebilir adı var`,
      audit.problems.length === 0,
      JSON.stringify(audit.problems.slice(0, 6)));
    check(`${label}: etiket altyapısı sağlam (benzersiz id, geçerli for/labelledby, adlı grup)`,
      structure.duplicateIds.length === 0 && structure.danglingFor.length === 0
      && structure.danglingLabelledBy.length === 0 && structure.anonymousGroups.length === 0
      && structure.emptyLabels.length === 0,
      JSON.stringify(structure).slice(0, 300));
  }
  check("Denetim en az 25 alana baktı", totalControls >= 25, String(totalControls));

  // ── 3) Hidrasyon: useId ile üretilen etiket bağlantıları sunucu/istemci aynı ──
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForSelector("aside nav button");
  const afterReload = await structureProblems();
  check("Yenilemeden sonra da etiket bağları geçerli",
    afterReload.danglingFor.length === 0 && afterReload.duplicateIds.length === 0,
    JSON.stringify(afterReload).slice(0, 240));

  // ── 4) Açık pencerelerdeki alanlar ──
  context = "pencere: yeni personel";
  await clickByText("aside nav button", "Personel Yönetimi");
  await clickByText("button", ["Yeni Personel", "Personel Ekle"]);
  await page.waitForSelector('[role="dialog"]', { timeout: 15000 });
  const addAudit = await auditControls('[role="dialog"]');
  check("Personel Ekle penceresindeki tüm alanlar adlandırılmış",
    addAudit.problems.length === 0 && addAudit.total >= 3,
    `${addAudit.total} alan, sorun ${JSON.stringify(addAudit.problems.slice(0, 6))}`);
  const addStructure = await structureProblems();
  check("Pencerede etiket-id eşleşmesi çalışıyor (label[for] hedefi var)",
    addStructure.danglingFor.length === 0 && addStructure.anonymousGroups.length === 0,
    JSON.stringify(addStructure).slice(0, 240));
  await page.keyboard.press("Escape");
  await new Promise((resolve) => setTimeout(resolve, 350));

  context = "pencere: izin talebi";
  await clickByText("aside nav button", "İzin Yönetimi");
  await clickByText("button", ["Yeni İzin Talebi", "İzin Talebi"]);
  await page.waitForSelector('[role="dialog"] input[type="date"]', { timeout: 15000 });
  const leaveAudit = await auditControls('[role="dialog"]');
  check("İzin talebi penceresindeki tarih alanları adlandırılmış",
    leaveAudit.problems.length === 0 && leaveAudit.total >= 3,
    `${leaveAudit.total} alan, sorun ${JSON.stringify(leaveAudit.problems.slice(0, 6))}`);
  await page.keyboard.press("Escape");
  await new Promise((resolve) => setTimeout(resolve, 350));

  // ── 5) Klavye ile dolaşırken görünür odak imzası ──
  context = "odak gezinmesi: puantaj";
  await clickByText("aside nav button", "Puantaj");
  const puantajStops = await focusWalk(26);
  stats.walks.push(["puantaj", puantajStops.length, invisibleStops(puantajStops).length]);
  check("Puantaj bölümünde gezinen her durak görünür odak imzası taşıyor",
    puantajStops.length >= 4 && invisibleStops(puantajStops).length === 0,
    JSON.stringify(invisibleStops(puantajStops).slice(0, 5)));

  context = "odak gezinmesi: ayarlar";
  await clickByText("aside nav button", "Ayarlar");
  const ayarStops = await focusWalk(30);
  stats.walks.push(["ayarlar", ayarStops.length, invisibleStops(ayarStops).length]);
  check("Ayarlar bölümünde gezinen her durak görünür odak imzası taşıyor",
    ayarStops.length >= 4 && invisibleStops(ayarStops).length === 0,
    JSON.stringify(invisibleStops(ayarStops).slice(0, 5)));

  // Odak gezinmesinin son iki durağı tanık olarak bırakılır (CI günlüğünde görünür).
  annotate("notice", summarize());
  console.log("ODAK GEZİNMESİ:", JSON.stringify(stats.walks));

  // ── 6) Konsol/hidrasyon hatası yok ──
  check("Tarayıcı çalışma hatası yok", pageErrors.length === 0, pageErrors.join(" | "));
} catch (error) {
  annotate("error", `form-labels-a11y-browser düştü — ${context}: ${String(error?.message ?? error).slice(0, 500)}`);
  annotate("notice", summarize());
  await saveFailureArtifacts(error);
  writeStepSummary(false, { error });
  throw error;
} finally {
  for (const id of createdLeaveIds.filter(Boolean)) {
    await request("/api/leaves", { method: "DELETE", body: JSON.stringify({ id }) }).catch(() => {});
  }
  for (const id of createdPersonIds.filter(Boolean)) {
    await request("/api/personnel", { method: "DELETE", body: JSON.stringify({ id, hard: true }) }).catch(() => {});
  }
  if (departmentId) {
    await request("/api/departments", { method: "DELETE", body: JSON.stringify({ id: departmentId }) }).catch(() => {});
  }
  await browser?.close().catch(() => {});
}

console.log(`\n${passed} etiket/odak erişilebilirliği kontrolü geçti.`);
writeStepSummary(true);
