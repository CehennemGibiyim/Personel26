/**
 * Dönem kilidi uç noktası.
 *
 *   GET  /api/period-locks → kilit durumu (elle + otomatik kural + fiilen kapalı aylar)
 *   POST /api/period-locks → { month: "2026-11", locked: true } | { autoLockPrevious: true }
 *
 * Bu uç yalnızca **kilit durumunu** yönetir; kilitli dönemin verisini silmez ya
 * da değiştirmez. Yazma uçlarının reddi `src/lib/server/period-lock.ts`
 * içindedir — yani kilit, arayüzde bir düğmenin gizlenmesi değil, sunucu
 * tarafında 423 yanıtıdır.
 */
import { denyCrossOrigin } from "@/lib/server/guard";
import { apiError } from "@/lib/server/api-error";
import { getLockState, isPeriodLocked, setAutoLockPrevious, setPeriodLock } from "@/lib/server/period-lock";
import { periodLabels, periodRange } from "@/lib/periods";

export const dynamic = "force-dynamic";

/** Son 24 ayın anahtarları: arayüz listeyi sunucudan alır (istemci saatiyle oynamayalım). */
function recentPeriodKeys(current: string, count = 24): string[] {
  const [year, month] = current.split("-").map(Number);
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const shifted = new Date(Date.UTC(year, month - 1 - i, 1));
    out.push(`${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

async function payload() {
  const state = await getLockState();
  // Elle kilitlenenler son 24 ayın dışına taşabilir; arayüz onları da görmeli.
  const keys = [...new Set([...recentPeriodKeys(state.current), ...state.locked])];
  return {
    ...state,
    /** Fiilen kilitli olan dönemler (elle + otomatik kural birlikte). */
    effective: keys.filter((key) => isPeriodLocked(key, state)),
    months: keys.map((key) => ({
      key,
      label: periodLabels([key])[0] ?? key,
      locked: isPeriodLocked(key, state),
      explicit: state.locked.includes(key),
      ...periodRange(key),
    })),
  };
}

export async function GET() {
  try {
    return Response.json(await payload(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error, "Dönem kilidi durumu alınamadı. Lütfen tekrar deneyin.");
  }
}

export async function POST(request: Request) {
  const denied = denyCrossOrigin(request);
  if (denied) return denied;

  try {
    const body = (await request.json()) as { month?: unknown; locked?: unknown; autoLockPrevious?: unknown };
    if (typeof body?.autoLockPrevious === "boolean") {
      await setAutoLockPrevious(body.autoLockPrevious);
      return Response.json(await payload());
    }
    if (body?.month === undefined) {
      return Response.json({ error: "month veya autoLockPrevious gerekli." }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }
    const state = await setPeriodLock(body.month, body?.locked !== false);
    if (!state) {
      return Response.json(
        { error: "Dönem anahtarı YYYY-MM biçiminde olmalı (örn. 2026-11)." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    return Response.json(await payload());
  } catch (error) {
    return apiError(error, "Dönem kilidi kaydedilemedi. Lütfen tekrar deneyin.");
  }
}
