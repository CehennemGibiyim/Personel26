import { db } from "@/db";
import { personnel, personnelDepartments, departments } from "@/db/schema";
import { eq, inArray } from "drizzle-orm";
import { isValidPersonnelType, parseStaffGroup, suggestedGroupForTitle } from "@/lib/shared";
import { groupAssignments, personnelListColumns, toClientPersonnel } from "@/lib/server/core";
import { badRequest, checkListSize, checkTextFields, normalizeTcNo, PERSONNEL_TEXT, requireIsoDate, requireUuid } from "@/lib/validate";
import { scheduleMutationBackup } from "@/lib/server/auto-backup";
import { denyCrossOrigin } from "@/lib/server/guard";
import { apiError } from "@/lib/server/api-error";
import { denyLockedRecordsFor } from "@/lib/server/period-lock";

export const dynamic = "force-dynamic";

function normalizeType(t: unknown): "ISCI" | "MEMUR" | "HEMSIRE" {
  return isValidPersonnelType(t) ? t : "MEMUR";
}

const ALLOWED_IMAGE = ["image/jpeg", "image/png", "image/webp"];
const MAX_AVATAR_BYTES = 600 * 1024; // ~600 KB

/**
 * "data:image/jpeg;base64,..." biçimini doğrulayıp parçalar.
 * avatar === null → fotoğrafı kaldır. Geçersizse hata fırlatır.
 */
function parseAvatar(avatar: unknown): { avatarData: string | null; avatarMime: string | null; avatarUpdatedAt: Date | null } | undefined {
  if (avatar === undefined) return undefined;
  if (avatar === null || avatar === "") {
    return { avatarData: null, avatarMime: null, avatarUpdatedAt: null };
  }
  if (typeof avatar !== "string") throw new Error("Geçersiz fotoğraf verisi");
  const m = avatar.match(/^data:([a-zA-Z0-9/+.-]+);base64,(.+)$/);
  if (!m) throw new Error("Fotoğraf biçimi tanınmadı");
  const mime = m[1].toLowerCase();
  if (!ALLOWED_IMAGE.includes(mime)) throw new Error("Yalnızca JPG, PNG veya WEBP yükleyebilirsiniz");
  const b64 = m[2];
  const bytes = Math.floor((b64.length * 3) / 4);
  if (bytes > MAX_AVATAR_BYTES) throw new Error("Fotoğraf çok büyük (en fazla ~600 KB)");
  return { avatarData: b64, avatarMime: mime, avatarUpdatedAt: new Date() };
}

const EDITABLE = [
  "name", "fullName", "tcNo", "personnelType", "title", "phone", "email",
  "emergencyContact", "address", "startDate", "notes",
  "annualLeaveBalance", "sickLeaveBalance", "unpaidLeaveBalance", "departmentId", "isActive", "staffGroup",
] as const;

/**
 * TC Kimlik No benzersizliği (uygulama düzeyinde).
 *
 * Veritabanına UNIQUE indeks konmaz: kurumların mevcut kayıtlarında aynı TC'yi
 * taşıyan kişiler bulunabilir ve böyle bir indeks hem eski kurulumlarda şema
 * güncellemesini patlatır hem de düzenlemeyi tamamen engellerdi. Burada amaç
 * yeni bir mükerrer kaydın oluşmasını ve iki kişinin aynı TC ile sorgu
 * ekranında karışmasını engellemek.
 */
async function tcConflict(tcNo: string, exceptId?: string): Promise<{ id: string; name: string } | null> {
  const rows = await db.select({ id: personnel.id, name: personnel.name, isActive: personnel.isActive })
    .from(personnel).where(eq(personnel.tcNo, tcNo)).limit(5);
  const other = rows.find(r => r.id !== exceptId);
  return other ? { id: other.id, name: other.name } : null;
}

async function setAssignments(personnelId: string, deptIds: string[]) {
  await db.delete(personnelDepartments).where(eq(personnelDepartments.personnelId, personnelId));
  if (deptIds.length) {
    await db.insert(personnelDepartments)
      .values(deptIds.map(d => ({ personnelId, departmentId: d })))
      .onConflictDoNothing();
  }
}

export async function POST(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const body = await req.json();
    if (!body.name?.trim()) return Response.json({ error: "Ad gerekli" }, { status: 400 });
    // Uzunluk denetimi: ölçüldü, 400.000 karakterlik bir ad kaydedilebiliyordu ve
    // tek şişik kayıt her liste yanıtını + her yedeği MB boyutuna taşıyordu.
    checkTextFields(body, PERSONNEL_TEXT);
    checkListSize(body.departmentIds, 100, "Servis ataması");
    const deptIds: string[] = body.departmentIds ?? (body.departmentId ? [body.departmentId] : []);
    if (!deptIds.length) return Response.json({ error: "En az bir departman seçin" }, { status: 400 });
    // Departmanların gerçekten var olduğunu doğrula
    const deptRows = await db.select({ id: departments.id }).from(departments).where(inArray(departments.id, deptIds));
    if (deptRows.length !== deptIds.length) {
      return Response.json({ error: "Geçersiz departman seçimi" }, { status: 400 });
    }
    // TC: boş bırakılabilir; doluysa 11 hane olmalı ve başka kişide kullanılmıyor olmalı.
    const tcNo = normalizeTcNo(body.tcNo);
    if (tcNo) {
      const clash = await tcConflict(tcNo);
      if (clash) {
        return Response.json({ error: `Bu TC Kimlik No "${clash.name}" adlı personelde kayıtlı. Kayıtları ayırmak için TC'yi düzenleyin.` }, { status: 409 });
      }
    }
    const ptype = normalizeType(body.personnelType);
    // İzin bakiyeleri gün sayısıdır: ondalık/sonsuz değer puantaj uyarılarını
    // anlamsızlaştırır, bu yüzden tam sayıya çevrilip sınırlanır.
    const numOr = (v: unknown, fallback: number | null) => {
      if (v === null || v === undefined || v === "") return fallback;
      const n = Number(String(v).replace(",", "."));
      if (!Number.isFinite(n) || n < 0 || n > 365) {
        throw badRequest("İzin bakiyesi 0 ile 365 gün arasında bir sayı olmalı.");
      }
      return Math.round(n);
    };
    const rows = await db.insert(personnel).values({
      name: body.name.trim().toUpperCase(),
      fullName: (body.fullName ?? body.name).trim().toUpperCase(),
      tcNo,
      personnelType: ptype,
      // Grup: açıkça seçilmediyse ünvandan önerilir (temizlik/destek → DESTEK)
      staffGroup: body.staffGroup ? parseStaffGroup(body.staffGroup) : (suggestedGroupForTitle(String(body.title ?? "")) ?? "SAGLIK"),
      departmentId: body.departmentId && deptIds.includes(body.departmentId) ? body.departmentId : deptIds[0],
      title: body.title?.trim() || null,
      phone: body.phone?.trim() || null,
      email: body.email?.trim() || null,
      emergencyContact: body.emergencyContact?.trim() || null,
      address: body.address?.trim() || null,
      startDate: body.startDate ? requireIsoDate(body.startDate, "işe başlama tarihi") : null,
      notes: body.notes?.trim() || null,
      annualLeaveBalance: numOr(body.annualLeaveBalance, ptype === "ISCI" ? 14 : 20),
      sickLeaveBalance: numOr(body.sickLeaveBalance, 30),
      unpaidLeaveBalance: numOr(body.unpaidLeaveBalance, 0),
      ...(parseAvatar(body.avatar) ?? {}),
    }).returning(personnelListColumns);
    await setAssignments(rows[0].id, deptIds);
    scheduleMutationBackup();
    return Response.json({ personnel: { ...toClientPersonnel(rows[0]), departmentIds: deptIds } });
  } catch (e) {
    return apiError(e, "Personel kaydedilemedi. Lütfen tekrar deneyin.");
  }
}

export async function PATCH(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const body = await req.json();
    const { id, departmentIds, ...rest } = body;
    if (!id) return Response.json({ error: "id gerekli" }, { status: 400 });
    requireUuid(id, "personel");
    const patch: Record<string, unknown> = {};
    for (const k of EDITABLE) if (k in rest) patch[k] = rest[k];
    checkTextFields(patch, PERSONNEL_TEXT);
    checkListSize(departmentIds, 100, "Servis ataması");
    if ("tcNo" in patch) {
      const tcNo = normalizeTcNo(patch.tcNo);
      if (tcNo) {
        const clash = await tcConflict(tcNo, id);
        if (clash) {
          return Response.json({ error: `Bu TC Kimlik No "${clash.name}" adlı başka bir personelde kayıtlı.` }, { status: 409 });
        }
      }
      patch.tcNo = tcNo;
    }
    if (patch.startDate !== undefined) {
      patch.startDate = patch.startDate ? requireIsoDate(patch.startDate, "işe başlama tarihi") : null;
    }
    for (const k of ["annualLeaveBalance", "sickLeaveBalance", "unpaidLeaveBalance"]) {
      if (patch[k] === undefined || patch[k] === null || patch[k] === "") continue;
      const n = Number(String(patch[k]).replace(",", "."));
      if (!Number.isFinite(n) || n < 0 || n > 365) {
        throw badRequest("İzin bakiyesi 0 ile 365 gün arasında bir sayı olmalı.");
      }
      patch[k] = Math.round(n);
    }
    if (patch.name) patch.name = String(patch.name).toUpperCase();
    if (patch.fullName) patch.fullName = String(patch.fullName).toUpperCase();
    if (patch.personnelType !== undefined) patch.personnelType = normalizeType(patch.personnelType);
    if (patch.staffGroup !== undefined) patch.staffGroup = parseStaffGroup(patch.staffGroup);
    const avatarPatch = parseAvatar(rest.avatar);
    if (avatarPatch) Object.assign(patch, avatarPatch);
    if (Array.isArray(departmentIds)) {
      if (!departmentIds.length) return Response.json({ error: "En az bir departman seçin" }, { status: 400 });
      const deptRows = await db.select({ id: departments.id }).from(departments).where(inArray(departments.id, departmentIds));
      if (deptRows.length !== departmentIds.length) {
        return Response.json({ error: "Geçersiz departman seçimi" }, { status: 400 });
      }
      // Ana departman seçim dışında kaldıysa ilk seçili departmanı ana yap
      const current = (await db.select().from(personnel).where(eq(personnel.id, id)))[0];
      const primary = (patch.departmentId as string | undefined) ?? current?.departmentId;
      if (!primary || !departmentIds.includes(primary)) patch.departmentId = departmentIds[0];
      await setAssignments(id, departmentIds);
    }
    // Yalnızca `departmentIds` gönderilip ana departmanda değişiklik
    // gerekmediğinde patch boş kalır; boşa `set({})` drizzle'da "No values to
    // set" hatası üretiyordu (500). Bu durumda kayıt okunarak döndürülür.
    const rows = Object.keys(patch).length
      ? await db.update(personnel).set(patch).where(eq(personnel.id, id)).returning(personnelListColumns)
      : await db.select(personnelListColumns).from(personnel).where(eq(personnel.id, id));
    if (!rows[0]) return Response.json({ error: "Personel bulunamadı" }, { status: 404 });
    const assignments = await db.select().from(personnelDepartments).where(eq(personnelDepartments.personnelId, id));
    scheduleMutationBackup();
    return Response.json({
      personnel: { ...toClientPersonnel(rows[0]), departmentIds: assignments.map(a => a.departmentId) },
    });
  } catch (e) {
    return apiError(e, "Personel güncellenemedi. Lütfen tekrar deneyin.");
  }
}

/** Soft delete: is_active = false (puantaj geçmişi korunur). */
export async function DELETE(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const { id, hard } = await req.json();
    if (!id) return Response.json({ error: "id gerekli" }, { status: 400 });
    requireUuid(id, "personel");
    if (hard) {
      // Kalıcı silme FK zinciriyle puantaj/nöbet/izin kayıtlarını da siler;
      // kilitli bir döneme ait kayıt varsa izin verilmez (pasif yapma serbest).
      const locked = await denyLockedRecordsFor({ personnelId: id });
      if (locked) return locked;
      await db.delete(personnel).where(eq(personnel.id, id));
    } else {
      await db.update(personnel).set({ isActive: false }).where(eq(personnel.id, id));
    }
    return Response.json({ ok: true });
  } catch (e) {
    return apiError(e, "Personel silinemedi. Lütfen tekrar deneyin.");
  }
}

/** Toplu liste (avatar verisi hariç — fotoğraflar ayrı uçtan gelir). */
export async function GET() {
  try {
    const people = await db.select(personnelListColumns).from(personnel);
    const assignments = await db.select().from(personnelDepartments);
    // Map ile gruplama: eski `filter` hâli personel × atama sayısı kadar
    // çalışıyordu (5.000 kişilik kurulumda ~30 milyon karşılaştırma).
    const byPerson = groupAssignments(assignments);
    return Response.json({
      personnel: people.map(p => ({
        ...toClientPersonnel(p),
        departmentIds: byPerson.get(p.id) ?? [],
      })),
    });
  } catch (e) {
    return apiError(e, "Personel listesi alınamadı. Lütfen tekrar deneyin.");
  }
}
