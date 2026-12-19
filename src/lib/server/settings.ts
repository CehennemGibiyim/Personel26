import { db } from "@/db";
import { appSettings, activityLogs } from "@/db/schema";
import { eq } from "drizzle-orm";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings";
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
