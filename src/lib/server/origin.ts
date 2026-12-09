/**
 * Panelden gelen isteklerin kaynağını denetler.
 *
 * Next.js, istek adresini (request.url) pencerenin adresiyle her zaman aynı
 * yazmaz: panel `http://127.0.0.1:3210` üzerinden açılsa da istek adresi
 * `http://localhost:3210` olabilir. Bu yüzden yerel adlar (localhost,
 * 127.0.0.1, ::1) aynı bağlantı noktasında aynı kaynak sayılır. Dışarıdan
 * gelen kaynaklar reddedilir.
 */

function parseHost(value: string | null | undefined): { hostname: string; port: string } | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return {
      hostname: url.hostname.toLowerCase().replace(/^\[|\]$/g, ""),
      port: url.port || (url.protocol === "https:" ? "443" : "80"),
    };
  } catch {
    return null;
  }
}

function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname.startsWith("127.");
}

/** İsteğin kendi adresleri: request.url, Host ve varsa X-Forwarded-Host. */
function requestHosts(request: Request): { hostname: string; port: string }[] {
  const values = [
    request.url,
    request.headers.get("host") ? `http://${request.headers.get("host")}` : null,
    request.headers.get("x-forwarded-host")?.split(",")[0].trim()
      ? `http://${request.headers.get("x-forwarded-host")!.split(",")[0].trim()}`
      : null,
  ];
  return values.map(parseHost).filter((value): value is { hostname: string; port: string } => value !== null);
}

/**
 * `Origin` başlığı yoksa istek aynı kaynaktan gelir (tarayıcı bu başlığı her
 * istekte göndermez). Başlık varsa yerel ad ve bağlantı noktası eşleşmelidir.
 */
export function isTrustedOrigin(request: Request): boolean {
  const originHeader = request.headers.get("origin");
  if (!originHeader) return true;
  const origin = parseHost(originHeader);
  if (!origin) return false;
  return requestHosts(request).some(host => {
    if (host.hostname === origin.hostname) return true;
    // localhost ↔ 127.0.0.1 farkı: aynı makinedeki aynı bağlantı noktası.
    return host.port === origin.port && isLoopback(host.hostname) && isLoopback(origin.hostname);
  });
}
