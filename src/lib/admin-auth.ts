/**
 * Yönetici kilidi — parola doğrulama ve oturum imzası.
 *
 * Neden `node:crypto` değil de Web Crypto (`crypto.subtle`)? Panel üç yerde
 * çalışıyor ve üçünün de aynı kaynaktan beslenmesi gerekiyor:
 *   • Sunucu/Windows paketi — `.next/standalone` Node süreci (Node 24: global `crypto` var)
 *   • GitHub Pages — route'lar tarayıcıda koşuyor (`src/lib/browser-db/bridge.ts`),
 *     `node:` içe aktarımları orada stub'a düşer
 *   • Derleme/araç betikleri — Node 22
 * Bu yüzden PBKDF2 ve HMAC için `globalThis.crypto.subtle` kullanılıyor; `scrypt`
 * (yalnızca Node) bilinçli olarak tercih edilmedi.
 *
 * **Dürüst kapsam:** Bu kilit, panele erişimi *tek bir yönetici parolası* ile
 * sınırlandırır; çok kullanıcılı rol/yetki sistemi değildir. Varsayılan olarak
 kapalıdır (hiç parola tanımlı değilse panel bugünkü gibi açıktır) ve
 * Pages sürümünde veritabanı zaten kullanıcının kendi tarayıcısında durduğu için
 * kilit bir "ekran kilidi" düzeyindedir.
 */

/** Oturum çerezinin adı (HttpOnly olarak verilir). */
export const ADMIN_COOKIE = "p26_admin";
/** Tarayıcı içi köprüde çerez işlenemediği için kullanılan başlık. */
export const ADMIN_HEADER = "x-p26-admin";
/** Oturum değiştiğinde pencerede yayınlanan olay (giriş ekranını tazelemek için). */
export const ADMIN_TOKEN_EVENT = "p26-admin-auth";
/** `app_settings` tablosundaki kimlik satırı (ayar blob'undan ayrı durur). */
export const ADMIN_ROW_ID = "admin";
/** Oturum ömrü: 12 saat (masaüstü kullanımda bir iş günü). */
export const SESSION_MAX_AGE_SEC = 12 * 60 * 60;
/** Parola için alt sınır — kurum içi panellerde 6 karakter kabul edilebilir en az. */
export const MIN_PASSWORD_LENGTH = 6;

/** OWASP'ın PBKDF2-SHA256 için önerdiği alt sınır; masaüstünde ~150–300 ms. */
export const PBKDF2_ITERATIONS = 210_000;

export type StoredCredential = {
  version: 1;
  algo: "pbkdf2-sha256";
  iterations: number;
  /** base64 */
  salt: string;
  /** base64, 32 bayt */
  hash: string;
};

/** İptal edilmiş bir oturum etiketi: imza + kendiliğinden düşeceği saniye. */
export type RevokedSession = { signature: string; expiresAt: number };

export type AdminRecord = {
  credential: StoredCredential | null;
  /**
   * Oturum imza sırrı. Neden veritabanında: Next.js'te `proxy.ts` ile route
   * işleyicileri ayrı derleme birimlerinde koşabilir (Node sürümüne/izolator
   * kuruluma göre `globalThis` paylaşımı garanti değil) ve birden çok süreç
   * çalıştırılan sunucularda bellek hiç paylaşlmaz. Bellekte tutulan sır,
   * 8. turda CI'da (Node 24) doğrulanamayan oturumlar olarak görüldü.
   */
  secret?: string;
  /**
   * Çıkış yapılan oturumlar. Bellek içinde değil veritabanında tutulur,
   * çünkü Next.js'te `proxy.ts` ile route işleyicileri ayrı modül örneklerinde
   * koşar (bkz. src/lib/server/admin.ts).
   */
  revoked?: RevokedSession[];
};

/** Etiketimin imza bölümü (iptal listesinde anahtar). */
export function tokenSignature(token: string | null | undefined): string | null {
  if (!token) return null;
  const parts = token.split(".");
  return parts.length === 2 && parts[1] ? parts[1] : null;
}

/** Etiketimin bitiş saniyesi; çözülemezse 0 (liste dışı). */
export function tokenExpiresAt(token: string | null | undefined): number {
  if (!token) return 0;
  const value = Number(token.split(".")[0]);
  return Number.isFinite(value) ? value : 0;
}

function subtle(): SubtleCrypto {
  const webcrypto = (globalThis as { crypto?: Crypto }).crypto;
  if (!webcrypto?.subtle) {
    throw new Error("Bu ortamda Web Crypto (crypto.subtle) yok; panel Node 20+ veya modern bir tarayıcıda çalışmalıdır.");
  }
  return webcrypto.subtle;
}

function toBase64(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  (globalThis as { crypto: Crypto }).crypto.getRandomValues(bytes);
  return bytes;
}

/** Basit karakter çeşitliliği denetimi — kurumsal paneller için hafif bir kural. */
export function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Parola en az ${MIN_PASSWORD_LENGTH} karakter olmalıdır.`;
  }
  if (password.length > 200) return "Parola en fazla 200 karakter olabilir.";
  if (/^(.)\1+$/.test(password)) return "Parola aynı karakterin tekrarından oluşamaz.";
  if (/^(?:12345|1234|0000|qwer|abcd)/i.test(password)) return "Parola çok tahmin edilebilir, lütfen başka bir değer seçin.";
  return null;
}

export async function createCredential(password: string): Promise<StoredCredential> {
  const salt = randomBytes(16);
  const hash = await deriveBits(password, salt, PBKDF2_ITERATIONS);
  return { version: 1, algo: "pbkdf2-sha256", iterations: PBKDF2_ITERATIONS, salt: toBase64(salt), hash: toBase64(hash) };
}

async function deriveBits(password: string, salt: Uint8Array, iterations: number): Promise<ArrayBuffer> {
  const key = await subtle().importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return subtle().deriveBits({ name: "PBKDF2", salt: new Uint8Array(salt), iterations, hash: "SHA-256" }, key, 256);
}

/** Sabit zamanlı karşılaştırma: uzunluk + bayt farkı aynı anda toplanır. */
function safeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function verifyCredential(password: string, stored: StoredCredential | null): Promise<boolean> {
  if (!stored || typeof password !== "string" || !password) return false;
  if (stored.algo !== "pbkdf2-sha256" || !Number.isInteger(stored.iterations) || stored.iterations < 1_000) return false;
  let salt: Uint8Array, expected: Uint8Array;
  try {
    salt = fromBase64(stored.salt);
    expected = fromBase64(stored.hash);
  } catch {
    return false; // bozuk kayıt → doğrulama başarısız (kilit açılmaz)
  }
  const actual = new Uint8Array(await deriveBits(password, salt, stored.iterations));
  return safeEqual(actual, expected);
}

/**
 * Oturum imzası. Sır, ortam değişkeninden gelirse süreçler arasında paylaşılır
 * (birden çok Node süreci/önbellek katmanı); yoksa süreç başına rastgele üretilir
 * ve panel yeniden başladığında oturumlar düşer — masaüstü kullanım için istenen
 * davranıştır. `globalThis` üzerinde tutulur ki geliştirme modunda modül yeniden
 * yüklendiğinde oturumlar hemen kaybolmasın (bkz. src/db/index.ts kalıbı).
 */
export function sessionSecret(): string {
  const fromEnv = (globalThis.process?.env?.P26_SESSION_SECRET ?? "").trim();
  if (fromEnv.length >= 16) return fromEnv;
  const store = globalThis as unknown as { __p26SessionSecret?: string };
  if (!store.__p26SessionSecret) store.__p26SessionSecret = toBase64(randomBytes(32));
  return store.__p26SessionSecret;
}

async function hmac(secret: string, value: string): Promise<string> {
  const key = await subtle().importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toBase64(await subtle().sign("HMAC", key, new TextEncoder().encode(value)));
}

/** `sonKullanımImsali.imza` biçiminde, süresi dolabilen bir etiket üretir. */
export async function createSessionToken(maxAgeSec = SESSION_MAX_AGE_SEC): Promise<{ token: string; expiresAt: number }> {
  const expiresAt = Math.floor(Date.now() / 1000) + Math.max(60, Math.min(maxAgeSec, 30 * 24 * 3600));
  const signature = await hmac(sessionSecret(), String(expiresAt));
  return { token: `${expiresAt}.${signature}`, expiresAt };
}

/**
 * Gelen etiketi doğrular: imza (HMAC) ve süre. Zamanlı bir sahte etiket ile
 * gerçek etiket arasında süre farkı yaratmamak için önce imza doğrulanır.
 */
export async function verifySessionToken(token: string | null | undefined): Promise<boolean> {
  if (!token || !token.includes(".")) return false;
  const [expText, signature, ...rest] = token.split(".");
  if (rest.length || !expText || !signature) return false;
  const expiresAt = Number(expText);
  if (!Number.isInteger(expiresAt)) return false;
  const expected = await hmac(sessionSecret(), expText);
  if (!safeEqual(fromBase64(signature), fromBase64(expected))) return false;
  return expiresAt * 1000 > Date.now();
}

/** Sunucu kurulumlarında HttpOnly çerez; Pages köprüsünde başlık kullanılır. */
export function sessionCookieHeader(token: string, maxAgeSec = SESSION_MAX_AGE_SEC): string {
  return `${ADMIN_COOKIE}=${token}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Lax`;
}

export function clearSessionCookieHeader(): string {
  return `${ADMIN_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`;
}

/** İstekten oturum etiketini okur (çerez önce, sonra köprü başlığı). */
export function readSessionToken(request: Request): string | null {
  const header = request.headers.get(ADMIN_HEADER);
  if (header) return header.trim();
  const cookie = request.headers.get("cookie");
  if (!cookie) return null;
  for (const part of cookie.split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === ADMIN_COOKIE) return value.join("=");
  }
  return null;
}
