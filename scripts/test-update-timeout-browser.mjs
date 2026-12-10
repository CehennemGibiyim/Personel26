import puppeteer from 'puppeteer';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

/**
 * Güncelleme "yeniden başlatılıyor" durumunda takılırsa panelin zaman aşımına
 * düşüp kurulum dosyası bağlantısını göstermesini doğrular.
 *
 * Güncelleme uçları tarayıcıda taklit edilir: durum her zaman "restarting"
 * döner, böylece gerçek bir Windows güncellemesi gerekmez. Süre
 * `?p26-restart-timeout=<saniye>` ile kısaltılır.
 */
const base = process.env.TEST_BASE_URL ?? 'http://127.0.0.1:3000';
const TIMEOUT_SECONDS = 4;
const INSTALLER_URL = 'https://github.com/CehennemGibiyim/Personel26/releases/latest/download/Personel26-Kurulum.exe';
const dir = path.resolve('.artifacts/browser');
await mkdir(dir, { recursive: true });

const version = '1.8.3';
const latest = '1.9.0';
const restarting = { state: 'restarting', message: 'Uygulama yeniden başlatılıyor…', updatedAt: new Date().toISOString(), from: version, to: latest };
// Test sürerken değişir: "done" olunca uyarı kalkmalı ve sayfa yenilenmeli.
let phase = 'restarting';
const currentStatus = () => phase === 'done'
  ? { state: 'done', message: 'Güncelleme tamamlandı.', from: version, to: latest, finishedAt: new Date().toISOString() }
  : restarting;

const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] });
const page = await browser.newPage();
const pageErrors = [];
let passed = 0;
function check(name, condition, detail) {
  assert.ok(condition, `${name}${detail ? ` — ${detail}` : ''}`);
  passed++;
  console.log('PASS', name);
}
const json = (request, body, status = 200) =>
  request.respond({ status, contentType: 'application/json', body: JSON.stringify(body) });

page.on('pageerror', error => pageErrors.push(error.message));
await page.setRequestInterception(true);
page.on('request', request => {
  const { pathname } = new URL(request.url());
  if (pathname === '/api/update') {
    return json(request, {
      currentVersion: version, platform: 'win32', feed: 'https://github.com/CehennemGibiyim/Personel26/releases/latest/download/update.json',
      autoUpdate: { supported: true, reason: null }, lastCheck: null, status: currentStatus(), statusStale: false,
    });
  }
  if (pathname === '/api/update/status') {
    return json(request, { currentVersion: version, status: currentStatus(), statusStale: false, logTail: null });
  }
  if (pathname === '/api/update/check') {
    return json(request, {
      checkedAt: new Date().toISOString(), currentVersion: version, latestVersion: latest, updateAvailable: true,
      releases: [{ version: latest, kind: 'fix', title: 'Test sürümü', notes: ['Test notu'] }],
      latestKind: 'fix', skippedVersions: [], minSupportedVersion: null, blocked: null,
      package: { url: 'https://github.com/CehennemGibiyim/Personel26/releases/latest/download/Personel26-Portable.zip', size: 1024, fileName: 'Personel26-Portable.zip', sha256: 'a'.repeat(64) },
      feed: 'https://github.com/CehennemGibiyim/Personel26/releases/latest/download/update.json',
    });
  }
  if (pathname === '/api/update/apply') {
    return json(request, { ok: true, version: latest, message: `${latest} sürümü indiriliyor. Uygulama kısa süreliğine kapanıp yeniden açılacak.`, statusUrl: '/api/update/status' }, 202);
  }
  request.continue();
});

try {
  await page.setViewport({ width: 1440, height: 1000 });
  await page.goto(`${base}/?p26-restart-timeout=${TIMEOUT_SECONDS}`, { waitUntil: 'networkidle2' });
  await page.waitForSelector('.settings-root');
  // Sekme düğmesi hidrasyondan hemen sonra tıklamayı yutabilir: kart açılana kadar dene.
  for (let i = 0; i < 8 && !(await page.$('.update-card')); i++) {
    await page.click('#tab-about').catch(() => {});
    await new Promise(resolve => setTimeout(resolve, 700));
  }
  await page.waitForSelector('.update-progress', { timeout: 15000 });
  check('Ayar kartı yeniden başlatma durumunu gösteriyor', await page.$eval('.update-progress', el => el.textContent.includes('Yeniden başlatılıyor') || el.textContent.includes('yeniden başlatılıyor')));
  check('Zaman aşımı dolmadan kurulum bağlantısı yok', await page.$('.update-card a[href$="Personel26-Kurulum.exe"]') === null);

  await page.waitForSelector('.update-card .update-timeout', { timeout: 30000 });
  const card = await page.$eval('.update-card .update-timeout', el => ({
    title: el.querySelector('b')?.textContent ?? '',
    text: el.textContent ?? '',
    links: [...el.querySelectorAll('a')].map(a => a.getAttribute('href')),
  }));
  check('Zaman aşımı başlığı gösteriliyor', card.title.includes('zaman aşımına uğradı'), card.title);
  check('Zaman aşımı mesajı gösteriliyor', card.text.includes('yeniden açılmadı'), card.text);
  check('Kurulum dosyası bağlantısı gösteriliyor', card.links.includes(INSTALLER_URL), JSON.stringify(card.links));
  check('Zaman aşımından sonra ilerleme çubuğu kalkıyor', await page.$('.update-card .update-progress') === null);

  // Alttaki güncelleme şeridi: otomatik güncelleme başlar (6 sn), durum hep
  // "restarting" döner ve şerit de zaman aşımına düşer.
  await page.waitForSelector('.auto-update-bar.auto-update-manual', { timeout: 40000 });
  const bar = await page.$eval('.auto-update-bar.auto-update-manual', el => ({
    tag: el.getAttribute('role'),
    text: el.textContent ?? '',
    href: el.querySelector('a')?.getAttribute('href') ?? '',
  }));
  check('Şerit zaman aşımını duyuruyor', bar.tag === 'alert' && bar.text.includes('zaman aşımına uğradı'), JSON.stringify(bar));
  check('Şeritte kurulum dosyası bağlantısı var', bar.href === INSTALLER_URL, bar.href);

  await page.screenshot({ path: path.join(dir, 'update-restart-timeout.png'), fullPage: false });

  // Gecikmeli tamamlanma: uyarı kalkmalı ve sayfa kendini yenilemeli.
  await page.evaluate(() => { window.__p26TimeoutMarker = true; });
  const reload = page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 60000 });
  phase = 'done';
  await reload;
  await page.waitForSelector('.settings-root');
  check('Güncelleme gecikmeli bitince sayfa yenilendi', await page.evaluate(() => window.__p26TimeoutMarker === undefined));
  check('Yenilemeden sonra zaman aşımı uyarısı yok', await page.$('.update-timeout') === null && await page.$('.auto-update-bar.auto-update-manual') === null);

  if (pageErrors.length) console.log('Tarayıcı sayfa hataları:\n - ' + pageErrors.join('\n - '));
  check('Tarayıcı çalışma hatası yok', pageErrors.length === 0);
} finally {
  await browser.close();
}
console.log(`\n${passed} güncelleme zaman aşımı testi geçti.`);
