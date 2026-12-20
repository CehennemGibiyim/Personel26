import { db } from "@/db";
import { shiftTemplates } from "@/db/schema";
import { eq, desc } from "drizzle-orm";
import { denyCrossOrigin } from "@/lib/server/guard";
import { checkTextFields, requireTemplateSlots, requireUuid, TEXT_LIMITS } from "@/lib/validate";
import { apiError } from "@/lib/server/api-error";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const rows = await db.select().from(shiftTemplates).orderBy(desc(shiftTemplates.createdAt));
    return Response.json({ templates: rows });
  } catch (e) {
    return apiError(e, "Şablonlar alınamadı. Lütfen tekrar deneyin.");
  }
}

export async function POST(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const { departmentId, name, slots } = await req.json();
    if (!name?.trim()) return Response.json({ error: "Şablon adı gerekli" }, { status: 400 });
    checkTextFields({ name }, { name: TEXT_LIMITS.templateName }, { name: "Şablon adı" });
    // Vardiya saatleri yazarken denetlenir: şablon "İşle" dediğinde bu değerler
    // doğrudan nöbet sütunlarına ve oradan puantaja taşınır.
    const clean = requireTemplateSlots(slots);
    const rows = await db.insert(shiftTemplates).values({
      departmentId: departmentId ?? null,
      name: name.trim(),
      shiftCount: clean.length,
      slots: clean,
    }).returning();
    return Response.json({ template: rows[0] });
  } catch (e) {
    return apiError(e, "Şablon kaydedilemedi. Lütfen tekrar deneyin.");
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
    requireUuid(id, "şablon");
    const patch: Record<string, unknown> = {};
    if (fields.name !== undefined) patch.name = fields.name;
    checkTextFields(patch, { name: TEXT_LIMITS.templateName }, { name: "Şablon adı" });
    if (fields.slots !== undefined) {
      const clean = requireTemplateSlots(fields.slots);
      patch.slots = clean;
      patch.shiftCount = clean.length;
    }
    if (fields.departmentId !== undefined) patch.departmentId = fields.departmentId;
    const rows = await db.update(shiftTemplates).set(patch).where(eq(shiftTemplates.id, id)).returning();
    if (!rows[0]) return Response.json({ error: "Şablon bulunamadı" }, { status: 404 });
    return Response.json({ template: rows[0] });
  } catch (e) {
    return apiError(e, "Şablon güncellenemedi. Lütfen tekrar deneyin.");
  }
}

export async function DELETE(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const { id } = await req.json();
    if (!id) return Response.json({ error: "id gerekli" }, { status: 400 });
    requireUuid(id, "şablon");
    await db.delete(shiftTemplates).where(eq(shiftTemplates.id, id));
    return Response.json({ ok: true });
  } catch (e) {
    return apiError(e, "Şablon silinemedi. Lütfen tekrar deneyin.");
  }
}
