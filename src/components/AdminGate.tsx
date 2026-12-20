"use client";
/**
 * Yönetici giriş kapısı — panelin önüne konan tek parola ekranı.
 *
 * Neden `src/proxy.ts` yetmiyor?
 *  • GitHub Pages sürümü statik: orada sunucu katmanı hiç yok, karar
 *    `src/lib/browser-db/bridge.ts` içinde veriliyor. Arayüz tarafında giriş
 *    ekranı ise her iki modda da aynı olmak zorunda.
 *  • Sunucu modunda proxy 401 döner ama kullanıcıya "ne yapmalıyım"ı
 *    gösteremez; bu bileşen o boşluğu kapatır.
 *
 * Davranış: `/api/admin/session` yanıtına bakar.
 *  • `enabled: false` → kilit tanımlı değil, çocuk doğrudan render edilir
 *    (bugünkü davranış birebir korunur).
 *  • `enabled: true, authenticated: false` → parola sorulur.
 *  • Oturum dolduğunda (12 saat) herhangi bir `/api/*` çağrısı 401 dönerse
 *    `watchUnauthorized` olayı yakalar ve ekran tekrar kilitlenir.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { LockKeyhole, LogOut, ShieldCheck, Loader2 } from "lucide-react";
import { ADMIN_TOKEN_EVENT } from "@/lib/admin-auth";
import { fetchAuthStatus, loginAdmin, logoutAdmin, watchUnauthorized, type AuthStatus } from "@/lib/admin-client";

export default function AdminGate({
  children,
  initial,
}: {
  children: React.ReactNode;
  /**
   * Sunucu bileşeninin (`src/app/page.tsx`) zaten bildigi durum. Verilirse ilk
   * render beklemeden çocuk çizilir — aksi halde her açılışta "Panel yükleniyor"
   * ekranı görünür ve panelin sunucu tarafı çıktısı boşa gider.
   */
  initial?: AuthStatus;
}) {
  const [status, setStatus] = useState<AuthStatus | null>(initial ?? null);

  // Durum sunucudan alınıp Promise çözüldükten sonra uygulanıyor: efekt
  // gövdesinde eşzamanlı setState yok (react-hooks/set-state-in-effect).
  const refresh = useCallback(() => {
    void fetchAuthStatus().then(setStatus);
  }, []);

  useEffect(() => {
    watchUnauthorized();
    window.addEventListener(ADMIN_TOKEN_EVENT, refresh);
    // Sunucu durumu zaten biliyorsa (initial) ilk fetch gereksiz; yalnızca
    // Pages/köprü modunda ya da initial verilmediğinde sorgulanır.
    if (!initial) refresh();
    return () => window.removeEventListener(ADMIN_TOKEN_EVENT, refresh);
  }, [initial, refresh]);

  // Durum belli olmadan paneli göstermek, kilitli kurulumda kısa bir veri
  // sızıntısı/flash'ına yol açabilir; beklemek daha doğru.
  if (!status) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#070b14] text-white/60 text-xs gap-2">
        <Loader2 className="w-4 h-4 animate-spin" /> Panel yükleniyor…
      </div>
    );
  }
  if (!status.enabled || status.authenticated) return <>{children}</>;
  return <LoginForm onSuccess={refresh} />;
}

function LoginForm({ onSuccess }: { onSuccess: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const submit = useCallback(async () => {
    if (busy) return;
    if (!password.trim()) {
      setError("Parolayı girin.");
      return;
    }
    setBusy(true);
    setError(null);
    const result = await loginAdmin(password);
    setBusy(false);
    if (result.ok) {
      setPassword("");
      onSuccess();
      return;
    }
    setError(result.error ?? "Giriş başarısız.");
  }, [busy, password, onSuccess]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#070b14] px-4">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#0b1224]/80 p-6 shadow-2xl"
      >
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-400 text-white">
            <LockKeyhole className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-white text-sm font-bold">Personel26 — Yönetici girişi</h1>
            <p className="text-white/50 text-[11px]">Panele erişim için yönetici parolası gerekli.</p>
          </div>
        </div>

        <label className="mt-5 block text-[11px] font-medium text-white/60" htmlFor="p26-admin-password">
          Parola
        </label>
        <input
          id="p26-admin-password"
          ref={inputRef}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="mt-1 w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-cyan-400/60"
        />

        {error ? (
          <p role="alert" className="mt-2 text-[11px] text-rose-300">
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={busy}
          className="mt-4 w-full rounded-lg bg-gradient-to-r from-indigo-600 to-cyan-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
          /* beyaz metin için en dezavantajlı durak cyan-700 = 5,28:1;
             cyan-500 bırakılırsa 2,37:1 (WCAG 1.4.3 eşiği 4,5:1) */
        >
          {busy ? "Kontrol ediliyor…" : "Giriş yap"}
        </button>

        <p className="mt-4 flex items-start gap-1.5 text-[10px] leading-relaxed text-white/50">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Parola cihazda PBKDF2-SHA256 özeti olarak saklanır; düz metin tutulmaz. Oturum 12 saat
          geçerlidir. Parolanızı unuttuysanız veritabanı dosyanızı (Windows kurulumunda
          <code className="mx-1 text-white/50">personel26.db</code> / PostgreSQL yedeğinizi) koruyup
          paneli sıfırdan kurmanız gerekir.
        </p>
      </form>
    </div>
  );
}

/** Kenar çubuğu/ayarlar için "oturumu kapat" düğmesi. */
export function AdminLogoutButton({ className = "" }: { className?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await logoutAdmin();
        setBusy(false);
      }}
      className={className}
    >
      <LogOut className="h-3.5 w-3.5" />
      {busy ? "Kapatılıyor…" : "Oturumu kapat"}
    </button>
  );
}

/**
 * Kenar çubuğunun altındaki "oturumu kapat" bağlantısı.
 * Kilit tanımlı değilse hiç render edilmez (boşuna düğme göstermiyoruz).
 */
export function SessionBadge() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let active = true;
    fetchAuthStatus().then((value) => {
      if (active) setEnabled(value.enabled);
    });
    return () => {
      active = false;
    };
  }, []);
  if (!enabled) return null;
  return (
    <AdminLogoutButton className="sidebar-logout" />
  );
}
