/**
 * Kurulum klasöründeki `backups` dizini.
 *
 * Windows kurulumunda dosyalar Personel26'nın kurulu olduğu klasörde tutulur
 * (`P26_ROOT`, varsayılan olarak kurulum kökü). Yedek, paketteki `pg_dump.exe`
 * doğrudan çalıştırılarak alınır; 7 günden eski yedekler temizlenir.
 *
 * PowerShell betiği bilinçli olarak kullanılmaz: antivirüs programları
 * `powershell.exe -ExecutionPolicy Bypass` zincirini ve betikten dosya yazmayı
 * sık sık engellediği için otomatik ve elle yedekler başarısız oluyordu.
 * Doğrudan pg_dump/psql çağrısı hem daha hızlı hem de imzalı PostgreSQL
 * araçlarıyla çalıştığı için antivirüs davranış korumalarına takılmaz.
 *
 * Bu modül yalnızca sunucuda kullanılır; GitHub Pages (statik) sürümünde
 * tarayıcı köprüsü bu ucu tanımaz.
 */
import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { appRoot, dataDir } from "@/lib/server/update";

export const BACKUP_RETENTION_DAYS = 7;
/** Kapanış yedeği bu süreden sık alınmaz (her sekme kapanışında yedek alınmasın). */
export const AUTO_BACKUP_INTERVAL_MS = 15 * 60 * 1000;

const AUTO_MARKER = ".last-auto-backup";
const BACKUP_EXT = ".sql";

export type BackupFile = {
  name: string;
  size: number;
  modifiedAt: string;
  /**
   * Dosya **tamamlanmış** mı? `pg_dump` düz metin çıktısının sonuna
   * `PostgreSQL database dump complete` satırını yazar. Disk dolu, süreç
   * kesintiye uğramış veya antivirüs yazmayı bölmüşse satır yoktur ve dosya
   * geri yüklemede yarıda patlar — yani "yedek var" ile "yedek işe yarar"
   * arasındaki farkı dosyanın son 1 KB'ına bakarak anlıyoruz.
   */
  complete: boolean;
};

/** pg_dump düz metin yedeğinin son satırı (tamamlanma işareti). */
export const DUMP_COMPLETION_MARKER = "PostgreSQL database dump complete";

/**
 * Yedeğin sonunu okur; tamamlanma işaretini arar.
 * Yalnızca kuyruk okunur: büyük SQL dosyalarını belleğe almak gereksiz.
 */
export function dumpLooksComplete(file: string): boolean {
  let handle: number | null = null;
  try {
    const size = statSync(file).size;
    if (size <= 0) return false;
    const length = Math.min(size, 1024);
    const buffer = Buffer.alloc(length);
    handle = openSync(file, "r");
    readSync(handle, buffer, 0, length, size - length);
    return buffer.toString("utf8").includes(DUMP_COMPLETION_MARKER);
  } catch {
    return false;
  } finally {
    if (handle !== null) closeSync(handle);
  }
}

export type BackupFolderInfo = {
  supported: boolean;
  reason: string | null;
  folder: string | null;
  /** Ayarlardan kurulum klasörü dışında bir klasör seçildiyse true. */
  custom: boolean;
  /** Kurulum klasöründeki varsayılan `backups` dizini. */
  defaultFolder: string | null;
  /**
   * Klasör değiştirilmeden önce kullanılan ve hâlâ yedek içeren klasör.
   * Yedekler yeni klasöre taşınmadığı için kullanıcıya nerede kaldıkları
   * gösterilir; yalnızca içinde yedek varsa doldurulur.
   */
  previousFolder: string | null;
  /** Önceki klasörde duran yedek dosyası sayısı. */
  previousFiles: number;
  files: BackupFile[];
  retentionDays: number;
};

/** Varsayılan yedek klasörü: kurulum kökü/backups. */
export function defaultBackupFolder(): string | null {
  const root = appRoot();
  return root ? path.join(root, "backups") : null;
}

/** Ayarlardan seçilen klasörün saklandığı dosya (`data/backup-folder.json`). */
function backupFolderFile(): string | null {
  const dir = dataDir();
  return dir ? path.join(dir, "backup-folder.json") : null;
}

/** `data/backup-folder.json`: seçili klasör ve bir önceki klasör. */
type BackupFolderConfig = { folder: string | null; previous: string | null };

function savedBackupFolderConfig(): BackupFolderConfig {
  const file = backupFolderFile();
  if (!file || !existsSync(file)) return { folder: null, previous: null };
  try {
    const raw = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as { folder?: unknown; previous?: unknown };
    const folder = typeof raw.folder === "string" ? raw.folder.trim() : "";
    const previous = typeof raw.previous === "string" ? raw.previous.trim() : "";
    return {
      folder: folder && path.isAbsolute(folder) ? path.resolve(folder) : null,
      previous: previous && path.isAbsolute(previous) ? path.resolve(previous) : null,
    };
  } catch {
    return { folder: null, previous: null };
  }
}

function savedBackupFolder(): string | null {
  return savedBackupFolderConfig().folder;
}

/** Klasördeki SQL yedek sayısı (liste 40 ile sınırlı olduğu için ayrı sayılır). */
function countBackupFiles(folder: string): number {
  try {
    return readdirSync(folder).filter(name => name.toLowerCase().endsWith(BACKUP_EXT)).length;
  } catch {
    return 0;
  }
}

/**
 * Bir önceki klasör yalnızca hâlâ yedek içeriyorsa bildirilir: boş bir klasör
 * için "eski yedekler burada" demek kullanıcıyı yanlış yönlendirirdi.
 */
function previousBackupFolder(): { folder: string | null; count: number } {
  const previous = savedBackupFolderConfig().previous;
  if (!previous || previous === backupFolder()) return { folder: null, count: 0 };
  const count = countBackupFiles(previous);
  return count > 0 ? { folder: previous, count } : { folder: null, count: 0 };
}

/**
 * Yedek klasörü: panelden seçilen klasör → `P26_BACKUP_DIR` → kurulum kökü/backups.
 * Panel seçimi önceliklidir; böylece Personel26-Yonet.ps1'in ortam değişkeni
 * kullanıcı seçimini ezmez.
 */
export function backupFolder(): string | null {
  const saved = savedBackupFolder();
  if (saved) return saved;
  const configured = process.env.P26_BACKUP_DIR?.trim();
  if (configured) return path.resolve(configured);
  return defaultBackupFolder();
}

/** Paketteki PostgreSQL araçlarının klasörü (`pg_dump.exe`, `psql.exe`). */
function pgBinDir(): string | null {
  const root = appRoot();
  if (!root) return null;
  const bin = path.join(root, "pgsql", "bin");
  return existsSync(path.join(bin, "pg_dump.exe")) ? bin : null;
}

function unsupportedReason(): string | null {
  if (process.platform !== "win32") return "Yedek klasörü yalnızca Windows kurulumunda kullanılabilir.";
  const root = appRoot();
  if (!root) return "Kurulum klasörü bulunamadı; bu çalışma biçiminde dosya yedeği alınamaz.";
  if (!pgBinDir()) return "Yedekleme araçları (pg_dump) bulunamadı; yeni kurulum paketiyle güncelleyin.";
  return null;
}

export function backupFolderInfo(): BackupFolderInfo {
  const folder = backupFolder();
  const reason = unsupportedReason();
  const previous = previousBackupFolder();
  return {
    supported: !reason,
    reason,
    folder,
    custom: Boolean(savedBackupFolder()),
    defaultFolder: defaultBackupFolder(),
    previousFolder: previous.folder,
    previousFiles: previous.count,
    files: folder && existsSync(folder) ? listBackupFiles(folder) : [],
    retentionDays: BACKUP_RETENTION_DAYS,
  };
}

/**
 * Yedek klasörünü değiştirir veya `null` ile varsayılana döndürür.
 *
 * Klasör yoksa oluşturulur ve hemen bir deneme dosyası yazılır: böylece yazma
 * izni olmayan (ör. korumalı) bir klasör seçildiğinde yedek alınana kadar
 * beklenmez, hata anında ve anlaşılır biçimde gösterilir.
 */
export function setBackupFolder(folder: string | null): BackupFolderInfo {
  const reason = unsupportedReason();
  if (reason) throw new Error(reason);
  const file = backupFolderFile();
  if (!file) throw new Error("Veri klasörü bulunamadı.");

  if (!folder || !folder.trim()) {
    // Varsayılana dönüşte de dosya tutulur: bırakılan klasördeki yedeklerin
    // nerede olduğu panelde gösterilmeye devam eder.
    const current = backupFolder();
    const previous = current && countBackupFiles(current) > 0 ? current : savedBackupFolderConfig().previous;
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ folder: null, ...(previous ? { previous } : {}) }, null, 2)}\n`, "utf8");
    return backupFolderInfo();
  }

  const value = folder.trim().replace(/^"|"$/g, "").trim();
  if (value.length > 500) throw new Error("Klasör yolu çok uzun.");
  if (!/^[a-zA-Z]:[\\/]/.test(value) && !/^\\\\[^\\]+\\/.test(value)) {
    throw new Error("Tam klasör yolu girin; örnek: D:\\Personel26 Yedek");
  }
  const target = path.resolve(value);
  const root = appRoot();
  if (root) {
    const reserved = [root, path.join(root, "app"), path.join(root, "data"), path.join(root, "data", "pgdata")];
    if (reserved.some(item => target === item) || target.startsWith(`${path.join(root, "data", "pgdata")}${path.sep}`)) {
      throw new Error("Kurulum veya veritabanı klasörü yedek hedefi olamaz. Farklı bir klasör seçin.");
    }
  }

  try {
    mkdirSync(target, { recursive: true });
    const probe = path.join(target, `.personel26-yazma-testi-${process.pid}`);
    writeFileSync(probe, "test", "utf8");
    rmSync(probe, { force: true });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw blockedBackupError(new Error(`Seçilen klasöre yazılamadı (${target}). ${detail}`));
  }

  // Eski yedekler taşınmaz; hangi klasörde kaldıkları bilgisi saklanır.
  const current = backupFolder();
  const config = savedBackupFolderConfig();
  const previous = current && current !== target && countBackupFiles(current) > 0
    ? current
    : (config.previous && config.previous !== target ? config.previous : null);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ folder: target, ...(previous ? { previous } : {}) }, null, 2)}\n`, "utf8");
  return backupFolderInfo();
}

/** Klasördeki SQL yedekleri (en yeni önce). */
export function listBackupFiles(folder: string): BackupFile[] {
  try {
    return readdirSync(folder)
      .filter(name => name.toLowerCase().endsWith(BACKUP_EXT))
      .map(name => {
        const full = path.join(folder, name);
        const stat = statSync(full);
        return {
          name,
          size: stat.size,
          modifiedAt: stat.mtime.toISOString(),
          // Yalnızca kuyruk okunur; 40 dosyada bile maliyet ihmal edilebilir.
          complete: dumpLooksComplete(full),
        };
      })
      .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
      .slice(0, 40);
  } catch {
    return [];
  }
}

function runProcess(command: string, args: string[], cwd: string, timeoutMs: number, env: NodeJS.ProcessEnv, failureLabel: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      windowsHide: true,
      env,
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`${failureLabel} zaman aşımına uğradı.`));
    }, timeoutMs);
    child.stdout?.on("data", chunk => { stdout += String(chunk); });
    child.stderr?.on("data", chunk => { stderr += String(chunk); });
    child.on("error", error => {
      clearTimeout(timer);
      reject(new Error(`${failureLabel} başlatılamadı: ${error.message}`));
    });
    child.on("close", code => {
      clearTimeout(timer);
      if (code === 0) return resolve(stdout);
      const detail = (stderr || stdout).trim().split(/\r?\n/).slice(-3).join(" ");
      reject(new Error(detail || `${failureLabel} başarısız oldu (kod ${code}).`));
    });
  });
}

/** `personel26-YYYYMMDD-HHmmss-fff.sql` (Personel26-Yonet.ps1 ile aynı ad düzeni). */
function backupStamp(): string {
  const now = new Date();
  const pad = (value: number, width = 2) => String(value).padStart(width, "0");
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}` +
    `-${pad(now.getMilliseconds(), 3)}`
  );
}

/** 7 günden eski otomatik yedekleri siler (Personel26-Yonet.ps1 ile aynı kural). */
function pruneOldBackups(folder: string): void {
  const cutoff = Date.now() - BACKUP_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return;
  }
  for (const name of names) {
    if (!/^personel26-.*\.sql$/i.test(name)) continue;
    const full = path.join(folder, name);
    try {
      if (statSync(full).mtimeMs < cutoff) rmSync(full, { force: true });
    } catch {
      /* Dosya başka bir işlemce kullanılıyorsa sonraki yedekte yeniden denenir. */
    }
  }
}

/**
 * Dosya yazımı Windows güvenlik katmanı (antivirüs, kontrollü klasör erişimi)
 * tarafından engellendiğinde kullanıcıya ne yapacağını söyleyen mesaj üretir.
 */
function blockedBackupError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (/EPERM|EACCES|EBUSY|permission denied|operation not permitted|access is denied|erişim engellendi/i.test(message)) {
    return new Error(
      "Yedek dosyası Windows veya antivirüs programı tarafından engellendi. " +
      "Personel26'yı antivirüsün izin listesine ekleyip yeniden deneyin.",
    );
  }
  return error instanceof Error ? error : new Error(message);
}

/**
 * `pg_dump.exe` doğrudan çalıştırılarak tam SQL yedeği üretir.
 *
 * PowerShell ya da komut kabuğu kullanılmaz; böylece antivirüslerin betik
 * motoru ve `-ExecutionPolicy Bypass` için uyguladığı engeller devreye girmez.
 * Yedek doğrudan hedef dosyaya yazılır, boş/yarım dosya bırakılmaz.
 */
export async function createFolderBackup(): Promise<{ file: string | null; folder: string }> {
  const reason = unsupportedReason();
  if (reason) throw new Error(reason);
  const root = appRoot();
  const folder = backupFolder();
  const bin = pgBinDir();
  if (!root || !folder || !bin) throw new Error("Yedek klasörü belirlenemedi.");
  const connection = pgConnection();
  mkdirSync(folder, { recursive: true });

  const target = path.join(folder, `personel26-${backupStamp()}.sql`);
  try {
    await runProcess(
      path.join(bin, "pg_dump.exe"),
      [
        "-h", "127.0.0.1", "-p", String(connection.port), "-U", connection.user,
        "-d", connection.database, "--clean", "--if-exists", "--no-owner", "--no-privileges",
        "-f", target,
      ],
      root,
      3 * 60 * 1000,
      { ...process.env, PGPASSWORD: connection.password, PGCONNECT_TIMEOUT: "15", PGCLIENTENCODING: "UTF8" },
      "Yedekleme",
    );
  } catch (error) {
    try { rmSync(target, { force: true }); } catch { /* yarım dosya kalabilir */ }
    throw blockedBackupError(error);
  }

  let size = 0;
  try {
    size = statSync(target).size;
  } catch (error) {
    throw blockedBackupError(error);
  }
  if (size === 0) {
    try { rmSync(target, { force: true }); } catch { /* boş dosya silinemedi */ }
    throw new Error("Yedek dosyası boş oluştu; antivirüs dosyayı engellemiş olabilir. Yeniden deneyin.");
  }

  pruneOldBackups(folder);
  return { file: target, folder };
}

/** Kapanışta otomatik yedek: 15 dakikada en fazla bir kez. */
let autoLock: Promise<{ skipped: boolean; file?: string | null }> | null = null;
export function autoBackupOnClose(): Promise<{ skipped: boolean; file?: string | null }> {
  if (autoLock) return autoLock;
  const promise = (async () => {
    const folder = backupFolder();
    if (!folder || unsupportedReason()) return { skipped: true };
    mkdirSync(folder, { recursive: true });
    const marker = path.join(folder, AUTO_MARKER);
    try {
      const last = Number(readFileSync(marker, "utf8").trim());
      if (Number.isFinite(last) && Date.now() - last < AUTO_BACKUP_INTERVAL_MS) return { skipped: true };
    } catch {
      /* ilk kapanış */
    }
    const result = await createFolderBackup();
    writeFileSync(marker, String(Date.now()), "utf8");
    return { skipped: false, file: result.file };
  })();
  autoLock = promise;
  promise.then(
    () => { autoLock = null; },
    () => { autoLock = null; },
  );
  return promise;
}

/** `data/connection.json` içindeki yerel PostgreSQL bağlantı bilgileri. */
type PgConnection = { user: string; password: string; database: string; port: number };

function pgConnection(): PgConnection {
  const dir = dataDir();
  if (!dir) throw new Error("Veri klasörü bulunamadı.");
  const file = path.join(dir, "connection.json");
  if (!existsSync(file)) throw new Error("Veritabanı bağlantı ayarları bulunamadı.");
  let raw: Record<string, unknown>;
  try {
    // Windows PowerShell 5.1 UTF-8 dosyalarina BOM ekler; JSON.parse BOM kabul etmez.
    raw = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as Record<string, unknown>;
  } catch {
    throw new Error("Veritabanı bağlantı ayarları okunamadı.");
  }
  const user = typeof raw.user === "string" ? raw.user : "";
  const password = typeof raw.password === "string" ? raw.password : "";
  const database = typeof raw.database === "string" ? raw.database : "";
  const port = Number(raw.pgPort);
  if (!user || !password || !database || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Veritabanı bağlantı ayarları geçersiz.");
  }
  return { user, password, database, port };
}

/**
 * Seçilen SQL yedeğini `psql` ile geri yükler.
 *
 * Önce güvenlik yedeği alınır. Uygulama durdurulmadan, tek işlem içinde
 * (`--single-transaction`) geri yükleme yapılır; hata olursa veritabanı eski
 * hâlinde kalır. İşlem sonrası panelin yenilenmesi önerilir.
 */
export async function restoreFolderBackup(fileName: string): Promise<{ file: string; safety: string | null; folder: string }> {
  const reason = unsupportedReason();
  if (reason) throw new Error(reason);
  const root = appRoot();
  const folder = backupFolder();
  if (!root || !folder) throw new Error("Yedek klasörü belirlenemedi.");

  // Yalnızca yedek klasöründeki adlar; `..` veya alt dizin kabul edilmez.
  const name = path.basename(fileName);
  if (!name || name !== fileName || !name.toLowerCase().endsWith(BACKUP_EXT)) {
    throw new Error("Geçersiz yedek dosyası.");
  }
  const source = path.join(folder, name);
  if (!existsSync(source)) throw new Error("Yedek dosyası bulunamadı.");
  if (statSync(source).size === 0) throw new Error("Yedek dosyası boş.");

  const psql = path.join(root, "pgsql", "bin", "psql.exe");
  if (!existsSync(psql)) throw new Error("Pakette psql bulunamadı; yeni kurulum paketiyle güncelleyin.");
  const connection = pgConnection();

  const safety = await createFolderBackup();
  await runProcess(
    psql,
    [
      "-h", "127.0.0.1", "-p", String(connection.port), "-U", connection.user,
      "-d", connection.database, "-v", "ON_ERROR_STOP=1", "--single-transaction", "-f", source,
    ],
    root,
    5 * 60 * 1000,
    { ...process.env, PGPASSWORD: connection.password },
    "Geri yükleme",
  );

  return { file: source, safety: safety.file, folder };
}

/** Windows Gezgini'nde yedek klasörünü açar. */
export function openBackupFolder(): void {
  const folder = backupFolder();
  if (!folder) throw new Error("Yedek klasörü belirlenemedi.");
  mkdirSync(folder, { recursive: true });
  if (process.platform !== "win32") throw new Error("Klasör açma yalnızca Windows'ta kullanılabilir.");
  const child = spawn("explorer.exe", [folder], { detached: true, stdio: "ignore", windowsHide: false });
  child.unref();
}
