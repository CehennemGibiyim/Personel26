import { db } from "@/db";
import { appSettings, dutyColumns, personnel } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getSettings, logActivity } from "@/lib/server/settings";
import { cleanCustomGroups, cleanDeletedCustomGroups, cleanHiddenStaffGroups, cleanStaffGroupNames, DEFAULT_SETTINGS, type AppSettings, type DeletedCustomGroup } from "@/lib/settings";
import {
  BUILTIN_STAFF_GROUPS, STAFF_GROUP_META, cleanCustomLabel, isBuiltinStaffGroup,
  isCustomGroup, makeCustomGroup, parseStaffGroup, staffGroupMeta,
} from "@/lib/shared";
import { denyCrossOrigin } from "@/lib/server/guard";
export const dynamic = "force-dynamic";

/** Nöbet gruplarıyla ilgili ayarları yazar; diğer tercihler korunur. */
async function saveSettingsFields(patch: Partial<AppSettings>) {
  const current = await getSettings();
  const data = { ...DEFAULT_SETTINGS, ...current, ...patch };
  await db.insert(appSettings).values({ id: "global", data, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appSettings.id, set: { data, updatedAt: new Date() } });
  return data;
}

/** Silinen özel grubun geri alınabildiği süre (5 dakika). */
const UNDO_WINDOW_MS = 5 * 60 * 1000;

/** Geçerlilik süresi dolmamış geri alma kayıtları. */
function activeDeleted(settings: AppSettings): DeletedCustomGroup[] {
  const now = Date.now();
  return cleanDeletedCustomGroups(settings.deletedCustomGroups).filter(row => {
    const age = now - Date.parse(row.deletedAt);
    return age >= 0 && age <= UNDO_WINDOW_MS;
  });
}

/** Silinmiş ama geri alınabilir gruplar: "+ Özel" panelinde 5 dakika listelenir. */
function deletedState(settings: AppSettings) {
  const now = Date.now();
  return activeDeleted(settings).map(row => ({
    group: row.group,
    label: row.label,
    columns: row.columns.length,
    deletedAt: row.deletedAt,
    expiresAt: new Date(Date.parse(row.deletedAt) + UNDO_WINDOW_MS).toISOString(),
    remainingMs: Math.max(0, Date.parse(row.deletedAt) + UNDO_WINDOW_MS - now),
  }));
}

/** Arayüzün tek istekte eşitlemesi için grupların tam durumu. */
function groupState(settings: AppSettings) {
  const groups = cleanCustomGroups(settings.customGroups);
  return {
    groups,
    names: cleanStaffGroupNames(settings.staffGroupNames),
    hidden: cleanHiddenStaffGroups(settings.hiddenStaffGroups),
    // Sayfa yenilense de silinen gruplar kaybolmaz: panel bu listeden geri yükler.
    deleted: deletedState(settings),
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
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(request);
  if (denied) return denied;

  try {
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
 * - transfer: grubun tüm personelini hedef gruba taşır; iki tanım da kalır.
 * - merge: personeli ve nöbet sütunlarını hedefe taşır, kaynak özel grubu siler.
 *   Taşıma ve birleştirme tek transaction'da yapılır; yarım kalmış taşıma olmaz.
 * - restore-deleted: silinen özel grubu nöbet sütunlarıyla geri getirir (5 dakika).
 */
export async function PATCH(request: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(request);
  if (denied) return denied;

  try {
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    const action = body?.action;
    if (!body || !["rename", "delete", "hide", "show", "transfer", "merge", "restore-deleted"].includes(String(action))) {
      return Response.json({ error: "Geçersiz grup işlemi." }, { status: 400 });
    }
    const settings = await getSettings();
    const groups = cleanCustomGroups(settings.customGroups ?? []);

    // Silmeyi geri al: grup ve nöbet sütunları kayıttan yeniden kurulur.
    if (action === "restore-deleted") {
      const archive = cleanDeletedCustomGroups(settings.deletedCustomGroups);
      const rawRestore = body.from ?? body.group;
      const target = parseStaffGroup(typeof rawRestore === "string" ? rawRestore : "");
      const entry = archive.find(row => row.group === target);
      if (!entry) {
        return Response.json({ error: "Geri alınacak grup bulunamadı; kayıt zaten geri alınmış olabilir." }, { status: 404 });
      }
      if (!activeDeleted(settings).some(row => row.group === target)) {
        return Response.json({ error: "Geri alma süresi doldu; grup silinmiş sayılır." }, { status: 410 });
      }
      const nextGroups = groups.includes(entry.group) ? groups : [...groups, entry.group];
      const nextSettings: AppSettings = {
        ...DEFAULT_SETTINGS, ...settings,
        customGroups: nextGroups,
        deletedCustomGroups: archive.filter(row => row.group !== entry.group),
      };
      await db.transaction(async tx => {
        if (entry.columns.length) {
          // Aynı sütun arada yeniden eklenmiş olabilir; çakışanlar korunur.
          await tx.insert(dutyColumns).values(entry.columns.map(col => ({ ...col, staffGroup: entry.group }))).onConflictDoNothing();
        }
        await tx.insert(appSettings).values({ id: "global", data: nextSettings, updatedAt: new Date() })
          .onConflictDoUpdate({ target: appSettings.id, set: { data: nextSettings, updatedAt: new Date() } });
      });
      await logActivity("STAFF_GROUP", `"${entry.label}" özel grubu geri alındı (${entry.columns.length} nöbet sütunu geri yüklendi).`);
      return Response.json({ ...groupState(nextSettings), restored: true, restoredColumns: entry.columns.length });
    }

    const rawFrom = body.from ?? body.group;
    const fromCode = typeof rawFrom === "string" ? rawFrom : "";
    const builtin = isBuiltinStaffGroup(fromCode) ? fromCode : "";
    const from = builtin || parseStaffGroup(fromCode);

    if (action === "transfer" || action === "merge") {
      if (!builtin && !isCustomGroup(from)) {
        return Response.json({ error: "Nöbet grubu bulunamadı." }, { status: 404 });
      }
      if (action === "merge" && builtin) {
        return Response.json({ error: "Yerleşik gruplar birleştirilmez; personelini taşıyın veya grubu gizleyin." }, { status: 400 });
      }
      const rawTo = body.to;
      const toBuiltin = isBuiltinStaffGroup(typeof rawTo === "string" ? rawTo : "") ? String(rawTo) : "";
      const to = toBuiltin || makeCustomGroup(typeof rawTo === "string" ? rawTo : "");
      if (!to) return Response.json({ error: "Hedef grup seçin." }, { status: 400 });
      if (to === from) return Response.json({ error: "Kaynak ve hedef grup aynı olamaz." }, { status: 400 });

      // Kaynak grup gerçekten var mı (listede, personelde veya sütunda)?
      if (!builtin) {
        const [sourcePeople, sourceColumns] = await Promise.all([
          db.select({ id: personnel.id }).from(personnel).where(eq(personnel.staffGroup, from)),
          db.select({ id: dutyColumns.id }).from(dutyColumns).where(eq(dutyColumns.staffGroup, from)),
        ]);
        if (!groups.includes(from) && !sourcePeople.length && !sourceColumns.length) {
          return Response.json({ error: "Özel grup bulunamadı." }, { status: 404 });
        }
      }
      // Hedef, yerleşik grup ya da bilinen bir özel grup olmalı (yazım hatası yeni grup açmasın).
      if (!toBuiltin) {
        const [targetPeople, targetColumns] = await Promise.all([
          db.select({ id: personnel.id }).from(personnel).where(eq(personnel.staffGroup, to)),
          db.select({ id: dutyColumns.id }).from(dutyColumns).where(eq(dutyColumns.staffGroup, to)),
        ]);
        if (!groups.includes(to) && !targetPeople.length && !targetColumns.length) {
          return Response.json({ error: "Hedef grup bulunamadı." }, { status: 404 });
        }
      }

      const fromLabel = staffGroupMeta(from).label;
      const toLabel = staffGroupMeta(to).label;
      const nextGroups = action === "merge" ? groups.filter(g => g !== from) : groups;
      const nextSettings: AppSettings = { ...DEFAULT_SETTINGS, ...settings, customGroups: nextGroups };

      const result = await db.transaction(async tx => {
        const moved = await tx.update(personnel).set({ staffGroup: to })
          .where(eq(personnel.staffGroup, from)).returning({ id: personnel.id });
        let columnsMoved = 0;
        if (action === "merge") {
          // Anahtar tekilliği (servis, dönem, anahtar) üzerindedir; aynı dönemde
          // aynı anahtar iki grupta bulunamaz, bu yüzden taşıma çakışmaz.
          const columns = await tx.select({ id: dutyColumns.id }).from(dutyColumns).where(eq(dutyColumns.staffGroup, from));
          if (columns.length) {
            await tx.update(dutyColumns).set({ staffGroup: to }).where(eq(dutyColumns.staffGroup, from));
          }
          columnsMoved = columns.length;
          await tx.insert(appSettings).values({ id: "global", data: nextSettings, updatedAt: new Date() })
            .onConflictDoUpdate({ target: appSettings.id, set: { data: nextSettings, updatedAt: new Date() } });
        }
        return { personnelMoved: moved.length, columnsMoved };
      });

      await logActivity("STAFF_GROUP", action === "merge"
        ? `"${fromLabel}" özel grubu "${toLabel}" ile birleştirildi (${result.personnelMoved} personel, ${result.columnsMoved} nöbet sütunu taşındı).`
        : `"${fromLabel}" grubundaki ${result.personnelMoved} personel "${toLabel}" grubuna toplu taşındı.`);
      return Response.json({
        ...groupState(nextSettings),
        personnelMoved: result.personnelMoved,
        columnsMoved: result.columnsMoved,
        merged: action === "merge",
      });
    }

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
    const columns = await db.select().from(dutyColumns).where(eq(dutyColumns.staffGroup, from));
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
      const deletedAt = new Date().toISOString();
      // Grup ve sütunlar önce kayda alınır; "Geri al" bu kayıttan yeniden kurar.
      const snapshot: DeletedCustomGroup = {
        group: from, label, deletedAt,
        columns: columns.map(col => ({
          departmentId: col.departmentId, periodYear: col.periodYear, periodMonth: col.periodMonth,
          key: col.key, service: col.service, shiftLabel: col.shiftLabel,
          startTime: col.startTime, endTime: col.endTime, position: col.position,
        })),
      };
      const nextSettings: AppSettings = {
        ...DEFAULT_SETTINGS, ...settings,
        customGroups: next,
        deletedCustomGroups: [snapshot, ...activeDeleted(settings).filter(row => row.group !== from)].slice(0, 10),
      };
      await db.transaction(async tx => {
        await tx.delete(dutyColumns).where(eq(dutyColumns.staffGroup, from));
        await tx.insert(appSettings).values({ id: "global", data: nextSettings, updatedAt: new Date() })
          .onConflictDoUpdate({ target: appSettings.id, set: { data: nextSettings, updatedAt: new Date() } });
      });
      await logActivity("STAFF_GROUP", `"${label}" özel nöbet grubu silindi; ${UNDO_WINDOW_MS / 60000} dakika içinde geri alınabilir.`);
      return Response.json({
        ...groupState(nextSettings),
        undo: {
          group: from, label, columns: columns.length,
          expiresAt: new Date(Date.parse(deletedAt) + UNDO_WINDOW_MS).toISOString(),
        },
      });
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
