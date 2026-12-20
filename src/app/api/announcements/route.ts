import { db } from "@/db";
import { announcements } from "@/db/schema";
import { eq, desc } from "drizzle-orm";
import { denyCrossOrigin } from "@/lib/server/guard";
import { checkTextFields, requireUuid, TEXT_LIMITS } from "@/lib/validate";
import { apiError } from "@/lib/server/api-error";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const rows = await db.select().from(announcements).orderBy(desc(announcements.createdAt));
    return Response.json({ announcements: rows });
  } catch (e) {
    return apiError(e, "Duyurular alınamadı. Lütfen tekrar deneyin.");
  }
}

export async function POST(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const { departmentId, title, body, kind, createdBy } = await req.json();
    if (!title?.trim() || !body?.trim()) return Response.json({ error: "Başlık ve içerik gerekli" }, { status: 400 });
    // Ölçüldü: 200.000 karakterlik duyuru metni kabul ediliyor ve her duyuru
    // listesinde baştan dönüyordu.
    checkTextFields({ title, body, createdBy }, {
      title: TEXT_LIMITS.announcementTitle,
      body: TEXT_LIMITS.announcementBody,
      createdBy: TEXT_LIMITS.personRef,
    }, { body: "Duyuru metni" });
    const rows = await db.insert(announcements).values({
      departmentId: departmentId || null,
      title: title.trim(), body: body.trim(),
      kind: ["INFO", "WARNING", "URGENT"].includes(kind) ? kind : "INFO",
      createdBy: createdBy ?? null,
    }).returning();
    return Response.json({ announcement: rows[0] });
  } catch (e) {
    return apiError(e, "Duyuru kaydedilemedi. Lütfen tekrar deneyin.");
  }
}

export async function PATCH(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const body = await req.json();
    const { id, ...fields } = body;
    if (!id) return Response.json({ error: "id gerekli" }, { status: 400 });
    requireUuid(id, "duyuru");
    if (!id) return Response.json({ error: "id gerekli" }, { status: 400 });
    const patch: Record<string, unknown> = {};
    for (const k of ["title", "body", "kind", "departmentId"]) if (k in fields) patch[k] = fields[k];
    checkTextFields(patch, {
      title: TEXT_LIMITS.announcementTitle,
      body: TEXT_LIMITS.announcementBody,
    }, { body: "Duyuru metni" });
    const rows = await db.update(announcements).set(patch).where(eq(announcements.id, id)).returning();
    return Response.json({ announcement: rows[0] });
  } catch (e) {
    return apiError(e, "Duyuru güncellenemedi. Lütfen tekrar deneyin.");
  }
}

export async function DELETE(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const { id } = await req.json();
    if (!id) return Response.json({ error: "id gerekli" }, { status: 400 });
    requireUuid(id, "duyuru");
    if (!id) return Response.json({ error: "id gerekli" }, { status: 400 });
    await db.delete(announcements).where(eq(announcements.id, id));
    return Response.json({ ok: true });
  } catch (e) {
    return apiError(e, "Duyuru silinemedi. Lütfen tekrar deneyin.");
  }
}
