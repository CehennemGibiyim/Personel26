import { createDraft } from "@/lib/server/roster";
import { parseStaffGroup } from "@/lib/shared";
import { denyCrossOrigin } from "@/lib/server/guard";
import { parsePeriod, requireUuid } from "@/lib/validate";
import { apiError } from "@/lib/server/api-error";

export const dynamic = "force-dynamic";

/** Dengeli taslak: boş hücreleri izinlileri atlayıp adil dağıtımla doldurur. */
export async function POST(req: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(req);
  if (denied) return denied;

  try {
    const { departmentId, year, month, overwrite, staffGroup } = await req.json();
    if (!departmentId || !year || month === undefined) {
      return Response.json({ error: "Eksik alan" }, { status: 400 });
    }
    // Dönem + birim kimliği denetlenir: createDraft tüm ayın nöbetlerini
    // yeniden yazar, bozuk bir dönem hesabı (ay 99) yanlış aralığa yazılır.
    const period = parsePeriod(year, month);
    requireUuid(departmentId, "birim");
    const res = await createDraft(departmentId, period.year, period.month, overwrite === true, parseStaffGroup(staffGroup));
    return Response.json(res);
  } catch (e) {
    return apiError(e, "Taslak kaydedilemedi. Lütfen tekrar deneyin.");
  }
}
