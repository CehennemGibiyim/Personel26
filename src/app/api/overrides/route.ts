import { db } from "@/db";
import { weeklyOverrides } from "@/db/schema";
import { eq, and } from "drizzle-orm";
import { denyCrossOrigin } from "@/lib/server/guard";
import { badRequest, parsePeriod, requireUuid } from "@/lib/validate";
import { denyLockedPeriod } from "@/lib/server/period-lock";
import { apiError } from "@/lib/server/api-error";

export const dynamic = "force-dynamic";

/** Haftalık çalışılan/gece/fazla/bayram manuel düzeltmesi (upsert). */
export async function PUT(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const body = await req.json();
    const { departmentId, personnelId, worked, night, extra, holiday } = body;
    if (!departmentId || !personnelId) return Response.json({ error: "Eksik alan" }, { status: 400 });
    requireUuid(departmentId, "birim");
    requireUuid(personnelId, "personel");
    // Dönem ve hafta indeksi: bozuk değer where() koşulunu sessizce bozmasın
    // diye sayıya çevrilip sınırlanır (hafta 0–5 arası anlamlıdır).
    const { year: periodYear, month: periodMonth } = parsePeriod(body.periodYear, body.periodMonth);
    const weekIndex = Number.parseInt(String(body.weekIndex ?? "0"), 10);
    if (!Number.isInteger(weekIndex) || weekIndex < 0 || weekIndex > 5) {
      return Response.json({ error: "Hafta indeksi 0 ile 5 arasında olmalı." }, { status: 400 });
    }
    const num = (v: unknown) => {
      if (v === null || v === undefined || v === "") return null;
      const n = Number(String(v).replace(",", "."));
      if (!Number.isFinite(n) || n < -999 || n > 999) {
        throw badRequest("Değişiklik değeri sayı olarak girilmeli (-999 … 999).");
      }
      return Math.round(n * 100) / 100;
    };
    // Dönem kilidi: hafta düzeltmesi ait olduğu aya yazılır.
    const locked = await denyLockedPeriod(periodYear, periodMonth);
    if (locked) return locked;
    const existing = await db.select().from(weeklyOverrides).where(and(
      eq(weeklyOverrides.personnelId, personnelId),
      eq(weeklyOverrides.periodYear, periodYear),
      eq(weeklyOverrides.periodMonth, periodMonth),
      eq(weeklyOverrides.weekIndex, weekIndex),
    ));
    const payload = { worked: num(worked), night: num(night), extra: num(extra), holiday: num(holiday) };
    if (existing[0]) {
      const rows = await db.update(weeklyOverrides).set(payload).where(eq(weeklyOverrides.id, existing[0].id)).returning();
      return Response.json({ override: rows[0] });
    }
    const rows = await db.insert(weeklyOverrides).values({
      departmentId, personnelId, periodYear, periodMonth, weekIndex, ...payload,
    }).returning();
    return Response.json({ override: rows[0] });
  } catch (e) {
    return apiError(e, "Haftalık değişiklik kaydedilemedi. Lütfen tekrar deneyin.");
  }
}
