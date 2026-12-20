import {
  autoBackupOnClose,
  backupFolderInfo,
  createFolderBackup,
  openBackupFolder,
  restoreFolderBackup,
  setBackupFolder,
} from "@/lib/server/backup-folder";
import { mirrorStatus, runBackupMirror, setMirrorFolder } from "@/lib/server/backup-mirror";
import { recordBackupCheck } from "@/lib/server/backups";
import { logActivity } from "@/lib/server/settings";
import { denyCrossOrigin } from "@/lib/server/guard";
import { apiError } from "@/lib/server/api-error";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Kurulum klasöründeki yedekler, klasör yolu, destek ve harici kopya durumu. */
export async function GET() {
  try {
    // Harici kopya durumu ayarlardan okunur (veritabanı yoksa bile çökmesin).
    let mirror: Awaited<ReturnType<typeof mirrorStatus>> =
      { configured: false, folder: null, exists: false, last: null };
    try {
      mirror = await mirrorStatus();
    } catch {
      // Ayar satırı okunamazsa kart yine açılsın: hedef "bilinmiyor" kalır.
    }
    return Response.json({ ...backupFolderInfo(), mirror });
  } catch (e) {
    return apiError(e, "Yedek klasörü bilgisi alınamadı. Lütfen tekrar deneyin.");
  }
}

/**
 * `create`: elle SQL yedeği · `close`: kapanışta otomatik yedek (15 dk sınırı)
 * `restore`: seçilen SQL yedeğini geri yükle · `open`: yedek klasörünü aç
 * `set-folder` / `reset-folder`: yedek klasörünü değiştir / varsayılana döndür.
 */
export async function POST(request: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(request);
  if (denied) return denied;

  try {
    const body = await request.json().catch(() => ({} as Record<string, unknown>));
    const action = String(body?.action ?? "");
    if (action === "open") {
      openBackupFolder();
      return Response.json({ ok: true });
    }
    if (action === "check") {
      // Kesik .sql tespiti: pg_dump son satırı yoksa dosya yarım yazılmıştır.
      // Yalnızca kuyruk okunduğu için yüzlerce MB'lık yedeklerde de ucuzdur.
      const info = backupFolderInfo();
      const truncated = info.files.filter((file) => !file.complete).map((file) => file.name);
      const at = new Date().toISOString();
      // checked/ok/failed korundu: bu uç yalnız .sql kısmını günceller.
      await recordBackupCheck({ at, filesChecked: info.files.length, truncatedFiles: truncated });
      await logActivity(
        "BACKUP_CHECK",
        truncated.length
          ? `${info.files.length} SQL yedeği denetlendi, ${truncated.length} dosya eksik yazılmış: ${truncated.join(", ")}`
          : `${info.files.length} SQL yedeği denetlendi, hepsi tam.`,
      );
      return Response.json({
        at,
        checked: info.files.length,
        ok: info.files.length - truncated.length,
        truncated,
        files: info.files.map((file) => ({ name: file.name, size: file.size, complete: file.complete })),
      }, { headers: { "Cache-Control": "no-store" } });
    }
    if (action === "set-mirror") {
      // Hedef klasör: mutlak yol. Boş/null hedefi kaldırır (kopyalar silinmez).
      const folder = typeof body?.folder === "string" && body.folder.trim() ? body.folder : null;
      const result = await setMirrorFolder(folder);
      return Response.json({ ok: true, ...result, mirror: await mirrorStatus() }, { headers: { "Cache-Control": "no-store" } });
    }
    if (action === "mirror") {
      const limit = Number(body?.limit);
      const { summary, outcomes } = await runBackupMirror({
        limit: Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : undefined,
      });
      return Response.json({ ok: true, summary, outcomes }, { headers: { "Cache-Control": "no-store" } });
    }
    if (action === "create") {
      const result = await createFolderBackup();
      return Response.json({ ok: true, ...result, ...backupFolderInfo() });
    }
    if (action === "set-folder") {
      const folder = typeof body?.folder === "string" ? body.folder : "";
      const info = setBackupFolder(folder);
      return Response.json({ ok: true, ...info });
    }
    if (action === "reset-folder") {
      const info = setBackupFolder(null);
      return Response.json({ ok: true, ...info });
    }
    if (action === "close") {
      const result = await autoBackupOnClose();
      return Response.json({ ok: true, ...result });
    }
    if (action === "restore") {
      const fileName = String(body?.fileName ?? "");
      if (!fileName) return Response.json({ error: "Geri yüklenecek yedek seçilmedi." }, { status: 400 });
      const result = await restoreFolderBackup(fileName);
      return Response.json({ ok: true, ...result, ...backupFolderInfo() });
    }
    return Response.json({ error: "Geçersiz yedek işlemi." }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Yedek işlemi başarısız.";
    if (/izni yok|izin yok/i.test(message)) return Response.json({ error: message }, { status: 403 });
    if (/Geçersiz|seçilmedi|seçili değil|boş|Tam klasör|yazılamadı|olamaz|çok uzun|mutlak/i.test(message)) return Response.json({ error: message }, { status: 400 });
    const unsupported = /yalnızca Windows|bulunamadı|belirlenemedi|desteklenmiyor/i.test(message);
    return Response.json({ error: message }, { status: unsupported ? 409 : 500 });
  }
}
