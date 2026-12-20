import { db } from "@/db";
import { appSettings, activityLogs } from "@/db/schema";
import { eq } from "drizzle-orm";
import { DEFAULT_SETTINGS, validateSettings, type AppSettings } from "@/lib/settings";
import { CROSS_ORIGIN_MESSAGE, denyCrossOrigin } from "@/lib/server/guard";
import { setStaffGroupNames, setHiddenStaffGroups } from "@/lib/shared";
export async function getSettings(): Promise<AppSettings> {
  const row = (await db.select().from(appSettings).where(eq(appSettings.id, "global")))[0];
  const settings = { ...DEFAULT_SETTINGS, ...row?.data } as AppSettings;
  // Yerleşik grup adları ve gizlenen gruplar tüm sunucu çıktılarında (Excel, PDF,
  // nöbet listesi) aynı görünsün diye burada uygulanır.
  setStaffGroupNames(settings.staffGroupNames);
  setHiddenStaffGroups(settings.hiddenStaffGroups);
  return settings;
}
/**
 * Global ayar satırına **kısmi** yama uygular (yalnızca verilen alanlar).
 *
 * Neden ortak: dönem kilidi, yedek doğrulama özeti ve harici kopya özeti aynı
 * `app_settings#global` satırını paylaşıyor. Her biri kendi yazma döngüsünü
 * kopyaladığında biri diğerinin alanını silebilirdi; burada yama bir kez
 * `validateSettings`'ten geçer, böylece yedeğe giren veri de temiz kalır.
 */
export async function patchGlobalSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  const existing = (await db.select().from(appSettings).where(eq(appSettings.id, "global")))[0];
  const data = { ...(existing?.data ?? {}), ...patch } as Record<string, unknown>;
  await db.insert(appSettings)
    .values({ id: "global", data, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appSettings.id, set: { data, updatedAt: new Date() } });
  const settings = validateSettings({ ...DEFAULT_SETTINGS, ...data }) as AppSettings;
  setStaffGroupNames(settings.staffGroupNames);
  setHiddenStaffGroups(settings.hiddenStaffGroups);
  return settings;
}

export async function logActivity(action: string, description: string) {
  await db.insert(activityLogs).values({ action, description });
}
/**
 * @deprecated Kaynak reddi artık `denyCrossOrigin` ile hazır 403 yanıtı döner
 * (bkz. src/lib/server/guard.ts). Bu ad yalnızca eski çağıranlar için korundu.
 */
export function requireSameOrigin(request: Request) {
  if (denyCrossOrigin(request)) throw new Error(CROSS_ORIGIN_MESSAGE);
}
