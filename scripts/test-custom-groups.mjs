import assert from "node:assert/strict";
import { Client } from "pg";

/**
 * Personel26 — özel nöbet grubu düzenleme (rename) ve silme (delete) testi.
 *
 * PATCH /api/custom-groups akışını gerçek PostgreSQL üzerinde dener ve sonucu
 * doğrudan veritabanından okur:
 *   1. Yeni servis + iki özel grup (biri personelli, biri personelsiz) oluşturur.
 *   2. Personelli grubu yeniden adlandırır: personel ve nöbet sütunları yeni ada
 *      taşınmalı, ayarlardaki liste sırası korunmalı.
 *   3. Eski ad 404, yinelenen ad 409, tek karakterli ad 400 dönmeli.
 *   4. Toplu taşıma personeli hedefe geçirmeli, grup tanımını ve sütunları
 *      yerinde bırakmalı; aynı gruba taşıma reddedilmeli.
 *   5. Birleştirme personeli ve nöbet sütunlarını taşımalı, kaynak grubu
 *      silmeli, çizelge kayıtlarının sütun bağını korumalı.
 *   6. Personelli grup silinememeli (409) ve hiçbir kayıt değişmemeli.
 *   7. Personelsiz grup, nöbet sütunlarıyla birlikte silinmeli; silme "Geri al"
 *      kaydı bırakmalı, geri alma grubu ve sütunu aynı bilgilerle döndürmeli,
 *      ikinci geri alma 404, süresi dolmuş kayıt 410 dönmeli.
 *
 * Sunucu DATABASE_URL ile çalışıyor olmalıdır. Test kendi verisini oluşturup
 * sonunda temizler; mevcut gruplara ve personele dokunmaz.
 *
 *   TEST_BASE_URL=http://127.0.0.1:3000 DATABASE_URL=... node scripts/test-custom-groups.mjs
 */

const base = (process.env.TEST_BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL gerekli.");

const stamp = Date.now().toString(36).toUpperCase();
const GROUP_LABEL = `TEST ANESTEZİ ${stamp}`;
const RENAMED_LABEL = `TEST ANESTEZİ YENİ ${stamp}`;
const SPARE_LABEL = `TEST SİLİNECEK ${stamp}`;
const GROUP = `OZEL:${GROUP_LABEL}`;
const RENAMED = `OZEL:${RENAMED_LABEL}`;
const SPARE = `OZEL:${SPARE_LABEL}`;
// Ayarlarda listelenmeyen, yalnızca personelde/sütunda geçen grup (eski yedek, içe aktarma).
const ORPHAN = `OZEL:TEST YETİM ${stamp}`;
const ORPHAN_RENAMED = `OZEL:TEST YETİM YENİ ${stamp}`;
const ORPHAN_COLUMN = `OZEL:TEST SÜTUN ${stamp}`;
// Toplu taşıma ve birleştirme hedefleri.
const TRANSFER_LABEL = `TEST HEDEF ${stamp}`;
const TRANSFER = `OZEL:${TRANSFER_LABEL}`;
const MERGE_TO_LABEL = `TEST BIRLEŞEN ${stamp}`;
const MERGE_TO = `OZEL:${MERGE_TO_LABEL}`;
const MERGE_FROM_LABEL = `TEST KAYNAK ${stamp}`;
const MERGE_FROM = `OZEL:${MERGE_FROM_LABEL}`;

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
  return { response, data };
}

/** PATCH /api/custom-groups — hata burada beklenen sonuç olabildiği için durum kodu döner. */
async function groupAction(body) {
  const { response, data } = await request("/api/custom-groups", { method: "PATCH", body: JSON.stringify(body) });
  return { status: response.status, data };
}

const db = new Client({ connectionString: databaseUrl });
await db.connect();

const peopleIn = async (group) =>
  (await db.query("SELECT name FROM personnel WHERE staff_group = $1 ORDER BY name", [group])).rows.map((row) => row.name);
const columnsIn = async (group) =>
  (await db.query("SELECT key FROM duty_columns WHERE staff_group = $1 ORDER BY key", [group])).rows.map((row) => row.key);
const savedGroups = async () =>
  (await db.query("SELECT data->'customGroups' AS groups FROM app_settings WHERE id = 'global'")).rows[0]?.groups ?? [];
const savedDeleted = async () =>
  (await db.query("SELECT data->'deletedCustomGroups' AS rows FROM app_settings WHERE id = 'global'")).rows[0]?.rows ?? [];

const createdPersonIds = [];
let departmentId = null;
const originalGroups = [];

try {
  const health = await request("/api/health");
  check("Sunucu ve veritabanı hazır", health.data?.ok === true);

  // ── Hazırlık ──
  const current = await request("/api/custom-groups");
  check("Grup listesi okunabildi", current.response.ok && Array.isArray(current.data?.groups));
  originalGroups.push(...(current.data.groups ?? []));

  const listed = await request("/api/custom-groups", {
    method: "PUT",
    body: JSON.stringify({ groups: [...originalGroups, GROUP, SPARE, TRANSFER, MERGE_TO, MERGE_FROM] }),
  });
  check("Test grupları ayarlara eklendi", listed.response.ok && listed.data.groups.includes(GROUP) && listed.data.groups.includes(SPARE)
    && listed.data.groups.includes(TRANSFER) && listed.data.groups.includes(MERGE_TO) && listed.data.groups.includes(MERGE_FROM));

  const createdDepartment = await request("/api/departments", {
    method: "POST",
    body: JSON.stringify({ name: `ÖZEL GRUP TEST SERVİSİ ${stamp}` }),
  });
  departmentId = createdDepartment.data?.department?.id;
  check("Test servisi oluşturuldu", Boolean(departmentId));

  for (const name of [`TEST PERSONEL A ${stamp}`, `TEST PERSONEL B ${stamp}`]) {
    const created = await request("/api/personnel", {
      method: "POST",
      body: JSON.stringify({ name, personnelType: "MEMUR", staffGroup: GROUP, departmentId }),
    });
    check(`Personel oluşturuldu (${name})`, Boolean(created.data?.personnel?.id));
    createdPersonIds.push(created.data.personnel.id);
  }
  check("Personel özel gruba atandı", (await peopleIn(GROUP)).length === 2);

  const columnKeys = [`${GROUP}¦08:00–16:00`, `${GROUP}¦16:00–00:00`, `${SPARE}¦08:00–16:00`];
  for (const [index, key] of columnKeys.entries()) {
    await db.query(
      `INSERT INTO duty_columns (department_id, period_year, period_month, staff_group, key, service, shift_label, start_time, end_time, position)
       VALUES ($1, 2026, 12, $2, $3, $4, $5, '08:00', '16:00', $6)`,
      [departmentId, index < 2 ? GROUP : SPARE, key, index < 2 ? "Anestezi" : "Silinecek", key.split("¦")[1], index],
    );
  }
  check("Nöbet sütunları hazır", (await columnsIn(GROUP)).length === 2 && (await columnsIn(SPARE)).length === 1);

  // ── 1) Yeniden adlandırma ──
  const orderBefore = (await savedGroups()).indexOf(GROUP);
  const renamed = await groupAction({ action: "rename", from: GROUP, to: RENAMED_LABEL });
  check("Yeniden adlandırma 200 döndü", renamed.status === 200, JSON.stringify(renamed.data));
  check("Taşınan personel sayısı bildirildi", renamed.data?.personnelMoved === 2);
  check("Personel yeni gruba taşındı", (await peopleIn(RENAMED)).length === 2);
  check("Eski grupta personel kalmadı", (await peopleIn(GROUP)).length === 0);
  check("Nöbet sütunları yeni gruba taşındı", (await columnsIn(RENAMED)).length === 2);
  check("Eski grupta sütun kalmadı", (await columnsIn(GROUP)).length === 0);
  const afterRename = await savedGroups();
  check("Grup listesi yeni adı içeriyor", afterRename.includes(RENAMED) && !afterRename.includes(GROUP));
  check("Listenin sırası korundu", afterRename.indexOf(RENAMED) === orderBefore, `${orderBefore} → ${afterRename.indexOf(RENAMED)}`);
  check("Diğer grupların sütunları etkilenmedi", (await columnsIn(SPARE)).length === 1);

  // ── 2) Geçersiz adlar ──
  check("Eski adla işlem 404", (await groupAction({ action: "rename", from: GROUP, to: "Başka" })).status === 404);
  check("Yinelenen ad 409", (await groupAction({ action: "rename", from: RENAMED, to: SPARE_LABEL })).status === 409);
  check("Yinelenen ad reddedilince personel yerinde", (await peopleIn(RENAMED)).length === 2);
  check("Tek karakterli ad 400", (await groupAction({ action: "rename", from: RENAMED, to: "A" })).status === 400);

  // ── 3) Toplu taşıma: personel hedefe geçer, sütunlar yerinde kalır ──
  const transferred = await groupAction({ action: "transfer", from: RENAMED, to: TRANSFER_LABEL });
  check("Toplu taşıma 200 döndü", transferred.status === 200, JSON.stringify(transferred.data));
  check("Taşınan personel sayısı bildirildi", transferred.data?.personnelMoved === 2);
  check("Personel hedef gruba geçti", (await peopleIn(TRANSFER)).length === 2);
  check("Kaynak grupta personel kalmadı", (await peopleIn(RENAMED)).length === 0);
  check("Taşıma nöbet sütunlarını taşımadı", (await columnsIn(RENAMED)).length === 2 && (await columnsIn(TRANSFER)).length === 0);
  check("Taşımada iki grup da listede kaldı", (await savedGroups()).includes(RENAMED) && (await savedGroups()).includes(TRANSFER));
  check("Aynı gruba taşıma 400", (await groupAction({ action: "transfer", from: RENAMED, to: RENAMED_LABEL })).status === 400);
  check("Olmayan hedefe taşıma 404", (await groupAction({ action: "transfer", from: RENAMED, to: `OLMAYAN ${stamp}` })).status === 404);
  const transferredBack = await groupAction({ action: "transfer", from: TRANSFER, to: RENAMED_LABEL });
  check("Personel geri taşındı", transferredBack.status === 200 && (await peopleIn(RENAMED)).length === 2);

  // ── 4) Birleştirme: personel + sütunlar hedefe, kaynak grup silinir ──
  const mergePerson = await request("/api/personnel", {
    method: "POST",
    body: JSON.stringify({ name: `TEST BİRLEŞEN PERSONEL ${stamp}`, personnelType: "MEMUR", staffGroup: MERGE_FROM, departmentId }),
  });
  check("Birleştirme personeli oluşturuldu", Boolean(mergePerson.data?.personnel?.id));
  createdPersonIds.push(mergePerson.data.personnel.id);
  await db.query(
    `INSERT INTO duty_columns (department_id, period_year, period_month, staff_group, key, service, shift_label, start_time, end_time, position)
     VALUES ($1, 2026, 12, $2, $3, 'Birleşen', '08:00–16:00', '08:00', '16:00', 0)`,
    [departmentId, MERGE_FROM, `${MERGE_FROM}¦08:00–16:00`],
  );
  await db.query(
    `INSERT INTO shift_schedules (department_id, schedule_date, personnel_id, shift_slot, shift_label, column_key)
     VALUES ($1, '2026-12-05', $2, 'CUSTOM', '08:00–16:00', $3)`,
    [departmentId, mergePerson.data.personnel.id, `${MERGE_FROM}¦08:00–16:00`],
  );
  const merged = await groupAction({ action: "merge", from: MERGE_FROM, to: MERGE_TO_LABEL });
  check("Birleştirme 200 döndü", merged.status === 200, JSON.stringify(merged.data));
  check("Birleştirme taşınan personeli bildirdi", merged.data?.personnelMoved === 1 && merged.data?.merged === true);
  check("Birleştirmede taşınan sütun sayısı bildirildi", merged.data?.columnsMoved === 1);
  check("Personel hedefe geçti", (await peopleIn(MERGE_TO)).length === 1 && (await peopleIn(MERGE_FROM)).length === 0);
  check("Nöbet sütunu hedefe geçti", (await columnsIn(MERGE_TO)).length === 1 && (await columnsIn(MERGE_FROM)).length === 0);
  check("Kaynak grup listeden silindi", !(await savedGroups()).includes(MERGE_FROM) && (await savedGroups()).includes(MERGE_TO));
  const schedule = (await db.query(
    "SELECT column_key FROM shift_schedules WHERE personnel_id = $1",
    [mergePerson.data.personnel.id],
  )).rows[0];
  check("Çizelge kaydı sütun bağını korudu", schedule?.column_key === `${MERGE_FROM}¦08:00–16:00`, schedule?.column_key);
  check("Yerleşik grup birleştirilemez", (await groupAction({ action: "merge", from: "TEKNISYEN", to: MERGE_TO_LABEL })).status === 400);

  // ── 5) Personelli grup silinemez ──
  const refused = await groupAction({ action: "delete", from: RENAMED });
  check("Personelli grup silme 409", refused.status === 409);
  check("Red mesajı personel sayısını söylüyor", /2 personel/.test(refused.data?.error ?? ""), refused.data?.error);
  check("Reddedilen silme personeli korudu", (await peopleIn(RENAMED)).length === 2);
  check("Reddedilen silme sütunları korudu", (await columnsIn(RENAMED)).length === 2);
  check("Reddedilen silme grubu listede bıraktı", (await savedGroups()).includes(RENAMED));

  // ── 6) Personelsiz grup sütunlarıyla silinir, kısa süre "Geri al" ile döner ──
  const deleted = await groupAction({ action: "delete", from: SPARE });
  check("Personelsiz grup silme 200", deleted.status === 200, JSON.stringify(deleted.data));
  check("Grup listeden çıktı", !(await savedGroups()).includes(SPARE));
  check("Silinen grubun sütunları temizlendi", (await columnsIn(SPARE)).length === 0);
  check("Diğer grubun sütunları korundu", (await columnsIn(RENAMED)).length === 2);
  check("Silme yanıtı geri alma bilgisi verdi", deleted.data?.undo?.group === SPARE && deleted.data?.undo?.columns === 1, JSON.stringify(deleted.data?.undo));
  check("Geri alma süresi gelecekte", Date.parse(deleted.data?.undo?.expiresAt ?? "") > Date.now(), deleted.data?.undo?.expiresAt);
  check("Silinen grup geri alma kaydına girdi", (await savedDeleted()).some((row) => row.group === SPARE));
  // Sayfa yenilense de bildirim kaybolmasın diye liste GET yanıtında gelir.
  const listedDeleted = (await request("/api/custom-groups")).data?.deleted ?? [];
  const listedSpare = listedDeleted.find((row) => row.group === SPARE);
  check("GET silinen grubu geri yüklenebilir listeliyor", Boolean(listedSpare)
    && listedSpare.label === deleted.data?.undo?.label && listedSpare.columns === 1, JSON.stringify(listedDeleted));
  check("Liste kaydı kalan süreyi bildiriyor", listedSpare?.remainingMs > 0
    && Date.parse(listedSpare.expiresAt ?? "") > Date.now(), JSON.stringify(listedSpare));

  const undone = await groupAction({ action: "restore-deleted", from: SPARE });
  check("Geri alma 200 döndü", undone.status === 200, JSON.stringify(undone.data));
  check("Grup listeye döndü", (await savedGroups()).includes(SPARE));
  const restoredColumn = (await db.query(
    "SELECT service, shift_label, position FROM duty_columns WHERE staff_group = $1",
    [SPARE],
  )).rows[0];
  check("Nöbet sütunu aynı bilgilerle geri yüklendi", Boolean(restoredColumn)
    && restoredColumn.service === "Silinecek" && restoredColumn.shift_label === "08:00–16:00" && restoredColumn.position === 2,
    JSON.stringify(restoredColumn));
  check("Geri alma kaydı temizlendi", !(await savedDeleted()).some((row) => row.group === SPARE));
  check("Geri alınan grup liste kaldırıldı", !((await request("/api/custom-groups")).data?.deleted ?? [])
    .some((row) => row.group === SPARE));
  check("İkinci geri alma 404", (await groupAction({ action: "restore-deleted", from: SPARE })).status === 404);

  const deletedAgain = await groupAction({ action: "delete", from: SPARE });
  check("Grup yeniden silinebildi", deletedAgain.status === 200 && !(await savedGroups()).includes(SPARE));
  check("Yeniden silmede sütunlar temizlendi", (await columnsIn(SPARE)).length === 0);
  // Süresi dolmuş kayıt geri alınamaz: kaydın tarihini geçmişe çekip dener.
  await db.query("UPDATE app_settings SET data = jsonb_set(data, '{deletedCustomGroups,0,deletedAt}', '\"2000-01-01T00:00:00.000Z\"') WHERE id = 'global'");
  const expired = await groupAction({ action: "restore-deleted", from: SPARE });
  check("Süresi dolan geri alma 410 döndü", expired.status === 410, JSON.stringify(expired.data));
  check("Süresi dolan grup listede kalmadı", !(await savedGroups()).includes(SPARE));
  check("Süresi dolan kayıt geri yüklenebilir listede yok", !((await request("/api/custom-groups")).data?.deleted ?? [])
    .some((row) => row.group === SPARE));

  // ── 7) Ayarlarda olmayan (personelde/sütunda geçen) gruplar ──
  const orphanPerson = await request("/api/personnel", {
    method: "POST",
    body: JSON.stringify({ name: `TEST YETİM PERSONEL ${stamp}`, personnelType: "MEMUR", staffGroup: ORPHAN, departmentId }),
  });
  check("Personel, ayarlarda olmayan gruba atandı", Boolean(orphanPerson.data?.personnel?.id));
  createdPersonIds.push(orphanPerson.data.personnel.id);
  check("Yetim grup grup listesinde yok", !(await savedGroups()).includes(ORPHAN));
  check("Yetim grupta personel var", (await peopleIn(ORPHAN)).length === 1);

  const orphanRename = await groupAction({ action: "rename", from: ORPHAN, to: ORPHAN_RENAMED.slice("OZEL:".length) });
  check("Ayarlarda olmayan grup yeniden adlandırılabildi", orphanRename.status === 200, JSON.stringify(orphanRename.data));
  check("Yetim grubun personeli taşındı", (await peopleIn(ORPHAN_RENAMED)).length === 1 && (await peopleIn(ORPHAN)).length === 0);
  check("Yeniden adlandırılan yetim grup ayarlara eklendi", (await savedGroups()).includes(ORPHAN_RENAMED));

  await db.query(
    `INSERT INTO duty_columns (department_id, period_year, period_month, staff_group, key, service, shift_label, start_time, end_time, position)
     VALUES ($1, 2026, 12, $2, $3, 'Sütun', '08:00–16:00', '08:00', '16:00', 0)`,
    [departmentId, ORPHAN_COLUMN, `${ORPHAN_COLUMN}¦08:00–16:00`],
  );
  check("Yalnızca sütunda geçen grup listede değil", !(await savedGroups()).includes(ORPHAN_COLUMN) && (await columnsIn(ORPHAN_COLUMN)).length === 1);
  const orphanDelete = await groupAction({ action: "delete", from: ORPHAN_COLUMN });
  check("Yalnızca sütunda geçen grup silinerek temizlendi", orphanDelete.status === 200, JSON.stringify(orphanDelete.data));
  check("Yetim grubun sütunu silindi", (await columnsIn(ORPHAN_COLUMN)).length === 0);

  // ── 8) Günlük ve hatalı istekler ──
  const logs = (await db.query(
    "SELECT description FROM activity_logs WHERE action = 'STAFF_GROUP' AND description LIKE $1 ORDER BY id",
    [`%${stamp}%`],
  )).rows;
  check("İşlem günlüğüne dokuz kayıt yazıldı", logs.length === 9, logs.map((row) => row.description).join(" | "));
  check("Geri alma günlüğe yazıldı", logs.some((row) => row.description.includes("geri alındı")), logs.map((row) => row.description).join(" | "));
  check("Toplu taşıma günlüğe yazıldı", logs.some((row) => row.description.includes("toplu taşındı")), logs.map((row) => row.description).join(" | "));
  check("Birleştirme günlüğe yazıldı", logs.some((row) => row.description.includes("birleştirildi")), logs.map((row) => row.description).join(" | "));
  check("Olmayan grup 404", (await groupAction({ action: "delete", from: "OZEL:OLMAYAN" })).status === 404);
  check("Geçersiz işlem 400", (await groupAction({ action: "baska" })).status === 400);
} finally {
  // ── Temizlik: test verisi ve grup listesi eski hâline döner ──
  for (const id of createdPersonIds) {
    await request("/api/personnel", { method: "DELETE", body: JSON.stringify({ id, hard: true }) }).catch(() => {});
  }
  if (departmentId) {
    await request("/api/departments", { method: "DELETE", body: JSON.stringify({ id: departmentId }) }).catch(() => {});
  }
  await db
    .query("DELETE FROM duty_columns WHERE staff_group = ANY($1)", [[GROUP, RENAMED, SPARE, ORPHAN, ORPHAN_RENAMED, ORPHAN_COLUMN, TRANSFER, MERGE_TO, MERGE_FROM]])
    .catch(() => {});
  await request("/api/custom-groups", { method: "PUT", body: JSON.stringify({ groups: originalGroups }) }).catch(() => {});
  await db.end().catch(() => {});
}

console.log(`\n${passed} özel grup düzenleme/silme kontrolü geçti.`);
