#!/usr/bin/env node
/**
 * Yönetici giriş ekranının tarayıcı testi (Chrome gerekli — CI'da koşar).
 *
 * Ne doğrular?
 *  • Parola tanımlanınca panelin yerine giriş ekranının geldiği (veri sızmadığı),
 *  • hatalı parolada Türkçe uyarı, doğru parolada panelin açıldığı,
 *  • sayfa yenilendiğinde HttpOnly çerezin oturumu taşıdığı,
 *  • kenar çubuğundaki "Oturumu kapat" bağlantısının paneli tekrar kilitlediği,
 *  • Ayarlar → Güvenlik sekmesinin açıldığı.
 *
 * Süit, paylaşılan veritabanını KİLİTLİ bırakmamak için her yolda parolayı
 * kaldırır; yine de scripts/test-admin-auth.mjs en sonda artık kontrol yapar.
 */
import puppeteer from 'puppeteer';
import assert from 'node:assert/strict';

const base = process.env.TEST_BASE_URL ?? 'http://127.0.0.1:3000';
const PASSWORD = 'Arayuz-Testi-2026';
let passed = 0;

function check(name, condition) {
  assert.ok(condition, name);
  passed++;
  console.log('PASS', name);
}

async function api(pathName, init) {
  const response = await fetch(base + pathName, init);
  const data = await response.json().catch(() => ({}));
  return { response, data, status: response.status };
}
const json = (body) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

let browser = null;
let passwordSet = false;
let page = null;

/**
 * Hata durumunda tarayıcının kendi gözünden API durumunu yayınla.
 * Actions'ın ham günlüğü dışarıdan okunamadığı için bilgi `::error::`
 * satırı olarak anotasyona taşınır (bkz. scripts/ci-suite.sh).
 */
async function emitDiagnostics(reason) {
  if (!page) return;
  try {
    const probe = await page.evaluate(async () => {
      const out = { text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 220) };
      try {
        const session = await fetch('/api/admin/session', { cache: 'no-store' });
        out.session = { status: session.status, ...(await session.json()) };
      } catch (error) { out.session = String(error); }
      try {
        out.bootstrapStatus = (await fetch('/api/bootstrap', { cache: 'no-store' })).status;
      } catch (error) { out.bootstrapStatus = String(error); }
      try {
        out.cookie = document.cookie || '(boş ya da HttpOnly)';
        out.storedToken = (globalThis.localStorage?.getItem('p26:admin-token') ?? '(yok)').slice(0, 24);
      } catch (error) { out.storageNote = String(error); }
      return out;
    });
    console.log(`::error::admin-ui tanısı: ${JSON.stringify(probe).replace(/\n/g, '%0A')}`);
  } catch (error) {
    console.log(`::error::admin-ui tanısı alınamadı: ${String(error)}`);
  }
}
try {
  // Başlangıç: kilit kapalı olmalı (önceki bir koşu bıraktıysa kaldıramayız,
  // o yüzden önce mevcut parolayı silmeyi deniyoruz).
  let status = await api('/api/admin/session');
  if (status.data?.enabled) {
    console.log('UYARI: panelde parola tanımlı — arayüz testi kaldıramıyor, atlanıyor.');
    console.log('1 arayüz testi (bilerek) atlandı: ortamda artık parola var.');
    process.exit(0);
  }

  const created = await api('/api/admin/password', json({ next: PASSWORD }));
  passwordSet = created.status === 200;
  check('Parola API üzerinden belirlendi', passwordSet);

  browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] });
  page = await browser.newPage();
  page.setDefaultTimeout(25000);
  // Kenar çubuğu geniş ekran düzeninde görünüyor ("Oturumu kapat" orada).
  await page.setViewport({ width: 1440, height: 900 });
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));

  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#p26-admin-password', { timeout: 20000 });
  check('Kilitli panelde giriş ekranı açılıyor', Boolean(await page.$('#p26-admin-password')));
  // Giriş ekranı çizildikten sonra panelin belirmesi için kısa bir bekleme payı.
  await new Promise((resolve) => setTimeout(resolve, 500));
  check('Giriş ekranında panel içeriği yok', (await page.$('.screen-root')) === null);
  check('Giriş ekranı parola istediğini söylüyor', (await page.evaluate(() => document.body.innerText)).includes('yönetici parolası'));

  await page.type('#p26-admin-password', 'yanlis-parola');
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => document.body.innerText.includes('Parola hatalı.'), { timeout: 15000 });
  check('Hatalı parola Türkçe uyarı veriyor', (await page.evaluate(() => document.body.innerText)).includes('Parola hatalı.'));

  // React kontrollü girdide değeri doğrudan atamak durumu güncellemez:
  // native setter çağrılıp 'input' olayı yayınlanır (bilinen güvenli yöntem).
  await page.$eval('#p26-admin-password', (element) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(element, '');
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForFunction(() => document.querySelector('#p26-admin-password')?.value === '', { timeout: 5000 });
  await page.type('#p26-admin-password', PASSWORD);
  // Göndermeden önce alanın gerçekten beklenen parolayı taşıdığını doğrula:
  // önceki koşuda üçlü tıkla + Backspace temizlememişti ve yanlış parola gitti.
  await page.waitForFunction((expected) => document.querySelector('#p26-admin-password')?.value === expected, { timeout: 5000 }, PASSWORD);
  await page.click('button[type="submit"]');
  // PBKDF2 doğrulaması + panelin çizilmesi beklenir. Geniş bir eşik kullanıyoruz:
  // istek sürerken ekrandaki sabit metne bakarak erken hüküm vermek yanıltıcı
  // (ilk koşuda olan buydu — "Kontrol ediliyor…" hâlâ ekrandaydı).
  try {
    await page.waitForSelector('.screen-root', { timeout: 30000 });
  } catch {
    throw new Error(`Giriş sonrası panel açılmadı — ekranda yazan: ${await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 200))}`);
  }
  check('Doğru parola panele alıyor', Boolean(await page.$('.screen-root')));
  await new Promise((resolve) => setTimeout(resolve, 500));
  check('Girişten sonra parola alanı kayboluyor', (await page.$('#p26-admin-password')) === null);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.screen-root', { timeout: 20000 });
  check('Yenilemede çerez oturumu taşıyor', (await page.$('#p26-admin-password')) === null);

  // Ayarlar → Güvenlik sekmesi (panel varsayılan olarak Ayarlar ile açılır).
  const tabClicked = await page.evaluate(() => {
    const tab = [...document.querySelectorAll('button[role="tab"]')].find((el) => el.textContent.includes('Güvenlik'));
    if (!tab) return false;
    tab.click();
    return true;
  });
  check('Ayarlar’da Güvenlik sekmesi var', tabClicked);
  await page.waitForFunction(() => document.body.innerText.includes('Yönetici parolası'), { timeout: 15000 });
  check('Güvenlik sekmesi parola kartını gösteriyor', (await page.evaluate(() => document.body.innerText)).includes('PBKDF2'));
  check('Güvenlik sekmesi ETKİN durumunu gösteriyor', (await page.evaluate(() => document.body.innerText)).includes('ETKİN'));

  // Düğme kendi durum sorgusu (`/api/admin/session`) çözülünce çiziliyor:
  // tek atımlık page.$ yerine beklemek gerekir (CI'da yarış koşulu yaratıyordu).
  await page.waitForSelector('.sidebar-logout', { timeout: 15000 });
  check('Kenar çubuğunda oturumu kapat bağlantısı var', Boolean(await page.$('.sidebar-logout')));
  await page.click('.sidebar-logout');
  await page.waitForSelector('#p26-admin-password', { timeout: 20000 });
  check('Oturum kapanınca panel tekrar kilitleniyor', Boolean(await page.$('#p26-admin-password')));

  check('Tarayıcı çalışma hatası yok', pageErrors.length === 0, pageErrors.join(' | '));
  console.log(`\n${passed} yönetici arayüzü testi geçti.`);
} catch (error) {
  const reason = error instanceof Error ? error.message : String(error);
  console.log(`::error::test-admin-ui-browser.mjs düştü — ${reason.replace(/\n/g, '%0A').slice(0, 400)}`);
  await emitDiagnostics(reason);
  throw error;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (passwordSet) {
    const login = await api('/api/admin/session', json({ password: PASSWORD }));
    const token = login.data?.token;
    if (token) {
      await fetch(`${base}/api/admin/password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-p26-admin': token },
        body: JSON.stringify({ current: PASSWORD, next: null }),
      }).catch(() => {});
    }
  }
}
