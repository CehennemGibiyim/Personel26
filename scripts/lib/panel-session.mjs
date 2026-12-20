/*
 * Chrome süitleri için ortak panel oturumu.
 *
 * 16/17. turlardaki süitler "Panel açık" varsayıyordu: yönetici kilidi kuruluy
 * bir kurulumda `aside nav button` hiç bulunmuyor ve süit anlamsız bir iddiayla
 * düşüyordu (INCELEME-RAPORU.md bölüm 6, madde 17). Bu modül üç işi yapar:
 *
 *   • `annotate()`   — düşme nedenini Actions anotasyonuna yazar (ham günlük
 *     bu ortamdan okunamadığı için tek güvenilir kanıt yolu).
 *   • `panelState()` — kilit mi, panel mi, yoksa hiç mi yüklenmedi ayırt eder.
 *   • `ensureUnlocked()` — kilitliyse `P26_ADMIN_PASSWORD` ile girer; parola
 *     yoksa **sessiz geçmez**, açık bir sonuç döndürür (çağıran karar verir).
 */

const LOCK_INPUT = "#p26-admin-password, input[type=\"password\"]";

export function annotate(level, text) {
  console.log(`::${level}::${String(text).replace(/\n/g, " ").slice(0, 900)}`);
}

/** Ekranın şu anki hâli: `locked` (parola ekranı), `panel` (açık), `blank`. */
export async function panelState(page, { timeout = 20000 } = {}) {
  const found = await page
    .waitForFunction(
      (navSel, lockSel) => ({
        panel: Boolean(document.querySelector(navSel)),
        locked: Boolean(document.querySelector(lockSel)),
      }),
      { timeout },
      "aside nav button",
      LOCK_INPUT,
    )
    .then((handle) => handle.jsonValue())
    .catch(() => ({ panel: false, locked: false }));
  return found.panel ? { kind: "panel" } : found.locked ? { kind: "locked" } : { kind: "blank" };
}

/**
 * Kilidi açar ve panelin gerçekten açıldığını doğrular.
 *
 * @returns {Promise<{status:"open"|"unlocked"|"locked-no-password"|"login-failed"|"blank", detail?:string}>}
 */
export async function ensureUnlocked(page, { password, screenshot } = {}) {
  const state = await panelState(page);
  if (state.kind === "panel") return { status: "open" };
  if (state.kind === "blank") return { status: "blank", detail: "ne panel ne parola ekranı bulunadı" };

  const trimmed = String(password ?? process.env.P26_ADMIN_PASSWORD ?? "").trim();
  if (!trimmed) {
    if (screenshot) await screenshot("panel-kilitli-parola-yok");
    return {
      status: "locked-no-password",
      detail: "yönetici kilidi kurulu; süit için P26_ADMIN_PASSWORD verin",
    };
  }

  await page.waitForSelector(LOCK_INPUT, { timeout: 15000 });
  await page.click(LOCK_INPUT);
  await page.type(LOCK_INPUT, trimmed, { delay: 12 });
  await Promise.all([
    page.waitForSelector("aside nav button", { timeout: 20000 }).catch(() => null),
    page.keyboard.press("Enter"),
  ]);
  const after = await panelState(page, { timeout: 15000 });
  if (after.kind === "panel") return { status: "unlocked" };
  if (screenshot) await screenshot("panel-kilit-acilmadi");
  const shown = await page.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 160));
  return { status: "login-failed", detail: shown };
}

/** Düğmeyi metin adaylarından biriyle tıklar; bulunamazsa false döner. */
export async function clickByText(page, selector, text, { settleMs = 450 } = {}) {
  const candidates = Array.isArray(text) ? text : [text];
  const clicked = await page.evaluate((selector, candidates) => {
    const all = [...document.querySelectorAll(selector)].filter((el) => candidates.some((t) => el.textContent.includes(t)));
    const node = all.find((el) => el.getClientRects().length > 0) ?? all[0];
    if (!node) return false;
    node.focus?.();
    node.click();
    return true;
  }, selector, candidates);
  if (clicked) await new Promise((resolve) => setTimeout(resolve, settleMs));
  return clicked;
}
