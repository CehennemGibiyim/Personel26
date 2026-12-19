/**
 * Mutating API istekleri için tek kaynak denetimi.
 *
 * Panelde oturum/kullanıcı yok: uygulama kendi bilgisayarında (veya kurum
 * ağındaki sunucuda) tek kullanıcı için çalışıyor. Bu yüzden savunma,
 * isteğin **kaynağını** denetlemektir. Tarayıcı, `Content-Type: text/plain`
 * gibi "simple request" kabul edilen isteklere preflight (OPTIONS) uygulamaz;
 * yani JSON ısrarı tek başına CSRF'yi engellemez. Kaynak denetimi ise
 * `Origin` başlığı üzerinden çalışır ve yabancı sayfaların yazma/silme
 * isteklerini reddeder.
 *
 * Kullanım (route'un ilk satırında, `try` bloğunun dışında da çalışır):
 *
 *   const denied = denyCrossOrigin(request);
 *   if (denied) return denied;
 *
 * `Origin` başlığı yoksa istek aynı kaynaktan gelir ve kabul edilir
 * (bkz. src/lib/server/origin.ts). GitHub Pages sürümünde köprü istekleri
 * `new Request(...)` ile üretildiği için `Origin` taşımaz — bu da doğaldır,
 * veritabanı zaten tarayıcının kendi içinde.
 */
import { isTrustedOrigin } from "./origin";

/** Yabancı kaynaktan gelen işlem isteklerinin ortak yanıtı. */
export const CROSS_ORIGIN_MESSAGE = "Bu kaynaktan işlem yapma izni yok.";

/**
 * İstek reddedilecekse hazır 403 yanıtı, değilse `null` döner.
 * Red kararı sunucu günlüğüne yazılır; kullanıcıya iç bilgi verilmez.
 */
export function denyCrossOrigin(request: Request): Response | null {
  if (isTrustedOrigin(request)) return null;
  const origin = request.headers.get("origin") ?? "(belirsiz)";
  let path = request.url;
  try {
    path = new URL(request.url).pathname;
  } catch {
    /* url tuhaflaşırsa olduğu gibi loglanır */
  }
  console.warn(`[guard] reddedildi: ${request.method} ${path} ← ${origin}`);
  return Response.json(
    { error: CROSS_ORIGIN_MESSAGE },
    { status: 403, headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * `denyCrossOrigin` yanıt vermeyi üstlenmediğinde `Error` fırlatan
 * sözel eşdeğer. Mevcut `try/catch` desenini bozmak istemeyen yerler
 * için tutulur; yeni kod `denyCrossOrigin` kullanmalıdır.
 */
export function requireSameOrigin(request: Request): void {
  if (denyCrossOrigin(request)) throw new Error(CROSS_ORIGIN_MESSAGE);
}
