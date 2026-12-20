import { db } from "@/db";
import { leaveRequests, personnel } from "@/db/schema";
import { and, eq, inArray, lte, gte } from "drizzle-orm";
import { applyLeaveToTimesheet, departmentStaffIds, removeLeaveFromTimesheet } from "@/lib/server/core";
import { LEAVE_TYPES, daysBetween, nextStage } from "@/lib/shared";
import { badRequest, checkTextFields, requireIsoDate, requireUuid, TEXT_LIMITS } from "@/lib/validate";
import { denyCrossOrigin } from "@/lib/server/guard";
import { apiError } from "@/lib/server/api-error";
import { denyLockedRange } from "@/lib/server/period-lock";

export const dynamic = "force-dynamic";

/** İzin kodu → görünen ad (hata mesajlarında kullanılır). */
const LEAVE_CODE_LABEL: Record<string, string> = Object.fromEntries(
  LEAVE_TYPES.map((t) => [t.key, t.label ?? t.key]),
);

/** Kullanıcıya gösterilecek durum adları (onay akışı hatalarında kullanılır). */
const STATUS_LABEL: Record<string, string> = {
  PENDING: "Bekliyor",
  APPROVED: "Onaylandı",
  REJECTED: "Reddedildi",
  CANCELLED: "İptal edildi",
};

/**
 * `personnel=` filtresinde kabul edilen en çok id.
 *
 * Sınır 400: Node istek başlığı tavanı (~16 KB) nedeniyle bundan sonra istek
 * uygulamaya hiç ulaşmıyor (431). Tüm servisi istemek için `dept` var.
 */
const LEAVE_IDS_MAX = 400;

/**
 * İzin taleplerini okur.
 *
 * İki filtre biçimi vardır ve **ikisi de verildiğinde `dept` önceliklidir**:
 *   • `dept=<servis id>` — sunucu, servisin aktif personelini kendi çözer
 *     (`departmentStaffIds`). Ekranın gönderdiği yüzlerce id'lik URL'e gerek kalmaz.
 *   • `personnel=<id,id,…>` — en çok `LEAVE_IDS_MAX` id.
 *
 * Filtre yoksa **boş liste** döner. Eski davranış tüm tabloyu indiriyordu
 * (ölçüldü: 4.800 kayıt / 2.638 KB / 177 ms) ve boş bir servisin ekranı
 * diğer servislerin izinlerini gösteriyordu — yani hem gereksiz yük hem de
 * yanlış küme.
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const deptParam = (url.searchParams.get("dept") ?? "").trim();
    const ids = (url.searchParams.get("personnel") ?? "").split(",").filter(Boolean);
    if (deptParam) requireUuid(deptParam, "servis");
    if (ids.length > LEAVE_IDS_MAX) {
      badRequest(`personel filtresi en fazla ${LEAVE_IDS_MAX} id alabilir (şu an ${ids.length}). `
        + "Tüm servis için dept=<servis id> kullanın.");
    }
    for (const id of ids) requireUuid(id, "personel");

    let targetIds: string[];
    if (deptParam) targetIds = await departmentStaffIds(deptParam);
    else targetIds = ids;
    if (!targetIds.length) return Response.json({ leaves: [] });

    const rows = await db.select().from(leaveRequests)
      .where(inArray(leaveRequests.personnelId, targetIds));
    rows.sort((a, b) => (b.createdAt?.toString() ?? "").localeCompare(a.createdAt?.toString() ?? ""));
    return Response.json({ leaves: rows });
  } catch (e) {
    return apiError(e, "İzin talepleri alınamadı. Lütfen tekrar deneyin.");
  }
}

export async function POST(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const body = await req.json();
    const { personnelId, leaveType, startDate, endDate, reason } = body;
    if (!personnelId || !leaveType || !startDate || !endDate) {
      return Response.json({ error: "Eksik alan" }, { status: 400 });
    }
    if (endDate < startDate) return Response.json({ error: "Bitiş tarihi başlangıçtan önce olamaz" }, { status: 400 });
    checkTextFields({ reason }, { reason: TEXT_LIMITS.reason });
    // Yazmadan önce biçim/tür denetimi: bozuk tarih Postgres'te patlayıp ham SQL
    // hatası üretmesin, Puantaja yalnızca bilinen izin kodları işlensin.
    requireUuid(personnelId, "personel");
    requireIsoDate(startDate, "başlangıç tarihi");
    requireIsoDate(endDate, "bitiş tarihi");
    if (!LEAVE_TYPES.some(t => t.key === leaveType)) {
      return Response.json({ error: "Geçersiz izin türü. Listeden seçtiğiniz bir türü kullanın." }, { status: 400 });
    }
    // Dönem kilidi: aralık bir kapalı aya değiyorsa reddedilir.
    const locked = await denyLockedRange(startDate, endDate);
    if (locked) return locked;
    const daysCount = daysBetween(startDate, endDate);
    if (daysCount <= 0) {
      return Response.json({ error: "İzin süresi en az 1 gün olmalı. Tarihleri kontrol edin." }, { status: 400 });
    }

    // Kesişen talep engellenir: aynı kişiye aynı gün için iki izin kaydı,
    // puantajda çift sayım ve bakiyede çift düşüm üretir.
    const existingLeaves = await db.select().from(leaveRequests).where(and(
      eq(leaveRequests.personnelId, personnelId),
      inArray(leaveRequests.status, ["PENDING", "APPROVED"]),
      lte(leaveRequests.startDate, endDate), gte(leaveRequests.endDate, startDate),
    ));
    if (existingLeaves.length) {
      const clash = existingLeaves[0];
      return Response.json({
        error: `${clash.startDate}–${clash.endDate} aralığında zaten bir ${LEAVE_CODE_LABEL[clash.leaveType] ?? clash.leaveType} talebiniz var (${clash.status === "PENDING" ? "beklemede" : "onaylı"}).`,
      }, { status: 409 });
    }

    // Yıllık izin bakiyesi: onaylı kullanımlar + yeni talep, kalan hakkı aşamaz.
    // Bakiye alanı boşsa (eski kayıtlar) kontrol atlanır — kullanıcı kilitlenmez.
    if (leaveType === "YILLIK") {
      const [person] = await db.select({ annualLeaveBalance: personnel.annualLeaveBalance })
        .from(personnel).where(eq(personnel.id, personnelId)).limit(1);
      const balance = person?.annualLeaveBalance;
      if (typeof balance === "number" && Number.isFinite(balance)) {
        const year = Number(startDate.slice(0, 4));
        const approved = await db.select().from(leaveRequests).where(and(
          eq(leaveRequests.personnelId, personnelId), eq(leaveRequests.leaveType, "YILLIK"),
          eq(leaveRequests.status, "APPROVED"),
          gte(leaveRequests.startDate, `${year}-01-01`), lte(leaveRequests.endDate, `${year}-12-31`),
        ));
        const used = approved.reduce((sum, l) => sum + (Number(l.daysCount) || 0), 0);
        if (used + daysCount > balance) {
          const left = Math.max(0, balance - used);
          return Response.json({
            error: `${year} yılı için yıllık izin bakiyeniz ${balance} gün; ${used} gün kullandınız, ${left} gün kaldı. Bu talep ${daysCount} gün.`,
          }, { status: 409 });
        }
      }
    }

    const rows = await db.insert(leaveRequests).values({
      personnelId, leaveType, startDate, endDate,
      daysCount,
      reason: reason ?? null, status: "PENDING", approvalStage: "HEMSIRE",
      requestedBy: body.requestedBy ?? null,
    }).returning();
    return Response.json({ leave: rows[0] });
  } catch (e) {
    return apiError(e, "İzin talebi oluşturulamadı. Lütfen tekrar deneyin.");
  }
}

/** Onay akışı: HEMSIRE → MUDUR → BASHEKIM → DONE; red veya iptal. */
export async function PATCH(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const body = await req.json();
    const { id, action, by, note } = body;
    checkTextFields({ note }, { note: TEXT_LIMITS.decisionNote }, { note: "Karar notu" });
    if (!id) return Response.json({ error: "id gerekli" }, { status: 400 });
    requireUuid(id, "izin talebi");
    const current = (await db.select().from(leaveRequests).where(eq(leaveRequests.id, id)))[0];
    if (!current) return Response.json({ error: "Kayıt bulunamadı" }, { status: 404 });

    // Onay/red, izin günlerini puantaja yazdığı (veya sildiği) için
    // kilitli dönemi değiştirir: talep tarihleri kapalıysa işlem yapılmaz.
    const locked = await denyLockedRange(current.startDate, current.endDate);
    if (locked) return locked;

    const now = new Date();
    if (action === "approve-stage") {
      // Üç aşamalı akış yalnızca BEKLEYEN talep için işler. Bu olmadan
      // reddedilmiş (veya iptal edilmiş) bir talep tek adımda yeniden
      // "onaylanmış" yapılabilir ve puantaja izin kodu tekrar yazılabilirdi.
      if (current.status !== "PENDING") {
        return Response.json(
          { error: `Bu talep zaten sonuçlandırılmış (durum: ${STATUS_LABEL[current.status] ?? current.status}). Yeniden onaylanamaz.` },
          { status: 409 },
        );
      }
      const stage = current.approvalStage || "HEMSIRE";
      const patch: Record<string, unknown> = { updatedStage: true };
      if (stage === "HEMSIRE") { patch.stageHemsireBy = by ?? null; patch.stageHemsireAt = now; }
      else if (stage === "MUDUR") { patch.stageMudurBy = by ?? null; patch.stageMudurAt = now; }
      else if (stage === "BASHEKIM") { patch.stageBashekimBy = by ?? null; patch.stageBashekimAt = now; }
      const next = nextStage(stage);
      patch.approvalStage = next;
      if (next === "DONE") {
        patch.status = "APPROVED";
        patch.decidedBy = by ?? null;
        patch.decidedAt = now;
      }
      delete patch.updatedStage;
      const rows = await db.update(leaveRequests).set(patch).where(eq(leaveRequests.id, id)).returning();
      if (rows[0].status === "APPROVED") {
        await applyLeaveToTimesheet(rows[0]);
      }
      return Response.json({ leave: rows[0] });
    }

    if (action === "reject") {
      const wasApproved = current.status === "APPROVED";
      const rows = await db.update(leaveRequests).set({
        status: "REJECTED", decidedBy: by ?? null, decidedAt: now, decisionNote: note ?? null,
      }).where(eq(leaveRequests.id, id)).returning();
      if (wasApproved) await removeLeaveFromTimesheet(current);
      return Response.json({ leave: rows[0] });
    }

    if (action === "cancel") {
      const wasApproved = current.status === "APPROVED";
      const rows = await db.update(leaveRequests).set({
        status: "CANCELLED", decidedBy: by ?? null, decidedAt: now,
      }).where(eq(leaveRequests.id, id)).returning();
      if (wasApproved) await removeLeaveFromTimesheet(current);
      return Response.json({ leave: rows[0] });
    }

    return Response.json({ error: "Geçersiz aksiyon" }, { status: 400 });
  } catch (e) {
    return apiError(e, "İzin talebi güncellenemedi. Lütfen tekrar deneyin.");
  }
}

export async function DELETE(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const { id } = await req.json();
    if (!id) return Response.json({ error: "id gerekli" }, { status: 400 });
    requireUuid(id, "izin talebi");
    const current = (await db.select().from(leaveRequests).where(eq(leaveRequests.id, id)))[0];
    const locked = await denyLockedRange(current?.startDate, current?.endDate);
    if (locked) return locked;
    await db.delete(leaveRequests).where(eq(leaveRequests.id, id));
    if (current?.status === "APPROVED") await removeLeaveFromTimesheet(current);
    return Response.json({ ok: true });
  } catch (e) {
    return apiError(e, "İzin talebi silinemedi. Lütfen tekrar deneyin.");
  }
}
