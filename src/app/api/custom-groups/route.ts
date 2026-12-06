import { db } from "@/db";
import { appSettings, dutyColumns, personnel } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getSettings, logActivity, requireSameOrigin } from "@/lib/server/settings";
import { cleanCustomGroups, DEFAULT_SETTINGS } from "@/lib/settings";
import { isCustomGroup, makeCustomGroup, parseStaffGroup, staffGroupMeta } from "@/lib/shared";
export const dynamic = "force-dynamic";

/** Özel grup listesini ayarlar tablosuna yazar (yedeğe de girer). */
async function saveSettingsGroups(groups: string[]) {
  const current = await getSettings();
  const data = { ...DEFAULT_SETTINGS, ...current, customGroups: groups };
  await db.insert(appSettings).values({ id: "global", data, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appSettings.id, set: { data, updatedAt: new Date() } });
}

/** Elle eklenen nöbet gruplarının listesi (personeli olmayanlar dahil). */
export async function GET() {
  try {
    return Response.json({ groups: (await getSettings()).customGroups ?? [] });
  } catch {
    return Response.json({ error: "Gruplar okunamadı." }, { status: 503 });
  }
}

/** Listeyi kaydeder; ayarlar tablosunda durduğu için yedeğe girer. */
export async function PUT(request: Request) {
  try {
    requireSameOrigin(request);
    const body = await request.json().catch(() => null);
    if (!body || !Array.isArray(body.groups)) return Response.json({ error: "Geçersiz grup listesi." }, { status: 400 });
    const groups = cleanCustomGroups(body.groups);
    await saveSettingsGroups(groups);
    return Response.json({ groups });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Gruplar kaydedilemedi." }, { status: 400 });
  }
}

/**
 * Özel grubu yeniden adlandırır veya siler.
 * - rename: personel, nöbet sütunları ve puantaj yeni ada taşınır.
 * - delete: yalnız personeli olmayan gruplar silinir; grubun nöbet sütunları da temizlenir.
 * Ayarlarda listelenmeyen ama personelde/sütunda geçen gruplar da işlenebilir (eski yedek, içe aktarma).
 */
export async function PATCH(request: Request) {
  try {
    requireSameOrigin(request);
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    const action = body?.action;
    if (!body || (action !== "rename" && action !== "delete")) {
      return Response.json({ error: "Geçersiz grup işlemi." }, { status: 400 });
    }
    const groups = cleanCustomGroups((await getSettings()).customGroups ?? []);
    const from = parseStaffGroup(body.from ?? body.group);
    if (!isCustomGroup(from)) {
      return Response.json({ error: "Özel grup bulunamadı." }, { status: 404 });
    }
    // Grup ayarlarda olmayabilir: personelde veya nöbet sütunlarında geçiyorsa
    // (eski yedek, içe aktarma) arayüzde görünür ve düzenlenebilir olmalıdır.
    const assigned = await db.select({ id: personnel.id }).from(personnel).where(eq(personnel.staffGroup, from));
    const columns = await db.select({ id: dutyColumns.id }).from(dutyColumns).where(eq(dutyColumns.staffGroup, from));
    const listed = groups.includes(from);
    if (!listed && !assigned.length && !columns.length) {
      return Response.json({ error: "Özel grup bulunamadı." }, { status: 404 });
    }
    const label = staffGroupMeta(from).label;

    if (action === "delete") {
      if (assigned.length) {
        return Response.json({ error: `"${label}" grubunda ${assigned.length} personel var. Önce personeli başka bir gruba taşıyın.` }, { status: 409 });
      }
      const next = groups.filter(g => g !== from);
      await db.delete(dutyColumns).where(eq(dutyColumns.staffGroup, from));
      await saveSettingsGroups(next);
      await logActivity("STAFF_GROUP", `"${label}" özel nöbet grubu silindi.`);
      return Response.json({ groups: next });
    }

    const to = makeCustomGroup(typeof body.to === "string" ? body.to : "");
    if (!to) return Response.json({ error: "Grup adı en az 2 karakter olmalıdır." }, { status: 400 });
    if (to === from) return Response.json({ groups });
    if (groups.includes(to)) return Response.json({ error: "Bu adla başka bir özel grup var. Farklı bir ad seçin." }, { status: 409 });
    await db.update(personnel).set({ staffGroup: to }).where(eq(personnel.staffGroup, from));
    await db.update(dutyColumns).set({ staffGroup: to }).where(eq(dutyColumns.staffGroup, from));
    // Ayarlarda olmayan (yalnızca personel/sütunda geçen) grup da listeye alınır.
    const next = listed ? groups.map(g => (g === from ? to : g)) : [...groups, to];
    await saveSettingsGroups(next);
    await logActivity("STAFF_GROUP", `"${label}" grubu "${staffGroupMeta(to).label}" olarak yeniden adlandırıldı (${assigned.length} personel taşındı).`);
    return Response.json({ groups: next, personnelMoved: assigned.length });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Grup güncellenemedi." }, { status: 400 });
  }
}
