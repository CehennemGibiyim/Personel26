/**
 * Dönem kilidi — kapanmış ayların verisini koruma.
 *
 * Sorun: puantaj bir ay için bordroya dönüştükten sonra o aya dokunmak, farkı
 * sessizce hesaplar (izin bakiyesi, nöbet saatleri, fazla mesai). Panelde bunu
 * engelleyen hiçbir şey yoktu; "onaylanan puantajların yanlışlıkla
 * değiştirilmesi" ancak kilit ile engellenebilir.
 *
 * Sözleşme:
 *   · Kilit durumu `app_settings` `id = "global"` satırında durur
 *     (`lockedPeriods: string[]`, `autoLockPreviousPeriods: boolean`) — böylece
 *     yedek/geri yükleme ile birlikte taşınır, ayrı bir tablo gerekmez.
 *   · **Yazma uçları** kilitli döneme dokunuyorsa **423 (Locked)** döner ve
 *     hiçbir şey yazılmaz. Gövde: `{ error, code: "PERIOD_LOCKED", periods }`.
 *   · Okuma uçları (GET, Excel/PDF dışa aktarım) etkilenmez — kilit veri
 *     göstermeyi değil değiştirmeyi engeller.
 *   · **Geri yükleme engellenmez**: kilitli bir dönemde iş yapılaması, kilit
 *     yanlışlıkla kapatıldığında verinin geri alınamaması anlamına gelmemeli.
 *   · Kilit **varsayılan olarak boştur** (`lockedPeriods: []`,
 *     `autoLockPreviousPeriods: false`) — mevcut kurulumların davranışı değişmez.
 *
 * Sunucu ve Pages köprüsü aynı route dosyalarını kullandığı için (bkz.
 * src/lib/browser-db/routes.ts) bu denetim iki sürümde de geçerlidir.
 */
import { db } from "@/db";
import { activityLogs, appSettings, leaveRequests, shiftSchedules, timesheetEntries } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { cleanPeriodKeys, currentPeriodKey, isPeriodKey, periodKeyFromIso, periodKeyFromPeriod, periodKeysBetween, periodLabel } from "@/lib/periods";
import type { AppSettings } from "@/lib/settings";

/** Yanıt gövdesindeki makine-okunur hata kodu. */
export const PERIOD_LOCK_CODE = "PERIOD_LOCKED";

/** Kilit denetiminden geçen yanıt durumu (RFC 4918 "Locked" ile aynı anlamda). */
export const PERIOD_LOCK_STATUS = 423;

export type PeriodLockState = {
  /** Elle kilitlenen dönemler, azalan sıralı (`["2026-11", "2026-10"]`). */
  locked: string[];
  /** Açıkken içinde bulunulan aydan eski her ay kilitlidir. */
  autoLockPrevious: boolean;
  /** Şu anki dönem anahtarı; arayüz "bu ay" etiketini buradan alır. */
  current: string;
};

const EMPTY_STATE: PeriodLockState = { locked: [], autoLockPrevious: false, current: currentPeriodKey() };

/**
 * Kilit durumunu okur. `getSettings()` yerine satırı doğrudan okuyoruz: bu
 * denetim her yazma isteğinde çalışacağı için ayarların diğer alanlarının
 * (grup adları vb.) küresel yan etkilerini tetiklememek gerekir.
 */
export async function getLockState(): Promise<PeriodLockState> {
  try {
    const row = (await db.select().from(appSettings).where(eq(appSettings.id, "global")))[0];
    const data = (row?.data ?? {}) as Partial<AppSettings>;
    return {
      locked: cleanPeriodKeys(data.lockedPeriods),
      autoLockPrevious: data.autoLockPreviousPeriods === true,
      current: currentPeriodKey(),
    };
  } catch {
    // Veritabanı henüz hazır değilse (ilk açılış, şema kurulmadı) kilit yok
    // sayılır: yazma uçları zaten kendi bağlantı hatasıyla yüzleşecektir.
    return { ...EMPTY_STATE, current: currentPeriodKey() };
  }
}

/** Dönem kilitli mi? (saf fonksiyon — testlerde veritabanı gerekmez) */
export function isPeriodLocked(key: string | null, state: PeriodLockState): boolean {
  if (!key) return false;
  if (state.locked.includes(key)) return true;
  return state.autoLockPrevious && key < state.current;
}

/** Bir kilit durumunda hangi dönemlerin kapalı olduğunu listeler (test/editör için). */
export function resolveLockedKeys(keys: readonly (string | null)[], state: PeriodLockState): string[] {
  const out = new Set<string>();
  for (const key of keys) if (isPeriodLocked(key, state)) out.add(key as string);
  return [...out].sort().reverse();
}

/** Kilitten etkilenen dönem anahtarlarını toplar; geçersiz/boş tarihler atlanır. */
export function affectedLockedKeys(dates: readonly (string | null | undefined)[], state: PeriodLockState): string[] {
  return resolveLockedKeys(dates.map((date) => periodKeyFromIso(date ?? null)), state);
}

/** `year` + 0 tabanlı `month` (şema/API alanı) için denetim anahtarı. */
export function affectedLockedKeysForPeriod(year: unknown, monthZeroBased: unknown, state: PeriodLockState): string[] {
  return resolveLockedKeys([periodKeyFromPeriod(year, monthZeroBased)], state);
}

/** Aralığın (izin gibi) dokunduğu tüm dönemler. */
export function affectedLockedKeysForRange(start: unknown, end: unknown, state: PeriodLockState): string[] {
  return resolveLockedKeys(periodKeysBetween(start, end), state);
}

/** Kullanıcıya gösterilecek Türkçe mesaj. */
export function lockMessage(keys: readonly string[]): string {
  const names = [...new Set(keys.filter(isPeriodKey))].sort().reverse().map(periodLabel);
  const list = names.length > 3 ? `${names.slice(0, 3).join(", ")} …` : names.join(", ");
  if (!list) return "Bu dönem kilitli.";
  return names.length === 1
    ? `${list} dönemi kilitli. Bu dönemde kayıt yapılamaz, değiştirilemez veya silinemez.`
    : `Kilitli dönemlerde işlem yapılamaz: ${list}.`;
}

/** Dönem anahtarları üzerinden denetim (çağıran kendi anahtarını hesaplar). */
export async function denyLockedKeys(keys: readonly (string | null)[]): Promise<Response | null> {
  const state = await getLockState();
  return periodLockResponse(resolveLockedKeys(keys, state));
}

/** Hazır 423 yanıtı (kilit yoksa `null`). */
export function periodLockResponse(keys: readonly string[]): Response | null {
  if (!keys.length) return null;
  return Response.json(
    {
      error: `${lockMessage(keys)} Kilidi Ayarlar → Dönem Kilidi bölümünden kaldırabilirsiniz.`,
      code: PERIOD_LOCK_CODE,
      periods: [...keys].sort().reverse(),
      periodLabels: [...keys].sort().reverse().map(periodLabel),
    },
    { status: PERIOD_LOCK_STATUS, headers: { "Cache-Control": "no-store" } },
  );
}

/** Tarih listesi kilitli döneme dokunuyorsa 423, değilse `null`. */
export async function denyLockedDates(dates: readonly (string | null | undefined)[]): Promise<Response | null> {
  const state = await getLockState();
  return periodLockResponse(affectedLockedKeys(dates, state));
}

/** `periodYear` + 0 tabanlı `periodMonth` için denetim. */
export async function denyLockedPeriod(year: unknown, monthZeroBased: unknown): Promise<Response | null> {
  const state = await getLockState();
  return periodLockResponse(affectedLockedKeysForPeriod(year, monthZeroBased, state));
}

/** Tarih aralığı (izin talebi) için denetim. */
export async function denyLockedRange(start: unknown, end: unknown): Promise<Response | null> {
  const state = await getLockState();
  return periodLockResponse(affectedLockedKeysForRange(start, end, state));
}

/**
 * Kilit durumunu ayar satırına yazar. Diğer ayar alanlarına dokunmaz —
 * `PUT /api/settings` kendi alanlarını koruduğu için (bkz. settings route)
 * iki uç aynı satırı çekiştirmeden kullanabilir.
 */
async function saveLockState(next: PeriodLockState, description: string): Promise<PeriodLockState> {
  const clean: Partial<AppSettings> = {
    lockedPeriods: cleanPeriodKeys(next.locked),
    autoLockPreviousPeriods: next.autoLockPrevious === true,
  };
  await db.transaction(async (tx) => {
    const existing = (await tx.select().from(appSettings).where(eq(appSettings.id, "global")))[0];
    const data = { ...(existing?.data ?? {}), ...clean } as Record<string, unknown>;
    await tx.insert(appSettings)
      .values({ id: "global", data, updatedAt: new Date() })
      .onConflictDoUpdate({ target: appSettings.id, set: { data, updatedAt: new Date() } });
    await tx.insert(activityLogs).values({ action: "PERIOD_LOCK", description });
  });
  return { locked: clean.lockedPeriods ?? [], autoLockPrevious: clean.autoLockPreviousPeriods === true, current: currentPeriodKey() };
}

/** Bir dönemi kilitle/aç. Geçersiz anahtarda `null` döner (çağıran 400 verir). */
export async function setPeriodLock(month: unknown, locked: boolean): Promise<PeriodLockState | null> {
  if (!isPeriodKey(month)) return null;
  const state = await getLockState();
  const next = locked ? [month, ...state.locked] : state.locked.filter((key) => key !== month);
  return saveLockState(
    { ...state, locked: next },
    locked
      ? `${periodLabel(month)} dönemi kilitlendi.`
      : `${periodLabel(month)} dönemi kilidi kaldırıldı.`,
  );
}

/** "Eski ayları otomatik kilitle" tercihini değiştirir. */
export async function setAutoLockPrevious(flag: boolean): Promise<PeriodLockState> {
  const state = await getLockState();
  return saveLockState(
    { ...state, autoLockPrevious: flag === true },
    flag
      ? `Otomatik dönem kilidi açıldı; ${periodLabel(state.current)} dışındaki eski aylar kilitlendi.`
      : "Otomatik dönem kilidi kapatıldı.",
  );
}

/**
 * Silme işlemleri için denetim: kaydı silinecek kişi/birim **kilitli dönemde
 * veri taşıyorsa** silmeye izin verilmez.
 *
 * Neden gerekli: `timesheet_entries`, `shift_schedules`, `leave_requests` ve
 * `duty_columns` FK'leri `onDelete: "cascade"` taşıyor (bkz. src/db/schema.ts).
 * Personeli veya servisi silmek, kilitli bir ayın puantajını da sessizce
 * silerdi — kilit ancak bu yolla gerçekten "değiştirilemez" olur.
 */
export async function denyLockedRecordsFor(filter: { personnelId?: string; departmentId?: string }): Promise<Response | null> {
  const state = await getLockState();
  if (!state.locked.length && !state.autoLockPrevious) return null;
  const found = new Set<string>();
  const absorb = (rows: { date: string | null }[]) => {
    for (const row of rows) {
      const key = periodKeyFromIso(row.date);
      if (isPeriodLocked(key, state)) found.add(key as string);
    }
  };
  const conditions = [];
  if (filter.personnelId) conditions.push(eq(timesheetEntries.personnelId, filter.personnelId));
  if (filter.departmentId) conditions.push(eq(shiftSchedules.departmentId, filter.departmentId));
  if (conditions.length) {
    absorb(await db
      .select({ date: timesheetEntries.entryDate })
      .from(timesheetEntries)
      .where(and(...conditions)));
  }
  const scheduleWhere = [];
  if (filter.personnelId) scheduleWhere.push(eq(shiftSchedules.personnelId, filter.personnelId));
  if (filter.departmentId) scheduleWhere.push(eq(shiftSchedules.departmentId, filter.departmentId));
  if (scheduleWhere.length) {
    absorb(await db
      .select({ date: shiftSchedules.scheduleDate })
      .from(shiftSchedules)
      .where(and(...scheduleWhere)));
  }
  if (filter.personnelId) {
    absorb(await db
      .select({ date: leaveRequests.startDate })
      .from(leaveRequests)
      .where(eq(leaveRequests.personnelId, filter.personnelId)));
  }
  return periodLockResponse([...found]);
}

/**
 * Kilitli dönemde yazmayı engelleyen hata.
 *
 * Route'lar `denyLocked*` ile hazır 423 yanıtı döner; bu sınıf ise doğrudan
 * yazan servis fonksiyonları (`src/lib/server/roster.ts`) içindir. Route'un
 * kendi `try/catch`'i `apiError()` içinde `status` alanını okuduğu için
 * istemci yine 423 + `{ error, code, periods }` alır — yani iki katmanın
 * sözleşmesi aynıdır. İşlem bir tx içindeyse yazıların tamamı geri alınır.
 */
export class PeriodLockError extends Error {
  readonly status = PERIOD_LOCK_STATUS;
  readonly code = PERIOD_LOCK_CODE;
  readonly periods: string[];

  constructor(keys: readonly string[]) {
    super(`${lockMessage(keys)} Kilidi Ayarlar → Dönem Kilidi bölümünden kaldırabilirsiniz.`);
    this.name = "PeriodLockError";
    this.periods = [...keys].sort().reverse();
  }
}

/** Dönem anahtarlarından biri kapalıysa `PeriodLockError` fırlatır. */
export async function assertPeriodOpen(keys: readonly (string | null)[]): Promise<void> {
  const state = await getLockState();
  const hit = resolveLockedKeys(keys, state);
  if (hit.length) throw new PeriodLockError(hit);
}

/** ISO tarih listesi için `assertPeriodOpen` kolaylığı. */
export async function assertDatesOpen(dates: readonly (string | null | undefined)[]): Promise<void> {
  await assertPeriodOpen(dates.map((date) => periodKeyFromIso(date ?? null)));
}

/** `year` + 0 tabanlı ay için `assertPeriodOpen` kolaylığı. */
export async function assertPeriodOpenFor(year: unknown, monthZeroBased: unknown): Promise<void> {
  await assertPeriodOpen([periodKeyFromPeriod(year, monthZeroBased)]);
}

/** Salt okuma yollarının kullanabileceği tek-dönem sorusu. */
export async function isLockedKey(key: string | null): Promise<boolean> {
  if (!key) return false;
  return isPeriodLocked(key, await getLockState());
}
