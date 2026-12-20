import { db } from "@/db";
import { timesheetEntries, shiftSchedules, weeklyOverrides, leaveRequests } from "@/db/schema";
import { eq, and, gte, lte, inArray } from "drizzle-orm";
import { denyCrossOrigin } from "@/lib/server/guard";
import { parsePeriod, parseTimesheetHours, requireIsoDate, requireUuid } from "@/lib/validate";
import { apiError } from "@/lib/server/api-error";
import { denyLockedDates } from "@/lib/server/period-lock";

export const dynamic = "force-dynamic";

/** Aylık puantaj verisi: girişler + nöbet kayıtları + haftalık manuel düzeltmeler. */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const ids = (url.searchParams.get("personnel") ?? "").split(",").filter(x => UUID_RE.test(x));
    const deptId = url.searchParams.get("dept") ?? "";
    if (!ids.length) return Response.json({ entries: [], schedules: [], overrides: [], approvedLeaves: [] });
    // Sorgulanacak personel varsa dönem doğrulanır: bozuk yıl/ay, Postgres'te
    // "invalid input syntax for date" yerine anlaşılır bir 400 üretir.
    const { year, month } = parsePeriod(url.searchParams.get("year"), url.searchParams.get("month"));
    const dim = new Date(year, month + 1, 0).getDate();
    const startD = `${year}-${String(month + 1).padStart(2, "0")}-01`;
    const endD = `${year}-${String(month + 1).padStart(2, "0")}-${String(dim).padStart(2, "0")}`;
    const [entries, schedules, overrides, leaves] = await Promise.all([
      db.select().from(timesheetEntries).where(and(inArray(timesheetEntries.personnelId, ids), gte(timesheetEntries.entryDate, startD), lte(timesheetEntries.entryDate, endD))),
      db.select().from(shiftSchedules).where(and(inArray(shiftSchedules.personnelId, ids), gte(shiftSchedules.scheduleDate, startD), lte(shiftSchedules.scheduleDate, endD))),
      deptId
        ? db.select().from(weeklyOverrides).where(and(eq(weeklyOverrides.departmentId, deptId), eq(weeklyOverrides.periodYear, year), eq(weeklyOverrides.periodMonth, month)))
        : Promise.resolve([]),
      db.select().from(leaveRequests).where(and(inArray(leaveRequests.personnelId, ids), eq(leaveRequests.status, "APPROVED"), lte(leaveRequests.startDate, endD), gte(leaveRequests.endDate, startD))),
    ]);
    return Response.json({ entries, schedules, overrides, approvedLeaves: leaves });
  } catch (e) {
    return apiError(e, "Puantaj verisi alınamadı. Lütfen tekrar deneyin.");
  }
}

/** Puantaj hücresi kaydetme (kod veya saat). */
export async function PUT(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const body = await req.json();
    const { personnelId, entryDate } = body ?? {};
    if (!personnelId || !entryDate) return Response.json({ error: "Eksik alan" }, { status: 400 });
    // Biçimsel doğrulama: yanlış tarih Postgres'te patlayıp ham SQL hatası
    // üretmesin, saat de tek günde fiziksel sınırın üstüne çıkamasın.
    requireUuid(personnelId, "personel");
    requireIsoDate(entryDate, "çalışma tarihi");
    // Dönem kilidi: kapanmış aya yazma 423 ile reddedilir.
    const locked = await denyLockedDates([entryDate]);
    if (locked) return locked;
    const hoursWorked = parseTimesheetHours(body.hoursWorked);
    const shiftType = typeof body.shiftType === "string" && body.shiftType.trim()
      ? body.shiftType.trim().slice(0, 24)
      : "MANUAL";
    const existing = await db.select().from(timesheetEntries).where(and(
      eq(timesheetEntries.personnelId, personnelId), eq(timesheetEntries.entryDate, entryDate)));
    if (existing[0]) {
      const rows = await db.update(timesheetEntries)
        .set({ shiftType, hoursWorked })
        .where(eq(timesheetEntries.id, existing[0].id)).returning();
      return Response.json({ entry: rows[0] });
    }
    const rows = await db.insert(timesheetEntries).values({
      personnelId, entryDate, shiftType, hoursWorked,
    }).returning();
    return Response.json({ entry: rows[0] });
  } catch (e) {
    return apiError(e, "Puantaj kaydedilemedi. Lütfen tekrar deneyin.");
  }
}

/** Hücre silme. */
export async function DELETE(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const { personnelId, entryDate } = await req.json();
    if (!personnelId || !entryDate) return Response.json({ error: "Eksik alan" }, { status: 400 });
    requireUuid(personnelId, "personel");
    requireIsoDate(entryDate, "çalışma tarihi");
    // Kilitli dönemden kayıt silmek de dönemi değiştirmektir.
    const locked = await denyLockedDates([entryDate]);
    if (locked) return locked;
    await db.delete(timesheetEntries).where(and(
      eq(timesheetEntries.personnelId, personnelId), eq(timesheetEntries.entryDate, entryDate)));
    return Response.json({ ok: true });
  } catch (e) {
    return apiError(e, "Puantaj kaydı silinemedi. Lütfen tekrar deneyin.");
  }
}
