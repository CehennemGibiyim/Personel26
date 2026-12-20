/**
 * Çalışma dönemi (ay) anahtarları — sunucu ve tarayıcı arasında ortak.
 *
 * Panelde "dönem" = bir takvim ayı. Anahtar biçimi **`YYYY-MM`** (ay 1 tabanlı,
 * örn. `2026-11` = Kasım 2026) seçildi çünkü:
 *   · ISO 8601 ile aynıdır, sözlük sıralaması kronolojik sıralamadır
 *     (`"2026-02" < "2026-11"` doğrudan doğruadır — sayı çevirmeye gerek yok),
 *   · tarih sütunları da `YYYY-MM-DD` üretildiği için `slice(0, 7)` ile
 *     saat dilimi hesabı yapılmadan eşleşir (bkz. `periodKeyFromIso`).
 *
 * DİKKAT: API parametrelerindeki ay **0 tabanlıdır** (`parsePeriod`, 0 = Ocak),
 * veritabanındaki `period_month` alanı da 0 tabanlıdır. Bu modül yalnızca
 * **anahtar** üretir; dönüşümü `periodKeyFromPeriod` yapar.
 *
 * Bu modülde veritabanı/React bağımlılığı yoktur; her iki tarafta da koşabilir.
 */
import { MONTHS } from "./shared";

/** Dönem anahtarı deseni: 1900–2200 arası yıl, 01–12 arası ay. */
export const PERIOD_KEY_PATTERN = /^(19|20|21|22)\d{2}-(0[1-9]|1[0-2])$/;

/** En çok kaç dönem elle kilitli tutulabilir (bozuk veriyi sınırlamak için). */
export const MAX_LOCKED_PERIODS = 120;

/** Değer geçerli bir dönem anahtarı mı? */
export function isPeriodKey(value: unknown): value is string {
  return typeof value === "string" && PERIOD_KEY_PATTERN.test(value);
}

/** ISO tarihten (`YYYY-MM-DD`) dönem anahtarı. Geçersizse `null`. */
export function periodKeyFromIso(date: unknown): string | null {
  if (typeof date !== "string") return null;
  const key = date.slice(0, 7);
  return isPeriodKey(key) ? key : null;
}

/** API/şema ikilisinden (`year`, ay 0 tabanlı `month`) dönem anahtarı. */
export function periodKeyFromPeriod(year: unknown, monthZeroBased: unknown): string | null {
  const y = Number(year);
  const m = Number(monthZeroBased);
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 0 || m > 11) return null;
  const key = `${y}-${String(m + 1).padStart(2, "0")}`;
  return isPeriodKey(key) ? key : null;
}

/** İçinde bulunulan dönemin anahtarı (sunucu yerel saatine göre, TZ ayarlı). */
export function currentPeriodKey(now: Date = new Date()): string {
  const candidate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  return isPeriodKey(candidate) ? candidate : "2026-01";
}

/** `2026-11` → `Kasım 2026`. Geçersizse anahtarın kendisi döner. */
export function periodLabel(key: unknown): string {
  if (!isPeriodKey(key)) return String(key ?? "");
  const [year, month] = key.split("-");
  return `${MONTHS[Number(month) - 1]} ${year}`;
}

/** Anahtarların okunur adları (sıralı, tekilleştirilmiş). */
export function periodLabels(keys: readonly string[]): string[] {
  return [...new Set(keys.filter(isPeriodKey))].sort().reverse().map(periodLabel);
}

/** Dönemin ilk ve son günü (`YYYY-MM-DD`); tarih aralığı sorgularında kullanılır. */
export function periodRange(key: string): { start: string; end: string } | null {
  if (!isPeriodKey(key)) return null;
  const [year, month] = key.split("-").map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { start: `${key}-01`, end: `${key}-${String(last).padStart(2, "0")}` };
}

/**
 * İki tarih arasındaki tüm dönem anahtarları (izin gibi taşan kayıtlar için).
 * Geçersiz tarihler yok sayılır; `end < start` ise yalnızca `start` döner.
 */
export function periodKeysBetween(start: unknown, end: unknown): string[] {
  const first = periodKeyFromIso(typeof start === "string" ? start.slice(0, 10) : null);
  if (!first) return [];
  const last = periodKeyFromIso(typeof end === "string" ? end.slice(0, 10) : null);
  if (!last || last <= first) return [first];
  const out: string[] = [first];
  let [year, month] = first.split("-").map(Number);
  for (let guard = 0; guard < 12 * 40; guard += 1) {
    month += 1;
    if (month > 12) { month = 1; year += 1; }
    const key = `${year}-${String(month).padStart(2, "0")}`;
    if (!isPeriodKey(key) || key > last) break;
    out.push(key);
  }
  return out;
}

/**
 * Geçersiz/yinelenen anahtarları ayıklar: en çok `MAX_LOCKED_PERIODS` kayıt,
 * yeni dönem başta olacak şekilde azalan sıralı.
 */
export function cleanPeriodKeys(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  for (const item of input) {
    if (isPeriodKey(item) && !out.includes(item)) out.push(item);
    if (out.length >= MAX_LOCKED_PERIODS) break;
  }
  return out.sort().reverse();
}

/** Bir dönem anahtarı listesinde `key` var mı? */
export function includesPeriodKey(keys: readonly string[], key: string | null): boolean {
  return key !== null && keys.includes(key);
}
