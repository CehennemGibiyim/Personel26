import { createDraft } from "@/lib/server/roster";
import { parseStaffGroup } from "@/lib/shared";
import { denyCrossOrigin } from "@/lib/server/guard";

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
    const res = await createDraft(departmentId, year, month, overwrite === true, parseStaffGroup(staffGroup));
    return Response.json(res);
  } catch (e) {
    const status = (e as { status?: number })?.status ?? 500;
    return Response.json({ error: e instanceof Error ? e.message : "Hata" }, { status });
  }
}
