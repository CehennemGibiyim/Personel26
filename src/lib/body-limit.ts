/**
 * İstek gövdesi boyut sınırı.
 *
 * **Neden gerekli?** Panelde hız sınırı var (`rate-limit.ts`), ama hız sınırı
 * *istek sayısını* sınırlar; tek bir 25 MB'lık JSON gövde bundan etkilenmez.
 * Ölçüldü (11. tur): `POST /api/personel-lookup` 25 MB gövdeyi alıp çözümledi
 * (yanıt 0,07 s'de mantık hatasıyla 400 oldu — yani gövde **başta okundu**).
 * Kimliksiz bir uçta bunu 25 kez/dk denemek, panelin çalıştığı küçük sunucuyu
 * (Windows kurulumundaki yerel PostgreSQL) bellek/CPU tarafında yorar.
 *
 * Bu modül Node'a özel API kullanmaz (`Request`/`Headers` her iki çalışma
 * yolunda da var), böylece GitHub Pages köprüsü de aynı sayıları görür.
 *
 * Denetim **`Content-Length` başlığı** üzerinden yapılır ve gövde okunmaz:
 * böylece reddedilen istekte belleğe 25 MB almıyoruz. Başlık yoksa (ör.
 * parçalı/seçkisiz aktarım) denetim atlanır; o durumda alan uzunluk
 * sınırları devreye girer — bkz. `validate.ts` · `checkTextFields()`.
 */

/** Varsayılan: panelin yazma istekleri küçük JSON gövdelerdir. */
export const DEFAULT_MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB

/**
 * Bilerek büyük gövde kabul eden uçlar.
 *
 * - `database` / `backup`: geri yükleme yedek dosyasını taşır (personel
 *   fotoğrafları base64 olarak yedeğin içindedir).
 * - `personnel/import`: işlenmemiş Excel/CSV metni ve satır dizisi.
 * - `personnel/avatar`: base64 fotoğraf (kendi sınırı `route.ts` içinde ~600 KB).
 * - `templates`: 60 vardiyalık şablon.
 */
export const BODY_LIMITS: Array<{ prefix: string; maxBytes: number }> = [
  { prefix: "/api/database", maxBytes: 64 * 1024 * 1024 },
  { prefix: "/api/backup", maxBytes: 64 * 1024 * 1024 },
  { prefix: "/api/personnel/import", maxBytes: 32 * 1024 * 1024 },
  { prefix: "/api/personnel/avatar", maxBytes: 2 * 1024 * 1024 },
];

/** Yola göre azami gövde baytı. */
export function maxBodyBytesFor(pathname: string): number {
  const hit = BODY_LIMITS.find((entry) => pathname.startsWith(entry.prefix));
  return hit ? hit.maxBytes : DEFAULT_MAX_BODY_BYTES;
}

/** İnsan okunur boyut ("2 MB" / "655 KB"). */
function humanBytes(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${Math.round(bytes / 1024 / 1024)} MB` : `${Math.round(bytes / 1024)} KB`;
}

/** 413 Üretilen hata: `apiError()` durum kodunu aynen kullanıcıya taşır. */
export class PayloadTooLargeError extends Error {
  readonly status = 413;
  constructor(maxBytes: number) {
    super(`İstek çok büyük (en fazla ${humanBytes(maxBytes)}).`);
    this.name = "PayloadTooLargeError";
  }
}

/**
 * Gövde boyutunu denetler; taşarsa `PayloadTooLargeError` fırlatır.
 *
 * Yalnızca yazma yöntemlerinde çağrılır — GET'in gövdesi yoktur.
 */
export function assertBodySize(request: Request, pathname: string): void {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD") return;
  const declared = Number(request.headers.get("content-length"));
  if (!Number.isFinite(declared) || declared <= 0) return; // başlık yok: alan sınırları yeter
  const max = maxBodyBytesFor(pathname);
  if (declared > max) throw new PayloadTooLargeError(max);
}
