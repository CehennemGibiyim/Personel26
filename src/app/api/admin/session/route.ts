/**
 * Yönetici oturumu uç noktası.
 *
 *   GET    /api/admin/session  → { enabled, authenticated, expiresAt? }
 *   POST   /api/admin/session  → { password } ile giriş; 200 + çerez
 *   DELETE /api/admin/session  → oturumu kapatır
 *
 * `P26_ADMIN_PASSWORD` ortam değişkeni: panelde hiç parola kaydı yokken bu
 * değişken tanımlıysa, ilk giriş denemesinde parola olarak kabul edilir ve
 * otomatik olarak veritabanına (PBKDF2 özeti) taşınır. Böylece sunucu
 * kurulumunda "parolayı ayarlardan gir" adımı atlanabilir; panelde düz metin
 * parola saklanmamış olur. Değişken kaldırılınca parola veritabanında kalır.
 */
import { denyCrossOrigin } from "@/lib/server/guard";
import { clientKey, createRateLimiter, envNumber } from "@/lib/server/rate-limit";
import { authStatus, getAdminRecord, revokeSession, sessionCookieFor, setCredential, startSession } from "@/lib/server/admin";
import { clearSessionCookieHeader, createCredential, type AdminRecord } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

/** Kaba kuvvet denemesini yavaşlatır: 15 dakikada 10 yanlış deneme. */
const loginLimiter = createRateLimiter(envNumber("P26_LOGIN_RATE_LIMIT", 10), 15 * 60 * 1000);

async function bootstrapFromEnv(): Promise<AdminRecord> {
  const record = await getAdminRecord();
  const fromEnv = (globalThis.process?.env?.P26_ADMIN_PASSWORD ?? "").trim();
  if (record.credential || !fromEnv) return record;
  const credential = await createCredential(fromEnv);
  await setCredential(credential);
  return { credential: (await getAdminRecord()).credential ?? credential };
}

export async function GET(request: Request) {
  try {
    await bootstrapFromEnv();
    return Response.json(await authStatus(request), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ enabled: false, authenticated: true }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}

export async function POST(request: Request) {
  const denied = denyCrossOrigin(request);
  if (denied) return denied;

  try {
    const body = (await request.json()) as { password?: unknown };
    const password = typeof body?.password === "string" ? body.password : "";
    const record = await bootstrapFromEnv();

    // Kilit tanımlı değilse giriş anlamsız: paneller zaten açık çalışıyor.
    if (!record.credential) {
      return Response.json({ error: "Yönetici parolası tanımlı değil. Ayarlar → Güvenlik bölümünden belirleyin." }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }

    const key = clientKey(request, "admin-login");
    const limit = loginLimiter.peek(key);
    if (!limit.allowed) {
      return Response.json(
        { error: `Çok fazla yanlış deneme. ${limit.retryAfterSec} saniye sonra tekrar deneyin.` },
        { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": String(limit.retryAfterSec) } },
      );
    }

    const result = await startSession(password);
    if (!result.ok || !result.token) {
      // Sayaç yalnızca hatada ilerler: doğru giriş kilitlenmeye yol açmamalı.
      loginLimiter.record(key);
      return Response.json({ error: "Parola hatalı." }, { status: 401, headers: { "Cache-Control": "no-store" } });
    }
    return Response.json({ ok: true, token: result.token, expiresAt: result.expiresAt }, { headers: sessionCookieFor(result.token) });
  } catch {
    return Response.json({ error: "Giriş isteği işlenemedi." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
}

export async function DELETE(request: Request) {
  const denied = denyCrossOrigin(request);
  if (denied) return denied;
  // Çerez silmek tek başına yetmez: çerez kopyalanmışsa sunucu etiketi
  // reddetmeye devam etmelidir. Etiket bellek içi iptal listesine alınır.
  await revokeSession(request);
  return Response.json({ ok: true }, {
    headers: { "Cache-Control": "no-store", "Set-Cookie": clearSessionCookieHeader() },
  });
}
