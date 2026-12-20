/**
 * Yedek **doğrulama** — "yedek var" ile "yedek işe yarar" aynı şey değildir.
 *
 * Bu modül dosya sistemine dokunmaz; **geri yüklemenin kendi doğrulayıcısını**
 * (`validateBackup`) kullanır — yani "doğrulandı" demek "yükleme öncesi denetim
 * bu yedeği kabul ediyor" demektir. `.sql` dosyalarının bütünlüğü ise sunucuya
 * özgü olduğundan orada `backup-folder.ts` içinde denetlenir (Pages köprüsünde
 * dosya yedeği zaten yok).
 *
 * Panel yedekleri listeliyor ve "Geri Yükle" düğmesi sunuyor, ama hiçbiri
 * yedeğin gerçekten yüklenebilir olduğunu kontrol etmiyordu. Gerçek
 * başarısızlık biçimleri:
 *   · `pg_dump` diske yarıda yazdı (disk dolu, antivirüs süreci kesti,
 *     sistem kapandı) → `.sql` dosyasının son yarısı yok.
 *   · JSON yedek elle taşındı/silinmişti → bir tablo eksik ya da satır
 *     sayısı `record_counts` alanıyla uyuşmuyor.
 *   · Yedekte `personnel_id`'si olmayan puantaj satırı var → geri yükleme
 *     FK nedeniyle **yarısında patlar** ve veritabanı yarı yüklü kalır.
 * Tüm bunlar ancak geri yükleme gecesi fark edilirdi — yani en kötü anda.
 *
 * `node:fs` kullanmaz: GitHub Pages köprüsü `POST /api/backup/verify` rotasını
 * tarayıcıda koşar (bkz. src/lib/browser-db/routes.ts), bu yüzden dosya
 * tabanlı yedekler burada değil, `backup-folder.ts` içinde denetlenir.
 */
import { validateBackup } from "./backups";

export type BackupIssue = {
  /** İlgili tablo (genel sorunlarda boş). */
  table: string;
  kind: "error" | "warning";
  message: string;
};

export type BackupVerdict = {
  /** Geri yükleme denemesi güvenli mi? (uyarılar `ok`'ı bozmaz) */
  ok: boolean;
  errors: BackupIssue[];
  warnings: BackupIssue[];
  /** Yedekteki toplam satır sayısı. */
  rows: number;
  /** Tablo adı → yedekteki satır sayısı. */
  counts: Record<string, number>;
  /** Kullanıcıya gösterilecek tek satırlık özet. */
  summary: string;
};

/** Yedekte bulunması beklenen temel tablolar (bunlarsız yedek anlamsız). */
const CORE_TABLES = ["personnel", "departments", "timesheet_entries", "shift_schedules", "leave_requests"] as const;

/** FK haritası: tablo → (satır alanı → beklenen ana tablo). */
const REFERENCES: Record<string, Array<{ field: string; target: string; label: string }>> = {
  personnel_departments: [
    { field: "personnelId", target: "personnel", label: "personel" },
    { field: "departmentId", target: "departments", label: "servis" },
  ],
  shift_schedules: [
    { field: "personnelId", target: "personnel", label: "personel" },
    { field: "departmentId", target: "departments", label: "servis" },
  ],
  timesheet_entries: [{ field: "personnelId", target: "personnel", label: "personel" }],
  leave_requests: [{ field: "personnelId", target: "personnel", label: "personel" }],
  shift_swap_requests: [
    { field: "requesterId", target: "personnel", label: "personel" },
    { field: "targetPersonnelId", target: "personnel", label: "personel" },
  ],
  weekly_overrides: [
    { field: "personnelId", target: "personnel", label: "personel" },
    { field: "departmentId", target: "departments", label: "servis" },
  ],
  duty_columns: [{ field: "departmentId", target: "departments", label: "servis" }],
  announcements: [{ field: "departmentId", target: "departments", label: "servis" }],
};

/** Anahtar kümesini tablo adıyla tutar (FK denetimi için). */
function idSets(payload: Record<string, Record<string, unknown>[]>): Map<string, Set<string>> {
  const sets = new Map<string, Set<string>>();
  for (const [table, rows] of Object.entries(payload)) {
    const ids = new Set<string>();
    for (const row of rows) if (typeof row?.id === "string") ids.add(row.id);
    sets.set(table, ids);
  }
  return sets;
}

/**
 * Bir yedeği (JSON yüklendiği haliyle) denetler.
 *
 * @param input  `db_backups.data` alanı veya indirilen yedek dosyasının içeriği
 * @param declared  yedek alınırken kaydedilmiş `recordCounts` (varsayılan yok)
 */
export function verifyBackupPayload(input: unknown, declared?: Record<string, number> | null): BackupVerdict {
  const issues: BackupIssue[] = [];
  const warnings: BackupIssue[] = [];

  // 1) Biçimsel denetim: tablo listesi, kimlikler, tarih alanları, bilinmeyen kolon.
  let payload: Record<string, Record<string, unknown>[]>;
  try {
    payload = validateBackup(input) as Record<string, Record<string, unknown>[]>;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Yedek çözümlenemedi.";
    return {
      ok: false,
      errors: [{ table: "", kind: "error", message }],
      warnings,
      rows: 0,
      counts: {},
      summary: `Bozuk yedek: ${message}`,
    };
  }

  const counts: Record<string, number> = {};
  let rows = 0;
  for (const [table, list] of Object.entries(payload)) {
    counts[table] = list.length;
    rows += list.length;
  }

  // 2) Zorunlu tablolar gerçekten dolu mu?
  for (const table of CORE_TABLES) {
    if (!Array.isArray(payload[table])) {
      issues.push({ table, kind: "error", message: `${table} tablosu yedekte yok.` });
    }
  }

  // 3) Sayım mutabakatı: kayıt anındaki `record_counts` ile uyuşmuyorsa dosya
  //    kırpılmış veya elle düzenlenmiş demektir.
  if (declared && typeof declared === "object") {
    for (const [table, expected] of Object.entries(declared)) {
      const actual = counts[table];
      if (typeof expected !== "number" || !Number.isFinite(expected)) continue;
      if (actual === undefined) {
        issues.push({ table, kind: "error", message: `${table} yedeği sayımda ${expected} kayıt gösteriyor ama tabloda hiç yok.` });
      } else if (actual !== expected) {
        issues.push({ table, kind: "error", message: `${table}: yedek alınırken ${expected} kayıt, dosyada ${actual} kayıt.` });
      }
    }
  }

  // 4) FK bütünlüğü: yetim satır, geri yüklemede yarıda patlar.
  const ids = idSets(payload);
  for (const [table, refs] of Object.entries(REFERENCES)) {
    const list = payload[table];
    if (!Array.isArray(list) || !list.length) continue;
    for (const ref of refs) {
      const known = ids.get(ref.target);
      if (!known) continue;
      let orphans = 0;
      for (const row of list) {
        const value = row?.[ref.field];
        if (typeof value === "string" && value && !known.has(value)) orphans += 1;
      }
      if (orphans) {
        issues.push({
          table,
          kind: "error",
          message: `${table}: ${ref.label} kaydı olmayan ${orphans} satır var — geri yükleme foreign key hatasıyla yarıda kalır.`,
        });
      }
    }
  }

  // 5) Tarih tutarlılığı (izin aralığı tersse puantaj hesabı bozulur).
  //    `validateBackup` tarih kolonlarını Date'e çevirdiği için iki biçim de gelir.
  const day = (value: unknown) => {
    if (typeof value === "string") return value.slice(0, 10);
    if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
    return "";
  };
  for (const leave of payload.leave_requests ?? []) {
    const start = day(leave?.startDate);
    const end = day(leave?.endDate);
    if (start && end && end < start) {
      issues.push({ table: "leave_requests", kind: "error", message: `İzin talebinde bitiş (${end}) başlangıçtan (${start}) önce.` });
      break;
    }
  }

  // 5b) Nöbet atamasının sütun anahtarı yedekte yoksa çizelge boş görünür.
  const columnKeys = new Set<string>();
  for (const column of payload.duty_columns ?? []) {
    if (typeof column?.key === "string") columnKeys.add(column.key);
  }
  const scheduled = (payload.shift_schedules ?? []).filter((row) => typeof row?.columnKey === "string" && row.columnKey);
  if (!columnKeys.size) {
    if (scheduled.length) warnings.push({ table: "shift_schedules", kind: "warning", message: `${scheduled.length} nöbet kaydı var ama sütun tanımları (duty_columns) yedekte yok; nöbet çizelgesi boş görünür.` });
  } else {
    const missing = scheduled.filter((row) => !columnKeys.has(row.columnKey as string)).length;
    if (missing) warnings.push({ table: "shift_schedules", kind: "warning", message: `${missing} nöbet kaydı yedekte olmayan bir sütun anahtarına bağlı (çizelgede boş görünür).` });
  }

  // 6) İçerik uyarıları — geri yüklenebilir ama muhtemelen istenmeyen.
  if (!counts.personnel) warnings.push({ table: "personnel", kind: "warning", message: "Yedek hiçbir personel içermiyor." });
  const settings = payload.app_settings ?? [];
  if (!settings.some((row) => row?.id === "global")) warnings.push({ table: "app_settings", kind: "warning", message: "Kurum ayarları (`global`) satırı yedekte yok." });

  const errors = issues.filter((issue) => issue.kind === "error");
  const ok = errors.length === 0;
  const summary = ok
    ? warnings.length
      ? `Doğrulandı: ${rows} kayıt, ${warnings.length} uyarı.`
      : `Doğrulandı: ${rows} kayıt, sorun yok.`
    : `${errors.length} sorun: ${errors[0].message}`;
  return { ok, errors, warnings, rows, counts, summary };
}

/** Çok sayıdaki yedeği tek tek denetler ve özet tabloya çevirir. */
export function verifyBackupRows(rows: Array<{ id: string; filename: string; kind?: string; recordCounts?: Record<string, number> | null; data: unknown }>) {
  return rows.map((row) => {
    const verdict = verifyBackupPayload(row.data, row.recordCounts ?? null);
    return {
      id: row.id,
      filename: row.filename,
      kind: row.kind ?? "MANUAL",
      ...verdict,
    };
  });
}
