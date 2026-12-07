import { db } from "@/db";
import { appSettings, dutyColumns, personnel } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getSettings, logActivity, requireSameOrigin } from "@/lib/server/settings";
import { cleanCustomGroups, cleanHiddenStaffGroups, cleanStaffGroupNames, DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings";
import {
  BUILTIN_STAFF_GROUPS, STAFF_GROUP_META, cleanCustomLabel, isBuiltinStaffGroup,
  isCustomGroup, makeCustomGroup, parseStaffGroup, staffGroupMeta,
} from "@/lib/shared";
export const dynamic = "force-dynamic";

/** Nöbet gruplarıyla ilgili ayarları yazar; diğer tercihler korunur. */
async function saveSettingsFields(patch: Partial<AppSettings>) {
  const current = await getSettings();
  const data = { ...DEFAULT_SETTINGS, ...current, ...patch };
  await db.insert(appSettings).values({ id: "global", data, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appSettings.id, set: { data, updatedAt: new Date() } });
  return data;
}

/** Arayüzün tek istekte eşitlemesi için grupların tam durumu. */
function groupState(settings: AppSettings) {
  const groups = cleanCustomGroups(settings.customGroups);
  return {
    groups,
    names: cleanStaffGroupNames(settings.staffGroupNames),
    hidden: cleanHiddenStaffGroups(settings.hiddenStaffGroups),
  };
}

/** Elle eklenen nöbet gruplarının listesi (personeli olmayanlar dahil). */
export async function GET() {
  try {
    return Response.json(groupState(await getSettings()));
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
    const settings = await saveSettingsFields({ customGroups: groups });
    return Response.json(groupState(settings));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Gruplar kaydedilemedi." }, { status: 400 });
  }
}

/**
 * Nöbet grubu işlemleri:
 * - rename: özel grupta personel, nöbet sütunları ve puantaj yeni ada taşınır;
 *   yerleşik grupta kimlik (SAGLIK vb.) korunur, yalnız görünen ad değişir.
 * - delete: özel grubu siler (personeli varsa 409). Yerleşik grupta "hide" gibi çalışır.
 * - hide: yerleşik grubu sekme çubuğundan gizler; sağlık grubu gizlenemez.
 * - show: gizlenen yerleşik grubu geri getirir.
 */
export async function PATCH(request: Request) {
  try {
    requireSameOrigin(request);
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    const action = body?.action;
    if (!body || !["rename", "delete", "hide", "show"].includes(String(action))) {
      return Response.json({ error: "Geçersiz grup işlemi." }, { status: 400 });
    }
    const settings = await getSettings();
    const groups = cleanCustomGroups(settings.customGroups ?? []);
    const rawFrom = body.from ?? body.group;
    const fromCode = typeof rawFrom === "string" ? rawFrom : "";
    const builtin = isBuiltinStaffGroup(fromCode) ? fromCode : "";
    const from = builtin || parseStaffGroup(fromCode);

    if (builtin) {
      const oldLabel = staffGroupMeta(builtin).label;

      if (action === "show") {
        const hidden = cleanHiddenStaffGroups((settings.hiddenStaffGroups ?? []).filter(g => g !== builtin));
        const saved = await saveSettingsFields({ hiddenStaffGroups: hidden });
        await logActivity("STAFF_GROUP", `"${oldLabel}" grubu sekmelerde yeniden gösterildi.`);
        return Response.json(groupState(saved));
      }

      if (action === "delete" || action === "hide") {
        if (builtin === "SAGLIK") {
          return Response.json({ error: "Sağlık grubu varsayılan gruptur; silinemez, adı değiştirilebilir." }, { status: 400 });
        }
        const assigned = await db.select({ id: personnel.id }).from(personnel).where(eq(personnel.staffGroup, builtin));
        if (assigned.length) {
          return Response.json({ error: `"${staffGroupMeta(builtin).label}" grubunda ${assigned.length} personel var. Önce personeli başka bir gruba taşıyın.` }, { status: 409 });
        }
        const columns = await db.select({ id: dutyColumns.id }).from(dutyColumns).where(eq(dutyColumns.staffGroup, builtin));
        if (columns.length) {
          return Response.json({ error: `"${staffGroupMeta(builtin).label}" grubunun ${columns.length} nöbet sütunu var. Sekmeyi gizlemeden önce çizelgedeki sütunları silin.` }, { status: 409 });
        }
        const hidden = cleanHiddenStaffGroups([...(settings.hiddenStaffGroups ?? []), builtin]);
        const saved = await saveSettingsFields({ hiddenStaffGroups: hidden });
        await logActivity("STAFF_GROUP", `"${oldLabel}" yerleşik grubu sekmelerden gizlendi.`);
        return Response.json(groupState(saved));
      }

      // rename (yerleşik)
      const next = cleanCustomLabel(body.to);
      if (!next) return Response.json({ error: "Grup adı en az 2 karakter olmalıdır." }, { status: 400 });
      if (next === oldLabel) return Response.json(groupState(settings));
      const lower = next.toLocaleLowerCase("tr");
      const defaultLabel = STAFF_GROUP_META[builtin].label;
      const clash = BUILTIN_STAFF_GROUPS.some(g => g !== builtin && staffGroupMeta(g).label.toLocaleLowerCase("tr") === lower)
        || groups.some(g => staffGroupMeta(g).label.toLocaleLowerCase("tr") === lower);
      if (clash) {
        return Response.json({ error: "Bu adla başka bir nöbet grubu var. Farklı bir ad seçin." }, { status: 409 });
      }
      const names = { ...cleanStaffGroupNames(settings.staffGroupNames) };
      if (lower === defaultLabel.toLocaleLowerCase("tr")) delete names[builtin];
      else names[builtin] = next;
      const saved = await saveSettingsFields({ staffGroupNames: names });
      await logActivity("STAFF_GROUP", `"${oldLabel}" yerleşik grubunun adı "${next}" olarak değiştirildi.`);
      return Response.json(groupState(saved));
    }

    if (!isCustomGroup(from)) {
      return Response.json({ error: "Nöbet grubu bulunamadı." }, { status: 404 });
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

    if (action === "delete" || action === "hide") {
      if (assigned.length) {
        return Response.json({ error: `"${label}" grubunda ${assigned.length} personel var. Önce personeli başka bir gruba taşıyın.` }, { status: 409 });
      }
      const next = groups.filter(g => g !== from);
      await db.delete(dutyColumns).where(eq(dutyColumns.staffGroup, from));
      const saved = await saveSettingsFields({ customGroups: next });
      await logActivity("STAFF_GROUP", `"${label}" özel nöbet grubu silindi.`);
      return Response.json(groupState(saved));
    }

    if (action === "show") {
      return Response.json({ error: "Özel gruplar gizlenmez; yeniden ekleyebilirsiniz." }, { status: 400 });
    }

    const to = makeCustomGroup(typeof body.to === "string" ? body.to : "");
    if (!to) return Response.json({ error: "Grup adı en az 2 karakter olmalıdır." }, { status: 400 });
    if (to === from) return Response.json(groupState(settings));
    const lower = staffGroupMeta(to).label.toLocaleLowerCase("tr");
    if (groups.some(g => g !== from && staffGroupMeta(g).label.toLocaleLowerCase("tr") === lower)
      || BUILTIN_STAFF_GROUPS.some(g => staffGroupMeta(g).label.toLocaleLowerCase("tr") === lower)) {
      return Response.json({ error: "Bu adla başka bir nöbet grubu var. Farklı bir ad seçin." }, { status: 409 });
    }
    await db.update(personnel).set({ staffGroup: to }).where(eq(personnel.staffGroup, from));
    await db.update(dutyColumns).set({ staffGroup: to }).where(eq(dutyColumns.staffGroup, from));
    // Ayarlarda olmayan (yalnızca personel/sütunda geçen) grup da listeye alınır.
    const next = listed ? groups.map(g => (g === from ? to : g)) : [...groups, to];
    const saved = await saveSettingsFields({ customGroups: next });
    await logActivity("STAFF_GROUP", `"${label}" grubu "${staffGroupMeta(to).label}" olarak yeniden adlandırıldı (${assigned.length} personel taşındı).`);
    return Response.json({ ...groupState(saved), personnelMoved: assigned.length });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Grup güncellenemedi." }, { status: 400 });
  }
}
