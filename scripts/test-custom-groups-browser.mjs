import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer";
import { ensureUnlocked } from "./lib/panel-session.mjs";

/**
 * Personel26 — özel nöbet grubu sekmelerinin kalem (düzenle) ve çöp kutusu
 * (sil) düğmelerini gerçek tarayıcıda uçtan uca dener:
 *   1. "+ Özel" ile grup eklenir, kısa ad reddedilir, geçerli ad eklenir.
 *   2. Gruba personel atanır; kalem düğmesiyle ad değiştirilir ve personel
 *      yeni ada taşınır.
 *   3. Personelli grupta çöp kutusu önce erişilebilir onay diyaloğu açar;
 *      sunucunun 409 reddi sayfa içi hata olarak gösterilir, sekme yerinde kalır.
 *   4. Düzenleme panelindeki "Personeli taşı" tüm personeli hedef gruba geçirir;
 *      kaynak grup boş kalır ve artık silinebilir.
 *   5. Boşalan grup çöp kutusuyla silinir; silinen grup seçiliyse sekme geçerli
 *      bir gruba (Hemşire/Sağlık) döner; "Geri al" bildirimi grubu ve sekmesini
 *      geri getirir.
 *   6. Personelsiz ikinci grup da aynı yoldan silinir, sekme geri döner ve
 *      bildirim kapatıldığında grup geri gelmez (silmeyi geri almaz).
 *
 * Sunucu DATABASE_URL ile çalışıyor olmalıdır; bu betik yalnızca HTTP kullanır.
 *
 *   TEST_BASE_URL=http://127.0.0.1:3000 node scripts/test-custom-groups-browser.mjs
 */

const base = (process.env.TEST_BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const stamp = Date.now().toString(36).toUpperCase();
const GROUP_LABEL = `TEST KALEM ${stamp}`;
const RENAMED_LABEL = `TEST KALEM YENİ ${stamp}`;
const SPARE_LABEL = `TEST ÇÖP ${stamp}`;
const GROUP = `OZEL:${GROUP_LABEL}`;
const RENAMED = `OZEL:${RENAMED_LABEL}`;
const SPARE = `OZEL:${SPARE_LABEL}`;
const INPUT = 'input[placeholder="örn. Anestezi Teknikerleri"]';

let passed = 0;
const startedAt = Date.now();
const consoleLog = [];
const pageErrors = [];
const dialogs = [];
let page = null;
const ARTIFACT_DIR = process.env.TEST_ARTIFACT_DIR ?? ".artifacts/browser";

function check(name, condition, detail = "") {
  assert.ok(condition, detail ? `${name} (${detail})` : name);
  passed++;
  console.log(`PASS ${name}`);
}

/**
 * CI adım özetine kısa bir sonuç tablosu yazar. Log okuma yetkisi olmayanlar
 * için de tek görünür kanıt budur; GITHUB_STEP_SUMMARY yoksa sessizce atlanır.
 */
function writeStepSummary(ok, detail = {}) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  const rows = [
    `| Geçen kontrol | ${passed} |`,
    `| Süre | ${seconds} sn |`,
    `| Sonuç | ${ok ? "başarılı" : "başarısız"} |`,
  ];
  if (detail.error) rows.push(`| Hata | ${String(detail.error.message ?? detail.error).replace(/\|/g, "\\|").slice(0, 300)} |`);
  if (detail.files?.length) rows.push(`| Artefaktlar | ${detail.files.map((f) => `\`${f}\``).join(", ")} |`);
  const lines = [
    `### Özel grup sekmesi tarayıcı testi — ${ok ? "başarılı" : "başarısız"}`,
    "",
    "| Alan | Değer |",
    "| --- | --- |",
    ...rows,
    `| Adres | ${base} |`,
    "",
  ];
  try { appendFileSync(summaryPath, lines.join("\n") + "\n"); } catch { /* özet yazılamasa da test sonucu değişmez */ }
}

/**
 * Başarısız koşuda tanı için ekran görüntüsü, DOM dökümü ve tarayıcı konsolunu
 * artefakt klasörüne yazar; workflow bu klasörü actions/upload-artifact ile toplar.
 */
async function saveFailureArtifacts(error) {
  const files = [];
  const stampId = new Date().toISOString().replace(/[:.]/g, "-");
  const baseName = join(ARTIFACT_DIR, `ozel-grup-hata-${stampId}`);
  try {
    mkdirSync(ARTIFACT_DIR, { recursive: true });
    if (page) {
      const png = `${baseName}.png`;
      await page.screenshot({ path: png, fullPage: true });
      files.push(png);
      const html = `${baseName}.html`;
      writeFileSync(html, await page.content());
      files.push(html);
    }
    const log = `${baseName}.log`;
    writeFileSync(log, [
      `Hata: ${error instanceof Error ? error.stack ?? error.message : String(error)}`,
      `Zaman: ${new Date().toISOString()}`,
      `Adres: ${page?.url?.() ?? base}`,
      `Son başarılı kontrol: ${passed}`,
      "", "--- Tarayıcı konsolu ---", ...(consoleLog.length ? consoleLog : ["(kayıt yok)"]),
      "", "--- Sayfa hataları ---", ...(pageErrors.length ? pageErrors : ["(yok)"]),
      "", "--- Diyaloglar ---", ...(dialogs.length ? dialogs.map((d) => `${d.type}: ${d.message}`) : ["(yok)"]),
    ].join("\n"));
    files.push(log);
    console.error(`\nHata artefaktları: ${files.join(", ")}`);
  } catch (dumpError) {
    console.error(`Artefakt yazılamadı: ${dumpError}`);
  }
  return files;
}

async function request(path, init = {}) {
  const response = await fetch(base + path, {
    ...init,
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  });
  const data = await response.json().catch(() => null);
  return { response, data };
}

const savedGroups = async () => (await request("/api/custom-groups")).data?.groups ?? [];
const personnelIn = async (group) =>
  ((await request("/api/bootstrap")).data?.personnel ?? []).filter((p) => p.staffGroup === group);

const DEPARTMENT_NAME = `TEST KALEM SERVİSİ ${stamp}`;
const originalGroups = [];
let originalNames = {};
let originalHidden = [];
const createdPersonIds = [];
let departmentId = null;
let browser = null;

try {
  // ── Hazırlık ──
  const health = await request("/api/health");
  check("Sunucu ve veritabanı hazır", health.data?.ok === true);

  const initialState = (await request("/api/custom-groups")).data ?? {};
  originalGroups.push(...(initialState.groups ?? []));
  originalNames = initialState.names ?? {};
  originalHidden = initialState.hidden ?? [];
  check("Test grubu başlangıçta listede yok", !originalGroups.includes(GROUP) && !originalGroups.includes(SPARE));
  // Yerleşik grubun varsayılan adı; önceki bir koşuldan kalan ad varsa o kullanılır.
  const BUILTIN_DEFAULT = originalNames.TEKNISYEN ?? "Teknisyen Personeli";

  browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"] });
  page = await browser.newPage();
  await page.setViewport({ width: 1500, height: 950 });
  page.on("console", (message) => consoleLog.push(`[${message.type()}] ${message.text()}`));
  page.on("pageerror", (error) => pageErrors.push(String(error).slice(0, 200)));
  // Onaylar artık tarayıcının yerleşik kutusuyla değil, uygulama içi
  // erişilebilir diyalogla sorulur; test gerçek düğmeleri tıklar.

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // Grup listesi arayüzde değişirken sunucuya PUT isteği asenkron gider;
  // kayıt/görünürlük kontrolü bu yüzden kısa süre beklenerek doğrulanır.
  async function waitSavedGroup(group, present, timeout = 8000) {
    const started = Date.now();
    for (;;) {
      const list = await savedGroups();
      if (list.includes(group) === present || Date.now() - started > timeout) return list;
      await sleep(150);
    }
  }
  /** Açık uygulama içi diyaloğun erişilebilirlik bilgilerini ve metnini okur. */
  const dialogInfo = () => page.evaluate(() => {
    const root = document.querySelector("[data-dialog]");
    const panel = root?.querySelector('[role="alertdialog"]');
    if (!root || !panel) return null;
    return {
      kind: root.getAttribute("data-dialog"),
      role: panel.getAttribute("role"),
      modal: panel.getAttribute("aria-modal"),
      title: panel.querySelector("h2")?.textContent?.trim() ?? "",
      message: panel.querySelector('[id="p26-dialog-message"]')?.textContent?.trim() ?? "",
      buttons: [...panel.querySelectorAll("[data-dialog-action]")].map((button) => button.textContent.trim()),
      focusInside: panel.contains(document.activeElement),
    };
  });
  async function waitDialog(kind = "confirm", timeout = 8000) {
    await page.waitForSelector(`[data-dialog="${kind}"]`, { timeout });
    const info = await dialogInfo();
    dialogs.push({ type: kind, message: info?.message ?? "" });
    return info;
  }
  async function answerDialog(action) {
    const clicked = await page.evaluate((action) => {
      const panel = document.querySelector('[data-dialog] [role="alertdialog"]');
      const button = panel?.querySelector(`[data-dialog-action="${action}"]`);
      if (!button) return false;
      button.click();
      return true;
    }, action);
    assert.ok(clicked, `Onay penceresinde düğme bulunmalı: ${action}`);
    await page.waitForFunction(() => !document.querySelector("[data-dialog]"), { timeout: 8000 });
  }

  const clickText = (selector, text) =>
    page.evaluate((selector, text) => {
      const el = [...document.querySelectorAll(selector)].find((node) => node.textContent.includes(text));
      if (!el) return false;
      el.click();
      return true;
    }, selector, text);
  const openPuantaj = async () => {
    await page.waitForSelector("aside nav button");
    assert.ok(await clickText("aside nav button", "Puantaj"), "Puantaj menü maddesi bulunmalı");
    await page.waitForSelector('[aria-label="Personel grubu"]');
  };
  // Sekme çubuğu masaüstünde ve mobil menüde iki kez basılır; görünür olanla çalışılır.
  const visibleList = () => `[...document.querySelectorAll('[aria-label="Personel grubu"]')].find((list) => list.getBoundingClientRect().width > 0) ?? document.querySelector('[aria-label="Personel grubu"]')`;
  const tabs = () =>
    page.evaluate(`(() => {
      const list = ${visibleList()};
      return [...(list?.querySelectorAll('[role="tab"]') ?? [])].map((button) => ({
        text: button.textContent.replace(/\\s+/g, " ").trim(),
        selected: button.getAttribute("aria-selected") === "true",
      }));
    })()`);
  const actions = () =>
    page.evaluate(`(() => {
      const list = ${visibleList()};
      return {
        edit: list?.querySelectorAll('button[aria-label="Grubu düzenle"]').length ?? 0,
        del: list?.querySelectorAll('button[aria-label="Grubu sil"]').length ?? 0,
      };
    })()`);
  const clickInList = async (selector, label) => {
    const clicked = await page.evaluate(`(() => {
      const list = ${visibleList()};
      const node = ${label === undefined
        ? `list?.querySelector(${JSON.stringify(selector)})`
        : `[...(list?.querySelectorAll(${JSON.stringify(selector)}) ?? [])].find((el) => el.textContent.includes(${JSON.stringify(label)}))`};
      if (!node) return false;
      // Gerçek tıklamada odak düğmede olur; onay penceresi kapanınca odak geri döner.
      node.focus?.();
      node.click();
      return true;
    })()`);
    assert.ok(clicked, `Sekme çubuğunda öğe bulunmalı: ${label ?? selector}`);
  };
  const clickTab = async (label) => {
    await clickInList('[role="tab"]', label);
    await page.waitForFunction(
      `(() => { const list = ${visibleList()}; return [...(list?.querySelectorAll('[role="tab"]') ?? [])]
        .some((button) => button.textContent.includes(${JSON.stringify(label)}) && button.getAttribute("aria-selected") === "true"); })()`,
      { timeout: 8000 },
    );
  };
  // Sekme sayaçları seçili servise göre sayılır; masaüstü ve mobil için iki
  // seçici var, görünür olanın listesinden test servisi seçilir.
  const selectDepartment = async (name) => {
    const opened = await page.evaluate(`(() => {
      const button = [...document.querySelectorAll('button[aria-haspopup="listbox"]')]
        .find((node) => node.getBoundingClientRect().width > 0);
      if (!button) return false;
      button.click();
      return true;
    })()`);
    assert.ok(opened, "Servis seçici düğmesi bulunmalı");
    const picked = await page.evaluate(`(() => {
      const lists = [...document.querySelectorAll('[role="listbox"]')]
        .filter((list) => list.getBoundingClientRect().width > 0);
      const option = lists.flatMap((list) => [...list.querySelectorAll('[role="option"]')])
        .find((node) => node.textContent.includes(${JSON.stringify(name)}));
      if (!option) return false;
      option.click();
      return true;
    })()`);
    assert.ok(picked, `Servis listesinde test servisi bulunmalı: ${name}`);
    await page.waitForFunction(
      `(() => {
        const button = [...document.querySelectorAll('button[aria-haspopup="listbox"]')]
          .find((node) => node.getBoundingClientRect().width > 0);
        return Boolean(button?.textContent.includes(${JSON.stringify(name)}));
      })()`,
      { timeout: 8000 },
    );
  };
  const waitTab = async (label, present) =>
    page.waitForFunction(
      `(() => { const list = ${visibleList()}; const tabs = [...(list?.querySelectorAll('[role="tab"]') ?? [])];
        const found = tabs.some((button) => button.textContent.includes(${JSON.stringify(label)}));
        return ${present ? `found && tabs.find((button) => button.textContent.includes(${JSON.stringify(label)})).getAttribute("aria-selected") === "true"` : `!found`}; })()`,
      { timeout: 8000 },
    );
  const modalTitle = () =>
    page.evaluate(() => document.querySelector('input[placeholder="örn. Anestezi Teknikerleri"]')?.closest(".fixed")?.querySelector("h2")?.textContent?.trim() ?? "");
  const fillModal = async (value) => {
    await page.waitForSelector(INPUT);
    await page.locator(INPUT).fill(value);
  };
  const submitModal = async (label) => {
    const clicked = await page.evaluate((label) => {
      const input = document.querySelector('input[placeholder="örn. Anestezi Teknikerleri"]');
      const root = input?.closest(".fixed");
      if (!root) return false;
      const button = [...root.querySelectorAll("button")].find((node) => node.textContent.includes(label));
      if (!button) return false;
      button.click();
      return true;
    }, label);
    assert.ok(clicked, `Modal düğmesi bulunmalı: ${label}`);
  };
  const waitModalClosed = () => page.waitForFunction(() => !document.querySelector('input[placeholder="örn. Anestezi Teknikerleri"]'), { timeout: 8000 });

  // ── 1) "+ Özel" ile grup ekleme ve ad doğrulaması ──
  await page.goto(base, { waitUntil: "networkidle0", timeout: 45000 });
  /* Yönetici kilidi kuruluysa P26_ADMIN_PASSWORD ile açılır; sessiz geçilmez. */
  const panelGate = await ensureUnlocked(page);
  assert.ok(panelGate.status === "open" || panelGate.status === "unlocked",
    `Panel erişilemiyor (${panelGate.status}) — ${panelGate.detail ?? "P26_ADMIN_PASSWORD verin"}`);

  await openPuantaj();
  check("Grup sekmeleri görünüyor", (await tabs()).length >= 3 && (await actions()).edit === 1 && (await actions()).del === 0);
  check("Sekme çubuğunda ekleme düğmesi var", await page.evaluate(`(() => { const list = ${visibleList()}; return [...(list?.querySelectorAll('button') ?? [])].some((b) => b.textContent.includes("Özel")); })()`));
  await clickInList("button", "Özel");
  await page.waitForSelector(INPUT);
  check("Ekleme paneli açıldı", (await modalTitle()).includes("Özel Nöbet Grubu Ekle"), await modalTitle());
  await fillModal("A");
  await submitModal("Ekle");
  await page.waitForSelector('.fixed [role="alert"]');
  check("Tek karakterli ad reddedildi", (await page.$eval('.fixed [role="alert"]', (el) => el.textContent)).includes("en az 2 karakter"));
  check("Geçersiz ad grubu oluşturmadı", !(await savedGroups()).includes("OZEL:A"));
  await fillModal(GROUP_LABEL);
  await submitModal("Ekle");
  await waitModalClosed();
  await waitTab(GROUP_LABEL, true);
  check("Yeni grup sekmesi seçili açıldı", (await tabs()).some((tab) => tab.text.includes(GROUP_LABEL) && tab.selected));
  check("Seçili özel grupta kalem ve çöp kutusu var", (await actions()).edit === 1 && (await actions()).del === 1);
  check("Yeni grup sunucuya kaydedildi", (await waitSavedGroup(GROUP, true)).includes(GROUP));

  // ── 2) Kalem düğmesi: yeniden adlandırma ──
  const createdDepartment = await request("/api/departments", {
    method: "POST",
    body: JSON.stringify({ name: DEPARTMENT_NAME }),
  });
  departmentId = createdDepartment.data?.department?.id;
  check("Test servisi oluşturuldu", Boolean(departmentId));
  for (const name of [`TEST KALEM PERSONEL A ${stamp}`, `TEST KALEM PERSONEL B ${stamp}`]) {
    const created = await request("/api/personnel", {
      method: "POST",
      body: JSON.stringify({ name, personnelType: "MEMUR", staffGroup: GROUP, departmentId }),
    });
    createdPersonIds.push(created.data?.personnel?.id);
  }
  check("Gruba iki personel atandı", (await personnelIn(GROUP)).length === 2);

  await page.reload({ waitUntil: "networkidle0", timeout: 45000 });
  await openPuantaj();
  await selectDepartment(DEPARTMENT_NAME);
  await clickTab(GROUP_LABEL);
  check("Gruba atanan personel sayacı görünüyor", (await tabs()).find((tab) => tab.text.includes(GROUP_LABEL))?.text.includes("(2)"));
  await clickInList('button[aria-label="Grubu düzenle"]');
  await page.waitForSelector(INPUT);
  check("Kalem düğmesi düzenleme panelini açtı", (await modalTitle()).includes("Düzenle"), await modalTitle());
  check("Panel mevcut adla dolu açıldı", (await page.$eval(INPUT, (el) => el.value)) === GROUP_LABEL);
  await fillModal(RENAMED_LABEL);
  await submitModal("Kaydet");
  await waitModalClosed();
  await waitTab(RENAMED_LABEL, true);
  const renamedTabs = await tabs();
  check("Sekme yeni adı gösteriyor", renamedTabs.some((tab) => tab.text.includes(RENAMED_LABEL) && tab.selected));
  check("Eski ad sekmede kalmadı", !renamedTabs.some((tab) => tab.text.includes(GROUP_LABEL)));
  const renamedGroups = await savedGroups();
  check("Sunucu listesi yeni adı taşıyor", renamedGroups.includes(RENAMED) && !renamedGroups.includes(GROUP));
  check("Personel yeni gruba taşındı", (await personnelIn(RENAMED)).length === 2 && (await personnelIn(GROUP)).length === 0);
  check("Yeniden adlandırmada kalem ve çöp kutusu korundu", (await actions()).edit === 1 && (await actions()).del === 1);

  // ── 3) Personelli grup çöp kutusuyla silinemez ──
  await clickInList('button[aria-label="Grubu sil"]');
  const refusal = await waitDialog("confirm");
  check("Silme onayı grup adını soruyor", refusal.message.includes(RENAMED_LABEL), refusal.message);
  check("Onay penceresi erişilebilir diyalog", refusal.role === "alertdialog" && refusal.modal === "true", JSON.stringify(refusal));
  check("Onay penceresi odağı içine alıyor", refusal.focusInside, JSON.stringify(refusal));
  check("Onay penceresinde Sil ve Vazgeç düğmeleri var",
    refusal.buttons.includes("Sil") && refusal.buttons.includes("Vazgeç"), JSON.stringify(refusal.buttons));
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("[data-dialog]"), { timeout: 8000 });
  check("Esc onay penceresini kapatıyor", true);
  check("Esc sonrası odak silme düğmesine döndü", await page.evaluate(
    `document.activeElement?.getAttribute("aria-label") === "Grubu sil"`,
  ));
  check("Vazgeçilen silmede sekme yerinde", (await tabs()).some((tab) => tab.text.includes(RENAMED_LABEL)));
  await clickInList('button[aria-label="Grubu sil"]');
  const retry = await waitDialog("confirm");
  check("Silme onayı yeniden açıldı", retry.message.includes(RENAMED_LABEL), retry.message);
  await answerDialog("confirm");
  await page.waitForSelector("[data-group-error]");
  const inlineError = await page.$eval("[data-group-error]", (el) => el.textContent);
  check("Personelli grup reddi satır içi hatayla gösterildi", inlineError.includes("2 personel"), inlineError);
  await sleep(400);
  check("Reddedilen silmede sekme yerinde", (await tabs()).some((tab) => tab.text.includes(RENAMED_LABEL)));
  check("Reddedilen silmede sunucu listesi değişmedi", (await savedGroups()).includes(RENAMED));

  // ── 4) Toplu taşıma: personel hedef gruba geçer, kaynak grup boş kalır ──
  const TARGET_LABEL = `TEST HEDEF ${stamp}`;
  const TARGET = `OZEL:${TARGET_LABEL}`;
  await clickInList("button", "Özel");
  await page.waitForSelector(INPUT);
  await fillModal(TARGET_LABEL);
  await submitModal("Ekle");
  await waitModalClosed();
  await waitTab(TARGET_LABEL, true);
  await clickTab(RENAMED_LABEL);
  await clickInList('button[aria-label="Grubu düzenle"]');
  await page.waitForSelector('select[aria-label="Hedef grup"]');
  const chosen = await page.evaluate(`(() => {
    const select = document.querySelector('.fixed select[aria-label="Hedef grup"]');
    if (!select) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
    setter.call(select, ${JSON.stringify(TARGET)});
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
  check("Toplu taşıma panelinde hedef seçildi", chosen);
  const transferClicked = await page.evaluate(() => {
    const button = [...document.querySelectorAll(".fixed button")].find((node) => node.textContent.includes("Personeli taşı"));
    if (!button) return false;
    button.click();
    return true;
  });
  check("Personeli taşı düğmesi bulundu", transferClicked);
  const transferConfirm = await waitDialog("confirm");
  check("Taşıma onayı iki grubu adıyla soruyor",
    transferConfirm.message.includes(RENAMED_LABEL) && transferConfirm.message.includes(TARGET_LABEL), transferConfirm.message);
  await answerDialog("confirm");
  await waitModalClosed();
  await waitTab(TARGET_LABEL, true);
  check("Taşıma sonrası hedef sekme seçildi", (await tabs()).some((tab) => tab.text.includes(TARGET_LABEL) && tab.selected));
  check("Personel hedefe taşındı", (await personnelIn(TARGET)).length === 2 && (await personnelIn(RENAMED)).length === 0);
  check("Hedef sekme sayacı 2 gösteriyor", (await tabs()).find((tab) => tab.text.includes(TARGET_LABEL))?.text.includes("(2)"));
  check("Kaynak grup sekmede boş kaldı", (await tabs()).some((tab) => tab.text.includes(RENAMED_LABEL) && tab.text.includes("(0)")));

  // ── 5) Boşalan grup çöp kutusuyla silinir, sekme geçerli gruba döner ──
  await page.reload({ waitUntil: "networkidle0", timeout: 45000 });
  await openPuantaj();
  await clickTab(RENAMED_LABEL);
  await clickInList('button[aria-label="Grubu sil"]');
  const deletion = await waitDialog("confirm");
  check("Çöp kutusu silme onayı istiyor", deletion.message.includes(RENAMED_LABEL), deletion.message);
  await answerDialog("confirm");
  await waitTab(RENAMED_LABEL, false);
  check("Silinen grubun sekmesi kalktı", !(await tabs()).some((tab) => tab.text.includes(RENAMED_LABEL)));
  check("Sunucu listesinden de silindi", !(await savedGroups()).includes(RENAMED));
  const fallback = await tabs();
  const active = fallback.find((tab) => tab.selected);
  check("Silinen grup seçiliyken sekme geçerli gruba döndü", Boolean(active) && active.text.includes("Hemşire / Sağlık"), JSON.stringify(active));
  check("Geri dönüşte sağlık grubunda kalem var, çöp kutusu yok", (await actions()).edit === 1 && (await actions()).del === 0);

  // ── 5b) Silme sonrası "Geri al" bildirimi grubu ve sekmesini geri getirir ──
  // Silme metni, görsel çubuktan bağımsız olarak tek global duyuru bölgesine düşer.
  await page.waitForFunction(
    `document.querySelector('[data-global-announcer]')?.textContent.includes("grubu silindi")`,
    { timeout: 8000 },
  );
  const deleteAnnounce = await page.evaluate(() => {
    const region = document.querySelector('[data-global-announcer]');
    return {
      count: document.querySelectorAll('[data-global-announcer]').length,
      role: region?.getAttribute('role'),
      live: region?.getAttribute('aria-live'),
      text: region?.textContent ?? '',
    };
  });
  check("Silme mesajı tek global duyuru bölgesine düştü",
    deleteAnnounce.count === 1 && deleteAnnounce.role === "status" && deleteAnnounce.live === "polite", JSON.stringify(deleteAnnounce));
  check("Duyuru silinen grubun adını taşıyor", deleteAnnounce.text.includes(RENAMED_LABEL), deleteAnnounce.text);
  await page.waitForFunction(
    `document.querySelector('[data-undo-bar]')?.textContent.includes("Geri al")`,
    { timeout: 8000 },
  );
  const undoText = await page.evaluate(() => [...document.querySelectorAll('[data-undo-bar]')].map((bar) => bar.textContent).join(" | "));
  check("Silme sonrası geri al bildirimi göründü", undoText.includes(RENAMED_LABEL) && undoText.includes("Geri al"), undoText);
  const undoClicked = await page.evaluate(() => {
    const bar = [...document.querySelectorAll('[data-undo-bar]')].find((node) => node.textContent.includes("Geri al"));
    const button = bar && [...bar.querySelectorAll("button")].find((node) => node.textContent.includes("Geri al"));
    if (!button) return false;
    button.click();
    return true;
  });
  check("Geri al düğmesine basıldı", undoClicked);
  await waitTab(RENAMED_LABEL, true);
  check("Geri alınan grup sekmesi yeniden seçildi", (await tabs()).some((tab) => tab.text.includes(RENAMED_LABEL) && tab.selected));
  check("Geri alınan grup sunucu listesine döndü", (await savedGroups()).includes(RENAMED));
  await page.waitForFunction(
    `document.querySelector('[data-global-announcer]')?.textContent.includes("geri getirildi")`,
    { timeout: 8000 },
  );
  const restoreAnnounce = await page.$eval('[data-global-announcer]', (el) => el.textContent);
  check("Geri alma mesajı global duyuru bölgesine düştü", restoreAnnounce.includes(RENAMED_LABEL), restoreAnnounce);
  check("Geri alma bildirimi kapandı", await page.evaluate(
    `!document.querySelector('[data-undo-bar]')`,
  ));

  // ── 6) Personelsiz grup: ekle, seç, çöp kutusuyla sil ──
  await clickInList("button", "Özel");
  await page.waitForSelector(INPUT);
  await fillModal(SPARE_LABEL);
  await submitModal("Ekle");
  await waitModalClosed();
  await waitTab(SPARE_LABEL, true);
  check("İkinci özel grup eklendi", (await waitSavedGroup(SPARE, true)).includes(SPARE) && (await actions()).del === 1);
  await clickInList('button[aria-label="Grubu sil"]');
  const spareConfirm = await waitDialog("confirm");
  check("İkinci silme onayı grup adıyla soruldu", spareConfirm.message.includes(SPARE_LABEL), spareConfirm.message);
  await answerDialog("confirm");
  await waitTab(SPARE_LABEL, false);
  check("İkinci grup silindi", !(await waitSavedGroup(SPARE, false)).includes(SPARE));
  const spareFallback = (await tabs()).find((tab) => tab.selected);
  check("İkinci silmede de sekme geçerli gruba döndü", Boolean(spareFallback) && spareFallback.text.includes("Hemşire / Sağlık"), JSON.stringify(spareFallback));
  await page.waitForFunction(
    `document.querySelector('[data-undo-bar]')?.textContent.includes("Geri al")`,
    { timeout: 8000 },
  );
  const closeUndo = await page.evaluate(() => {
    const bar = [...document.querySelectorAll('[data-undo-bar]')].find((node) => node.textContent.includes("Geri al"));
    const button = bar?.querySelector('button[aria-label="Bildirimi kapat"]');
    if (!button) return false;
    button.click();
    return true;
  });
  check("Geri al bildirimi kapatılabildi", closeUndo);
  check("Kapatınca bildirim kalktı", await page.evaluate(
    `!document.querySelector('[data-undo-bar]')`,
  ));
  check("Kapatılan bildirim grubu geri getirmedi", !(await savedGroups()).includes(SPARE));

  // ── 6b) Sayfa yenilendikten sonra "+ Özel" paneli silinen grubu 5 dakika listeler ──
  await page.reload({ waitUntil: "networkidle0", timeout: 45000 });
  await openPuantaj();
  await clickInList("button", "Özel");
  await page.waitForSelector(INPUT);
  await page.waitForFunction(
    () => [...document.querySelectorAll(".fixed button")].some((b) => b.textContent.includes("geri yükle")),
    { timeout: 8000 },
  );
  const deletedRowText = await page.evaluate(() => [...document.querySelectorAll(".fixed button")]
    .map((b) => b.textContent.trim()).filter((t) => t.includes("geri yükle")).join(" | "));
  check("Sayfa yenilendikten sonra silinen grup panelde listelendi", deletedRowText.includes(SPARE_LABEL), deletedRowText);
  check("Panel geri yükleme süresini ve sütunu gösteriyor", deletedRowText.includes("dk") && deletedRowText.includes("sütun"), deletedRowText);
  const restoredFromPanel = await page.evaluate(() => {
    const button = [...document.querySelectorAll(".fixed button")].find((b) => b.textContent.includes("geri yükle"));
    if (!button) return false;
    button.click();
    return true;
  });
  check("Paneldeki geri yükle düğmesine basıldı", restoredFromPanel);
  await waitModalClosed();
  await waitTab(SPARE_LABEL, true);
  check("Panelden geri yüklenen grup sekmesi seçildi", (await tabs()).some((tab) => tab.text.includes(SPARE_LABEL) && tab.selected));
  check("Panelden geri yüklenen grup sunucu listesine döndü", (await waitSavedGroup(SPARE, true)).includes(SPARE));
  check("Geri yüklenen grup panel listesinden kalktı", !((await request("/api/custom-groups")).data?.deleted ?? [])
    .some((row) => row.group === SPARE));

  // ── 7) Yerleşik grup: ad değiştirme, gizleme ve geri açma ──
  const BUILTIN_RENAMED = `TEST TEKNİSYEN ${stamp}`;
  if (!(await tabs()).some((tab) => tab.text.includes("Teknisyen"))) {
    await request("/api/custom-groups", { method: "PATCH", body: JSON.stringify({ action: "show", group: "TEKNISYEN" }) });
    await page.reload({ waitUntil: "networkidle0", timeout: 45000 });
    await openPuantaj();
  }
  await clickTab("Teknisyen");
  check("Yerleşik grupta kalem görünüyor", (await actions()).edit === 1);
  await clickInList('button[aria-label="Grubu düzenle"]');
  await page.waitForSelector(INPUT);
  check("Yerleşik grup düzenleme paneli açıldı", (await modalTitle()).includes("Nöbet Grubunu Düzenle"), await modalTitle());
  check("Panel grup adıyla dolu açıldı", (await page.$eval(INPUT, (el) => el.value)) === BUILTIN_DEFAULT);
  await fillModal(BUILTIN_RENAMED);
  await submitModal("Kaydet");
  await waitModalClosed();
  await waitTab(BUILTIN_RENAMED, true);
  check("Yerleşik grubun adı değişti", (await tabs()).some((tab) => tab.text.includes(BUILTIN_RENAMED) && tab.selected));
  check("Yeni ad sunucuda saklandı", ((await request("/api/custom-groups")).data?.names ?? {}).TEKNISYEN === BUILTIN_RENAMED);

  await clickInList('button[aria-label="Grubu sil"]');
  const hideConfirm = await waitDialog("confirm");
  check("Gizleme onayı grup adıyla soruldu", hideConfirm.message.includes(BUILTIN_RENAMED), hideConfirm.message);
  await answerDialog("confirm");
  await waitTab(BUILTIN_RENAMED, false);
  check("Gizlenen grubun sekmesi kalktı", !(await tabs()).some((tab) => tab.text.includes(BUILTIN_RENAMED)));
  check("Gizleme sunucuda saklandı", ((await request("/api/custom-groups")).data?.hidden ?? []).includes("TEKNISYEN"));
  check("Gizlenen grubun ardından sağlık grubu seçildi", Boolean((await tabs()).find((tab) => tab.selected)?.text.includes("Hemşire / Sağlık")));

  await clickInList("button", "Özel");
  await page.waitForSelector(INPUT);
  await page.waitForFunction(() => [...document.querySelectorAll(".fixed button")].some((b) => b.textContent.includes("geri aç")), { timeout: 8000 });
  const restored = await page.evaluate(() => {
    const button = [...document.querySelectorAll(".fixed button")].find((b) => b.textContent.includes("geri aç"));
    if (!button) return false;
    button.click();
    return true;
  });
  check("Gizlenen grup ekleme panelinde listelendi", restored);
  await waitModalClosed();
  await waitTab(BUILTIN_RENAMED, true);
  check("Geri açılan grup sekmesi seçildi", (await tabs()).some((tab) => tab.text.includes(BUILTIN_RENAMED) && tab.selected));
  check("Geri açılınca gizli listesi boşaldı", !((await request("/api/custom-groups")).data?.hidden ?? []).includes("TEKNISYEN"));

  check("Tarayıcı çalışma hatası yok", pageErrors.length === 0, pageErrors.join(" | "));
} catch (error) {
  // Başarısızlıkta tanı artefaktı ve adım özeti yazılır; adım yine kırmızı kalır.
  const files = await saveFailureArtifacts(error);
  writeStepSummary(false, { error, files });
  throw error;
} finally {
  // ── Temizlik: personel, servis ve grup listesi eski hâline döner ──
  for (const id of createdPersonIds) {
    await request("/api/personnel", { method: "DELETE", body: JSON.stringify({ id, hard: true }) }).catch(() => {});
  }
  if (departmentId) {
    await request("/api/departments", { method: "DELETE", body: JSON.stringify({ id: departmentId }) }).catch(() => {});
  }
  await request("/api/custom-groups", { method: "PUT", body: JSON.stringify({ groups: originalGroups }) }).catch(() => {});
  // Yerleşik grup adı ve görünürlüğü de başlangıç hâline döner.
  await request("/api/custom-groups", {
    method: "PATCH",
    body: JSON.stringify({ action: "rename", from: "TEKNISYEN", to: originalNames.TEKNISYEN ?? "Teknisyen Personeli" }),
  }).catch(() => {});
  if (!originalHidden.includes("TEKNISYEN")) {
    await request("/api/custom-groups", { method: "PATCH", body: JSON.stringify({ action: "show", group: "TEKNISYEN" }) }).catch(() => {});
  }
  await browser?.close().catch(() => {});
}

console.log(`\n${passed} özel grup sekmesi tarayıcı kontrolü geçti.`);
writeStepSummary(true);
