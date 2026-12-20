"use client";
/**
 * Dönem kilidi — istemci tarafı durum ve kanca.
 *
 * Kilit bilgesi tek noktadan (`GET /api/period-locks`) okunur ve modül
 * önbelleğinde tutulur: Puantaj, Nöbet ve Ayarlar aynı yanıtı paylaşır.
 * Ayarlar sekmesi kilidi değiştirdiğinde `p26:period-locks` olayı yayınlanır,
 * böylece açık ekranlar yeniden yüklemeden banner'ı günceller.
 *
 * Önbellek yalnızca **gösterim** içindir: asıl engel sunucudadır (423). Yani
 * banner gecikirse bile kilitli döneme yazılamaz.
 */
import { useCallback, useEffect, useState } from "react";
import { isPeriodKey } from "@/lib/periods";

/** Şeritlerin (Puantaj/Nöbet) ihtiyaç duyduğu dar durum. */
export type PeriodLockState = {
  locked: string[];
  autoLockPrevious: boolean;
  current: string;
  effective: string[];
};

/** Ay listesi: yalnızca Ayarlar → Dönem Kilidi sekmesi tam yükü kullanır. */
export type PeriodLockMonth = { key: string; label: string; locked: boolean; explicit: boolean };
export type PeriodLockDetail = PeriodLockState & { months: PeriodLockMonth[] };

/** Ayarlar sekmesi kilit değiştirdiğinde yayınlanan olay adı. */
export const PERIOD_LOCK_EVENT = "p26:period-locks";

let cache: PeriodLockState | null = null;
let inflight: Promise<PeriodLockState | null> | null = null;

/** `year` + 0 tabanlı `month` → `YYYY-MM` anahtarı (panel API'si 0 tabanlı). */
export function periodKeyOf(year: number, monthZeroBased: number): string {
  const key = `${year}-${String(Number(monthZeroBased) + 1).padStart(2, "0")}`;
  return isPeriodKey(key) ? key : "";
}

/** Kilidi olmayan kurulumda gereksiz istek atmayalım: varsayılan boş durum. */
const EMPTY: PeriodLockState = { locked: [], autoLockPrevious: false, current: "", effective: [] };

export async function fetchPeriodLocks(force = false): Promise<PeriodLockState | null> {
  if (cache && !force) return cache;
  if (inflight && !force) return inflight;
  inflight = (async () => {
    try {
      const res = await fetch("/api/period-locks", { cache: "no-store" });
      if (!res.ok) return null;
      const data = await res.json();
      cache = {
        locked: Array.isArray(data?.locked) ? data.locked.filter(isPeriodKey) : [],
        autoLockPrevious: data?.autoLockPrevious === true,
        current: typeof data?.current === "string" ? data.current : "",
        effective: Array.isArray(data?.effective) ? data.effective.filter(isPeriodKey) : [],
      };
      return cache;
    } catch {
      return null;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** Veriyi dar duruma indirger (bilinmeyen alanlar önbelleğe girmez). */
function toState(data: Record<string, unknown> | null): PeriodLockState | null {
  if (!data || typeof data !== "object") return null;
  return {
    locked: Array.isArray(data.locked) ? data.locked.filter(isPeriodKey) : [],
    autoLockPrevious: data.autoLockPrevious === true,
    current: typeof data.current === "string" ? data.current : "",
    effective: Array.isArray(data.effective) ? data.effective.filter(isPeriodKey) : [],
  };
}

/**
 * Ayarlar sekmesi için TAM yanıt (24 aylık liste dâhil).
 *
 * Neden ayrı fonksiyon: paylaşılan önbellek bilinçli olarak dar tutuldu —
 * Puantaj/Nöbet şeritleri üç alan okuyor. 8. turda bu ayrım yapılmayınca
 * sekme listeyi önbellekten almaya çalıştı ve boş kaldı (CI Chrome koşusu
 * "Dönem kilidi sekmesi 24 ay listeliyor" kontrolünde yakaladı).
 */
export async function fetchPeriodLockDetail(): Promise<PeriodLockDetail | null> {
  try {
    const res = await fetch("/api/period-locks", { cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    const state = toState(data);
    if (!state) return null;
    const months = Array.isArray(data?.months)
      ? (data.months as PeriodLockMonth[]).filter((row) => isPeriodKey(row?.key))
      : [];
    return { ...state, months };
  } catch {
    return null;
  }
}

/** Kilidi güncelle ve açık ekranları bilgilendir. */
export async function updatePeriodLock(body: Record<string, unknown>): Promise<{ ok: boolean; state: PeriodLockState | null; error?: string }> {
  try {
    const res = await fetch("/api/period-locks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, state: cache, error: data?.error ?? "Dönem kilidi kaydedilemedi." };
    cache = toState(data);
    globalThis.dispatchEvent?.(new CustomEvent(PERIOD_LOCK_EVENT));
    return { ok: true, state: cache };
  } catch {
    return { ok: false, state: cache, error: "Dönem kilidi kaydedilemedi." };
  }
}

/** Bir dönemin fiili kilidi var mı? (elle + otomatik kural) */
export function isLockedBy(state: PeriodLockState | null, key: string): boolean {
  if (!key || !state) return false;
  return state.effective.includes(key);
}

/**
 * Kanca: `year`/`month` (0 tabanlı) için kilit durumu.
 * Kilit hiç yoksa istek atılmaz (boş durum döner).
 */
export function usePeriodLock(year: number, month: number) {
  // Başlangıç değeri modül önbelleğinden gelir; efekt gövdesinde eşzamanlı
  // setState çağrılmaz (react-hooks/set-state-in-effect) — güncelleme yalnız
  // Promise çözüldüğünde uygulanır.
  const [state, setState] = useState<PeriodLockState | null>(cache);
  const apply = useCallback((next: PeriodLockState | null) => setState(next ?? EMPTY), []);
  const refresh = useCallback(() => { void fetchPeriodLocks(true).then(apply); }, [apply]);
  useEffect(() => {
    if (!cache) void fetchPeriodLocks().then(apply);
  }, [apply]);
  useEffect(() => {
    const handler = () => { void fetchPeriodLocks(true).then(apply); };
    globalThis.addEventListener?.(PERIOD_LOCK_EVENT, handler);
    return () => globalThis.removeEventListener?.(PERIOD_LOCK_EVENT, handler);
  }, [apply]);
  const key = periodKeyOf(year, month);
  return { key, state, locked: isLockedBy(state, key), refresh };
}
