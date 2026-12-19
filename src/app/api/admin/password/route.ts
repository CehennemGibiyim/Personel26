/**
 * Yönetici parolasını belirleme/değiştirme/kaldırma uç noktası.
 *
 *   POST /api/admin/password  { current?: string, next: string | null }
 *
 * Kurallar:
 *  • Henüz parola tanımlı **değilse** (kilit kapalı) yeni parola doğrudan
 *    belirlenebilir: panel bu durumda zaten herkese açık çalıştığı için
 *    "kilitli olmadan kilidi açma" adımı başka türlü kurulamaz.
 *  • Parola tanımlıysa geçerli bir yönetici oturumu ZORUNLUDUR; ayrıca
 *    `current` olarak eski parolanın doğrulanması istenir (çerez çalınsa bile
 *    parolasız parola değiştirilemesin).
 *  • `next: null` kilidi kaldırır (yönetici oturumu + `current` gerekir).
 *  • Düz metin parola hiçbir yerde saklanmaz; yalnızca PBKDF2-SHA256 özeti.
 */
import { denyCrossOrigin } from "@/lib/server/guard";
import { requireAdminSession, getAdminRecord, setCredential } from "@/lib/server/admin";
import { createCredential, passwordProblem, verifyCredential, MIN_PASSWORD_LENGTH } from "@/lib/admin-auth";
import { clientKey, createRateLimiter, envNumber } from "@/lib/server/rate-limit";

export const dynamic = "force-dynamic";

const limiter = createRateLimiter(envNumber("P26_PASSWORD_RATE_LIMIT", 5), 10 * 60 * 1000);

export async function POST(request: Request) {
  const denied = denyCrossOrigin(request);
  if (denied) return denied;

  // Kilit açıksa önce oturum doğrulanmalı.
  const unauthorized = await requireAdminSession(request);
  if (unauthorized) return unauthorized;

  try {
    const body = (await request.json()) as { current?: unknown; next?: unknown };
    const next = body?.next === null ? null : typeof body?.next === "string" ? body.next : undefined;
    const current = typeof body?.current === "string" ? body.current : "";
    const { credential } = await getAdminRecord();

    if (next === undefined) {
      return Response.json({ error: "Yeni parola gönderilmedi (kaldırmak için next: null)." }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }

    const key = clientKey(request, "admin-password");
    const limit = limiter.peek(key);
    if (!limit.allowed) {
      return Response.json(
        { error: `Çok fazla deneme. ${limit.retryAfterSec} saniye sonra tekrar deneyin.` },
        { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": String(limit.retryAfterSec) } },
      );
    }

    // Zaten bir parola varsa eskisi doğrulanmadan değiştirilemez/ kaldırılamaz.
    if (credential) {
      if (!(await verifyCredential(current, credential))) {
        limiter.record(key);
        return Response.json({ error: "Mevcut parola hatalı." }, { status: 401, headers: { "Cache-Control": "no-store" } });
      }
      if (next === null) {
        await setCredential(null);
        return Response.json({ ok: true, enabled: false, message: "Yönetici parolası kaldırıldı." }, { headers: { "Cache-Control": "no-store" } });
      }
    }

    if (next === null) {
      return Response.json({ ok: true, enabled: false, message: "Zaten parola tanımlı değildi." }, { headers: { "Cache-Control": "no-store" } });
    }

    const problem = passwordProblem(next);
    if (problem) {
      // Kurala uymayan parola da bir "hatalı deneme" sayılmaz: kullanıcı kendi
      // parolasını düzeltirken kilitlenmemeli.
      return Response.json({ error: problem }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }

    // Parola değişimi mevcut oturumları düşürür (yeni imza sırrı üretilir).
    await setCredential(await createCredential(next));
    return Response.json({
      ok: true,
      enabled: true,
      message: credential ? "Parola güncellendi." : `Yönetici parolası tanımlandı. Panel artık ${MIN_PASSWORD_LENGTH}+ karakterli parola ile açılacak.`,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Parola isteği işlenemedi." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
}
