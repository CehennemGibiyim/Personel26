/**
 * Sunucu/Windows modunda tek savunma noktası.
 *
 * Next.js 16'da `middleware.ts` yerini `proxy.ts`'e bıraktı ve bu katman
 * **Node.js çalışma zamanında** koşuyor (edge değil). Bu, panelin geri kalanıyla
 * aynı kodu — yani `@/db` üzerinden parola kaydını ve HMAC oturum doğrulamasını —
 * burada kullanabildiğimiz anlamına geliyor. Doğrulama: 19.12.2026 tarihinde
 * standalone sunucuda `src/proxy.ts` üzerinden `select 1` sorgusu koştu
 * (`dbInfo: "calisir"`) ve `/api/bootstrap` çerezsiz istekte 401 döndü.
 *
 * GitHub Pages (statik) sürümünde bu dosya ÇALIŞMAZ — orada aynı karar
 * `src/lib/browser-db/bridge.ts` içinde `decideAccess` çağrısıyla verilir.
 * İki nokta da `src/lib/server/admin.ts` içindeki ortak fonksiyonu kullandığı
 * için kurallar ayrışamaz.
 *
 * Panelin `/` (yönetim ekranı) ve `/personel` (personel sorgu) sayfalarından
 * yalnızca birincisi veri içerir; o sayfanın sunucu tarafı yüklemesi
 * `src/app/page.tsx` içinde ayrıca kontrol edilir.
 */
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

export async function proxy(request: NextRequest) {
  // Preflight (OPTIONS) kararı asıl isteğe bırakılır.
  if (request.method === "OPTIONS") return NextResponse.next();

  // Gövde boyutu **gövde okunmadan** reddedilir: hız sınırı istek *sayısını*
  // sınırlar, tek bir 25 MB'lık JSON gövdeyi değil. (Ayrıntı: src/lib/body-limit.ts)
  const { assertBodySize, PayloadTooLargeError } = await import("@/lib/body-limit");
  try {
    assertBodySize(request, request.nextUrl.pathname);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      return new NextResponse(JSON.stringify({ error: error.message }), {
        status: 413,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
      });
    }
    throw error;
  }

  const { decideAccess } = await import("@/lib/server/admin");
  // Yalnızca yöntem + başlık + url inceleniyor; gövde okunmaz, istek olduğu gibi ilerler.
  const probe = new Request(request.nextUrl.href, {
    method: request.method,
    headers: new Headers(request.headers),
  });
  const denied = await decideAccess(probe);
  if (denied) {
    return new NextResponse(JSON.stringify(await denied.json()), {
      status: denied.status,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/api/:path*"],
};
