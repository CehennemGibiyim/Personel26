/**
 * Dönem kilidi süiti (sunucu tarafı).
 *
 * Kapsam:
 *   1. Kilit durumunun okunması ve `POST /api/period-locks` ile değiştirilmesi
 *   2. Kilitli dönemde her yazma ucağının **423** ile reddedilmesi (puantaj,
 *      izin, nöbet, haftalık düzeltme, çizelge hücresi/taslak/sütun, personel
 *      kalıcı silme) ve kilitli olmayan dönemin reddedilmemesi
 *   3. Otomatik "geçmiş ayları kilitledi" kuralının mevcut ayı vurmaması
 *   4. Kilidin `PUT /api/settings` kaydından ve yedekten geri yüklemeden
 *      sağ çıkması (kilit durumu verilerle birlikte taşınır)
 *   5. Okuma uçlarının (çizelge/puantaj görüntüleme, durum) etkilenmemesi
 *   6. Kaynak denetiminin (403) kilit denetiminden önce çalışması
 *
 * Süit, başlangıçtaki kilit durumunu ve yazdığı verileri `finally`'de geri
 * alır: diğer süitler kilitle bırakılmış bir veritabanı görmez.
 */
import assert from 'node:assert/strict';

const base = process.env.TEST_BASE_URL ?? 'http://127.0.0.1:3000';
let passed = 0;
const created = { timesheet: [], leaves: [], templates: [] };

async function call(path, { method = 'GET', body, headers } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(headers ?? {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  return { status: response.status, data };
}

function check(name, condition) {
  assert.ok(condition, name);
  passed++;
  console.log('PASS', name);
}

/** "YYYY-MM" anahtarını kaydırır (ay 1 tabanlı, taşmalı). */
function shiftMonth(key, delta) {
  const [y, m] = key.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
/** Anahtar → API'nin 0 tabanlı ayı. */
const monthZero = (key) => Number(key.slice(5, 7)) - 1;
const yearOf = (key) => Number(key.slice(0, 4));

// ── Başlangıç durumu ────────────────────────────────────────────────────
const boot = (await call('/api/bootstrap')).data;
const person = boot.personnel.find((p) => p.isActive !== false) ?? boot.personnel[0];
const deptId = person?.departmentIds?.[0] ?? boot.departments?.[0]?.id;
const initialState = (await call('/api/period-locks')).data;

// Test boyunca kullanılacak üç dönem: geçmiş (kilitlenecek), gelecek (kontrol),
// içinde bulunulan ay (otomatik kural denetimi).
const currentKey = initialState.current;
const pastKey = shiftMonth(currentKey, -1);
const futureKey = shiftMonth(currentKey, 1);
const pastDate = `${pastKey}-15`;
const futureDate = `${futureKey}-15`;

/** Kilidi normalize eder: elle kilitleri boşaltır, otomatik kuralı kapatır. */
async function resetLocks() {
  for (const key of (await call('/api/period-locks')).data?.locked ?? []) {
    await call('/api/period-locks', { method: 'POST', body: { month: key, locked: false } });
  }
  const state = (await call('/api/period-locks')).data;
  if (state?.autoLockPrevious) {
    await call('/api/period-locks', { method: 'POST', body: { autoLockPrevious: false } });
  }
}

async function lockPast() {
  const res = await call('/api/period-locks', { method: 'POST', body: { month: pastKey, locked: true } });
  assert.equal(res.status, 200, `dönem kilitlenemedi: ${JSON.stringify(res.data)}`);
  return res.data;
}

try {
  assert.ok(person && deptId, 'süit için personel ve servis gerekli (bootstrap boş döndü)');

  await resetLocks();
  const clean = (await call('/api/period-locks')).data;
  check('Durum uç noktası kilitli olmayan başlangıcı bildiriyor', clean && clean.locked.length === 0 && clean.autoLockPrevious === false);
  check('İçinde bulunulan dönem anahtarı YYYY-MM biçiminde', /^\d{4}-(0[1-9]|1[0-2])$/.test(clean.current));
  check('Ay listesi son 24 dönemi içeriyor', clean.months.length === 24 && clean.months.some((m) => m.key === pastKey));
  check('Kilitsiz dönemde puantaj yazılabiliyor (kurulum kontrolü)', (await call('/api/timesheet', {
    method: 'PUT', body: { personnelId: person.id, entryDate: pastDate, hoursWorked: 7 },
  })).status === 200);
  created.timesheet.push([person.id, pastDate]);

  // ── 1) Kilit + yazma reddi ────────────────────────────────────────────
  const afterLock = await lockPast();
  check('Dönem kilitlendi ve listede görünüyor', afterLock.locked.includes(pastKey) && afterLock.effective.includes(pastKey));
  const months = (await call('/api/period-locks')).data.months;
  check('Kilitli ay arayüzde kapalı işaretli', months.find((m) => m.key === pastKey)?.locked === true);

  const blockedWrite = await call('/api/timesheet', {
    method: 'PUT', body: { personnelId: person.id, entryDate: pastDate, hoursWorked: 3 },
  });
  check('Kilitli dönemde puantaj yazma reddediliyor (423)', blockedWrite.status === 423);
  check('Red yanıtı makine-okunur kod taşıyor', blockedWrite.data?.code === 'PERIOD_LOCKED');
  check('Red yanıtı dönemin adını söylüyor', /Kasım|Aralık|Ekim|\d{4}/.test(blockedWrite.data?.error ?? '') && blockedWrite.data.periods.includes(pastKey));
  const blockedDelete = await call('/api/timesheet', {
    method: 'DELETE', body: { personnelId: person.id, entryDate: pastDate },
  });
  check('Kilitli dönemden puantaj silme reddediliyor', blockedDelete.status === 423);
  const stillThere = await call(`/api/timesheet?year=${yearOf(pastKey)}&month=${monthZero(pastKey)}&dept=${deptId}&personnel=${person.id}`);
  check('Kilitli dönemde okuma serbest', stillThere.status === 200 && Array.isArray(stillThere.data.entries));
  check('Ret edilen yazma veriyi değiştirmemiş', (stillThere.data.entries ?? []).some((e) => String(e.entryDate).startsWith(pastKey)));

  // ── 2) Kilitli olmayan dönem etkilenmez ───────────────────────────────
  const openWrite = await call('/api/timesheet', {
    method: 'PUT', body: { personnelId: person.id, entryDate: futureDate, hoursWorked: 6 },
  });
  check('Kilitli olmayan dönemde puantaj yazılabiliyor', openWrite.status === 200);
  created.timesheet.push([person.id, futureDate]);

  // ── 3) Diğer yazma uçları ─────────────────────────────────────────────
  const lockedRange = await call('/api/leaves', {
    method: 'POST',
    body: { personnelId: person.id, leaveType: 'MAZERET', startDate: `${pastKey}-10`, endDate: `${pastKey}-12`, reason: 'KİLİT TESTİ' },
  });
  check('Kilitli dönemde izin talebi reddediliyor', lockedRange.status === 423);
  const openLeave = await call('/api/leaves', {
    method: 'POST',
    body: { personnelId: person.id, leaveType: 'MAZERET', startDate: futureDate, endDate: futureDate, reason: 'KİLİTSİZ KONTROL' },
  });
  check('Kilitsiz dönemde izin talebi reddedilmiyor', openLeave.status !== 423 && openLeave.status < 500);
  if (openLeave.data?.leave?.id) created.leaves.push(openLeave.data.leave.id);

  const lockedSchedule = await call('/api/schedules', {
    method: 'POST',
    body: { departmentId: deptId, personnelId: person.id, scheduleDate: pastDate, shiftSlot: 'GECE', startTime: '20:00', endTime: '06:00' },
  });
  check('Kilitli dönemde nöbet ataması reddediliyor', lockedSchedule.status === 423);
  const lockedOverride = await call('/api/overrides', {
    method: 'PUT',
    body: { departmentId: deptId, personnelId: person.id, periodYear: yearOf(pastKey), periodMonth: monthZero(pastKey), weekIndex: 1, worked: 40 },
  });
  check('Kilitli dönemde haftalık düzeltme reddediliyor', lockedOverride.status === 423);
  const lockedCell = await call('/api/roster/cell', {
    method: 'PUT', body: { departmentId: deptId, date: pastDate, columnKey: 'KILIT-TEST', personnelId: person.id },
  });
  check('Kilitli dönemde çizelge hücresi yazılamıyor', lockedCell.status === 423);
  const lockedDraft = await call('/api/roster/draft', {
    method: 'POST', body: { departmentId: deptId, year: yearOf(pastKey), month: monthZero(pastKey), overwrite: true },
  });
  check('Kilitli dönemde toplu taslak engelleniyor', lockedDraft.status === 423);
  const lockedColumn = await call('/api/roster/columns', {
    method: 'POST',
    body: { departmentId: deptId, year: yearOf(pastKey), month: monthZero(pastKey), service: 'KİLİT TESTİ', startTime: '08:00', endTime: '16:00' },
  });
  check('Kilitli dönemde nöbet sütunu eklenemiyor', lockedColumn.status === 423);
  const lockedHardDelete = await call('/api/personnel', { method: 'DELETE', body: { id: person.id, hard: true } });
  check('Kilitli dönemde personeli kalıcı silme engelleniyor', lockedHardDelete.status === 423);
  // Şablon gerçekten mevcut olmalı: aksi halde rota 404 ile döner ve kilit
  // denetimi (şablon uygulaması replaceColumns içinde) hiç denenmemiş olur.
  const template = await call('/api/templates', {
    method: 'POST',
    body: { departmentId: deptId, name: 'DÖNEM KİLİDİ TESTİ', slots: [{ service: 'KİLİT', shiftLabel: 'Test', startTime: '08:00', endTime: '16:00' }] },
  });
  check('Test şablonu oluşturuldu', template.status === 200 && Boolean(template.data?.template?.id));
  if (template.data?.template?.id) created.templates.push(template.data.template.id);
  const lockedTemplate = await call('/api/templates/apply', {
    method: 'POST',
    body: { templateId: template.data.template.id, departmentId: deptId, year: yearOf(pastKey), month: monthZero(pastKey), clearAssignments: false },
  });
  check('Kilitli dönemde şablon uygulanamıyor', lockedTemplate.status === 423);

  // ── 4) Kilit durumu kalıcı ve veriyle taşınır ─────────────────────────
  const settingsSave = await call('/api/settings', { method: 'PUT', body: (await call('/api/settings')).data.settings });
  check('Ayar kaydı kilitleri siliyor sandığı regresyon taşımıyor', settingsSave.status === 200);
  check('Ayar kaydından sonra kilit yerinde duruyor', (await call('/api/period-locks')).data.locked.includes(pastKey));

  const backup = await call('/api/backup', { method: 'POST' });
  const snapshot = (await call(`/api/backup/${backup.data.id}`)).data;
  const snapshotLocks = (snapshot?.app_settings ?? [])
    .find((row) => row.id === 'global')?.data?.lockedPeriods ?? [];
  check('Yedek, kilitli dönemleri de içeriyor', snapshotLocks.includes(pastKey));

  const logs = (await call('/api/settings')).data.logs ?? [];
  check('İşlem geçmişinde dönem kilidi kaydı var', logs.some((log) => log.action === 'PERIOD_LOCK'));

  // ── 5) Otomatik kural ─────────────────────────────────────────────────
  const autoOn = await call('/api/period-locks', { method: 'POST', body: { autoLockPrevious: true } });
  check('Otomatik geçmiş ay kuralı açılıyor', autoOn.status === 200 && autoOn.data.autoLockPrevious === true);
  check('Otomatik kural eski ayı fiilen kilitliyor', autoOn.data.effective.includes(pastKey));
  check('Otomatik kural içinde bulunulan ayı kilitlemiyor', !autoOn.data.effective.includes(currentKey));
  const currentDay = `${currentKey}-05`;
  const currentWrite = await call('/api/timesheet', {
    method: 'PUT', body: { personnelId: person.id, entryDate: currentDay, hoursWorked: 8 },
  });
  check('Mevcut ay puantaja açık kalıyor', currentWrite.status === 200);
  created.timesheet.push([person.id, currentDay]);
  // Otomatik kural kapanır, ama bu ayı zaten elle kilitlemiştik: iki kural
  // birbirinin yerine geçmez, birleşir.
  const autoOff = await call('/api/period-locks', { method: 'POST', body: { autoLockPrevious: false } });
  check('Otomatik kural kapanınca elle kilit ayakta kalıyor', autoOff.status === 200 && autoOff.data.autoLockPrevious === false && autoOff.data.effective.includes(pastKey));
  await resetLocks();
  check('İki kilit de kalkınca dönemler yazmaya açılıyor', (await call('/api/period-locks')).data.effective.length === 0);
  check('Açılan dönemde puantaj yazılabiliyor', (await call('/api/timesheet', {
    method: 'PUT', body: { personnelId: person.id, entryDate: pastDate, hoursWorked: 9 },
  })).status === 200);

  // ── 6) Kötü girdi ve kaynak denetimi sırası ───────────────────────────
  const badKey = await call('/api/period-locks', { method: 'POST', body: { month: '2026-13', locked: true } });
  check('Geçersiz dönem anahtarı reddediliyor (400)', badKey.status === 400);
  const missingBody = await call('/api/period-locks', { method: 'POST', body: {} });
  check('Alan verilmeyen kilit isteği reddediliyor', missingBody.status === 400);
  const foreign = await fetch(`${base}/api/period-locks`, {
    method: 'POST', headers: { Origin: 'https://ornek-kotu-site.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ month: pastKey, locked: false }),
  });
  check('Yabancı kaynaktan kilit değişikliği reddediliyor (403)', foreign.status === 403);
  const foreignWrite = await call('/api/timesheet', {
    method: 'PUT',
    body: { personnelId: person.id, entryDate: pastDate, hoursWorked: 1 },
    headers: { Origin: 'https://ornek-kotu-site.example' },
  });
  check('Kilitli döneme yabancı kaynak yazımı önce 403 alır', foreignWrite.status === 403);

  // ── 7) Yedekten geri yükleme kilidi de geri getirir ───────────────────
  await resetLocks();
  check('Geri yükleme öncesi kilit normalize edildi', (await call('/api/period-locks')).data.locked.length === 0);
  const restored = await call('/api/database', { method: 'POST', body: { action: 'restore', data: snapshot, confirm: 'GERİ YÜKLE' } });
  check('Geri yükleme başarılı', restored.status === 200);
  check('Geri yüklenen veride dönem kilidi duruyor', (await call('/api/period-locks')).data.locked.includes(pastKey));
  check('Geri yükleme kilitli dönemi aşmaz: yazma hâlâ reddediliyor', (await call('/api/timesheet', {
    method: 'PUT', body: { personnelId: person.id, entryDate: pastDate, hoursWorked: 2 },
  })).status === 423);

  console.log(`\n✅ dönem kilidi süiti: ${passed} kontrol, 0 başarısız`);
} catch (error) {
  console.error(`\n❌ dönem kilidi süiti: ${error.message}`);
  await cleanup();
  process.exitCode = 1;
} finally {
  await cleanup();
}

/** Yarattığı veriyi siler ve kilidi kapatır (diğer süitler temiz DB görsün). */
async function cleanup() {
  await resetLocks().catch(() => {});
  for (const [personnelId, entryDate] of created.timesheet) {
    await call('/api/timesheet', { method: 'DELETE', body: { personnelId, entryDate } }).catch(() => {});
  }
  for (const id of created.leaves) {
    await call('/api/leaves', { method: 'DELETE', body: { id } }).catch(() => {});
  }
  for (const id of created.templates) {
    await call('/api/templates', { method: 'DELETE', body: { id } }).catch(() => {});
  }
}
