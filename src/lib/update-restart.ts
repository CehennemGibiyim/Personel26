/**
 * Güncelleme sonrası yeniden başlatma zaman aşımı.
 *
 * Güncelleme betiği uygulamayı kapatıp yeniden açar. Bu süreç beklenenden uzun
 * sürerse panel "yeniden başlatılıyor" durumunda takılı kalır. Bu dosya, süreyi
 * ve kullanıcıya gösterilecek mesajı tek yerde tutar.
 */

/** Yeniden başlatma bu süreden uzun sürerse güncelleme yarıda kalmış sayılır. */
export const RESTART_TIMEOUT_MS = 3 * 60 * 1000;

/** Tarayıcı testi ve tanılama için süre `?p26-restart-timeout=<saniye>` ile kısaltılabilir. */
const RESTART_TIMEOUT_PARAM = "p26-restart-timeout";

export function restartTimeoutMs(): number {
  if (typeof window === "undefined") return RESTART_TIMEOUT_MS;
  let raw: string | null = null;
  try {
    raw = new URLSearchParams(window.location.search).get(RESTART_TIMEOUT_PARAM);
  } catch {
    return RESTART_TIMEOUT_MS;
  }
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : RESTART_TIMEOUT_MS;
}

/** Yeniden başlatma zaman aşımına düştüğünde kartta gösterilen mesaj. */
export const RESTART_TIMEOUT_MESSAGE =
  "Uygulama beklenen sürede yeniden açılmadı. Güncelleme yarıda kalmış olabilir. " +
  "Kurulum dosyasını bir kez çalıştırarak güncellemeyi tamamlayın.";

/** Alttaki güncelleme şeridinde gösterilen kısa mesaj. */
export const RESTART_TIMEOUT_SHORT_MESSAGE =
  "Uygulama yeniden açılmadı. Kurulum dosyasını çalıştırarak güncellemeyi tamamlayın.";
