import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer";
import { ensureUnlocked } from "./lib/panel-session.mjs";

/**
 * Personel26 — erişilebilir pencere davranışını gerçek tarayıcıda dener:
 *   1. ui-kit Modal (Yeni İzin Talebi): role="dialog", aria-modal, başlık
 *      bağlantısı, açılışta odak taşıma, Tab tuzağı, Esc ve odak iadesi.
 *   2. İzin reddi: window.prompt yerine açılan girdi penceresi (role="dialog"),
 *      alan odağı, Tab tuzağı, Enter ile gönderme ve kaydedilen gerekçe.
 *   3. Aynı pencerede Esc: istek gönderilmez, izin "Bekliyor" kalır ve odak
 *      "Reddet" düğmesine geri döner.
 *   4. Ayarlar ekranının kendi panelleri (arama ve yardım): role="dialog",
 *      aria-modal, açılışta odak, Tab tuzağı, Esc ve odak iadesi.
 *   5. Yedekleme ekranının şema onay paneli: aynı davranışlar.
 *   6. Yardım sayfasında pano yazamadığında açılan girdi penceresi (kopyalama
 *      uyarısı): role="dialog", önceden dolu metnin tamamını gösteren çok
 *      satırlı alan, odak ve odak çizgisi, Tab tuzağı, Ctrl+Enter ile gönderme,
 *      Esc ve odak iadesi.
 *
 * Sunucu DATABASE_URL ile çalışıyor olmalıdır; bu betik HTTP kullanır.
 *
 *   TEST_BASE_URL=http://127.0.0.1:3000 node scripts/test-dialogs-a11y-browser.mjs
 */

const base = (process.env.TEST_BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const stamp = Date.now().toString(36).toUpperCase();
const DEPT_NAME = `TEST DİYALOG SERVİSİ ${stamp}`;
const PERSON_A = `TEST DİYALOG PERSONEL A ${stamp}`;
const PERSON_B = `TEST DİYALOG PERSONEL B ${stamp}`;
const NOTE = `test ret gerekçesi ${stamp}`;
const ARTIFACT_DIR = process.env.TEST_ARTIFACT_DIR ?? ".artifacts/browser";

let passed = 0;
let browser = null;
let page = null;
const consoleLog = [];
const pageErrors = [];
let departmentId = null;
const createdPersonIds = [];
const createdLeaveIds = [];

function check(name, condition, detail = "") {
  assert.ok(condition, detail ? `${name} (${detail})` : name);
  passed++;
  console.log(`PASS ${name}`);
}

/**
 * Panel penceresindeki X kapatma düğmesinin dokunma alanını ölçer.
 * Alan en az 24×24 piksel olmalı ve düğmenin erişilebilir adı bulunmalı.
 */
async function closeTarget(scope) {
  return page.evaluate((scope) => {
    const button = document.querySelector(`${scope} [data-modal-close]`);
    if (!button) return null;
    const rect = button.getBoundingClientRect();
    return {
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      label: button.getAttribute("aria-label") ?? "",
    };
  }, scope);
}

function checkCloseTarget(name, size) {
  check(name, Boolean(size) && size.width >= 24 && size.height >= 24 && Boolean(size.label), JSON.stringify(size));
}

// ── Arka sayfa kaydırma kilidi (pencere açıkken arkadaki sayfa kaydırılmamalı) ──
const SPACER_TOP = "p26-scroll-test-top";
const SPACER_BOTTOM = "p26-scroll-test-bottom";

/**
 * Sayfayı 300 px kaydırır. Üste 300 px boşluk konur: tetikleyici düğme kaydırma
 * sonrası da görünür kalır (gerçek kullanımdaki gibi), alta uzun boşluk konur:
 * kaydırma kilidi açılınca tekerlekle ilerlemek mümkün olur.
 */
async function prepareScroll() {
  await page.evaluate((topId, bottomId) => {
    if (!document.getElementById(topId)) {
      const top = document.createElement("div");
      top.id = topId;
      top.style.height = "300px";
      document.body.prepend(top);
    }
    if (!document.getElementById(bottomId)) {
      const bottom = document.createElement("div");
      bottom.id = bottomId;
      bottom.style.height = "2000px";
      document.body.appendChild(bottom);
    }
    window.scrollTo(0, 300);
  }, SPACER_TOP, SPACER_BOTTOM);
  return page.evaluate(() => ({
    y: window.scrollY,
    mainTop: Math.round(document.querySelector("main")?.getBoundingClientRect().top ?? 0),
  }));
}

/** Pencere açıkken tekerlek ve PageDown sayfayı kaydırıyor mu? */
async function scrollAttempt() {
  await page.mouse.move(720, 520);
  await page.mouse.wheel({ deltaY: 800 });
  await page.keyboard.press("PageDown");
  await new Promise((resolve) => setTimeout(resolve, 300));
  return page.evaluate(() => ({
    y: window.scrollY,
    locked: document.body.dataset.scrollLocked ?? "",
    mainTop: Math.round(document.querySelector("main")?.getBoundingClientRect().top ?? 0),
  }));
}

/** Pencere kapandıktan sonra kaydırma eski konumdan geri geliyor mu? */
async function scrollReleased(start) {
  const afterClose = await page.evaluate(() => ({
    y: window.scrollY,
    locked: document.body.dataset.scrollLocked ?? "",
  }));
  await page.mouse.move(720, 520);
  await page.mouse.wheel({ deltaY: 400 });
  await new Promise((resolve) => setTimeout(resolve, 300));
  const afterScroll = await page.evaluate(() => window.scrollY);
  await page.evaluate((topId, bottomId) => {
    document.getElementById(topId)?.remove();
    document.getElementById(bottomId)?.remove();
  }, SPACER_TOP, SPACER_BOTTOM);
  return { ...afterClose, afterScroll, start };
}

function writeStepSummary(ok, detail = {}) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  const rows = [`| Geçen kontrol | ${passed} |`, `| Sonuç | ${ok ? "başarılı" : "başarısız"} |`];
  if (detail.error) rows.push(`| Hata | ${String(detail.error.message ?? detail.error).replace(/\|/g, "\\|").slice(0, 300)} |`);
  try {
    writeFileSync(summaryPath, [
      `### Erişilebilir pencere testi — ${ok ? "başarılı" : "başarısız"}`, "",
      "| Alan | Değer |", "| --- | --- |", ...rows, `| Adres | ${base} |`, "",
    ].join("\n") + "\n", { flag: "a" });
  } catch { /* özet yazılamasa da test sonucu değişmez */ }
}

/** Başarısız koşuda ekran görüntüsü, DOM dökümü ve konsol kaydı bırakır. */
async function saveFailureArtifacts(error) {
  const files = [];
  try {
    mkdirSync(ARTIFACT_DIR, { recursive: true });
    const baseName = join(ARTIFACT_DIR, `diyalog-hata-${new Date().toISOString().replace(/[:.]/g, "-")}`);
    if (page) {
      await page.screenshot({ path: `${baseName}.png`, fullPage: true });
      files.push(`${baseName}.png`);
      writeFileSync(`${baseName}.html`, await page.content());
      files.push(`${baseName}.html`);
    }
    writeFileSync(`${baseName}.log`, [
      `Hata: ${error instanceof Error ? error.stack ?? error.message : String(error)}`,
      `Adres: ${page?.url?.() ?? base}`,
      "", "--- Tarayıcı konsolu ---", ...(consoleLog.length ? consoleLog : ["(kayıt yok)"]),
      "", "--- Sayfa hataları ---", ...(pageErrors.length ? pageErrors : ["(yok)"]),
    ].join("\n"));
    files.push(`${baseName}.log`);
    console.error(`\nHata artefaktları: ${files.join(", ")}`);
  } catch (dumpError) {
    console.error(`Artefakt yazılamadı: ${dumpError}`);
  }
  return files;
}

async function request(path, init = {}) {
  const response = await fetch(base + path, {
    ...init,
    headers: { ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}) },
  });
  const data = await response.json().catch(() => null);
  return { response, data };
}

const leavesOf = async (personId) =>
  ((await request(`/api/leaves?personnel=${personId}`)).data?.leaves ?? []);
const leaveById = async (personId, id) => (await leavesOf(personId)).find((leave) => leave.id === id);
/** Sunucu güncellemesi asenkron bittiğinden durum kısa süre beklenerek doğrulanır. */
async function waitLeave(personId, id, predicate, timeout = 8000) {
  const started = Date.now();
  for (;;) {
    const leave = await leaveById(personId, id);
    if (predicate(leave) || Date.now() - started > timeout) return leave;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}

function isoDate(offsetDays) {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

try {
  // ── Hazırlık: servis, iki personel ve iki bekleyen izin talebi ──
  const health = await request("/api/health");
  check("Sunucu ve veritabanı hazır", health.data?.ok === true);

  departmentId = (await request("/api/departments", { method: "POST", body: JSON.stringify({ name: DEPT_NAME }) }))
    .data?.department?.id;
  check("Test servisi oluşturuldu", Boolean(departmentId));
  for (const name of [PERSON_A, PERSON_B]) {
    const created = await request("/api/personnel", {
      method: "POST",
      body: JSON.stringify({ name, personnelType: "MEMUR", staffGroup: "SAGLIK", departmentId }),
    });
    createdPersonIds.push(created.data?.personnel?.id);
  }
  check("İki personel oluşturuldu", createdPersonIds.every(Boolean) && createdPersonIds.length === 2);
  for (const personId of createdPersonIds) {
    const created = await request("/api/leaves", {
      method: "POST",
      body: JSON.stringify({ personnelId: personId, leaveType: "YILLIK", startDate: isoDate(30), endDate: isoDate(31) }),
    });
    createdLeaveIds.push(created.data?.leave?.id);
  }
  check("İki bekleyen izin talebi oluşturuldu", createdLeaveIds.every(Boolean) && createdLeaveIds.length === 2);
  const [leaveA, leaveB] = createdLeaveIds;

  browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"] });
  page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 950 });
  page.on("console", (message) => consoleLog.push(`[${message.type()}] ${message.text()}`));
  page.on("pageerror", (error) => pageErrors.push(String(error).slice(0, 200)));

  const clickByText = async (selector, text) => {
    const clicked = await page.evaluate((selector, text) => {
      const node = [...document.querySelectorAll(selector)].find((el) => el.textContent.includes(text));
      if (!node) return false;
      // Gerçek tıklamada odak düğmede olur; pencere kapanınca odak buraya döner.
      node.focus?.();
      node.click();
      return true;
    }, selector, text);
    assert.ok(clicked, `Öğe bulunmalı: ${text}`);
  };

  await page.goto(base, { waitUntil: "networkidle0", timeout: 45000 });
  /* Yönetici kilidi kuruluysa P26_ADMIN_PASSWORD ile açılır; sessiz geçilmez. */
  const panelGate = await ensureUnlocked(page);
  assert.ok(panelGate.status === "open" || panelGate.status === "unlocked",
    `Panel erişilemiyor (${panelGate.status}) — ${panelGate.detail ?? "P26_ADMIN_PASSWORD verin"}`);

  await page.waitForSelector("aside nav button");

  // ── 0) "İçeriğe geç" bağlantısı: ilk Tab ile görünür olur ve içeriğe atlar ──
  const skip = await page.evaluate(() => {
    const link = document.querySelector("a.skip-link");
    if (!link) return null;
    const rect = link.getBoundingClientRect();
    return { text: link.textContent.trim(), target: link.getAttribute("href"), hidden: rect.bottom <= 0 };
  });
  check("\"İçeriğe geç\" bağlantısı var ve kapalıyken ekran dışında",
    Boolean(skip) && skip.text === "İçeriğe geç" && skip.hidden, JSON.stringify(skip));
  check("Bağlantı ana içerik bölgesini hedefliyor", skip?.target === "#p26-main", skip?.target);
  await page.keyboard.press("Tab");
  // Görünürlük geçişi 150 ms sürer; ölçüm ondan sonra yapılır.
  await new Promise((resolve) => setTimeout(resolve, 350));
  const skipFocus = await page.evaluate(() => {
    const el = document.activeElement;
    const rect = el?.getBoundingClientRect();
    return {
      isSkip: el?.classList?.contains("skip-link") ?? false,
      visible: Boolean(rect && rect.top >= 0 && rect.bottom <= window.innerHeight),
    };
  });
  check("İlk Tab \"İçeriğe geç\" bağlantısına odaklanıyor", skipFocus.isSkip, JSON.stringify(skipFocus));
  check("Odaklanan bağlantı ekranda görünüyor", skipFocus.visible, JSON.stringify(skipFocus));
  await page.keyboard.press("Enter");
  check("Enter ana içeriğe odak taşıyor", await page.evaluate(() => document.activeElement?.id === "p26-main"));

  await clickByText("aside nav button", "İzin Yönetimi");
  await page.waitForFunction(() => document.body.textContent.includes("İzin Yönetimi"), { timeout: 8000 });

  // Test servisi seçilir (masaüstü ve mobil için iki seçici var; görünür olan).
  const opened = await page.evaluate(() => {
    const button = [...document.querySelectorAll('button[aria-haspopup="listbox"]')]
      .find((node) => node.getBoundingClientRect().width > 0);
    if (!button) return false;
    button.click();
    return true;
  });
  check("Servis seçici açıldı", opened);
  const picked = await page.evaluate((name) => {
    const lists = [...document.querySelectorAll('[role="listbox"]')].filter((list) => list.getBoundingClientRect().width > 0);
    const option = lists.flatMap((list) => [...list.querySelectorAll('[role="option"]')])
      .find((node) => node.textContent.includes(name));
    if (!option) return false;
    option.click();
    return true;
  }, DEPT_NAME);
  check("Test servisi seçildi", picked);
  await page.waitForFunction((name) => document.body.textContent.includes(name), { timeout: 10000 }, PERSON_A);

  // ── 1) ui-kit Modal: rol, aria-modal, başlık bağlantısı, odak, Tab tuzağı ──
  // Önce düğmeye odaklan (tarayıcı görünür alana kaydırabilir), sonra kaydır,
  // en son tıkla: böylece kilit gerçekten 300 px'lik konumda sınanır.
  await page.evaluate(() => {
    [...document.querySelectorAll("button")].find((el) => el.textContent.includes("Yeni İzin Talebi"))?.focus();
  });
  const modalStart = await prepareScroll();
  check("Pencere açılmadan önce sayfa kaydırılabiliyor", modalStart.y > 0, JSON.stringify(modalStart));
  await clickByText("button", "Yeni İzin Talebi");
  await page.waitForSelector("[data-modal-panel]", { timeout: 8000 });
  const modal = await page.evaluate(() => {
    const panel = document.querySelector("[data-modal-panel]");
    const titleId = panel?.getAttribute("aria-labelledby");
    const title = titleId ? document.getElementById(titleId) : null;
    return {
      role: panel?.getAttribute("role"),
      modal: panel?.getAttribute("aria-modal"),
      titleLinked: Boolean(title && title.textContent.includes("Yeni İzin Talebi")),
      describedText: (() => {
        const id = panel?.getAttribute("aria-describedby");
        return id ? document.getElementById(id)?.textContent?.trim() ?? "" : "";
      })(),
      focusInside: Boolean(panel?.contains(document.activeElement)),
      focusTag: document.activeElement?.tagName ?? "",
    };
  });
  check("Modal role=\"dialog\" ve aria-modal bildiriyor", modal.role === "dialog" && modal.modal === "true", JSON.stringify(modal));
  check("Modal başlığı aria-labelledby ile bağlı", modal.titleLinked, JSON.stringify(modal));
  check("Modal aria-describedby ile açıklama metnine bağlı",
    modal.describedText.length > 10, JSON.stringify(modal.describedText));
  check("Modal açılışta odağı içine taşıyor", modal.focusInside && modal.focusTag !== "BODY", JSON.stringify(modal));
  checkCloseTarget("Modal X düğmesi en az 24×24 piksel", await closeTarget("[data-modal-panel]"));

  // Hareket azaltma tercihi: pencere animasyonu ve geçişler neredeyse durur.
  const motionDuration = () => page.evaluate(() => ({
    panel: parseFloat(getComputedStyle(document.querySelector("[data-modal-panel]")).animationDuration) || 0,
    skip: parseFloat(getComputedStyle(document.querySelector("a.skip-link")).transitionDuration) || 0,
  }));
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  const reducedMotion = await motionDuration();
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
  const normalMotion = await motionDuration();
  check("Hareket azaltma tercihinde animasyon ve geçişler kısalıyor",
    reducedMotion.panel <= 0.001 && reducedMotion.skip <= 0.001 && normalMotion.panel > 0.001,
    JSON.stringify({ reducedMotion, normalMotion }));

  // Kilitliyken gövde sabit olduğu için window.scrollY 0 okunur; görsel konum
  // `main` öğesinin ekran konumuyla ölçülür (kaymadıysa değişmez).
  const modalLock = await scrollAttempt();
  check("Modal açıkken arkadaki sayfa kaydırılmıyor",
    modalLock.locked === "true" && modalLock.mainTop === modalStart.mainTop,
    JSON.stringify({ ...modalLock, start: modalStart }));

  const tabStaysInside = async (selector, presses) => {
    const results = [];
    for (let index = 0; index < presses; index++) {
      await page.keyboard.press("Tab");
      results.push(await page.evaluate((selector) => {
        const panel = document.querySelector(selector);
        return Boolean(panel && panel.contains(document.activeElement));
      }, selector));
    }
    return results.every(Boolean);
  };
  check("Modal içinde Tab tuzağı odağı dışarı kaçırmıyor", await tabStaysInside("[data-modal-panel]", 6));
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("[data-modal-panel]"), { timeout: 8000 });
  check("Esc Modal'ı kapatıyor", true);
  check("Kapanınca odak açan düğmeye döndü", await page.evaluate(
    () => document.activeElement?.textContent?.includes("Yeni İzin Talebi") === true,
  ));
  const modalRelease = await scrollReleased(modalStart);
  check("Modal kapanınca kaydırma eski konumdan geri geldi",
    modalRelease.locked === "" && modalRelease.y === modalStart.y && modalRelease.afterScroll > modalStart.y,
    JSON.stringify(modalRelease));

  // ── 2) İzin reddi: uygulama içi girdi penceresi ──
  const openReject = async (personName, scrollSetup = false) => {
    const findButton = (name) => page.evaluate((name) => {
      const row = [...document.querySelectorAll(".panel")].find((el) => el.textContent.includes(name));
      const button = row && [...row.querySelectorAll("button")].find((node) => node.textContent.trim() === "Reddet");
      return button ? (button.focus(), true) : false;
    }, name);
    assert.ok(await findButton(personName), `"Reddet" düğmesi bulunmalı: ${personName}`);
    const start = scrollSetup ? await prepareScroll() : null;
    const clicked = await page.evaluate((name) => {
      const row = [...document.querySelectorAll(".panel")].find((el) => el.textContent.includes(name));
      const button = row && [...row.querySelectorAll("button")].find((node) => node.textContent.trim() === "Reddet");
      if (!button) return false;
      button.click();
      return true;
    }, personName);
    assert.ok(clicked, `"Reddet" düğmesi bulunmalı: ${personName}`);
    await page.waitForSelector('[data-dialog="prompt"]', { timeout: 8000 });
    return start;
  };
  const dialogInfo = () => page.evaluate(() => {
    const root = document.querySelector("[data-dialog]");
    const panel = root?.querySelector('[role="dialog"]');
    const input = panel?.querySelector("[data-dialog-input]");
    const titleId = panel?.getAttribute("aria-labelledby");
    return {
      kind: root?.getAttribute("data-dialog"),
      role: panel?.getAttribute("role"),
      modal: panel?.getAttribute("aria-modal"),
      titleLinked: Boolean(titleId && document.getElementById(titleId)?.textContent?.includes("İzni reddet")),
      described: Boolean(panel?.getAttribute("aria-describedby") && document.getElementById(panel.getAttribute("aria-describedby"))),
      focusOnInput: Boolean(input && document.activeElement === input),
      inputLabelled: Boolean(input?.labels?.[0]?.textContent?.includes("Ret gerekçesi")),
      buttons: [...(panel?.querySelectorAll("[data-dialog-action]") ?? [])].map((button) => button.textContent.trim()),
    };
  });

  const promptStart = await openReject(PERSON_A, true);
  check("Girdi penceresi açılmadan önce sayfa kaydırılabiliyor", promptStart?.y > 0, JSON.stringify(promptStart));
  const prompt = await dialogInfo();
  check("Red gerekçesi tarayıcı prompt'u değil uygulama içi pencere", prompt.kind === "prompt", JSON.stringify(prompt));
  check("Girdi penceresi role=\"dialog\" ve aria-modal bildiriyor", prompt.role === "dialog" && prompt.modal === "true", JSON.stringify(prompt));
  check("Girdi penceresinin başlığı ve açıklaması bağlı", prompt.titleLinked && prompt.described, JSON.stringify(prompt));
  check("Girdi penceresi alanı etiketli ve odak alanda", prompt.focusOnInput && prompt.inputLabelled, JSON.stringify(prompt));
  check("Girdi penceresinde Reddet ve Vazgeç düğmeleri var",
    prompt.buttons.includes("Reddet") && prompt.buttons.includes("Vazgeç"), JSON.stringify(prompt.buttons));
  checkCloseTarget("Girdi penceresi X düğmesi en az 24×24 piksel", await closeTarget('[data-dialog="prompt"]'));
  check("Girdi penceresinde Tab tuzağı çalışıyor", await tabStaysInside('[data-dialog="prompt"]', 5));
  const promptLock = await scrollAttempt();
  check("Girdi penceresi açıkken arkadaki sayfa kaydırılmıyor",
    promptLock.locked === "true" && promptLock.mainTop === promptStart.mainTop,
    JSON.stringify({ ...promptLock, start: promptStart }));

  await page.locator("[data-dialog-input]").fill(NOTE);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !document.querySelector("[data-dialog]"), { timeout: 8000 });
  const rejected = await waitLeave(createdPersonIds[0], leaveA, (leave) => leave?.status === "REJECTED");
  check("Enter gerekçeyi gönderdi ve izin reddedildi", rejected?.status === "REJECTED", JSON.stringify(rejected?.status));
  check("Girilen gerekçe kayda yazıldı", rejected?.decisionNote === NOTE, String(rejected?.decisionNote));
  const promptRelease = await scrollReleased(promptStart);
  check("Girdi penceresi kapanınca kaydırma eski konumdan geri geldi",
    promptRelease.locked === "" && promptRelease.y === promptStart.y && promptRelease.afterScroll > promptStart.y,
    JSON.stringify(promptRelease));
  await page.waitForFunction((name) => {
    const row = [...document.querySelectorAll(".panel")].find((el) => el.textContent.includes(name));
    return Boolean(row?.textContent.includes("Reddedildi"));
  }, { timeout: 8000 }, PERSON_A);
  check("Reddedilen izin satırı sayfada güncellendi", true);

  // ── 3) Esc: istek gönderilmez, izin bekliyor kalır, odak geri döner ──
  await openReject(PERSON_B);
  check("İkinci talep için girdi penceresi yeniden açıldı", (await dialogInfo()).kind === "prompt");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("[data-dialog]"), { timeout: 8000 });
  check("Esc girdi penceresini kapatıyor", true);
  check("Esc sonrası odak \"Reddet\" düğmesine döndü", await page.evaluate(() =>
    document.activeElement?.textContent?.trim() === "Reddet"));
  // Vazgeçilen istekte sunucuya hiç istek gitmemeli; kısa bekleme sonrası hâlâ bekliyor.
  await new Promise((resolve) => setTimeout(resolve, 600));
  const stillPending = await leaveById(createdPersonIds[1], leaveB);
  check("Vazgeçilen reddetmede izin bekliyor kaldı", stillPending?.status === "PENDING", String(stillPending?.status));
  check("Vazgeçilen reddetmede gerekçe yazılmadı", stillPending?.decisionNote == null, String(stillPending?.decisionNote));

  // ── 4) Ayarlar: kendi arama ve yardım panelleri ──
  const settingsPanelInfo = () => page.evaluate(() => {
    const panel = document.querySelector(".settings-modal");
    return {
      role: panel?.getAttribute("role"),
      modal: panel?.getAttribute("aria-modal"),
      labelled: Boolean(panel?.getAttribute("aria-label")),
      focusInside: Boolean(panel?.contains(document.activeElement)),
      focusTag: document.activeElement?.tagName ?? "",
    };
  });
  await clickByText("aside nav button", "Ayarlar");
  await page.waitForSelector(".settings-root", { timeout: 10000 });

  await clickByText("button", "Panelde ara");
  await page.waitForSelector(".settings-modal[data-modal-panel]", { timeout: 8000 });
  const searchPanel = await settingsPanelInfo();
  check("Ayarlar arama paneli role=\"dialog\" ve aria-modal bildiriyor",
    searchPanel.role === "dialog" && searchPanel.modal === "true" && searchPanel.labelled, JSON.stringify(searchPanel));
  check("Ayarlar arama paneli odağı arama alanına taşıyor",
    searchPanel.focusInside && searchPanel.focusTag === "INPUT", JSON.stringify(searchPanel));
  checkCloseTarget("Ayarlar arama paneli X düğmesi en az 24×24 piksel", await closeTarget(".settings-modal[data-modal-panel]"));
  check("Ayarlar arama panelinde Tab tuzağı çalışıyor", await tabStaysInside(".settings-modal[data-modal-panel]", 4));
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".settings-modal"), { timeout: 8000 });
  check("Esc Ayarlar arama panelini kapatıyor", true);
  check("Arama paneli kapanınca odak arama düğmesine döndü", await page.evaluate(
    () => document.activeElement?.textContent?.includes("Panelde ara") === true));

  await page.click('button[aria-label="Yardım ve ipuçları"]');
  await page.waitForSelector(".settings-modal[data-modal-panel]", { timeout: 8000 });
  const helpPanel = await settingsPanelInfo();
  check("Ayarlar yardım paneli role=\"dialog\", aria-modal ve odak içinde",
    helpPanel.role === "dialog" && helpPanel.modal === "true" && helpPanel.focusInside, JSON.stringify(helpPanel));
  check("Yardım panelinde Tab tuzağı çalışıyor", await tabStaysInside(".settings-modal[data-modal-panel]", 4));
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".settings-modal"), { timeout: 8000 });
  check("Esc yardım panelini kapatıyor ve odak yardım düğmesine dönüyor", await page.evaluate(
    () => !document.querySelector(".settings-modal")
      && document.activeElement?.getAttribute("aria-label") === "Yardım ve ipuçları"));

  // ── 5) Yedekleme: şema onay paneli ──
  await page.click("#tab-backup");
  await page.waitForSelector(".schema-actions", { timeout: 10000 });
  await clickByText(".schema-actions button", "Şemayı güncelle");
  await page.waitForSelector(".settings-modal[data-modal-panel]", { timeout: 8000 });
  const backupPanel = await settingsPanelInfo();
  check("Yedekleme onay paneli role=\"dialog\", aria-modal ve odak içinde",
    backupPanel.role === "dialog" && backupPanel.modal === "true" && backupPanel.focusInside, JSON.stringify(backupPanel));
  checkCloseTarget("Yedekleme onay paneli X düğmesi en az 24×24 piksel", await closeTarget(".settings-modal[data-modal-panel]"));
  check("Yedekleme onay panelinde Tab tuzağı çalışıyor", await tabStaysInside(".settings-modal[data-modal-panel]", 4));
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".settings-modal"), { timeout: 8000 });
  check("Esc Yedekleme onay panelini kapatıyor", true);
  check("Yedekleme paneli kapanınca odak açan düğmeye döndü", await page.evaluate(
    () => document.activeElement?.textContent?.includes("Şemayı güncelle") === true));

  // ── 6) Yardım sayfası: kopyalama uyarısı uygulama içi girdi penceresinde ──
  await clickByText("aside nav button", "Yardım & Kılavuz");
  await page.waitForSelector(".help-root textarea", { timeout: 10000 });
  // Pano kullanılamıyormuş gibi davran; kopyalama hatası pencereye düşmeli.
  const clipboardBlocked = await page.evaluate(() => {
    const stub = { writeText: () => Promise.reject(new Error("pano kullanılamıyor")) };
    try {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: stub });
      return navigator.clipboard === stub;
    } catch { return false; }
  });
  check("Test için pano yazımı engellendi", clipboardBlocked);
  await clickByText(".help-root button", "Kopyala");
  await page.waitForSelector('[data-dialog="prompt"]', { timeout: 8000 });
  const copyDialog = await page.evaluate(() => {
    const root = document.querySelector("[data-dialog]");
    const panel = root?.querySelector('[role="dialog"]');
    const input = panel?.querySelector("[data-dialog-input]");
    return {
      kind: root?.getAttribute("data-dialog"),
      role: panel?.getAttribute("role"),
      modal: panel?.getAttribute("aria-modal"),
      focusOnInput: Boolean(input && document.activeElement === input),
      inputLabelled: Boolean(input?.labels?.[0]?.textContent?.includes("Geri bildirim metni")),
      prefilled: Boolean(input?.value.includes("Kategori:") && input.value.includes("Personel26 v")),
      tag: input?.tagName ?? "",
      // Metnin tamamı kaydırmadan görünüyor mu?
      fullyVisible: Boolean(input && input.scrollHeight <= input.clientHeight + 2),
      outlineWidth: input ? getComputedStyle(input).outlineWidth : "",
      outlineStyle: input ? getComputedStyle(input).outlineStyle : "",
    };
  });
  check("Kopyalama uyarısı tarayıcı prompt'u değil uygulama içi pencere", copyDialog.kind === "prompt", JSON.stringify(copyDialog));
  check("Kopyalama penceresi role=\"dialog\" ve aria-modal bildiriyor",
    copyDialog.role === "dialog" && copyDialog.modal === "true", JSON.stringify(copyDialog));
  check("Kopyalama penceresinde metin önceden dolu, etiketli ve odak alanda",
    copyDialog.prefilled && copyDialog.inputLabelled && copyDialog.focusOnInput, JSON.stringify(copyDialog));
  check("Kopyalama penceresi çok satırlı alan kullanıyor", copyDialog.tag === "TEXTAREA", JSON.stringify(copyDialog));
  check("Metnin tamamı kaydırmadan görünüyor", copyDialog.fullyVisible, JSON.stringify(copyDialog));
  check("Odaklanan alan belirgin bir odak çizgisi çiziyor",
    copyDialog.outlineStyle !== "none" && parseFloat(copyDialog.outlineWidth) >= 2, JSON.stringify(copyDialog));
  check("Kopyalama penceresinde Tab tuzağı çalışıyor", await tabStaysInside('[data-dialog="prompt"]', 4));
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("[data-dialog]"), { timeout: 8000 });
  check("Esc kopyalama penceresini kapatıyor", true);
  check("Kopyalama penceresi kapanınca odak \"Kopyala\" düğmesine döndü", await page.evaluate(
    () => document.activeElement?.textContent?.includes("Kopyala") === true));

  // Tekrar açıp Ctrl+Enter ile göndermeyi dene; tek Enter yeni satır açmalı.
  await clickByText(".help-root button", "Kopyala");
  await page.waitForSelector('[data-dialog="prompt"] textarea[data-dialog-input]', { timeout: 8000 });
  const beforeEnter = await page.evaluate(() => document.querySelector("[data-dialog-input]")?.value ?? "");
  await page.keyboard.press("Enter");
  const afterEnter = await page.evaluate(() => ({
    open: Boolean(document.querySelector("[data-dialog]")),
    value: document.querySelector("[data-dialog-input]")?.value ?? "",
  }));
  check("Tek Enter çok satırlı alanda pencereyi kapatmıyor", afterEnter.open);
  check("Tek Enter yeni satır ekliyor", afterEnter.value !== beforeEnter, afterEnter.value.slice(-20));
  await page.keyboard.down("Control");
  await page.keyboard.press("Enter");
  await page.keyboard.up("Control");
  await page.waitForFunction(() => !document.querySelector("[data-dialog]"), { timeout: 8000 });
  check("Ctrl+Enter kopyalama penceresini kapatıyor", true);
  check("Ctrl+Enter sonrası odak \"Kopyala\" düğmesine döndü", await page.evaluate(
    () => document.activeElement?.textContent?.includes("Kopyala") === true));

  // ── 6) Tablolar: adlandırılmış ve sütun başlıkları scope="col" ──
  const tableReport = async () => page.evaluate(() => [...document.querySelectorAll("table")]
    .filter((table) => table.getBoundingClientRect().width > 0)
    .map((table) => ({
      label: table.getAttribute("aria-label") || table.querySelector("caption")?.textContent?.trim() || "",
      heads: [...table.querySelectorAll("thead th")].map((th) => th.getAttribute("scope")),
    })));
  const tableViolations = (tables) => tables.filter((table) => !table.label
    || table.heads.length === 0
    || table.heads.some((scope) => scope !== "col" && scope !== "colgroup"));
  await clickByText("aside nav button", "Personel Yönetimi");
  await page.waitForSelector("table[aria-label=\"Personel listesi\"]", { timeout: 10000 });
  const personnelTables = await tableReport();
  check("Personel tablosu adlandırılmış ve sütun başlıkları scope taşıyor",
    personnelTables.length > 0 && tableViolations(personnelTables).length === 0,
    JSON.stringify(tableViolations(personnelTables)));
  await clickByText("aside nav button", "Puantaj");
  await page.waitForSelector("table[aria-label=\"Aylık puantaj cetveli\"]", { timeout: 10000 });
  const puantajTables = await tableReport();
  check("Puantaj tabloları adlandırılmış ve sütun başlıkları scope taşıyor",
    puantajTables.length >= 2 && tableViolations(puantajTables).length === 0,
    JSON.stringify(tableViolations(puantajTables)));

  check("Tarayıcı çalışma hatası yok", pageErrors.length === 0, pageErrors.join(" | "));
} catch (error) {
  const files = await saveFailureArtifacts(error);
  writeStepSummary(false, { error, files });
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

console.log(`\n${passed} erişilebilir pencere kontrolü geçti.`);
writeStepSummary(true);
