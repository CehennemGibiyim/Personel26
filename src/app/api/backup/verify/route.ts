import { db } from "@/db";
import { dbBackups } from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import { denyCrossOrigin } from "@/lib/server/guard";
import { apiError } from "@/lib/server/api-error";
import { verifyBackupPayload, verifyBackupRows } from "@/lib/server/verify-backup";
import { recordBackupCheck } from "@/lib/server/backups";
import { logActivity } from "@/lib/server/settings";
import { requireUuid } from "@/lib/validate";

export const dynamic = "force-dynamic";

/** Denetlenecek yedek üst sınırı: liste sayfası tüm yedekleri birden doğrular. */
const MAX_BACKUPS = 60;

/**
 * Depodaki JSON yedeklerini **gerçek yükleyici doğrulayıcıdan** geçirir:
 * `validateBackup()` geri yüklemede kullanılan fonksiyondur, yani burada
 * "uygun" diyen bir yedek geri yüklemede de aynı denetimden geçer. Ek olarak
 * kayıt sayıları (`record_counts`), foreign key bütünlüğü ve izin tarih
 * aralığı denetlenir — yarıda kesilmiş veya elle kırpılmış yedekler böyle
 * ortaya çıkar, geri yükleme gecesinde değil.
 *
 * Dosya (`.sql`) yedekleri burada denetlenmez: onun okuması sunucuya özgüdür
 * ve bu rota GitHub Pages köprüsünde tarayıcıda koşar. Kesik `.sql` tespiti
 * `POST /api/backup/folder {action:"check"}` içindedir; arayüz ikisini birlikte
 * gösterir.
 */
export async function POST(request: Request) {
  const denied = denyCrossOrigin(request);
  if (denied) return denied;

  try {
    const body = await request.json().catch(() => ({}) as Record<string, unknown>);
    const limitRaw = Number(body?.limit);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), MAX_BACKUPS) : MAX_BACKUPS;

    // Satır içi denetim: diske indirilmiş bir yedek dosyası geri yükleme
    // seçilmeden önce burada sorgulanır (veritabanına yazılmaz, özet bozulmaz).
    if (body?.data !== undefined) {
      const verdict = verifyBackupPayload(body.data, body?.recordCounts ?? null);
      await logActivity(
        "BACKUP_CHECK",
        verdict.ok
          ? `Dosya denetlendi (${String(body?.filename ?? "?")}): ${verdict.summary}`
          : `Dosya bozuk (${String(body?.filename ?? "?")}): ${verdict.summary}`,
      );
      return Response.json({ inline: true, ok: verdict.ok, verdict }, { headers: { "Cache-Control": "no-store" } });
    }

    const columns = { id: dbBackups.id, filename: dbBackups.filename, kind: dbBackups.kind, recordCounts: dbBackups.recordCounts };
    const rows = body?.id
      ? await db.select({ ...columns, data: dbBackups.data }).from(dbBackups)
          .where(eq(dbBackups.id, requireUuid(String(body.id), "yedek"))).limit(1)
      : await db.select({ ...columns, data: dbBackups.data }).from(dbBackups)
          .orderBy(desc(dbBackups.createdAt)).limit(limit);

    if (body?.id && !rows.length) {
      return Response.json({ error: "Yedek bulunamadı." }, { status: 404, headers: { "Cache-Control": "no-store" } });
    }

    const results = verifyBackupRows(rows);
    const ok = results.filter((row) => row.ok).length;
    const failed = results.length - ok;
    const at = new Date().toISOString();

    // Özet kaydedilir; ".sql" dosyalarının kesik olup olmadığı ayrı uçta
    // (backup/folder · check) yazılır — burası tarayıcıda da koşuyor.
    await recordBackupCheck({ at, checked: results.length, ok, failed });
    await logActivity(
      "BACKUP_CHECK",
      failed
        ? `${results.length} yedek denetlendi, ${failed} tanesinde sorun bulundu.`
        : `${results.length} yedek denetlendi, sorunsuz.`,
    );

    return Response.json({ at, checked: results.length, ok, failed, results }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error, "Yedekler doğrulanamadı. Lütfen tekrar deneyin.");
  }
}
