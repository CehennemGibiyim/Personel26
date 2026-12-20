import { THEMES, normalizeCustomThemes, type Theme } from "@/lib/themes";
import { parseStaffGroup, isCustomGroup, isBuiltinStaffGroup, BUILTIN_STAFF_GROUPS, cleanCustomLabel, staffGroupMeta } from "@/lib/shared";
import { cleanPeriodKeys } from "@/lib/periods";
/** Kısa süreli geri alma kaydındaki nöbet sütunu (sütun silinince yeniden kurulabilsin diye). */
export type DeletedDutyColumn = {
  departmentId: string; periodYear: number; periodMonth: number; key: string;
  service: string; shiftLabel: string; startTime: string; endTime: string; position: number;
};
/** Harici kopya (yedek aynası) çalıştırmasının özeti. */
export type BackupMirrorSummary = {
  /** ISO zaman damgası. */
  at: string;
  /** Kopyalanan klasör (aynalanan hedef). */
  target: string;
  /** Panelden yazılan JSON yedeği sayısı. */
  jsonCopied: number;
  /** Kopyalanan `.sql` yedeği sayısı (yalnızca Windows kurulumunda üretilir). */
  sqlCopied: number;
  /** SHA-256 sağlaması **doğrulanmış** dosya sayısı. */
  verified: number;
  /** Doğrulanamayan/hatalı dosya adları. */
  failed: string[];
  /** Taşınan toplam bayt. */
  bytes: number;
};
/** Son yedek doğrulama özeti (`POST /api/backup/verify` yazar). */
export type BackupCheckSummary = {
  /** ISO zaman damgası. */
  at: string;
  /** Denetlenen JSON yedeği sayısı. */
  checked: number;
  ok: number;
  failed: number;
  /** Kurulum klasöründe denetlenen .sql yedeği sayısı (sunucu kurulumları). */
  filesChecked: number;
  /** Kurulum klasöründeki .sql yedeklerinden eksik/kesik olanların adı. */
  truncatedFiles: string[];
};
/** Silinen özel grubun geri alma kaydı; pencere dolunca sunucu okurken ayıklar. */
export type DeletedCustomGroup = {
  group: string; label: string; deletedAt: string; columns: DeletedDutyColumn[];
};
export type AppSettings = {
  institution: string; shortName: string; email: string; phone: string; address: string; logo: string | null;
  theme: string; /** Açıkken tema, işletim sisteminin açık/koyu tercihini izler (yeni kurulumlarda varsayılan). */ themeAuto: boolean; /** Kullanıcının oluşturduğu temalar (en çok 10). */ customThemes: Theme[]; compact: boolean; reducedMotion: boolean; maskTc: boolean;
  autoBackup: boolean; backupRetention: number;
  notifyImports: boolean; notifySystem: boolean; notifyBackups: boolean;
  /** Elle eklenen nöbet grupları ("OZEL:<ad>"); personeli olmayanlar da yedeğe girsin diye veritabanında saklanır. */
  customGroups: string[];
  /** Yerleşik grupların görünen adları ("SAGLIK" → "Hemşire"); kimlikleri değişmez. */
  staffGroupNames: Record<string, string>;
  /** Sekme çubuğundan gizlenen yerleşik gruplar (silmek yerine). Sağlık grubu gizlenemez. */
  hiddenStaffGroups: string[];
  /** Silinen özel gruplar ve nöbet sütunları: kısa süre içinde "Geri al" ile döner. */
  deletedCustomGroups: DeletedCustomGroup[];
  /** Kilitleme dönemleri ("YYYY-MM"). Kilitli dönemde puantaj/izin/nöbet değişmez. */
  lockedPeriods: string[];
  /** Açıkken içinde bulunulan aydan önceki tüm aylar otomatik kilitlidir. */
  autoLockPreviousPeriods: boolean;
  /** Son yedek doğrulamasının özeti; hiç koşmadıysa null. */
  lastBackupCheck: BackupCheckSummary | null;
  /** Harici kopya hedefi (mutlak yol); seçilmediyse null. */
  backupMirrorFolder: string | null;
  /** Son harici kopya çalıştırmasının özeti; hiç koşmadıysa null. */
  lastBackupMirror: BackupMirrorSummary | null;
};
export const DEFAULT_SETTINGS: AppSettings = {
  institution: "Personel26 Sağlık Kurumu", shortName: "Personel26", email: "", phone: "", address: "", logo: null,
  theme: "original", themeAuto: true, customThemes: [], compact: false, reducedMotion: false, maskTc: true,
  autoBackup: true, backupRetention: 30,
  notifyImports: true, notifySystem: true, notifyBackups: true,
  customGroups: [],
  staffGroupNames: {},
  hiddenStaffGroups: [],
  deletedCustomGroups: [],
  lockedPeriods: [],
  autoLockPreviousPeriods: false,
  lastBackupCheck: null,
  backupMirrorFolder: null,
  lastBackupMirror: null,
};
export function validateSettings(input: unknown): AppSettings {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Geçersiz ayar verisi.");
  const value = input as Record<string, unknown>;
  const result = { ...DEFAULT_SETTINGS };
  for (const key of ["institution", "shortName", "email", "phone", "address"] as const) {
    if (typeof value[key] !== "string" || value[key].length > (key === "address" ? 1000 : 180)) throw new Error("Kurum bilgilerini kontrol edin.");
    result[key] = value[key].trim();
  }
  if (!result.institution || !result.shortName) throw new Error("Kurum adı ve kısa ad zorunludur.");
  if (result.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.email)) throw new Error("Geçerli bir e-posta adresi girin.");
  if (value.logo !== null && value.logo !== undefined) {
    if (typeof value.logo !== "string" || value.logo.length > 400000 || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(value.logo)) throw new Error("Geçersiz kurum logosu.");
    result.logo = value.logo;
  }
  result.customThemes = normalizeCustomThemes(value.customThemes);
  // Bilinmeyen veya silinmiş tema, kaydı reddetmek yerine ana temaya döner (tema koruması).
  const known = THEMES.some(t => t.id === value.theme) || result.customThemes.some(t => t.id === value.theme);
  result.theme = known ? String(value.theme) : "original";
  // Eski kayıtlarda alan yoktur: mevcut kullanıcıların teması kendiliğinden değişmesin.
  result.themeAuto = typeof value.themeAuto === "boolean" ? value.themeAuto : false;
  for (const key of ["compact", "reducedMotion", "maskTc", "autoBackup", "notifyImports", "notifySystem", "notifyBackups"] as const) {
    if (typeof value[key] !== "boolean") throw new Error("Geçersiz tercih.");
    result[key] = value[key];
  }
  const retention = Number(value.backupRetention);
  if (!Number.isInteger(retention) || retention < 5 || retention > 365) throw new Error("Yedek saklama adedi 5–365 arasında olmalıdır.");
  result.backupRetention = retention;
  result.customGroups = cleanCustomGroups(value.customGroups);
  result.staffGroupNames = cleanStaffGroupNames(value.staffGroupNames);
  result.hiddenStaffGroups = cleanHiddenStaffGroups(value.hiddenStaffGroups);
  result.deletedCustomGroups = cleanDeletedCustomGroups(value.deletedCustomGroups);
  // Dönem kilidi: geçersiz/yinelenen anahtarlar reddedilmek yerine ayıklanır —
  // eski bir ekranın kaydı kilidi bozmasın (customGroups deseniyle aynı).
  result.lockedPeriods = cleanPeriodKeys(value.lockedPeriods);
  result.autoLockPreviousPeriods = typeof value.autoLockPreviousPeriods === "boolean"
    ? value.autoLockPreviousPeriods
    : false;
  result.lastBackupCheck = cleanBackupCheck(value.lastBackupCheck);
  result.backupMirrorFolder = cleanMirrorFolder(value.backupMirrorFolder);
  result.lastBackupMirror = cleanBackupMirror(value.lastBackupMirror);
  return result;
}
/** Geçersiz/yinelenen kayıtları ayıklar; en çok 50 özel grup. */
export function cleanCustomGroups(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  for (const item of input) {
    const g = parseStaffGroup(item);
    if (isCustomGroup(g) && !out.includes(g)) out.push(g);
    if (out.length >= 50) break;
  }
  return out;
}
/**
 * Geri alma kayıtları: yalnız özel gruplar, geçerli tarih, en çok 10 kayıt ve
 * kayıt başına 200 sütun. Bozuk alanlar sessizce atılır (ayar dosyası bozulmasın).
 */
export function cleanDeletedCustomGroups(input: unknown): DeletedCustomGroup[] {
  if (!Array.isArray(input)) return [];
  const out: DeletedCustomGroup[] = [];
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  for (const item of input) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const group = parseStaffGroup(row.group);
    if (!isCustomGroup(group) || out.some(x => x.group === group)) continue;
    const deletedAt = typeof row.deletedAt === "string" && Number.isFinite(Date.parse(row.deletedAt)) ? row.deletedAt : "";
    if (!deletedAt) continue;
    const columns: DeletedDutyColumn[] = [];
    if (Array.isArray(row.columns)) {
      for (const entry of row.columns) {
        if (!entry || typeof entry !== "object") continue;
        const col = entry as Record<string, unknown>;
        const departmentId = typeof col.departmentId === "string" ? col.departmentId : "";
        const key = text(col.key, 120);
        const periodYear = Number(col.periodYear);
        const periodMonth = Number(col.periodMonth);
        if (!departmentId || !key || !Number.isInteger(periodYear) || !Number.isInteger(periodMonth) || periodMonth < 1 || periodMonth > 12) continue;
        columns.push({
          departmentId, periodYear, periodMonth, key,
          service: text(col.service, 120), shiftLabel: text(col.shiftLabel, 120),
          startTime: text(col.startTime, 8), endTime: text(col.endTime, 8),
          position: Number.isInteger(Number(col.position)) ? Number(col.position) : 0,
        });
        if (columns.length >= 200) break;
      }
    }
    out.push({ group, label: staffGroupMeta(group).label, deletedAt, columns });
    if (out.length >= 10) break;
  }
  return out;
}
/** Yerleşik grup adları: yalnız bilinen gruplar, 2–30 karakter, tekrar yok. */
export function cleanStaffGroupNames(input: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  for (const group of BUILTIN_STAFF_GROUPS) {
    const label = cleanCustomLabel((input as Record<string, unknown>)[group]);
    if (label) out[group] = label;
  }
  return out;
}
/** Gizlenen yerleşik gruplar: sağlık grubu (varsayılan) asla gizlenmez. */
export function cleanHiddenStaffGroups(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  for (const item of input) {
    if (!isBuiltinStaffGroup(item) || item === "SAGLIK" || out.includes(item)) continue;
    out.push(item);
  }
  return out;
}
export function publishSettings(settings: AppSettings) {
  if (typeof window === "undefined") return;
  localStorage.setItem("p26-settings", JSON.stringify(settings));
  window.dispatchEvent(new CustomEvent("p26-settings", { detail: settings }));
}

/**
 * `lastBackupCheck` kaydını ayıklar. Bozuk/eksik alan **varsayılanı ezmesine**
 * izin verilmez: yedek doğrulama özeti yalnızca gösterim verisidir, yok sayılır.
 */
export function cleanBackupCheck(input: unknown): BackupCheckSummary | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const value = input as Record<string, unknown>;
  const at = typeof value.at === "string" && !Number.isNaN(Date.parse(value.at)) ? value.at : null;
  if (!at) return null;
  const num = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.min(Math.floor(n), 1_000_000) : 0;
  };
  return {
    at,
    checked: num(value.checked),
    ok: num(value.ok),
    failed: num(value.failed),
    filesChecked: num(value.filesChecked),
    truncatedFiles: Array.isArray(value.truncatedFiles)
      ? value.truncatedFiles.filter((name): name is string => typeof name === "string").slice(0, 40)
      : [],
  };
}

/**
 * Harici kopya hedefi. Yalnızca **mutlak** yol kabul edilir: göreli yol,
 * sunucunun çalışma klasörüne göre anlam değiştirir ve yanlış diske yazmak
 * "yedek aldım" sanısı üretirdi.
 */
export function cleanMirrorFolder(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const value = input.trim();
  if (!value || value.length > 500) return null;
  const absolute = value.startsWith("/") || /^[A-Za-z]:[\\/]/.test(value) || value.startsWith("\\\\");
  return absolute ? value : null;
}

/**
 * `lastBackupMirror` kaydını ayıklar. Bozuk/eksik alan varsayılanı ezemez;
 * başarısız dosya adları en fazla 40 ile sınırlıdır.
 */
export function cleanBackupMirror(input: unknown): BackupMirrorSummary | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const value = input as Record<string, unknown>;
  const at = typeof value.at === "string" && !Number.isNaN(Date.parse(value.at)) ? value.at : null;
  const target = cleanMirrorFolder(value.target);
  if (!at || !target) return null;
  const num = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.min(Math.floor(n), 1_000_000_000) : 0;
  };
  return {
    at,
    target,
    jsonCopied: num(value.jsonCopied),
    sqlCopied: num(value.sqlCopied),
    verified: num(value.verified),
    bytes: num(value.bytes),
    failed: Array.isArray(value.failed)
      ? value.failed.filter((name): name is string => typeof name === "string").slice(0, 40)
      : [],
  };
}
