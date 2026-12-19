/**
 * Sunucu/bridge tarafı yönetici kilidi yardımcıları.
 *
 * Kimlik bilgisi `app_settings` tablosunda `id = "admin"` satırında durur —
 * kurum ayarlarının (`id = "global"`) jsonb blob'undan **ayrı**. Neden ayrı?
 *  • `src/app/api/settings/route.ts` PUT uç noktası blob'u tamamen değiştirir;
 *    aynı blob'da tutulsaydı bir ayar kaydı parolayı silebilirdi.
 *  • `src/app/api/custom-groups/route.ts` de aynı blob'a yazıyor (bkz. oradaki
 *    "ayar blob'u tek alan olduğu için…" yorumu) — parolayı oradan geçirmek
 *    gereksiz risk.
 *  • Yedek alma/geri yükleme ve `validateSettings` akışları `global` satırını
 *    hedefler; ayrı satır sayesinde parola o yollara hiç karışmaz.
 */
import { db } from "@/db";
import { appSettings } from "@/db/schema";
import { eq } from "drizzle-orm";
import {
  ADMIN_ROW_ID,
  SESSION_MAX_AGE_SEC,
  type StoredCredential,
  createSessionToken,
  readSessionToken,
  sessionCookieHeader,
  tokenExpiresAt,
  tokenSignature,
  verifyCredential,
  verifySessionToken,
  type AdminRecord,
} from "@/lib/admin-auth";

/** Kimlik kaydı hiç yoksa (ilk kurulum) panel şifresiz çalışmaya devam eder. */
export async function getAdminRecord(): Promise<AdminRecord> {
  try {
    const row = (await db.select().from(appSettings).where(eq(appSettings.id, ADMIN_ROW_ID)))[0];
    const data = row?.data as Partial<AdminRecord> | undefined;
    return {
      credential: data?.credential ?? null,
      revoked: Array.isArray(data?.revoked) ? data.revoked : [],
      secret: typeof data?.secret === "string" && data.secret.length >= 32 ? data.secret : undefined,
    };
  } catch {
    // Tablo henüz oluşmamış olabilir (ilk boot göçten önce): kilidi kapalı say.
    return { credential: null, revoked: [] };
  }
}

/**
 * Oturum imza sırrını bu süreç için hazır hâle getirir: ortam değişkeni varsa o,
 * yoksa veritabanındaki sır (yoksa üretilir ve saklanır). Böylece proxy ile
 * route işleyicileri — ve çok süreçli kurulumlarda ayrı Node süreçleri — aynı
 * sırrı kullanır; `globalThis` paylaşımına bel bağlamıyoruz.
 *
 * `P26_SESSION_SECRET` verildiğinde veritabanına dokunulmaz (sır sızdırmaz).
 */
export async function loadSessionSecret(): Promise<string> {
  return resolveSecret(await getAdminRecord());
}

/**
 * Kayıttaki sırrı bu sürecin belleğine uygular ve döner.
 *
 * Önemli: veritabanındaki değer **otoriterdir** — bellekteki eski değer onu
 * ezmez. Neden: Next.js'te `proxy.ts` ile route işleyicileri ayrı derleme
 * birimlerinde koşabilir; her biri kendi bellek kopyasını tutarsa birimlerin
 * imzaları ayrışır ve 8. turda CI'da (Node 24) ölçülen "Diğer oturum
 * etkilenmedi" hatası ortaya çıkar: bir birim yeni sırla imzalıyor, diğeri
 * eski sır reddediyordu.
 */
async function resolveSecret(record: AdminRecord): Promise<string> {
  const fromEnv = (globalThis.process?.env?.P26_SESSION_SECRET ?? "").trim();
  if (fromEnv.length >= 16) return fromEnv;
  const store = globalThis as unknown as { __p26SessionSecret?: string };
  if (record.secret) {
    store.__p26SessionSecret = record.secret;
    return record.secret;
  }
  // Henüz sır yok: üret, yaz ve yazan tarafın kazandığı değeri kullan.
  const fresh = randomSecret();
  await saveAdminRecord({ credential: record.credential, revoked: record.revoked ?? [], secret: fresh });
  const after = await getAdminRecord();
  const chosen = after.secret ?? fresh;
  store.__p26SessionSecret = chosen;
  return chosen;
}

function randomSecret(): string {
  const bytes = new Uint8Array(32);
  (globalThis as unknown as { crypto: Crypto }).crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export async function saveAdminRecord(record: AdminRecord): Promise<void> {
  await db
    .insert(appSettings)
    .values({ id: ADMIN_ROW_ID, data: record, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appSettings.id, set: { data: record, updatedAt: new Date() } });
}

/**
 * Oturumdan çıkıldığında etiketler `app_settings` içindeki yönetici satırının
 * `revoked` dizisine yazılır (süresi dolunca otomatik düşer).
 *
 * Neden bellek içi değil: Next.js'te `src/proxy.ts` ayrı bir derleme biriminde
 * koşar; route işleyicisi ile aynı modül örneğini paylaşmaz. Doğrulanan davranış
 * (19.12.2026): bellek içi liste proxy tarafından görülmüyor, çıkış yapılan
 * etiket panel verisini getirmeye devam ediyordu.
 *
 * Neden tablo değil: yeni şema göcü gerektirmez, yedek/geri yükleme akışına
 * zaten dahildir. Tek yönetici varsayımı için yeterlidir; eşzamanlı iki çıkış
 * yarışında bir kayıt yitirilebilir (kozmetik).
 */
const REVOKED_LIMIT = 50;

export async function revokeSession(request: Request): Promise<void> {
  const token = readSessionToken(request);
  const signature = tokenSignature(token);
  if (!signature) return;
  const nowSec = Math.floor(Date.now() / 1000);
  const record = await getAdminRecord();
  const revoked = [...(record.revoked ?? []), { signature, expiresAt: tokenExpiresAt(token) || nowSec + SESSION_MAX_AGE_SEC }]
    .filter((entry) => entry.expiresAt > nowSec)
    .slice(-REVOKED_LIMIT);
  // record.secret korunmalı: aksi halde çıkış yapan oturum diğer oturumların
  // imzasını da geçersiz kılardı (test: "Diğer oturum etkilenmedi").
  await saveAdminRecord({ credential: record.credential, revoked, secret: record.secret });
}

/** İmza + süre + "çıkış yapılmış olma" koşulları birlikte denetlenir. */
async function tokenAccepted(token: string | null | undefined, record?: AdminRecord): Promise<boolean> {
  if (!token) return false;
  const admin = record ?? (await getAdminRecord());
  await resolveSecret(admin);
  if (!await verifySessionToken(token)) return false;
  const signature = tokenSignature(token);
  if (!signature) return false;
  const revoked = admin.revoked ?? [];
  const nowSec = Math.floor(Date.now() / 1000);
  return !revoked.some((entry) => entry.signature === signature && entry.expiresAt > nowSec);
}

/**
 * Parolayı belirler/günceller/kaldırır.
 *
 * `rotateSecret: true` (varsayılan): parolayı değiştirmek **tüm oturumları
 * düşürür** — yeni sır üretilir, eski etiketlerin imzası geçersiz olur. Bu
 * bilinçli bir güvenlik tercihidir (çalınan bir çerezle parola değiştirilip
 * oturumun yaşatılamaması için). Kaldırma işleminde de sır silinir.
 */
export async function setCredential(credential: StoredCredential | null, options: { rotateSecret?: boolean } = {}): Promise<void> {
  const record = await getAdminRecord();
  const rotate = options.rotateSecret !== false;
  await saveAdminRecord({
    credential,
    revoked: [],
    secret: rotate ? undefined : record.secret,
  });
  if (rotate) {
    // Bu sürecin belleğindeki eski sır bir daha kullanılmamalı: resolveSecret
    // veritabanından yenisini yükleyecek.
    delete (globalThis as unknown as { __p26SessionSecret?: string }).__p26SessionSecret;
  }
}

/** Panele parola tanımlı mı? (istemci bu bilgiyle giriş ekranı gösterir) */
export async function isAuthEnabled(): Promise<boolean> {
  return (await getAdminRecord()).credential !== null;
}

/**
 * Etiket üzerinden oturum kontrolü — sunucu bileşenlerinin (`await cookies()`)
 * `Request` nesnesi olmadan aynı kuralı uygulaması için.
 */
export async function hasValidSessionFromToken(token: string | null): Promise<boolean> {
  const record = await getAdminRecord();
  if (!record.credential) return true;
  return tokenAccepted(token, record);
}

/** Etiket geçerliyse true; kilit kapalıysa da true (yetkisiz sayılmayız). */
export async function hasValidSession(request: Request): Promise<boolean> {
  const record = await getAdminRecord();
  if (!record.credential) return true;
  return tokenAccepted(readSessionToken(request), record);
}

/**
 * Korunan bir uç noktanın ilk satırında çağrılır.
 * Geçerli oturum varsa `null`, yoksa 401 yanıtı döner.
 */
export async function requireAdminSession(request: Request): Promise<Response | null> {
  const record = await getAdminRecord();
  if (!record.credential) return null; // kilit tanımlı değil → eskiye davranış
  const token = readSessionToken(request);
  if (await tokenAccepted(token, record)) return null;
  return Response.json(
    { error: token ? "Oturum süresi dolmuş. Yeniden giriş yapın." : "Bu işlem için yönetici oturumu gerekli.", code: "UNAUTHORIZED" },
    { status: 401, headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * Oturumu zorunlu OLMAYAN uç noktalar.
 *
 * Neden bu kadar az: panelde tek savunma noktası var (aşağıdaki `decideAccess`)
 * ve yeni bir uç nokta açıldığında **varsayılan olarak korumalı** kalması
 * isteniyor. Listede yalnızca personele açık / teknik olarak herkese açık
 * olması gerekenler var:
 *  • `/api/health`         — izleme ve `npm start` beklenti kontrolü
 *  • `/api/personel-lookup`— `/personel` personel sorgu ekranı (şifresiz kullanılıyor)
 *  • `/api/admin/session`  — girişin kendisi (hız sınırlı)
 *  • `/api/admin/password` — kendi içinde oturum/parola doğrulaması yapıyor
 */
export const PUBLIC_API_PATHS = [
  "/api/health",
  "/api/personel-lookup",
  "/api/admin/session",
  "/api/admin/password",
];

/**
 * Yol oturumu zorunlu kılar mı?
 *
 * GitHub Pages alt dizinde yayınlanabildiği için (`/Personel26/api/...`) yol
 * her zaman `/api/` ile başlamaz; kökteki `/api/` işaretinden sonrasını alıyoruz
 * (bkz. src/lib/browser-db/routes.ts → apiPathOf).
 */
export function isProtectedPath(pathname: string): boolean {
  const idx = pathname.lastIndexOf("/api/");
  const path = (idx >= 0 ? pathname.slice(idx) : pathname).replace(/\/+$/, "") || "/";
  if (!path.startsWith("/api/")) return false;
  return !PUBLIC_API_PATHS.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/**
 * Tek karar noktası: sunucu modunda `src/proxy.ts`, Pages modunda
 * `src/lib/browser-db/bridge.ts` bu fonksiyonu çağırır. Böylece iki çalışma
 * biçimi aynı kuralla, aynı hata mesajıyla davranır.
 *
 * Döner: `null` → devam et; `Response` → 401 (istemci giriş ekranı gösterir).
 */
export async function decideAccess(request: Request): Promise<Response | null> {
  let pathname = "/";
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    /* url tuhafsa korumalı say */
  }
  if (!isProtectedPath(pathname)) return null;
  return requireAdminSession(request);
}

/** İstemcinin giriş ekranı için gereken özet bilgi. */
export async function authStatus(request: Request) {
  const record = await getAdminRecord();
  const enabled = record.credential !== null;
  const authenticated = !enabled || (await tokenAccepted(readSessionToken(request), record));
  return { enabled, authenticated };
}

/** Parolayı doğrular ve başarılıysa yeni bir oturum etiketi üretir. */
export async function startSession(password: string): Promise<{ ok: boolean; token?: string; expiresAt?: number }> {
  const record = await getAdminRecord();
  if (!record.credential) return { ok: false };
  if (!(await verifyCredential(password, record.credential))) return { ok: false };
  await resolveSecret(record);
  const { token, expiresAt } = await createSessionToken();
  return { ok: true, token, expiresAt };
}

/** Giriş yanıtına eklenecek Set-Cookie başlığı (Sunucu/Windows modunda çerez yeterli). */
export function sessionCookieFor(token: string): Headers {
  const headers = new Headers();
  headers.append("Set-Cookie", sessionCookieHeader(token));
  headers.set("Cache-Control", "no-store");
  return headers;
}
