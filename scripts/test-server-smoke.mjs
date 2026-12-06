import assert from "node:assert/strict";

/**
 * Personel26 — sunucu (PostgreSQL) duman testi.
 *
 * Elle yapılan sunucu doğrulamasının tekrarlanabilir hali; gerçek veritabanına
 * yazan en kısa üç akışı kontrol eder:
 *   1. /api/health        → sunucu + veritabanı bağlantısı
 *   2. /api/timesheet     → puantaj yazma, güncelleme ve okuma
 *   3. /api/roster/cell   → nöbet ızgarası hücresi atama / boşaltma
 *
 * Sunucu DATABASE_URL ile çalışıyor olmalıdır (CI'da postgres:16 servisi).
 */

const base = (process.env.TEST_BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
// Sabit dönem: test her ay aynı günlerle çalışır, takvime bağlı kalmaz.
const YEAR = 2025;
const MONTH = 10; // Kasım (0 tabanlı)
const pad = (n) => String(n).padStart(2, "0");

let passed = 0;
function check(name, condition, detail = "") {
  assert.ok(condition, detail ? `${name} (${detail})` : name);
  passed++;
  console.log(`PASS ${name}`);
}

async function request(path, init = {}) {
  const response = await fetch(base + path, {
    ...init,
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(`${init.method ?? "GET"} ${path}: ${data?.error ?? response.status}`);
  }
  return data;
}

// 1) Sunucu ve veritabanı bağlantısı
const health = await request("/api/health");
check("Sunucu ve veritabanı hazır", health.ok === true);

const boot = await request("/api/bootstrap");
check(
  "Servis ve personel verisi geldi",
  boot.departments.length > 0 && boot.personnel.length > 0,
  `${boot.departments.length} servis / ${boot.personnel.length} personel`,
);

// 2) Puantaj: yaz → aynı hücreyi güncelle → oku
const person = boot.personnel[0];
const entryDate = `${YEAR}-${pad(MONTH + 1)}-05`;
const created = await request("/api/timesheet", {
  method: "PUT",
  body: JSON.stringify({ personnelId: person.id, entryDate, shiftType: "MANUAL", hoursWorked: 7.5 }),
});
check(
  "Puantaj kaydı yazıldı",
  created.entry?.entryDate === entryDate && created.entry?.hoursWorked === 7.5,
  `${created.entry?.hoursWorked} saat`,
);

const updated = await request("/api/timesheet", {
  method: "PUT",
  body: JSON.stringify({ personnelId: person.id, entryDate, shiftType: "MANUAL", hoursWorked: 8 }),
});
check(
  "Aynı puantaj hücresi güncellendi",
  updated.entry?.id === created.entry?.id && updated.entry?.hoursWorked === 8,
);

const sheet = await request(`/api/timesheet?year=${YEAR}&month=${MONTH}&personnel=${person.id}`);
check(
  "Puantaj kaydı veritabanından okundu",
  sheet.entries.some((entry) => entry.entryDate === entryDate && entry.hoursWorked === 8),
);

// 3) Nöbet ızgarası hücresi
const dept = boot.departments[0];
const cellDate = `${YEAR}-${pad(MONTH + 1)}-15`;
const roster = await request(`/api/roster?dept=${dept.id}&year=${YEAR}&month=${MONTH}`);
check("Nöbet ızgarası sütunları hazır", roster.columns.length > 0, `${roster.columns.length} sütun`);

const column = roster.columns[0];
const member = boot.personnel.find(
  (p) => p.staffGroup === column.staffGroup && (p.departmentIds?.includes(dept.id) || p.departmentId === dept.id),
);
check("Sütun grubuna uygun personel bulundu", Boolean(member), `${column.staffGroup}`);

// Aynı gün aynı personelin başka sütunda vardiyası varsa çakışma hatası vermesin.
const sameDay = roster.schedules.filter((s) => s.personnelId === member.id && s.scheduleDate === cellDate);
for (const existing of sameDay) {
  await request("/api/roster/cell", {
    method: "PUT",
    body: JSON.stringify({ departmentId: dept.id, date: cellDate, columnKey: existing.columnKey, personnelId: null }),
  });
}

const assigned = await request("/api/roster/cell", {
  method: "PUT",
  body: JSON.stringify({ departmentId: dept.id, date: cellDate, columnKey: column.key, personnelId: member.id }),
});
check(
  "Nöbet hücresi atandı",
  assigned.schedule?.personnelId === member.id &&
    assigned.schedule?.columnKey === column.key &&
    assigned.schedule?.scheduleDate === cellDate,
);

const afterAssign = await request(`/api/roster?dept=${dept.id}&year=${YEAR}&month=${MONTH}&group=${column.staffGroup}`);
check(
  "Atama çizelgede kalıcı",
  afterAssign.schedules.some(
    (s) => s.personnelId === member.id && s.scheduleDate === cellDate && s.columnKey === column.key,
  ),
);

const cleared = await request("/api/roster/cell", {
  method: "PUT",
  body: JSON.stringify({ departmentId: dept.id, date: cellDate, columnKey: column.key, personnelId: null }),
});
check("Nöbet hücresi boşaltıldı", cleared.schedule === null && cleared.removed === 1);

const invalid = await fetch(`${base}/api/roster/cell`, {
  method: "PUT",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ departmentId: dept.id }),
});
check("Eksik alanı olan hücre isteği reddedildi", invalid.status === 400, String(invalid.status));

// 4) Test kaydını temizle (geride veri bırakma)
await request("/api/timesheet", {
  method: "DELETE",
  body: JSON.stringify({ personnelId: person.id, entryDate }),
});
const afterDelete = await request(`/api/timesheet?year=${YEAR}&month=${MONTH}&personnel=${person.id}`);
check("Test puantaj kaydı temizlendi", !afterDelete.entries.some((entry) => entry.entryDate === entryDate));

console.log(`\n${passed} sunucu (PostgreSQL) duman kontrolü geçti.`);
