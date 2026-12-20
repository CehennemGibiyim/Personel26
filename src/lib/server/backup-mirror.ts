/**
 * **Harici yedek kopyası** (yedek aynası).
 *
 * 10. tur yedekleri *doğrulamayı* öğretti; asıl soru ise hâlâ şuydu: doğrulanan
 * yedek **nerede duruyor**? Panelin yedekleri veritabanıyla aynı makinede
 * (`db_backups` tablosu + Windows kurulumunda `backups/` klasörü) durur. Disk
 * ölürse, bilgisayar çalınırsa veya bir fidye yazılımı klasörü şifrelerse
 * "30 yedeğim var" cümlesinin hiçbir değeri kalmaz. INCELEME-RAPORU.md'nin en
 * son açık önerisi buydu ve bu modül onu panele bağlar:
 *
 *   · Yedekler **ikinci bir klasöre** (USB disk, harici SSD, ağ paylaşımı)
 *     kopyalanır; panel hedefi `app_settings`'te tutar, böylece hedef de
 *     yedeğin kendisi gibi kalıcı olur.
 *   · Her kopyanın **SHA-256** sağlaması kaynakla karşılaştırılır. "Kopyaladım"
     demek yetmez; **aynı baytların orada olduğunu** kanıtlarız — USB'ye yazılan
 *     yarım dosya en sakin bozulma biçimidir.
 *   · `.sql` kopyaları **yalnızca tamamsa** alınır; kesik bir pg_dump çıktısını
 *     harici diske kopyalamak, sahte bir güvenlik hissi üretirdi.
 *   · Panelden indirilen JSON yedeğiyle **birebir aynı biçim** yazılır
 *     (`JSON.stringify(data, null, 2)`), yani harici kopya başka bir makinede
 *     "Dosyadan geri yükle" ile kullanılabilir.
 *
 * Yalnızca sunucuda çalışır (Node `fs`/`crypto`); GitHub Pages köprüsünde bu uç
 * yoktur. Yazma hedefi yöneticinin verdiği **mutlak** bir yoldur — CSRF koruması
 * ve panel kilidi bu yüzden şarttır (panel şifresizken hedefi biri
 * değiştirebilir; bkz. INCELEME-RAPORU.md Y-7 notu).
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { db } from "@/db";
import { dbBackups } from "@/db/schema";
import { desc } from "drizzle-orm";
import { cleanMirrorFolder, type BackupMirrorSummary } from "@/lib/settings";
import { backupFolder, dumpLooksComplete, listBackupFiles } from "./backup-folder";
import { getSettings, logActivity, patchGlobalSettings } from "./settings";

/** Her türden (json/sql) en fazla kaç kopya hedefte tutulur. */
export const MIRROR_KEEP_PER_KIND = 14;
/** Tek çalıştırmada kopyalanan en yeni JSON yedeği sayısı. */
export const MIRROR_JSON_LIMIT = 10;

export type MirrorOutcome = {
  name: string;
  kind: "json" | "sql";
  bytes: number;
  /** Kopya gerçekten yazıldı mı, yoksa hedefte zaten aynı mıydı? */
  copied: boolean;
  /** Kaynak ve hedef SHA-256'sı eşleşiyor mu? */
  verified: boolean;
  reason: string | null;
};

function sha256File(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function sha256Text(text: string): string {
  return createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
}

/** Dosya adını hedef için güvenli hale getirir (aynı adlı yedekler çakışmasın). */
function safeName(filename: string, id: string): string {
  const base = path.basename(String(filename || "yedek.json")).replace(/[^\w.\-]+/g, "_").slice(0, 120);
  const short = id.slice(0, 8);
  return base.replace(/\.json$/i, "") + `.${short}.json`;
}

/** Klasördeki yedekleri en yeniden eskiye dizer ve fazlasını siler. */
function pruneDir(dir: string, keep: number): number {
  let removed = 0;
  try {
    const files = readdirSync(dir)
      .map((name) => ({ name, mtime: statSync(path.join(dir, name)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    for (const file of files.slice(keep)) {
      try {
        rmSync(path.join(dir, file.name));
        removed += 1;
      } catch { /* silinemiyorsa bırak: asıl kopyalama etkilenmez */ }
    }
  } catch {
    return 0;
  }
  return removed;
}

/**
 * Harici kopyanın durumu: hedef, hedefin varlığı ve son çalıştırma özeti.
 * `GET /api/backup/folder` bu nesneyi arayüze taşır.
 *
 * Hedef **klasör olarak var olmalı**: USB disk takılı değilse panel bunu
 * "hedef yok" diye gösterir; aksi hâlde kullanıcı kopyanın durduğunu sanırdı.
 */
export async function mirrorStatus(): Promise<{
  configured: boolean; folder: string | null; exists: boolean; last: BackupMirrorSummary | null;
}> {
  const settings = await getSettings();
  const folder = cleanMirrorFolder(settings.backupMirrorFolder);
  let exists = false;
  if (folder) {
    try {
      exists = existsSync(folder) && statSync(folder).isDirectory();
    } catch {
      exists = false;
    }
  }
  return { configured: Boolean(folder), folder, exists, last: settings.lastBackupMirror ?? null };
}

/**
 * Harici kopya hedefini ayarlar. `null` hedefi kaldırır (kopyalar silinmez).
 *
 * Hedef **yazma denemesiyle** doğrulanır: klasör yoksa oluşturulur, izin yoksa
 * hata hemen alınır — kullanıcı "kopyaladım" yazısını görüp boş disk bulamaz.
 */
export async function setMirrorFolder(folder: string | null): Promise<{ folder: string | null }> {
  const next = cleanMirrorFolder(folder);
  if (folder && !next) throw new Error("Harici kopya hedefi tam (mutlak) bir yol olmalı. Örn. E:\\Personel26-Yedekler \\\\sunucu\\paylasim");
  if (next) {
    mkdirSync(next, { recursive: true });
    const probe = path.join(next, ".personel26-yazma-denemesi");
    writeFileSync(probe, "ok", "utf8");
    rmSync(probe, { force: true });
    if (next === backupFolder()) throw new Error("Harici kopya, yedek klasörünün kendisi olamaz. Farklı bir disk/klasör seçin.");
  }
  await patchGlobalSettings({ backupMirrorFolder: next });
  await logActivity("BACKUP_MIRROR", next
    ? `Harici kopya hedefi ayarlandı: ${next}`
    : "Harici kopya hedefi kaldırıldı.");
  return { folder: next };
}

/**
 * Yedekleri harici hedefe kopyalar ve her kopyanın SHA-256'sını doğrular.
 *
 * @param input.limit  kopyalanacak en yeni JSON yedeği sayısı
 */
export async function runBackupMirror(input: { limit?: number } = {}): Promise<{ summary: BackupMirrorSummary; outcomes: MirrorOutcome[] }> {
  const settings = await getSettings();
  const target = cleanMirrorFolder(settings.backupMirrorFolder);
  if (!target) throw new Error("Harici kopya hedefi seçili değil. Önce bir klasör belirtin (USB disk, harici SSD veya ağ paylaşımı).");
  if (!existsSync(target)) mkdirSync(target, { recursive: true });

  const jsonDir = path.join(target, "json");
  const sqlDir = path.join(target, "sql");
  mkdirSync(jsonDir, { recursive: true });
  mkdirSync(sqlDir, { recursive: true });

  const outcomes: MirrorOutcome[] = [];
  let bytes = 0;

  // 1) Panelden indirilen JSON yedekleriyle aynı biçimde yaz.
  const limit = Math.min(Math.max(Number(input.limit) || MIRROR_JSON_LIMIT, 1), MIRROR_KEEP_PER_KIND);
  const rows = await db.select({
    id: dbBackups.id, filename: dbBackups.filename, data: dbBackups.data, createdAt: dbBackups.createdAt,
  }).from(dbBackups).orderBy(desc(dbBackups.createdAt)).limit(limit);

  for (const row of rows) {
    const name = safeName(row.filename, row.id);
    const dest = path.join(jsonDir, name);
    try {
      const text = JSON.stringify(row.data, null, 2);
      const sourceDigest = sha256Text(text);
      let copied = true;
      if (existsSync(dest) && sha256File(dest) === sourceDigest) {
        copied = false; // hedefte zaten aynı baytlar var (USB'de gereksiz yazma yapma)
      } else {
        writeFileSync(dest, text, "utf8");
      }
      const verified = sha256File(dest) === sourceDigest;
      const size = statSync(dest).size;
      if (verified && copied) bytes += size;
      outcomes.push({
        name, kind: "json", bytes: size, copied, verified,
        reason: verified ? null : "Kopyanın sağlama toplamı kaynakla eşleşmedi.",
      });
    } catch (error) {
      outcomes.push({
        name, kind: "json", bytes: 0, copied: false, verified: false,
        reason: error instanceof Error ? error.message : "Kopyalanamadı.",
      });
    }
  }

  // 2) Windows kurulumundaki .sql kopyaları — yalnızca tamamlanmış olanlar.
  const sourceFolder = backupFolder();
  const sqlFiles = sourceFolder ? listBackupFiles(sourceFolder) : [];
  for (const file of sqlFiles) {
    const source = path.join(sourceFolder as string, file.name);
    const dest = path.join(sqlDir, file.name);
    if (!file.complete) {
      outcomes.push({
        name: file.name, kind: "sql", bytes: file.size, copied: false, verified: false,
        reason: "Kaynak SQL yedeği eksik yazılmış (pg_dump tamamlanmamış) — kopyalanmadı.",
      });
      continue;
    }
    try {
      const sourceDigest = sha256File(source);
      let copied = true;
      if (existsSync(dest) && sha256File(dest) === sourceDigest) copied = false;
      else {
        // Büyük SQL dosyalarını belleğe almadan kopyala, sonra sağlama karşılaştır.
        copyFileSync(source, dest);
      }
      const verified = sha256File(dest) === sourceDigest;
      if (verified && copied) bytes += statSync(dest).size;
      outcomes.push({
        name: file.name, kind: "sql", bytes: file.size, copied, verified,
        reason: verified ? null : "Kopyanın sağlama toplamı kaynakla eşleşmedi.",
      });
      // Boş/bilinmeyen durum için ek sigorta: kaynak kesikse işaret zaten yoktu.
      if (verified && !dumpLooksComplete(dest)) {
        outcomes[outcomes.length - 1].verified = false;
        outcomes[outcomes.length - 1].reason = "Kopyada pg_dump tamamlanma işareti bulunamadı.";
      }
    } catch (error) {
      outcomes.push({
        name: file.name, kind: "sql", bytes: 0, copied: false, verified: false,
        reason: error instanceof Error ? error.message : "Kopyalanamadı.",
      });
    }
  }

  const jsonCopied = outcomes.filter((o) => o.kind === "json" && o.verified).length;
  const sqlCopied = outcomes.filter((o) => o.kind === "sql" && o.verified).length;
  const verified = outcomes.filter((o) => o.verified).length;
  const failed = outcomes.filter((o) => !o.verified).map((o) => `${o.name}: ${o.reason ?? "doğrulanamadı"}`);
  const pruned = pruneDir(jsonDir, MIRROR_KEEP_PER_KIND) + pruneDir(sqlDir, MIRROR_KEEP_PER_KIND);

  const summary: BackupMirrorSummary = {
    at: new Date().toISOString(),
    target,
    jsonCopied,
    sqlCopied,
    verified,
    failed,
    bytes,
  };
  await patchGlobalSettings({ lastBackupMirror: summary });
  await logActivity(
    "BACKUP_MIRROR",
    failed.length
      ? `Harici kopya: ${verified} dosya doğrulandı, ${failed.length} dosya kopyalanamadı (${target}). Eski kopyalardan ${pruned} tanısı silindi.`
      : `Harici kopya doğrulandı: ${verified} dosya hedefte (${target}). Eski kopyalardan ${pruned} tanısı silindi.`,
  );
  return { summary, outcomes };
}
