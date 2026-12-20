import { db } from "@/db";
import { dbBackups } from "@/db/schema";
import { desc, inArray } from "drizzle-orm";
import { writeBackup } from "@/lib/server/core";
import { lastBackupCheck } from "@/lib/server/backups";
import { denyCrossOrigin } from "@/lib/server/guard";
import { requireUuid } from "@/lib/validate";
import { apiError } from "@/lib/server/api-error";

export const dynamic = "force-dynamic";

/** Yedek listesi (veri hariç). */
export async function GET() {
  try {
    const rows = await db.select({
      id: dbBackups.id, filename: dbBackups.filename, kind: dbBackups.kind,
      recordCounts: dbBackups.recordCounts, createdAt: dbBackups.createdAt,
    }).from(dbBackups).orderBy(desc(dbBackups.createdAt));
    return Response.json({ backups: rows, lastCheck: await lastBackupCheck() });
  } catch (e) {
    return apiError(e, "Yedek listesi alınamadı. Lütfen tekrar deneyin.");
  }
}

/** Elle yedek al. */
export async function POST(request: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(request);
  if (denied) return denied;

  try {
    const res = await writeBackup("MANUAL");
    return Response.json(res);
  } catch (e) {
    return apiError(e, "Yedek kaydedilemedi. Lütfen tekrar deneyin.");
  }
}

export async function DELETE(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const { ids } = await req.json();
    if (!Array.isArray(ids) || !ids.length) return Response.json({ error: "ids gerekli" }, { status: 400 });
    // UUID olmayan bir değer inArray() içinde Postgres'i patlatırdı (ham SQL hatası
    // yerine 400 döner); listede tek geçersiz kayıt bile tüm işlemi durdurur.
    ids.forEach((id) => requireUuid(id, "yedek"));
    await db.delete(dbBackups).where(inArray(dbBackups.id, ids));
    return Response.json({ ok: true });
  } catch (e) {
    return apiError(e, "Yedek silinemedi. Lütfen tekrar deneyin.");
  }
}
