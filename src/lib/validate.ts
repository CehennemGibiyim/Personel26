/**
 * Girdi doğrulama yardımcıları.
 *
 * Panelde iki çalıştırma yolu var: Next.js route'ları (sunucu) ve GitHub Pages
 * API köprüsü (tarayıcı). Aynı route dosyaları ikisinde de çalıştığı için bu
 * modül yalnızca saf JavaScript kullanır — Node'a özel API yok.
 *
 * Neden "yazarken doğrula": arayüz çoğu alanı zaten sınırlıyor (`type="time"`,
 * 11 haneli TC kontrolü). Ancak API, Excel/şablon aktarımı ve Pages köprüsü
 * üzerinden aynı uçlara doğrudan yazılabilir. Arayüz filtresi tek savunma
 * olduğunda, geçersiz bir değer (ör. `25:00` vardiya saati) sessizce
 * **74,15 saatlik** bir puantaj kaydına dönüşebiliyor. Bu yüzden veri tabana
 * girmeden reddedilir; okuma yolları eski/bozuk veriyi çökertmeden gösterir.
 */

/** `HH:MM`, 00:00–23:59. (Gece geçişli vardiya `20:00–08:00` gibi ayrıca geçerlidir.) */
const CLOCK_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Görüntüleme ve girdi sınırları için makul yıl aralığı. */
export const MIN_YEAR = 1900;
export const MAX_YEAR = 2200;
/** Bir vardiyada net girilebilecek en fazla saat (24 saatin üstü fiziksel olarak imkânsız). */
export const MAX_SHIFT_HOURS = 24;

/** Beklenmeyen girdide 400 üreten hata sınıfı. */
export class ValidationError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

/** Doğrulama şartsız başarısız olur (route `catch` içinde 400'a çevirir). */
export function badRequest(message: string): never {
  throw new ValidationError(message);
}

export function isValidClock(value: unknown): value is string {
  return typeof value === "string" && CLOCK_RE.test(value);
}

/**
 * `YYYY-AA-GG` biçimi **ve** gerçekten var olan bir gün.
 * (2027-02-30 biçimce doğrudur ama Postgres onu reddeder; burada 400'e çeviririz.)
 */
export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE_RE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (year < MIN_YEAR || year > MAX_YEAR || month < 1 || month > 12) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day;
}

export function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** Tarih/numara alanlarını doğrulayıp normalize edilmiş değeri döndürür. */
export function requireIsoDate(value: unknown, field = "tarih"): string {
  if (!isValidIsoDate(value)) badRequest(`Geçerli bir ${field} girin (YYYY-AA-GG, örn. 2026-05-17).`);
  return value;
}

export function requireClock(value: unknown, field = "saat"): string {
  if (!isValidClock(value)) badRequest(`Geçerli bir ${field} girin (HH:MM, 00:00–23:59 arasında).`);
  return value;
}

export function requireUuid(value: unknown, field = "kayıt"): string {
  if (!isValidUuid(value)) badRequest(`Geçersiz ${field} numarası.`);
  return value;
}

/**
 * Puantaj hücresi saati: boş değer 0 sayılır (hücre temizleme), negatif ve
 * 24 saatin üstü reddedilir.
 */
export function parseTimesheetHours(value: unknown): number {
  if (value === null || value === undefined || value === "") return 0;
  const n = typeof value === "string" ? Number(value.replace(",", ".")) : Number(value);
  if (!Number.isFinite(n)) badRequest("Çalışma saati sayı olmalı (örn. 7,5).");
  if (n < 0) badRequest("Çalışma saati negatif olamaz.");
  if (n > MAX_SHIFT_HOURS) badRequest(`Bir gün için en fazla ${MAX_SHIFT_HOURS} saat girilebilir.`);
  return Math.round(n * 100) / 100;
}

/**
 * TC Kimlik No: boş bırakılabilir (kurumda kaydı olmayan personel var);
 * doluysa 11 hane. Kural arayüzle (PersonnelPage) birebir aynıdır.
 *
 * Not: kontrol basamağı doğrulaması (`validTc`) bilinçli olarak burada
 * uygulanmaz — kurumlardaki mevcut kayıtlar ve örnek veri bu kuralı
 * karşılamayabilir; kayıt düzenlemeyi engellemek veri kaybından kötüdür.
 */
export function normalizeTcNo(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const digits = String(value).replace(/[\s-]/g, "");
  if (!digits) return null;
  if (!/^\d{11}$/.test(digits)) badRequest("TC Kimlik No 11 haneli olmalıdır (veya boş bırakın).");
  return digits;
}

/** Dönem parametreleri (ay 0 tabanlı: 0 = Ocak). */
export function parsePeriod(year: unknown, month: unknown): { year: number; month: number } {
  const y = Number(year);
  const m = Number(month);
  if (!Number.isInteger(y) || y < MIN_YEAR || y > MAX_YEAR) badRequest(`Geçersiz yıl (${MIN_YEAR}–${MAX_YEAR} arasında olmalı).`);
  if (!Number.isInteger(m) || m < 0 || m > 11) badRequest("Geçersiz ay (0–11 arasında olmalı; 0 = Ocak).");
  return { year: y, month: m };
}

/**
 * Vardiya şablonu sütunları: `{ service, shiftLabel, startTime, endTime }`
 * dizisi. Eski kayıtlarda `start`/`end` adları da kullanıldığı için her ikisi
 * kabul edilir; saatler `HH:MM` olmak zorundadır.
 */
export function requireTemplateSlots(raw: unknown): { service: string; shiftLabel: string; startTime: string; endTime: string }[] {
  if (!Array.isArray(raw) || raw.length === 0) badRequest("Şablon adı ve en az bir vardiya gerekli");
  const out = raw.map((item, index) => {
    if (!item || typeof item !== "object") badRequest(`Şablonun ${index + 1}. vardiyası geçersiz.`);
    const row = item as Record<string, unknown>;
    const startTime = row.startTime ?? row.start;
    const endTime = row.endTime ?? row.end;
    return {
      service: String(row.service ?? "").trim(),
      shiftLabel: String(row.shiftLabel ?? row.label ?? "").trim(),
      startTime: requireClock(startTime, `${index + 1}. vardiya başlangıç saati`),
      endTime: requireClock(endTime, `${index + 1}. vardiya bitiş saati`),
    };
  });
  if (out.length > 60) badRequest("Bir şablonda en fazla 60 vardiya olabilir.");
  return out;
}
