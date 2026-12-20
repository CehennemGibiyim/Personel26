import { db, pool } from "@/db";
import {
  departments, personnel, personnelDepartments, holidays, timesheetEntries,
  shiftSchedules, leaveRequests, shiftSwapRequests, shiftTemplates, weeklyOverrides,
  announcements, dbBackups, dutyColumns, schemaVersions,
} from "@/db/schema";
import { sortByName } from "@/lib/shared";
import { and, eq, gt, lt, gte, lte, inArray, or, desc, sql } from "drizzle-orm";
import { getShiftRangeMetrics } from "@/lib/puantaj-engine";
import { MAX_SHIFT_HOURS } from "@/lib/validate";
import { daysBetween } from "@/lib/shared";
import { PERF_INDEX_SQL, PERF_INDEX_VERSION } from "@/lib/schema-updates";

// ═════════════════════════════════════════════════════════════
// Bootstrap: uygulamanın ihtiyaç duyduğu temel veriler + lazy seed
// Eşzamanlı isteklere karşı: process-içi memo + PG advisory lock.
// ═════════════════════════════════════════════════════════════

let seeded = false;

/**
 * Performans indeksleri — mevcut kurulumlar için açılış güvencesi.
 *
 * Yeni kurulumlar indeksleri `drizzle/0001_perf_indexes.sql` ile alır; ama
 * Windows paketindeki mevcut veritabanları şema güncellemesini elle başlatıyor
 * (Ayarlar → Veritabanı). İndeks DDL'i **veri değiştirmeyen ve idempotent** bir
 * eklenti olduğu için açılışta bir kez düşülen sürüm işaretiyle uygulanır:
 * ölçülen 4,9 saniyelik servis silme ve tam taramalı ay okuması ancak böyle
 * kapanır. Yalnızca okuma yetkisi olan bağlantılarda sessizce geçer.
 */
export async function ensurePerformanceIndexes(): Promise<boolean> {
  const applied = await db.select({ id: schemaVersions.id }).from(schemaVersions)
    .where(eq(schemaVersions.id, PERF_INDEX_VERSION)).limit(1);
  if (applied.length) return false;
  for (const statement of PERF_INDEX_SQL) await db.execute(sql.raw(statement));
  await db.insert(schemaVersions).values({ id: PERF_INDEX_VERSION }).onConflictDoNothing();
  return true;
}

export async function ensureSeeded(): Promise<void> {
  if (seeded) return;
  const existing = await db.select({ id: departments.id }).from(departments).limit(1);
  if (existing.length > 0) {
    seeded = true;
    // İndeks güvencesi en önce: aşağıdaki onarım ve göç kendi taramalarını
    // indekssiz yapmak zorunda kalmasın.
    await ensurePerformanceIndexes().catch(() => {});
    // (1) Fiziksel olarak olanaksız puantaj saatlerini onar: her açılışta, tek deyim.
    // (2) Nöbet net saat kuralı göçü: YALNIZCA ilk açılışta (bkz. recalcNobetHours).
    // Sıralı çalışırlar: onarımın yazdığı değeri göç hesabı bayat okumasın.
    await repairTimesheetHours().catch(() => {});
    await recalcNobetHours().catch(() => {});
    return;
  }
  // Örnek veriler YALNIZCA ilk kurulumda yüklenir. Kullanıcı tüm servisleri
  // silmiş olsa bile (personel veya tatil kaydı duruyorsa) örnekler geri gelmez.
  const [anyPerson, anyHoliday] = await Promise.all([
    db.select({ id: personnel.id }).from(personnel).limit(1),
    db.select({ id: holidays.id }).from(holidays).limit(1),
  ]);
  if (anyPerson.length > 0 || anyHoliday.length > 0) {
    seeded = true;
    return;
  }
  await seedDatabase();
  seeded = true;
}

/**
 * Nöbet net saat kuralının **sürüm işareti**. `schema_versions` tablosu yedek
 * kapsamı dışında (altyapı tablosudur), bu yüzden geri yükleme sonrası da
 * kalır: göç, kurulum başına bir kez çalışır.
 */
const NOBET_RULE_VERSION = "2026-01-nobet-net-saat-v2";

/**
 * Nöbetten gelen puantaj kayıtlarını (shift_type = NOBET) güncel net saat
 * kuralıyla yeniden hesaplar. Yalnızca farklı olan kayıtlar güncellenir.
 * (Eski kural 9–11 saatlik vardiyalarda yarım saat düşüyordu; yeni kural 1 saat.)
 *
 * **Bir kez** çalışır: sürüm işareti düşüldüyse hiçbir satıra dokunulmaz.
 * Aksi hâlde açılışların her biri, kullanıcının puantaj ekranında elle
 * düzelttiği nöbet saatini sessizce çizelge değerine geri yazardı — oysa
 * `syncTimesheetFromSchedules` bilerek "elle girilen veri önceliklidir"
 * kuralını uygular. Göç, ara dinlenme kuralı değişmiş eski bir kurulumun
 * veritabanında yalnızca ilk açılışta gerekir.
 */
/**
 * Puantaj saatlerini **kovalar hâlinde** tek deyimle yazar.
 *
 * `UPDATE ... FROM (VALUES ...)` kullanılır: her gidiş-dönüşün TCP üzerinden
 * ~40 ms sürdüğü bir kurulumda 125.000 tekil UPDATE ~1,5 saat demek; aynı iş
 * 500'lük kovalarla saniyenin altında bitiyor. Kova boyutu 500 satır × 2 param
 * = 1.000 parametre (Postgres üst sınırı 65.535) ve tek seferde bellekte
 * tutulan değerler makul kalır.
 *
 * Yalnızca gerçekten farklı olan satırlar listelenir; `IS DISTINCT FROM`
 * ek bir güvencedir (eşzamanlı elle düzenleme aynı anda olduysa onu ezmez
 * gibi görünmesin diye değeri değil farkı koşar).
 */
export async function updateTimesheetHoursBulk(updates: readonly { id: string; hours: number }[]): Promise<number> {
  if (!updates.length) return 0;
  for (let i = 0; i < updates.length; i += 500) {
    const bucket = updates.slice(i, i + 500);
    const values = sql.join(
      bucket.map((u) => sql`(${u.id}::uuid, ${u.hours}::real)`),
      sql`,`,
    );
    await db.execute(sql`
      update timesheet_entries te set hours_worked = v.h
        from (values ${values}) as v(id, h)
       where te.id = v.id and te.hours_worked is distinct from v.h`);
  }
  // Eski sürüm "hazırlanan satır" sayısını döndürüyordu; anlamı koruyoruz
  // (IS DISTINCT FROM koşalı yalnızca eşzamanlı değişime karşı güvencedir).
  return updates.length;
}

export async function recalcNobetHours(): Promise<number> {
  const applied = await db.select({ id: schemaVersions.id }).from(schemaVersions)
    .where(eq(schemaVersions.id, NOBET_RULE_VERSION)).limit(1);
  if (applied.length) return 0;

  // Yalnızca NOBET girişi olan (personel, gün) çiftlerinin çizelgeleri okunur:
  // bozuk/öksüz satırlar için 78.000+ satırı boşuna taşımıyoruz.
  const scheds = await db.select({
    personnelId: shiftSchedules.personnelId, date: shiftSchedules.scheduleDate,
    start: shiftSchedules.startTime, end: shiftSchedules.endTime,
  }).from(shiftSchedules).where(sql`exists (
    select 1 from timesheet_entries te
     where te.personnel_id = ${shiftSchedules.personnelId}
       and te.entry_date = ${shiftSchedules.scheduleDate}
       and te.shift_type = 'NOBET')`);
  // Aynı (başlangıç, bitiş) çifti yüzlerce kez tekrarlanıyor: net saat bir kez
  // hesaplansın (ürünün kuralı JS'te tek kaynakta kalsın diye SQL'e taşınmadı).
  const workedCache = new Map<string, number>();
  const workedFor = (start?: string | null, end?: string | null) => {
    const key = `${start}|${end}`;
    let v = workedCache.get(key);
    if (v === undefined) { v = getShiftRangeMetrics(start, end).worked; workedCache.set(key, v); }
    return v;
  };
  const totals = new Map<string, number>();
  for (const s of scheds) {
    const k = `${s.personnelId}|${s.date}`;
    totals.set(k, (totals.get(k) ?? 0) + workedFor(s.start, s.end));
  }
  const entries = await db.select({
    id: timesheetEntries.id, personnelId: timesheetEntries.personnelId,
    date: timesheetEntries.entryDate, hours: timesheetEntries.hoursWorked,
  }).from(timesheetEntries).where(eq(timesheetEntries.shiftType, "NOBET"));
  const updates: { id: string; hours: number }[] = [];
  for (const e of entries) {
    const t = totals.get(`${e.personnelId}|${e.date}`);
    if (t === undefined) continue;
    // Günlük tavan burada da geçerli: eski/bozuk nöbet kayıtları (ör. 25:00–99:99)
    // tek günde 24 saatin üstüne çıkamaz (bkz. clampDayHours).
    const next = clampDayHours(t);
    if (Math.abs(next - e.hours) > 0.001) updates.push({ id: e.id, hours: next });
  }
  // Satır satır UPDATE yerine 500'lük kovalar: ölçüldü — 600 tekil UPDATE
  // TCP üzerinden 26,4 s sürüyor (125.000 satıra ölçeklenirse ~1,5 saat!),
  // aynı iş tek `UPDATE ... FROM (VALUES ...)` ile 91 ms.
  const changed = await updateTimesheetHoursBulk(updates);
  // İşaret, göç gerçekten tamamlandığında düşülür (yarım kalan pass tekrarlansın).
  await db.insert(schemaVersions).values({ id: NOBET_RULE_VERSION }).onConflictDoNothing();
  return changed;
}

/**
 * Tek günde fiziksel olarak olanaksız puantaj saatlerini tavana çeker.
 *
 * Yazma uçları artık 24 saati reddediyor, ancak eski sürümlerin yeniden
 * hesabı veya bozuk bir yedekten dönen satır `hours_worked > 24` bırakabilir;
 * nöbet çizelgesindeki uçuk saat aralıkları da (25:00–99:99) eskiden olduğu
 * gibi puantuya taşınmış olabilir. Tek SQL deyimiyle çalışır, tablo
 * taraması kadar ucuzdur ve kullanıcı verisine biçim olarak dokunmaz.
 */
export async function repairTimesheetHours(): Promise<number> {
  const tooHigh = await db.update(timesheetEntries)
    .set({ hoursWorked: sql`LEAST(${timesheetEntries.hoursWorked}, ${MAX_SHIFT_HOURS})` })
    .where(gt(timesheetEntries.hoursWorked, MAX_SHIFT_HOURS)).returning({ id: timesheetEntries.id });
  const negative = await db.update(timesheetEntries)
    .set({ hoursWorked: 0 })
    .where(lt(timesheetEntries.hoursWorked, 0)).returning({ id: timesheetEntries.id });
  return tooHigh.length + negative.length;
}

async function seedDatabase() {
  // ── Departmanlar ──
  const [acil, yogunBakim, dahiliye] = await db.insert(departments).values([
    { name: "Acil Servis", sorumluHemsire: "ELİF KAYA", hemsireUnvan: "Sorumlu Hemşire", saglikBakimMuduru: "MURAT ÖZTÜRK", saglikBakimUnvan: "Sağlık Bakım Hizmetleri Müdürü", bashekim: "DOÇ. DR. AHMET YILDIRIM", bashekimUnvan: "Başhekim" },
    { name: "Yoğun Bakım", sorumluHemsire: "ZEYNEP ARSLAN", hemsireUnvan: "Sorumlu Hemşire", saglikBakimMuduru: "MURAT ÖZTÜRK", saglikBakimUnvan: "Sağlık Bakım Hizmetleri Müdürü", bashekim: "DOÇ. DR. AHMET YILDIRIM", bashekimUnvan: "Başhekim" },
    { name: "Dahiliye Servisi", sorumluHemsire: "FATMA DEMİR", hemsireUnvan: "Sorumlu Hemşire", saglikBakimMuduru: "MURAT ÖZTÜRK", saglikBakimUnvan: "Sağlık Bakım Hizmetleri Müdürü", bashekim: "DOÇ. DR. AHMET YILDIRIM", bashekimUnvan: "Başhekim" },
  ]).returning();

  // ── Personel ──
  const people: {
    name: string; tc: string; type: "ISCI" | "MEMUR"; title: string; dept: string; group?: "SAGLIK" | "DESTEK";
    phone?: string; email?: string; emergency?: string;
  }[] = [
    { name: "AYŞE ÇELİK", tc: "10000000146", type: "MEMUR", title: "Hemşire", dept: acil.id, phone: "0532 111 22 33", email: "ayse.celik@hastane.gov.tr", emergency: "MEHMET ÇELİK — 0533 000 11 22" },
    { name: "MEHMET ŞAHİN", tc: "10000000236", type: "ISCI", title: "Hemşire", dept: acil.id, phone: "0534 222 33 44" },
    { name: "HATİCE YILMAZ", tc: "10000000326", type: "MEMUR", title: "Ebe", dept: acil.id },
    { name: "OSMAN KOÇ", tc: "10000000479", type: "ISCI", title: "Sağlık Memuru", dept: acil.id },
    { name: "SERKAN AKDOĞAN", tc: "10000000569", type: "MEMUR", title: "ATT", dept: acil.id },
    { name: "MERVE AKSOY", tc: "10000000659", type: "MEMUR", title: "Hemşire", dept: yogunBakim.id, phone: "0536 333 44 55" },
    { name: "BURAK ÖZDEMİR", tc: "10000000749", type: "ISCI", title: "Hemşire", dept: yogunBakim.id },
    { name: "GİZEM TÜRK", tc: "10000000838", type: "MEMUR", title: "Hemşire", dept: yogunBakim.id },
    { name: "EMRE DOĞAN", tc: "10000000928", type: "ISCI", title: "Tıbbi Sekreter", dept: yogunBakim.id },
    { name: "SELİN KURT", tc: "10000001017", type: "MEMUR", title: "Hemşire", dept: yogunBakim.id },
    { name: "CAN ÖZTÜRK", tc: "10000001199", type: "MEMUR", title: "Hemşire", dept: dahiliye.id },
    { name: "DENİZ GÜNEŞ", tc: "10000001289", type: "ISCI", title: "Hemşire", dept: dahiliye.id },
    { name: "PINAR ERDEM", tc: "10000001379", type: "MEMUR", title: "Diyetisyen", dept: dahiliye.id },
    { name: "KEREM AYDIN", tc: "10000001469", type: "ISCI", title: "Hasta Bakıcı", dept: dahiliye.id },
    { name: "ASLI POLAT", tc: "10000001559", type: "MEMUR", title: "Hemşire", dept: dahiliye.id },
    // Temizlik / Destek grubu (ayrı nöbet çizelgesi ve puantaj)
    { name: "HASAN KILIÇ", tc: "10000002001", type: "ISCI", title: "Temizlik Personeli", dept: acil.id, group: "DESTEK" },
    { name: "SEVGİ ARIKAN", tc: "10000002002", type: "ISCI", title: "Temizlik Personeli", dept: acil.id, group: "DESTEK" },
    { name: "RAMAZAN ÖZ", tc: "10000002003", type: "ISCI", title: "Temizlik Personeli", dept: acil.id, group: "DESTEK" },
    { name: "NURAY ŞEN", tc: "10000002004", type: "ISCI", title: "Hasta Bakıcı", dept: acil.id, group: "DESTEK" },
    { name: "ERKAN YAVUZ", tc: "10000002005", type: "ISCI", title: "Temizlik Personeli", dept: yogunBakim.id, group: "DESTEK" },
    { name: "DİLEK ÇAKIR", tc: "10000002006", type: "ISCI", title: "Temizlik Personeli", dept: yogunBakim.id, group: "DESTEK" },
    { name: "MUSA TEKİN", tc: "10000002007", type: "ISCI", title: "Temizlik Personeli", dept: yogunBakim.id, group: "DESTEK" },
    { name: "FADİME KORKMAZ", tc: "10000002008", type: "ISCI", title: "Temizlik Personeli", dept: dahiliye.id, group: "DESTEK" },
    { name: "İBRAHİM ACAR", tc: "10000002009", type: "ISCI", title: "Temizlik Personeli", dept: dahiliye.id, group: "DESTEK" },
  ];
  const inserted = await db.insert(personnel).values(people.map(p => ({
    name: p.name, fullName: p.name, tcNo: p.tc, personnelType: p.type, title: p.title,
    departmentId: p.dept, phone: p.phone ?? null, email: p.email ?? null,
    emergencyContact: p.emergency ?? null,
    staffGroup: p.group ?? (p.title === "Hasta Bakıcı" ? "DESTEK" : "SAGLIK"),
    annualLeaveBalance: p.type === "ISCI" ? 14 : 20, sickLeaveBalance: 30, unpaidLeaveBalance: 0,
  }))).returning();

  await db.insert(personnelDepartments).values(inserted.map(p => ({
    personnelId: p.id, departmentId: p.departmentId!,
  })));

  // ── Resmî tatiller (2025–2027) ──
  const hol: [string, string][] = [
    ["2025-01-01", "Yılbaşı"], ["2025-03-30", "Ramazan Bayramı"], ["2025-03-31", "Ramazan Bayramı"],
    ["2025-04-01", "Ramazan Bayramı"], ["2025-04-23", "Ulusal Egemenlik ve Çocuk Bayramı"],
    ["2025-05-01", "Emek ve Dayanışma Günü"], ["2025-05-19", "Gençlik ve Spor Bayramı"],
    ["2025-06-06", "Kurban Bayramı"], ["2025-06-07", "Kurban Bayramı"], ["2025-06-08", "Kurban Bayramı"],
    ["2025-06-09", "Kurban Bayramı"], ["2025-07-15", "Demokrasi ve Millî Birlik Günü"],
    ["2025-08-30", "Zafer Bayramı"], ["2025-10-29", "Cumhuriyet Bayramı"],
    ["2026-01-01", "Yılbaşı"], ["2026-03-20", "Ramazan Bayramı"], ["2026-03-21", "Ramazan Bayramı"],
    ["2026-03-22", "Ramazan Bayramı"], ["2026-04-23", "Ulusal Egemenlik ve Çocuk Bayramı"],
    ["2026-05-01", "Emek ve Dayanışma Günü"], ["2026-05-19", "Gençlik ve Spor Bayramı"],
    ["2026-05-27", "Kurban Bayramı"], ["2026-05-28", "Kurban Bayramı"], ["2026-05-29", "Kurban Bayramı"],
    ["2026-05-30", "Kurban Bayramı"], ["2026-07-15", "Demokrasi ve Millî Birlik Günü"],
    ["2026-08-30", "Zafer Bayramı"], ["2026-10-29", "Cumhuriyet Bayramı"],
    ["2027-01-01", "Yılbaşı"],
  ];
  await db.insert(holidays).values(hol.map(([holidayDate, name]) => ({ holidayDate, name })));

  // ── Vardiya şablonları (kaydedilmiş sütun düzenleri) ──
  await db.insert(shiftTemplates).values([
    { departmentId: null, name: "2'li Vardiya Düzeni (12s)", shiftCount: 2, slots: [
      { service: "Genel Servis", shiftLabel: "08:00–20:00", startTime: "08:00", endTime: "20:00" },
      { service: "Genel Servis", shiftLabel: "20:00–08:00", startTime: "20:00", endTime: "08:00" },
    ] },
    { departmentId: null, name: "3'lü Vardiya Düzeni (8s)", shiftCount: 3, slots: [
      { service: "Genel Servis", shiftLabel: "08:00–16:00", startTime: "08:00", endTime: "16:00" },
      { service: "Genel Servis", shiftLabel: "16:00–00:00", startTime: "16:00", endTime: "00:00" },
      { service: "Genel Servis", shiftLabel: "00:00–08:00", startTime: "00:00", endTime: "08:00" },
    ] },
  ]);

  // ── Son 6 ayın örnek nöbet çizelgesi (deterministik rotasyon) ──
  const now = new Date();
  const depts = [acil, yogunBakim, dahiliye];
  const peopleByDept = new Map<string, typeof inserted>();
  for (const d of depts) {
    peopleByDept.set(d.id, inserted.filter(p => p.departmentId === d.id && p.staffGroup !== "DESTEK"));
  }
  const schedulesToInsert: {
    departmentId: string; scheduleDate: string; personnelId: string;
    shiftSlot: string; shiftLabel: string; startTime: string; endTime: string;
  }[] = [];

  for (let back = 5; back >= 0; back--) {
    const ref = new Date(now.getFullYear(), now.getMonth() - back, 1);
    const y = ref.getFullYear(); const m = ref.getMonth();
    const dim = new Date(y, m + 1, 0).getDate();
    const maxDay = back === 0 ? now.getDate() : dim;
    for (const d of depts) {
      const plist = peopleByDept.get(d.id)!;
      if (plist.length === 0) continue;
      for (let day = 1; day <= maxDay; day++) {
        const dateStr = `${y}-${String(m + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        // Gündüz nöbeti: 2 kişi, 12 saat — 2 gün çalış 2 gün dinlen rotasyonu
        const g1 = plist[(day + 0) % plist.length];
        const g2 = plist[(day + 2) % plist.length];
        const n1 = plist[(day + 3) % plist.length];
        if (Math.floor((day + 0) / 2) % 2 === 0 && g1) {
          schedulesToInsert.push({ departmentId: d.id, scheduleDate: dateStr, personnelId: g1.id, shiftSlot: "08-20", shiftLabel: "08:00 – 20:00 (12s Gündüz)", startTime: "08:00", endTime: "20:00" });
        }
        if (Math.floor((day + 2) / 2) % 2 === 1 && g2) {
          schedulesToInsert.push({ departmentId: d.id, scheduleDate: dateStr, personnelId: g2.id, shiftSlot: "08-20", shiftLabel: "08:00 – 20:00 (12s Gündüz)", startTime: "08:00", endTime: "20:00" });
        }
        // Gece nöbeti: her gün 1 kişi, rotasyonel
        if (n1 && day % 2 === 1) {
          schedulesToInsert.push({ departmentId: d.id, scheduleDate: dateStr, personnelId: n1.id, shiftSlot: "20-08", shiftLabel: "20:00 – 08:00 (12s Gece)", startTime: "20:00", endTime: "08:00" });
        }
      }
    }
  }
  // Aynı (personel, tarih) çakışmalarını temizle
  const seen = new Set<string>();
  const clean = schedulesToInsert.filter(s => {
    const k = `${s.personnelId}|${s.scheduleDate}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  for (let i = 0; i < clean.length; i += 100) {
    await db.insert(shiftSchedules).values(clean.slice(i, i + 100));
  }
  // Nöbet → puantaj senkronu (toplu hesap, tek seferde insert)
  const totals = new Map<string, number>();
  for (const s of clean) {
    const k = `${s.personnelId}|${s.scheduleDate}`;
    totals.set(k, (totals.get(k) ?? 0) + getShiftRangeMetrics(s.startTime, s.endTime).worked);
  }
  const tsRows = [...totals.entries()]
    .map(([k, hrs]) => {
      const [personnelId, entryDate] = k.split("|");
      return { personnelId, entryDate, shiftType: "NOBET", hoursWorked: clampDayHours(hrs) };
    })
    .filter(r => r.hoursWorked > 0);
  for (let i = 0; i < tsRows.length; i += 200) {
    await db.insert(timesheetEntries).values(tsRows.slice(i, i + 200));
  }

  // ── Örnek izin talepleri ──
  const curY = now.getFullYear(); const curM = now.getMonth();
  const dstr = (day: number) => `${curY}-${String(curM + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const ayse = inserted[0]; const burak = inserted[6]; const can = inserted[10]; const selin = inserted[9];
  const leaves = await db.insert(leaveRequests).values([
    { personnelId: ayse.id, leaveType: "YILLIK", startDate: dstr(Math.min(5, 28)), endDate: dstr(Math.min(7, 28)), daysCount: 3, reason: "Yıllık izin kullanımı", status: "APPROVED", approvalStage: "DONE", stageHemsireBy: "ELİF KAYA", stageMudurBy: "MURAT ÖZTÜRK", stageBashekimBy: "AHMET YILDIRIM" },
    { personnelId: burak.id, leaveType: "RAPOR", startDate: dstr(Math.min(10, 28)), endDate: dstr(Math.min(12, 28)), daysCount: 3, reason: "Sağlık raporu", status: "APPROVED", approvalStage: "DONE", stageHemsireBy: "ZEYNEP ARSLAN", stageMudurBy: "MURAT ÖZTÜRK", stageBashekimBy: "AHMET YILDIRIM" },
    { personnelId: can.id, leaveType: "YILLIK", startDate: dstr(Math.min(18, 28)), endDate: dstr(Math.min(20, 28)), daysCount: 3, reason: "Ailevi neden", status: "PENDING", approvalStage: "MUDUR", stageHemsireBy: "FATMA DEMİR" },
    { personnelId: selin.id, leaveType: "MAZERET", startDate: dstr(Math.min(22, 28)), endDate: dstr(Math.min(22, 28)), daysCount: 1, reason: "Kişisel işler", status: "PENDING", approvalStage: "HEMSIRE" },
  ]).returning();
  for (const lv of leaves.filter(l => l.status === "APPROVED")) {
    await applyLeaveToTimesheet(lv);
  }

  // ── Örnek vardiya değişim talebi ──
  const mehmet = inserted[1]; const osman = inserted[3];
  const mehmetShift = clean.find(s => s.personnelId === mehmet.id);
  await db.insert(shiftSwapRequests).values([
    { requesterId: mehmet.id, requesterShiftId: mehmetShift ? undefined : undefined, swapDate: dstr(15), reason: "Özel nedenle nöbet değişimi rica ediyorum.", status: "PENDING", targetPersonnelId: osman.id },
  ]);

  // ── Örnek duyurular ──
  await db.insert(announcements).values([
    { departmentId: null, title: "Ocak ayı nöbet listeleri", body: "Yeni ayın nöbet çizelgeleri en geç ayın 28'inde onaylanmış olmalıdır. Vardiya şablonlarını kullanarak listeleri hızlıca oluşturabilirsiniz.", kind: "INFO", createdBy: "İdare" },
    { departmentId: acil.id, title: "Hafta sonu akademik değerlendirme", body: "Cumartesi 09:00'da serviste olgu sunumu yapılacaktır. Gündüz ekibinin katılımı zorunludur.", kind: "WARNING", createdBy: "ELİF KAYA" },
    { departmentId: null, title: "İzin planlaması hakkında", body: "Bayram dönemi yıllık izin talepleri en geç iki hafta önceden iletilmelidir.", kind: "URGENT", createdBy: "İdare" },
  ]);
}

/**
 * Bir güne yazılacak saati fiziksel aralığa çeker.
 *
 * Yazma uçları artık `HH:MM` dışındaki girdiyi reddediyor (bkz. `lib/validate`),
 * ama eski/bozuk nöbet kayıtları (ör. `25:00–99:99`) hâlâ veritabanında durabilir.
 * Bu hesap onların toplamını **olduğu gibi** puantuja taşıyıp tek günde ~74 saat
 * üretmesin; uçuk değer burada durur ve günlük puantaj raporu gerçeği yansıtır.
 */
function clampDayHours(hours: number): number {
  if (!Number.isFinite(hours) || hours <= 0) return 0;
  return Math.round(Math.min(hours, MAX_SHIFT_HOURS) * 100) / 100;
}

// ═════════════════════════════════════════════════════════════
// Nöbet → Puantaj otomatik senkronu (kaynak projedeki DB trigger karşılığı)
// ═════════════════════════════════════════════════════════════
export async function syncTimesheetFromSchedules(personnelId: string, date: string) {
  const scheds = await db.select().from(shiftSchedules)
    .where(and(eq(shiftSchedules.personnelId, personnelId), eq(shiftSchedules.scheduleDate, date)));
  const total = clampDayHours(scheds.reduce((s, x) => s + getShiftRangeMetrics(x.startTime, x.endTime).worked, 0));
  const existing = await db.select().from(timesheetEntries)
    .where(and(eq(timesheetEntries.personnelId, personnelId), eq(timesheetEntries.entryDate, date)));
  const row = existing[0];
  if (row) {
    if (row.shiftType === "NOBET") {
      if (total > 0) {
        await db.update(timesheetEntries).set({ hoursWorked: total }).where(eq(timesheetEntries.id, row.id));
      } else {
        await db.delete(timesheetEntries).where(eq(timesheetEntries.id, row.id));
      }
    }
    // Manuel / izin kodlu kayıtlar varken dokunma (elle girilen veri önceliklidir)
    return;
  }
  if (total > 0) {
    await db.insert(timesheetEntries).values({ personnelId, entryDate: date, shiftType: "NOBET", hoursWorked: total });
  }
}

// ═════════════════════════════════════════════════════════════
// Onaylanan izin → Puantaj senkronu (izin kodu yazılır / silinir)
// ═════════════════════════════════════════════════════════════
export async function applyLeaveToTimesheet(leave: { personnelId: string; startDate: string; endDate: string; leaveType: string }) {
  const days = daysBetween(leave.startDate, leave.endDate);
  const dates: string[] = [];
  for (let i = 0; i < days; i += 1) {
    const d = new Date(leave.startDate + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + i);
    dates.push(d.toISOString().slice(0, 10));
  }
  if (!dates.length) return;
  // Gün gün sorgu yerine aralık tek okunur: 30 günlük bir izin 90 tur
  // (select+update/insert) yerine 2–3 ifadeye iner. Uzun izinlerde panel
  // kilitlenmesin diye toplu yazım da gruplanır.
  const existing = await db.select().from(timesheetEntries).where(and(
    eq(timesheetEntries.personnelId, leave.personnelId),
    gte(timesheetEntries.entryDate, dates[0]), lte(timesheetEntries.entryDate, dates[dates.length - 1]),
  ));
  const byDate = new Map(existing.map((row) => [String(row.entryDate), row]));
  const toFlip = existing.filter((row) => dates.includes(String(row.entryDate))).map((row) => row.id);
  const toCreate = dates.filter((date) => !byDate.has(date))
    .map((date) => ({ personnelId: leave.personnelId, entryDate: date, shiftType: leave.leaveType, hoursWorked: 0 }));
  if (toFlip.length) {
    await db.update(timesheetEntries).set({ shiftType: leave.leaveType, hoursWorked: 0 })
      .where(inArray(timesheetEntries.id, toFlip));
  }
  if (toCreate.length) {
    await db.insert(timesheetEntries).values(toCreate).onConflictDoNothing();
  }
}

/**
 * Çok hücreli puantaj senkronu: `syncTimesheetFromSchedules` tek (personel,
 * gün) için 2 okuma + 1 yazım yapıyor. Bir sütunun yeniden adlandırılması ya
 * da silinmesi yüzlerce hücreyi etkilediği için burada tüm hücreler **iki
 * okuma + birkaç toplu yazım** ile işlenir.
 *
 * Ölçülen (112 hücre, TCP): tek tek ~9,8 s → toplu ~0,2 s.
 */
export async function syncTimesheetBulk(pairs: Iterable<{ personnelId: string; scheduleDate: string }>) {
  const wanted = new Set<string>();
  const people = new Set<string>();
  let startD = "", endD = "";
  for (const pair of pairs) {
    if (!pair?.personnelId || !pair?.scheduleDate) continue;
    wanted.add(`${pair.personnelId}|${pair.scheduleDate}`);
    people.add(pair.personnelId);
    if (!startD || pair.scheduleDate < startD) startD = pair.scheduleDate;
    if (!endD || pair.scheduleDate > endD) endD = pair.scheduleDate;
  }
  if (!wanted.size) return;
  const persons = [...people];

  const [scheds, entries] = await Promise.all([
    db.select().from(shiftSchedules).where(and(
      inArray(shiftSchedules.personnelId, persons),
      gte(shiftSchedules.scheduleDate, startD), lte(shiftSchedules.scheduleDate, endD),
    )),
    db.select().from(timesheetEntries).where(and(
      inArray(timesheetEntries.personnelId, persons),
      gte(timesheetEntries.entryDate, startD), lte(timesheetEntries.entryDate, endD),
    )),
  ]);

  const totals = new Map<string, number>();
  for (const s of scheds) {
    const key = `${s.personnelId}|${s.scheduleDate}`;
    if (!wanted.has(key)) continue;
    totals.set(key, (totals.get(key) ?? 0) + getShiftRangeMetrics(s.startTime, s.endTime).worked);
  }
  const byPair = new Map<string, typeof entries[number]>();
  for (const e of entries) {
    const key = `${e.personnelId}|${e.entryDate}`;
    if (wanted.has(key) && !byPair.has(key)) byPair.set(key, e);
  }

  // Aynı saat değerini alan satırlar tek UPDATE'te toplanır (nöbet saatleri
  // sınırlı küme: 8, 12, 16…).
  const updateGroups = new Map<number, string[]>();
  const deleteIds: string[] = [];
  const insertRows: { personnelId: string; entryDate: string; shiftType: string; hoursWorked: number }[] = [];
  for (const key of wanted) {
    const [personnelId, date] = key.split("|");
    const total = clampDayHours(totals.get(key) ?? 0);
    const row = byPair.get(key);
    if (row) {
      // Elle girilen/izin kodlu kayıtlara dokunulmaz (elle veri önceliklidir).
      if (row.shiftType !== "NOBET") continue;
      if (total > 0) {
        if (Math.abs(total - row.hoursWorked) > 0.001) {
          const bucket = updateGroups.get(total) ?? [];
          bucket.push(row.id);
          updateGroups.set(total, bucket);
        }
      } else deleteIds.push(row.id);
    } else if (total > 0) {
      insertRows.push({ personnelId, entryDate: date, shiftType: "NOBET", hoursWorked: total });
    }
  }

  for (const [hours, ids] of updateGroups) {
    await db.update(timesheetEntries).set({ hoursWorked: hours }).where(inArray(timesheetEntries.id, ids));
  }
  if (deleteIds.length) await db.delete(timesheetEntries).where(inArray(timesheetEntries.id, deleteIds));
  if (insertRows.length) await db.insert(timesheetEntries).values(insertRows).onConflictDoNothing();
}

export async function removeLeaveFromTimesheet(leave: { personnelId: string; startDate: string; endDate: string; leaveType: string }) {
  const days = daysBetween(leave.startDate, leave.endDate);
  for (let i = 0; i < days; i++) {
    const d = new Date(leave.startDate + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + i);
    const date = d.toISOString().slice(0, 10);
    await db.delete(timesheetEntries).where(and(
      eq(timesheetEntries.personnelId, leave.personnelId),
      eq(timesheetEntries.entryDate, date),
      eq(timesheetEntries.shiftType, leave.leaveType),
    ));
  }
}

/**
 * Personel listesi kolonları — ağır avatar verisi hariç tutulur.
 * Fotoğraf /api/personnel/avatar/[id] ucundan ayrıca sunulur.
 */
export const personnelListColumns = {
  id: personnel.id, name: personnel.name, fullName: personnel.fullName, tcNo: personnel.tcNo,
  personnelType: personnel.personnelType, isActive: personnel.isActive, departmentId: personnel.departmentId,
  staffGroup: personnel.staffGroup,
  title: personnel.title, phone: personnel.phone, email: personnel.email,
  emergencyContact: personnel.emergencyContact, address: personnel.address,
  startDate: personnel.startDate, notes: personnel.notes,
  annualLeaveBalance: personnel.annualLeaveBalance, sickLeaveBalance: personnel.sickLeaveBalance,
  unpaidLeaveBalance: personnel.unpaidLeaveBalance,
  avatarMime: personnel.avatarMime, avatarUpdatedAt: personnel.avatarUpdatedAt,
  createdAt: personnel.createdAt,
} as const;

/** Ham satırı istemci tipine çevirir: hasAvatar üretir, ham veriyi sızdırmaz. */
export function toClientPersonnel<T extends { avatarMime?: string | null; avatarUpdatedAt?: Date | string | null }>(row: T) {
  const { avatarMime, ...rest } = row as T & Record<string, unknown>;
  return {
    ...rest,
    hasAvatar: Boolean(avatarMime),
    avatarUpdatedAt: row.avatarUpdatedAt ? new Date(row.avatarUpdatedAt).toISOString() : null,
  };
}

// ═════════════════════════════════════════════════════════════
// Bootstrap verileri
// ═════════════════════════════════════════════════════════════
/**
 * Bir servisin **aktif** personel id'leri: birincil servis (personnel.department_id)
 * veya çoklu atama köprüsü (personnel_departments). İstemcideki
 * `personnelInDepartment(p, dept)` kuralının sunucu karşılığıdır — ikisi ayrışırsa
 * ekranlar farklı personel kümesi görür.
 *
 * Tek deyim: `p_dept_active` + `pd_department` indeksleriyle çalışır.
 */
export async function departmentStaffIds(deptId: string): Promise<string[]> {
  const bridge = db.select({ personnelId: personnelDepartments.personnelId })
    .from(personnelDepartments)
    .where(eq(personnelDepartments.departmentId, deptId));
  const rows = await db.select({ id: personnel.id }).from(personnel)
    .where(and(eq(personnel.isActive, true), or(eq(personnel.departmentId, deptId), inArray(personnel.id, bridge))));
  return rows.map((r) => r.id);
}

/**
 * Köprü satırlarını personele göre toplar.
 *
 * Ölçülen gerekçe: eski hâl `people.map(p => assignments.filter(...))`
 * şeklindeydi — **personel × atama** sayısı kadar iş. 400 kişilik bir
 * kurulumda görünmüyor (400×500 = 200.000), ama 5.000 kişilik bir hastanede
 * 30 milyon karşılaştırma demek; hem `getBootstrap()` hem `GET /api/personnel`
 * (panelin en sıcak ucu) aynı yolu kullanıyor. Tek geçişte Map'e topluyoruz.
 */
export function groupAssignments(
  assignments: readonly { personnelId: string; departmentId: string }[],
): Map<string, string[]> {
  const byPerson = new Map<string, string[]>();
  for (const a of assignments) {
    const list = byPerson.get(a.personnelId);
    if (list) list.push(a.departmentId);
    else byPerson.set(a.personnelId, [a.departmentId]);
  }
  return byPerson;
}

export async function getBootstrap() {
  const [depts, people, assignments, hols, templates] = await Promise.all([
    db.select().from(departments).orderBy(departments.name),
    db.select(personnelListColumns).from(personnel).where(eq(personnel.isActive, true)),
    db.select().from(personnelDepartments),
    db.select().from(holidays).orderBy(holidays.holidayDate),
    db.select().from(shiftTemplates).orderBy(desc(shiftTemplates.createdAt)),
  ]);
  const byPerson = groupAssignments(assignments);
  return {
    departments: sortByName(depts),
    personnel: people.map(p => ({
      ...toClientPersonnel(p),
      departmentIds: byPerson.get(p.id) ?? [],
    })),
    holidays: hols,
    templates,
  };
}

// ═════════════════════════════════════════════════════════════
// Yedekleme
// ═════════════════════════════════════════════════════════════
export { snapshotAll, writeBackup, ensureDailyBackup, restoreBackup } from "@/lib/server/backups";

export { lte, and, eq, gte, inArray, desc };
