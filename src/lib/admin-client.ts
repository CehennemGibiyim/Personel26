/**
 * İstemci tarafı yönetici oturumu durumu (panel arayüzü + Pages köprüsü).
 *
 * Sunuculu modda oturum HttpOnly çerezdedir; tarayıcı bunu `/api/*` isteklerine
 * otomatik ekler ve istemci parolayı hiç görmez. GitHub Pages (köprü) modunda
 * çerez işlenmediği için etiket `localStorage`'da tutulur ve köprü her isteğe
 * `x-p26-admin` başlığını ekler (bkz. src/lib/browser-db/bridge.ts).
 *
 * Bu modül yalnızca tarayıcıda kullanılır: sunucu kodu çağırmaz.
 */
import { ADMIN_HEADER, ADMIN_TOKEN_EVENT, SESSION_MAX_AGE_SEC } from "./admin-auth";

const TOKEN_KEY = "p26:admin-token";
const SECRET_KEY = "p26:admin-secret";

type StoredToken = { token: string; expiresAt: number };

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // gizli sekme / bozuk depolama
  }
}

function readStoredToken(): StoredToken | null {
  const raw = storage()?.getItem(TOKEN_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredToken;
    if (typeof parsed?.token !== "string" || typeof parsed?.expiresAt !== "number") return null;
    if (parsed.expiresAt * 1000 <= Date.now()) {
      storage()?.removeItem(TOKEN_KEY);
      return null;
    }
    return parsed;
  } catch {
    storage()?.removeItem(TOKEN_KEY);
    return null;
  }
}

/** Köprünün her isteğe ekleyeceği etiket (yoksa null). */
export function getStoredAdminToken(): string | null {
  return readStoredToken()?.token ?? null;
}

export function storeAdminToken(token: string, expiresAt: number) {
  storage()?.setItem(TOKEN_KEY, JSON.stringify({ token, expiresAt } satisfies StoredToken));
}

export function clearStoredAdminToken() {
  storage()?.removeItem(TOKEN_KEY);
}

/**
 * Pages modunda oturum etiketi tarayıcıda imzalanıp doğrulanıyor; sır
 * `localStorage`'da durur ki sayfa yenilendiğinde oturum düşmesin. Bu bir
 * güvenlik sınırı değil (veritabanı zaten bu tarayıcıda), bir ekran kilidi
 * düzeyidir — bkz. src/lib/admin-auth.ts başındaki "Dürüst kapsam" notu.
 */
export function ensureBrowserSessionSecret(): string {
  const store = globalThis as unknown as { __p26SessionSecret?: string };
  if (store.__p26SessionSecret) return store.__p26SessionSecret;
  const existing = storage()?.getItem(SECRET_KEY);
  if (existing && existing.length >= 32) {
    store.__p26SessionSecret = existing;
    return existing;
  }
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const fresh = btoa(binary);
  store.__p26SessionSecret = fresh;
  storage()?.setItem(SECRET_KEY, fresh);
  return fresh;
}

export type AuthStatus = { enabled: boolean; authenticated: boolean };

export async function fetchAuthStatus(): Promise<AuthStatus> {
  try {
    const res = await fetch("/api/admin/session", {
      cache: "no-store",
      headers: getStoredAdminToken() ? { [ADMIN_HEADER]: getStoredAdminToken() as string } : undefined,
    });
    const data = (await res.json()) as Partial<AuthStatus>;
    return { enabled: Boolean(data?.enabled), authenticated: Boolean(data?.authenticated) };
  } catch {
    // Uç noktaya ulaşılamazsa paneli kilitlemek yerine mevcut davranışı sürdür.
    return { enabled: false, authenticated: true };
  }
}

export async function loginAdmin(password: string): Promise<{ ok: boolean; error?: string }> {
  let res: Response;
  try {
    res = await fetch("/api/admin/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
  } catch {
    return { ok: false, error: "Sunucuya ulaşılamadı." };
  }
  const data = (await res.json().catch(() => ({}))) as { token?: string; expiresAt?: number; error?: string };
  if (!res.ok) return { ok: false, error: data?.error ?? "Giriş başarısız." };
  // Köprü modunda çerez yok: etiketi sakla ve sonraki isteklere başlık olarak ekle.
  if (data.token) storeAdminToken(data.token, data.expiresAt ?? Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SEC);
  dispatchAuthChange();
  return { ok: true };
}

export async function logoutAdmin(): Promise<void> {
  await fetch("/api/admin/session", {
    method: "DELETE",
    headers: getStoredAdminToken() ? { [ADMIN_HEADER]: getStoredAdminToken() as string } : undefined,
  }).catch(() => {});
  clearStoredAdminToken();
  dispatchAuthChange();
}

export async function setAdminPassword(
  current: string | null,
  next: string | null,
): Promise<{ ok: boolean; error?: string; message?: string }> {
  let res: Response;
  try {
    res = await fetch("/api/admin/password", {
      method: "POST",
      headers: getStoredAdminToken()
        ? { "Content-Type": "application/json", [ADMIN_HEADER]: getStoredAdminToken() as string }
        : { "Content-Type": "application/json" },
      body: JSON.stringify({ current: current ?? "", next }),
    });
  } catch {
    return { ok: false, error: "Sunucuya ulaşılamadı." };
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok) return { ok: false, error: data?.error ?? "İşlem başarısız." };
  dispatchAuthChange();
  return { ok: true, message: data?.message };
}

function dispatchAuthChange() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(ADMIN_TOKEN_EVENT));
}

/**
 * Oturum dolduğunda (12 saat) panelin kendini tekrar kilitlemesi için tüm
 * `/api/*` yanıtlarını izler; 401 gördüğünde `p26-auth` olayını yayınlar.
 * Tek satırlık sarma: mevcut `fetch` çağrılarını değiştirmeyi gerektirmez.
 *
 * DİKKAT: Pages köprüsü de `window.fetch`'i sarar; bu sarma ONDAN SONRA
 * kurulmalıdır ki köprünün eklediği başlık/yanıt korunur (AppShell'deki
 * çağrı sırası buna göre).
 */
export function watchUnauthorized(): void {
  if (typeof window === "undefined") return;
  const w = window as unknown as { __p26AuthWatched?: boolean; fetch: typeof window.fetch };
  if (w.__p26AuthWatched) return;
  w.__p26AuthWatched = true;
  const original = w.fetch.bind(window);
  w.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await original(input as RequestInfo, init);
    try {
      const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (response.status === 401 && new URL(href, window.location.href).pathname.includes("/api/")) {
        clearStoredAdminToken();
        dispatchAuthChange();
      }
    } catch {
      /* adres çözülemediyse sessiz geç */
    }
    return response;
  };
}
