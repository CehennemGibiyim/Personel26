import { addColumn, updateColumn, moveColumn, removeColumn, ensureColumns } from "@/lib/server/roster";
import { parseStaffGroup } from "@/lib/shared";
import { denyCrossOrigin } from "@/lib/server/guard";
import { apiError } from "@/lib/server/api-error";
import { checkTextFields, parsePeriod, requireUuid, TEXT_LIMITS } from "@/lib/validate";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const deptId = url.searchParams.get("dept") ?? "";
    if (!deptId) return Response.json({ error: "dept, year, month gerekli" }, { status: 400 });
    requireUuid(deptId, "birim");
    // Yıl/ay denetlenir: ensureColumns() eksik dönemde sütun üretmek için
    // tabloya yazıyor, yani bozuk bir dönem okuma isteğinde bile yazma yapar.
    const { year, month } = parsePeriod(url.searchParams.get("year"), url.searchParams.get("month"));
    return Response.json({ columns: await ensureColumns(deptId, year, month, parseStaffGroup(url.searchParams.get("group"))) });
  } catch (e) {
    return apiError(e, "Nöbet sütunları alınamadı. Lütfen tekrar deneyin.");
  }
}

export async function POST(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const body = await req.json();
    if (body.action === "move") {
      const columns = await moveColumn(body.id, body.direction === "down" ? "down" : "up");
      return Response.json({ columns });
    }
    // Dönem denetimi: GET tarafı parsePeriod kullanıyor ama POST kullanmıyordu;
    // ay 99 veya yıl "abc" doğrudan duty_columns'a yazılıp sonra ay hesabını
    // (monthRange) bozan hayalet bir dönem üretirdi.
    const { year, month } = parsePeriod(body.year, body.month);
    requireUuid(body.departmentId, "birim");
    checkTextFields({ service: body.service, shiftLabel: body.shiftLabel }, {
      service: TEXT_LIMITS.label,
      shiftLabel: TEXT_LIMITS.label,
    }, { service: "Hizmet adı", shiftLabel: "Vardiya etiketi" });
    const column = await addColumn(body.departmentId, year, month, {
      service: body.service, shiftLabel: body.shiftLabel,
      startTime: body.startTime ?? "08:00", endTime: body.endTime ?? "16:00",
    }, parseStaffGroup(body.staffGroup));
    return Response.json({ column });
  } catch (e) {
    return apiError(e, "Nöbet sütunu eklenemedi. Lütfen tekrar deneyin.");
  }
}

export async function PATCH(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const body = await req.json();
    checkTextFields({ service: body.service, shiftLabel: body.shiftLabel }, {
      service: TEXT_LIMITS.label,
      shiftLabel: TEXT_LIMITS.label,
    }, { service: "Hizmet adı", shiftLabel: "Vardiya etiketi" });
    const column = await updateColumn(body.id, {
      service: body.service, shiftLabel: body.shiftLabel,
      startTime: body.startTime, endTime: body.endTime,
    });
    return Response.json({ column });
  } catch (e) {
    return apiError(e, "Nöbet sütunu güncellenemedi. Lütfen tekrar deneyin.");
  }
}

export async function DELETE(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const { id } = await req.json();
    const res = await removeColumn(id);
    return Response.json(res);
  } catch (e) {
    return apiError(e, "Nöbet sütunu silinemedi. Lütfen tekrar deneyin.");
  }
}
