import {
  appRoot,
  autoUpdateInfo,
  checkForUpdates,
  isRunningState,
  isStaleStatus,
  readStatus,
  startUpdater,
  type PendingUpdate,
} from "@/lib/server/update";
import { denyCrossOrigin } from "@/lib/server/guard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function message(error: unknown): string {
  return error instanceof Error ? error.message : "Güncelleme başlatılamadı.";
}

/** Reddedilen güncelleme isteğini sunucu günlüğüne yazar (data/app-error.log). */
function reject(error: string, status: number): Response {
  console.error(`[update/apply] ${status}: ${error}`);
  return Response.json({ error }, { status });
}

/**
 * Güncellemeyi başlatır. İndirme, doğrulama ve dosya değişimi ayrı bir
 * PowerShell sürecinde yapılır; bu istek yalnızca süreci başlatıp döner.
 * İlerleme `GET /api/update/status` ile izlenir.
 */
export async function POST(request: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(request);
  if (denied) return denied;

  let body: { version?: unknown; confirm?: unknown };
  try {
    body = (await request.json()) as { version?: unknown; confirm?: unknown };
  } catch {
    return reject("İstek gövdesi okunamadı.", 400);
  }
  if (body.confirm !== "GÜNCELLE") {
    return reject("Güncelleme için onay metni gerekli.", 400);
  }

  const support = autoUpdateInfo();
  if (!support.supported) {
    return reject(support.reason ?? "Otomatik güncelleme desteklenmiyor.", 409);
  }
  if (!appRoot()) {
    return reject("Kurulum klasörü bulunamadı.", 409);
  }

  const current = readStatus();
  if (isRunningState(current?.state) && !isStaleStatus(current)) {
    return reject("Zaten bir güncelleme sürüyor. Bitmesini bekleyin.", 409);
  }

  try {
    const result = await checkForUpdates();
    if (result.blocked) return reject(result.blocked, 409);
    if (!result.updateAvailable) {
      return reject(`Kurulu sürüm (${result.currentVersion}) zaten güncel.`, 409);
    }
    if (typeof body.version === "string" && body.version !== result.latestVersion) {
      return reject(`Sürüm değişti: en son sürüm artık ${result.latestVersion}. Güncellemeleri yeniden denetleyin.`, 409);
    }
    const pending: PendingUpdate = {
      from: result.currentVersion,
      to: result.latestVersion,
      url: result.package.url,
      sha256: result.package.sha256,
      size: result.package.size ?? undefined,
      fileName: result.package.fileName ?? undefined,
      createdAt: new Date().toISOString(),
    };
    startUpdater(pending);
    return Response.json(
      {
        ok: true,
        version: result.latestVersion,
        message: `${result.latestVersion} sürümü indiriliyor. Uygulama kısa süreliğine kapanıp yeniden açılacak.`,
        statusUrl: "/api/update/status",
      },
      { status: 202, headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return reject(message(error), 502);
  }
}
