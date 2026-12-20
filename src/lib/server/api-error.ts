/**
 * Route'lar için ortak hata yanıtı.
 *
 * Üç davranış:
 *   1. `status` taşıyan hatalar (ValidationError, çakışma vb.) kullanıcıya
 *      Türkçe metniyle ve doğru durum koduyla döner.
 *   2. Veritabanı/sürücü hatalarının ham metni (**"Failed query: insert into …"**,
 *      tablo ve kolon adları, PostgreSQL hata ayrıntıları) müşteriye gitmez;
 *      yalnızca sunucu günlüğüne yazılır. Kullanıcı jenerik mesajı görür.
 *   3. Yanıt her zaman JSON'dur: arayüz `res.json()` ile okuduğu için düz
 *      metin "Internal Server Error" kullanıcıya "beklenmeyen hata" olarak
 *      yansıyor ve hatanın üstesinden gelinemiyordu.
 */
import { ValidationError } from "@/lib/validate";

/** Sunucuda kalması gereken, kullanıcıya bir şey kazandırmayan hata izleri. */
const DATABASE_NOISE =
  /failed query|violates|foreign key|unique constraint|check constraint|invalid input syntax|syntax error|does not exist|relation .* does not|deadlock|could not serialize|connection (terminated|refused)|server closed the connection|ECONNREFUSED|timeout exceeded|portal |prepared statement/i;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** Beklenmeyen hatadan kullanıcıya gösterilecek kısa, jenerik mesaj. */
function internalDetail(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  return raw.trim() && !DATABASE_NOISE.test(raw) ? raw.trim().slice(0, 400) : fallback;
}

/**
 * `fallback`: veritabanı hataları için gösterilecek Türkçe mesaj
 * (ör. "Puantaj kaydedilemedi. Lütfen tekrar deneyin.").
 */
export function apiError(error: unknown, fallback: string): Response {
  const status = typeof (error as { status?: unknown })?.status === "number"
    ? (error as { status: number }).status
    : undefined;

  if (error instanceof ValidationError || (status !== undefined && status >= 400 && status < 500)) {
    const message = error instanceof Error ? error.message : fallback;
    // `code`/`periods` taşıyan hatalar (örn. PeriodLockError) makine-okunur
    // alanlarını da döner; arayüz kilitli dönemi kullanıcıya böyle ayırt eder.
    const code = typeof (error as { code?: unknown })?.code === "string" ? (error as { code: string }).code : null;
    const periods = Array.isArray((error as { periods?: unknown })?.periods) ? (error as { periods: string[] }).periods : null;
    return Response.json(
      { error: message, ...(code ? { code } : {}), ...(periods ? { periods } : {}) },
      { status: status ?? 400, headers: NO_STORE },
    );
  }

  const raw = error instanceof Error ? error.message : String(error ?? "");
  if (DATABASE_NOISE.test(raw)) {
    console.error(`[api] ${fallback} :: ${raw.split("\n")[0]}`);
    return Response.json({ error: fallback }, { status: status && status >= 500 ? status : 500, headers: NO_STORE });
  }

  return Response.json({ error: internalDetail(error, fallback) }, { status: status ?? 500, headers: NO_STORE });
}
