import { db } from "@/db";
import { shiftSwapRequests, shiftSchedules } from "@/db/schema";
import { eq, inArray } from "drizzle-orm";
import { syncTimesheetFromSchedules } from "@/lib/server/core";
import { denyCrossOrigin } from "@/lib/server/guard";
import { checkTextFields, requireIsoDate, requireUuid, TEXT_LIMITS } from "@/lib/validate";
import { apiError } from "@/lib/server/api-error";
import { denyLockedDates } from "@/lib/server/period-lock";

/** Talebin işlenecek nöbetlerinin tarihleri (kilit denetimi için). */
async function lockedShiftDates(current: { requesterShiftId?: string | null; targetShiftId?: string | null }): Promise<string[]> {
  const ids = [current.requesterShiftId, current.targetShiftId].filter(Boolean) as string[];
  if (!ids.length) return [];
  const rows = await db.select({ date: shiftSchedules.scheduleDate }).from(shiftSchedules).where(inArray(shiftSchedules.id, ids));
  return rows.map((row) => row.date);
}

export const dynamic = "force-dynamic";

const STATUS_LABEL: Record<string, string> = {
  APPROVED: "onaylanmış", REJECTED: "reddedilmiş", CANCELLED: "vazgeçilmiş",
};

export async function GET() {
  try {
    const rows = await db.select().from(shiftSwapRequests);
    rows.sort((a, b) => (b.createdAt?.toString() ?? "").localeCompare(a.createdAt?.toString() ?? ""));
    return Response.json({ swaps: rows });
  } catch (e) {
    return apiError(e, "Mesai değişimleri alınamadı. Lütfen tekrar deneyin.");
  }
}

export async function POST(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const body = await req.json();
    const { requesterId, requesterShiftId, targetPersonnelId, targetShiftId, swapDate, reason } = body;
    checkTextFields({ reason }, { reason: TEXT_LIMITS.reason });
    if (!requesterId || !swapDate) return Response.json({ error: "Eksik alan" }, { status: 400 });
    requireUuid(requesterId, "personel");
    if (targetPersonnelId) requireUuid(targetPersonnelId, "personel");
    if (requesterShiftId) requireUuid(requesterShiftId, "nöbet kaydı");
    if (targetShiftId) requireUuid(targetShiftId, "nöbet kaydı");
    requireIsoDate(swapDate, "takas tarihi");
    // Dönem kilidi: takas tarihi kapalıysa talep oluşturulamaz.
    const locked = await denyLockedDates([swapDate]);
    if (locked) return locked;
    const rows = await db.insert(shiftSwapRequests).values({
      requesterId, requesterShiftId: requesterShiftId || null,
      targetPersonnelId: targetPersonnelId || null, targetShiftId: targetShiftId || null,
      swapDate, reason: reason ?? null, status: "PENDING",
    }).returning();
    return Response.json({ swap: rows[0] });
  } catch (e) {
    return apiError(e, "Mesai değişimi kaydedilemedi. Lütfen tekrar deneyin.");
  }
}

/** Onaylama: iki vardiya seçildiyse takas, yalnız hedef kişi varsa devir. */
export async function PATCH(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const body = await req.json();
    const { id, action, by } = body;
    if (!id) return Response.json({ error: "id gerekli" }, { status: 400 });
    requireUuid(id, "mesai değişimi");
    const current = (await db.select().from(shiftSwapRequests).where(eq(shiftSwapRequests.id, id)))[0];
    if (!current) return Response.json({ error: "Kayıt bulunamadı" }, { status: 404 });
    // Sonuçlanmış talepler yeniden işlenemez: onaylanmış bir takasın ikinci kez
    // "approve" edilmesi iki vardiyayı yer değiştirip eski durumuna döndürürdü.
    if (current.status !== "PENDING") {
      return Response.json({ error: `Bu talep zaten ${STATUS_LABEL[current.status] ?? current.status}.` }, { status: 409 });
    }
    // Onay, nöbetleri ve puantayı takas tarihinde yeniden yazar.
    const locked = await denyLockedDates([current.swapDate]);
    if (locked) return locked;

    const now = new Date();

    if (action === "approve") {
      const touched: Array<[string, string]> = [];
      // swapDate ile nöbetin kendi tarihi farklıysa (eski kayıt) etki edilen
      // her dönem denetlenir.
      const shiftDates = await lockedShiftDates(current);
      const shiftLock = await denyLockedDates([current.swapDate, ...shiftDates]);
      if (shiftLock) return shiftLock;
      if (current.requesterShiftId && current.targetShiftId) {
        const a = (await db.select().from(shiftSchedules).where(eq(shiftSchedules.id, current.requesterShiftId)))[0];
        const b = (await db.select().from(shiftSchedules).where(eq(shiftSchedules.id, current.targetShiftId)))[0];
        if (a && b) {
          await db.update(shiftSchedules).set({ personnelId: b.personnelId, updatedAt: now }).where(eq(shiftSchedules.id, a.id));
          await db.update(shiftSchedules).set({ personnelId: a.personnelId, updatedAt: now }).where(eq(shiftSchedules.id, b.id));
          touched.push([a.personnelId, a.scheduleDate], [b.personnelId, b.scheduleDate]);
        }
      } else if (current.requesterShiftId && current.targetPersonnelId) {
        const a = (await db.select().from(shiftSchedules).where(eq(shiftSchedules.id, current.requesterShiftId)))[0];
        if (a) {
          touched.push([a.personnelId, a.scheduleDate]);
          await db.update(shiftSchedules).set({ personnelId: current.targetPersonnelId, updatedAt: now }).where(eq(shiftSchedules.id, a.id));
          touched.push([current.targetPersonnelId, a.scheduleDate]);
        }
      }
      const uniq = new Map(touched.map(t => [`${t[0]}|${t[1]}`, t]));
      for (const [pid, dt] of uniq.values()) await syncTimesheetFromSchedules(pid, dt);
      const rows = await db.update(shiftSwapRequests).set({
        status: "APPROVED", decidedBy: by ?? null, decidedAt: now,
      }).where(eq(shiftSwapRequests.id, id)).returning();
      return Response.json({ swap: rows[0] });
    }

    if (action === "reject" || action === "cancel") {
      const rows = await db.update(shiftSwapRequests).set({
        status: action === "reject" ? "REJECTED" : "CANCELLED", decidedBy: by ?? null, decidedAt: now,
      }).where(eq(shiftSwapRequests.id, id)).returning();
      return Response.json({ swap: rows[0] });
    }
    return Response.json({ error: "Geçersiz aksiyon" }, { status: 400 });
  } catch (e) {
    return apiError(e, "Mesai değişimi güncellenemedi. Lütfen tekrar deneyin.");
  }
}

export async function DELETE(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const { id } = await req.json();
    if (!id) return Response.json({ error: "id gerekli" }, { status: 400 });
    requireUuid(id, "mesai değişimi");
    await db.delete(shiftSwapRequests).where(eq(shiftSwapRequests.id, id));
    return Response.json({ ok: true });
  } catch (e) {
    return apiError(e, "Mesai değişimi silinemedi. Lütfen tekrar deneyin.");
  }
}
