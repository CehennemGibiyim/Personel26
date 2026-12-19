#!/usr/bin/env node
/**
 * Yönetici parolası + oturum süiti (src/proxy.ts, src/lib/admin-auth.ts,
 * src/app/api/admin/**). Süit, paylaşılan test veritabanını KİLİTLİ bırakmamak
 * zorundadır: en sonda koşar ve parolayı her yolda temizler.
 *
 * Çalıştırma: bash scripts/run-with-server.sh node scripts/test-admin-auth.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const base = process.env.TEST_BASE_URL ?? 'http://127.0.0.1:3000';
let passed = 0;
const PASSWORD = 'Test-Panel-2026';
const PASSWORD2 = 'Test-Panel-2026-B';
/** Hız sınırı anahtarı sahte bir IP ile ayrıştırılıyor: önceki denemeler sayılmaz. */
const FLOOD_IP = '203.0.113.9';

async function call(path, { method = 'GET', body, token, cookie, origin, ip } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers['x-p26-admin'] = token;
  if (cookie) headers.Cookie = cookie;
  if (origin) headers.Origin = origin;
  if (ip) headers['X-Forwarded-For'] = ip;
  const response = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { response, data, status: response.status };
}

function check(name, condition) {
  assert.ok(condition, name);
  passed++;
  console.log('PASS', name);
}

/**
 * Kiliti veritabanı üzerinden kaldırma (test altyapısı).
 *
 * Süit kilitli bir veritabanıyla karşılaşırsa kendi kendini kilitlemiş olur —
 * HTTP üzerinden açmak parolanın bilinmesine bağlı. Bu yüzden doğrudan
 * `app_settings` satırı siliniyor; süitin sonunda da aynı yol garanti olarak
 * kullanılıyor (diğer süitler şifresiz çalışmak zorunda).
 */
async function sqlUnlock() {
  const url = process.env.DATABASE_URL;
  if (!url) return false;
  const { Client } = require('pg');
  const client = new Client({ connectionString: url });
  try {
    await client.connect();
    await client.query("delete from app_settings where id = 'admin'");
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => {});
  }
}

let cleaned = false;
async function forceCleanup() {
  if (cleaned) return;
  cleaned = true;
  // Panelden bağımsız temizlik: kilit hâlâ duruyorsa uç noktadan kaldırmayı dene.
  try {
    const status = await call('/api/admin/session');
    if (status.data?.enabled) {
      for (const candidate of [PASSWORD, PASSWORD2]) {
        const login = await call('/api/admin/session', { method: 'POST', body: { password: candidate } });
        const token = login.data?.token;
        if (!token) continue;
        await call('/api/admin/password', { method: 'POST', body: { current: candidate, next: null }, token });
        break;
      }
    }
  } catch {
    /* sunucu kapanmış olabilir */
  }
}

try {
  // ── 0) Temiz başlangıç ───────────────────────────────────────────────
  let initial = await call('/api/admin/session');
  if (initial.data?.enabled !== false) {
    // Önceki bir koşu kilitli bıraktıysa veritabanından temizleyip devam et.
    console.log('UYARI: veritabanında yönetici parolası bulundu — test altyapısı kaldırıyor.');
    await sqlUnlock();
    initial = await call('/api/admin/session');
  }
  check('Kilit kapalı durumdan başlanıyor', initial.status === 200 && initial.data?.enabled === false);

  // ── 1) Kilit kapalıyken bugünkü davranış sürüyor ─────────────────────
  check('Kilit kapalıyken panel verisi açık', (await call('/api/bootstrap')).status === 200);
  check('Kilit kapalıyken sağlık ucu açık', (await call('/api/health')).status === 200);
  check('Kilit kapalıyken oturum istenmiyor', (await call('/api/settings')).status === 200);

  // ── 2) Parola kuralları ──────────────────────────────────────────────
  const tooShort = await call('/api/admin/password', { method: 'POST', body: { next: '1234' } });
  check('Kısa parola reddedildi', tooShort.status === 400 && tooShort.data?.error?.includes('en az 6'));
  const repeated = await call('/api/admin/password', { method: 'POST', body: { next: 'aaaaaa' } });
  check('Tekrar eden karakter reddedildi', repeated.status === 400 && repeated.data?.error?.includes('tekrar'));
  const guessable = await call('/api/admin/password', { method: 'POST', body: { next: '123456abc' } });
  check('Tahmin edilebilir parola reddedildi', guessable.status === 400 && guessable.data?.error?.includes('tahmin'));
  const nonsense = await call('/api/admin/password', { method: 'POST', body: {} });
  check('Parola alanı olmayan istek reddedildi', nonsense.status === 400);

  const setOk = await call('/api/admin/password', { method: 'POST', body: { next: PASSWORD } });
  check('Parola belirlendi', setOk.status === 200 && setOk.data?.ok && setOk.data?.enabled === true);

  // ── 3) Kilit devrede: proxy koruması ─────────────────────────────────
  const lockedStatus = await call('/api/admin/session');
  check('Kilit açık, oturum yok', lockedStatus.data?.enabled === true && lockedStatus.data?.authenticated === false);
  const blocked = await call('/api/bootstrap');
  check('Panel verisi oturumsuz 401', blocked.status === 401);
  check('401 Türkçe ve kodlu', blocked.data?.code === 'UNAUTHORIZED' && typeof blocked.data?.error === 'string');
  check('Oturumsuz ayar okuma da engelli', (await call('/api/settings')).status === 401);
  check('Oturumsuz yazma da engelli', (await call('/api/settings', { method: 'PUT', body: {} })).status === 401);
  check('Sağlık ucu herkese açık kaldı', (await call('/api/health')).status === 200);
  const lookup = await call('/api/personel-lookup', { method: 'POST', body: { tcNo: '11111111110', surname: 'Yılmaz' } });
  check('Personel sorgu ekranı kilit kapsamı dışında', lookup.status !== 401);

  // ── 4) Giriş ─────────────────────────────────────────────────────────
  const wrong = await call('/api/admin/session', { method: 'POST', body: { password: 'yanlis-parola' } });
  check('Hatalı parola 401', wrong.status === 401 && wrong.data?.error === 'Parola hatalı.');
  const login = await call('/api/admin/session', { method: 'POST', body: { password: PASSWORD } });
  check('Doğru parola giriş verdi', login.status === 200 && typeof login.data?.token === 'string');
  const setCookie = login.response.headers.getSetCookie?.()[0] ?? '';
  check('Oturum çerezi HttpOnly + SameSite=Lax', setCookie.includes('p26_admin=') && setCookie.includes('HttpOnly') && setCookie.includes('SameSite=Lax'));
  const cookieValue = setCookie.split(';')[0];
  const token = login.data.token;

  check('Çerezle panel verisi gelir', (await call('/api/bootstrap', { cookie: cookieValue })).status === 200);
  const viaHeader = await call('/api/bootstrap', { token });
  check('Başlıkla panel verisi gelir', viaHeader.status === 200 && Array.isArray(viaHeader.data?.departments));
  const authed = await call('/api/admin/session', { token });
  check('Oturumla durum doğrulanıyor', authed.data?.enabled === true && authed.data?.authenticated === true);
  // Hız sınırı yalnızca hatalı denemeleri saymalı: meşru yönetici kilitlenmemeli.
  let successStreak = 0;
  for (let i = 0; i < 4; i++) {
    const again = await call('/api/admin/session', { method: 'POST', body: { password: PASSWORD }, ip: '203.0.113.5' });
    if (again.status === 200) successStreak++;
  }
  check('Başarılı girişler hız sınırını tüketmiyor', successStreak === 4);

  // ── 5) Etiket sahteciliği ────────────────────────────────────────────
  const [exp] = token.split('.');
  const tampered = `${exp}.${'A'.repeat(40)}`;
  check('Bozuk imza reddedildi', (await call('/api/bootstrap', { token: tampered })).status === 401);
  check('Uydurma etiket reddedildi', (await call('/api/bootstrap', { token: '123.uydurma' })).status === 401);
  check('Geçmiş tarihli etiket reddedildi', (await call('/api/bootstrap', { token: `${Math.floor(Date.now() / 1000) - 3600}.${token.split('.')[1]}` })).status === 401);
  check('Boş etiket reddedildi', (await call('/api/bootstrap', { headers: {}, token: '' })).status === 401);

  // ── 6) Parola değiştirme kuralları ───────────────────────────────────
  const noCurrent = await call('/api/admin/password', { method: 'POST', body: { next: PASSWORD2 }, token });
  check('Mevcut parola soruluyor', noCurrent.status === 401 && noCurrent.data?.error === 'Mevcut parola hatalı.');
  const badCurrent = await call('/api/admin/password', { method: 'POST', body: { current: 'yanlis', next: PASSWORD2 }, token });
  check('Yanlış mevcut parola reddedildi', badCurrent.status === 401);
  const changed = await call('/api/admin/password', { method: 'POST', body: { current: PASSWORD, next: PASSWORD2 }, token });
  check('Parola güncellendi', changed.status === 200 && changed.data?.message?.includes('güncellendi'));
  // Belgelediğimiz semantik: parola değişimi imza sırrını döndürür, yani
  // önceki oturumlar (çerez dahil) düşer. Bu aynı zamanda 8. turda CI'da
  // görülen "iki birimin farklı sır kullanması" hatasını da kalıcı yakalar.
  check('Parola değişimi önceki oturumu düşürür', (await call('/api/bootstrap', { token })).status === 401);
  check('Eski parola artık giriş vermiyor', (await call('/api/admin/session', { method: 'POST', body: { password: PASSWORD } })).status === 401);
  const login2 = await call('/api/admin/session', { method: 'POST', body: { password: PASSWORD2 } });
  check('Yeni parola ile giriş', login2.status === 200 && typeof login2.data?.token === 'string');
  const token2 = login2.data.token;

  // ── 7) Yedek: parola düz metin taşınmaz ──────────────────────────────
  const created = await call('/api/backup', { method: 'POST', token: token2 });
  const backupId = created.data?.id;
  check('Yedek alındı (oturumla)', created.status === 200 && typeof backupId === 'string');
  const snapshot = await call(`/api/backup/${backupId}`, { token: token2 });
  const snapshotText = JSON.stringify(snapshot.data);
  const adminRows = (snapshot.data?.app_settings ?? []).filter((row) => row?.id === 'admin');
  check('Yedekte yönetici satırı var', adminRows.length === 1);
  check('Yedekte düz metin parola yok', !snapshotText.includes(PASSWORD2) && !snapshotText.includes(PASSWORD));
  check('Yedek PBKDF2 özeti taşıyor', adminRows[0]?.data?.credential?.algo === 'pbkdf2-sha256' && adminRows[0]?.data?.credential?.iterations >= 100000);

  // Eski yedek (yönetici satırı olmayan) geri yüklendiğinde kilit düşmemeli.
  const legacy = { ...snapshot.data, app_settings: (snapshot.data.app_settings ?? []).filter((row) => row?.id !== 'admin') };
  const restored = await call('/api/database', { method: 'POST', body: { action: 'restore', confirm: 'GERİ YÜKLE', data: legacy }, token: token2 });
  check('Yöneticisiz yedek geri yüklendi', restored.status === 200);
  check('Geri yükleme kilidi düşürmedi', (await call('/api/admin/session')).data?.enabled === true);
  check('Geri yüklemeden sonra oturumsuz erişim yok', (await call('/api/bootstrap')).status === 401);
  check('Geri yüklemeden sonra oturum çalışıyor', (await call('/api/bootstrap', { token: token2 })).status === 200);

  // ── 8) Çıkış ─────────────────────────────────────────────────────────
  const loggedOut = await call('/api/admin/session', { method: 'DELETE', token });
  check('Oturum kapatıldı', loggedOut.status === 200);
  check('Kapatılan etiket yeniden kullanılamaz', (await call('/api/bootstrap', { token })).status === 401);
  check('Diğer oturum etkilenmedi', (await call('/api/bootstrap', { token: token2 })).status === 200);

  // ── 9) CSRF sırası + hız sınırı ──────────────────────────────────────
  const crossOrigin = await call('/api/admin/password', { method: 'POST', body: { current: PASSWORD2, next: null }, token: token2, origin: 'https://baska-site.example' });
  check('Yabancı kaynaktan parola işlemi 403', crossOrigin.status === 403);

  let blockedAt = 0;
  let retryAfter = null;
  for (let attempt = 1; attempt <= 12; attempt++) {
    const attemptResponse = await call('/api/admin/session', { method: 'POST', body: { password: 'kaba-kuvvet' }, ip: FLOOD_IP });
    if (attemptResponse.status === 429) { blockedAt = attempt; retryAfter = attemptResponse.response.headers.get('Retry-After'); break; }
  }
  check('Kaba kuvvet 10 denemede durduruldu', blockedAt === 11);
  check('429 Retry-After taşıyor', Number(retryAfter) > 0);
  check('Hız sınırı IP anahtarına göre işliyor', (await call('/api/admin/session', { method: 'POST', body: { password: 'kaba-kuvvet' }, ip: '203.0.113.77' })).status === 401);

  // ── 10) Kilit kaldırılınca panel yine açık ───────────────────────────
  const removed = await call('/api/admin/password', { method: 'POST', body: { current: PASSWORD2, next: null }, token: token2 });
  check('Kilit kaldırıldı', removed.status === 200 && removed.data?.enabled === false);
  check('Kilit kalkınca panel verisi açık', (await call('/api/bootstrap')).status === 200);
  check('Kalktıktan sonra durum kapalı', (await call('/api/admin/session')).data?.enabled === false);
  const afterRemove = await call('/api/backup', { method: 'POST' });
  const afterText = JSON.stringify(await call(`/api/backup/${afterRemove.data.id}`));
  check('Kilit kalkınca yedekte parola özeti kalmıyor', !afterText.includes('pbkdf2-sha256'));

  console.log(`\n✅ yönetici parolası süiti: ${passed} kontrol, 0 başarısız`);
} catch (error) {
  console.error(`\n❌ yönetici parolası süiti: ${error.message}`);
  await forceCleanup();
  await sqlUnlock();
  process.exitCode = 1;
} finally {
  await forceCleanup();
  // Kilitli veritabanı bıraktıysak diğer süitler çalışamaz: son söz SQL.
  const leftover = await call('/api/admin/session');
  if (leftover.data?.enabled) await sqlUnlock();
}
