"use client";
/**
 * Ayarlar → Güvenlik sekmesi: yönetici parolası ve oturum.
 *
 * Uç noktalar: `POST /api/admin/session` (giriş/çıkış/durum) ve
 * `POST /api/admin/password` (belirle/değiştir/kaldır). Parola düz metin olarak
 * saklanmaz; sunucu PBKDF2-SHA256 özeti tutar (src/lib/admin-auth.ts).
 */
import { useCallback, useEffect, useState } from "react";
import { LockKeyhole, ShieldCheck, ShieldAlert, KeyRound, LogOut, Eye, EyeOff, MonitorCog, AlertCircle } from "lucide-react";
import { MIN_PASSWORD_LENGTH } from "@/lib/admin-auth";
import { fetchAuthStatus, logoutAdmin, setAdminPassword, type AuthStatus } from "@/lib/admin-client";

type Toast = (message: string, error?: boolean) => void;

export default function SecuritySettings({ notify }: { notify: Toast }) {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [current, setCurrent] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // setState efekt gövdesinde eşzamanlı çağrılmamalı (react-hooks/set-state-in-effect):
  // durum Promise çözülünce uygulanıyor.
  const refresh = useCallback(() => {
    void fetchAuthStatus().then(setStatus);
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);

  const enabled = Boolean(status?.enabled);

  const save = useCallback(async () => {
    if (busy) return;
    setError(null);
    if (next.length < MIN_PASSWORD_LENGTH) {
      setError(`Parola en az ${MIN_PASSWORD_LENGTH} karakter olmalıdır.`);
      return;
    }
    if (next !== repeat) {
      setError("Yeni parola ile tekrarı aynı değil.");
      return;
    }
    setBusy(true);
    const result = await setAdminPassword(enabled ? current : null, next);
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? "Parola kaydedilemedi.");
      return;
    }
    setNext("");
    setRepeat("");
    setCurrent("");
    refresh();
    notify(result.message ?? "Parola güncellendi.");
  }, [busy, current, enabled, next, notify, refresh, repeat]);

  const removeLock = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    const result = await setAdminPassword(current, null);
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? "Kilit kaldırılamadı.");
      return;
    }
    setCurrent("");
    refresh();
    notify("Yönetici parolası kaldırıldı.", true);
  }, [busy, current, notify, refresh]);

  return (
    <div className="system-layout">
      <section className="settings-card">
        <div className="section-heading">
          <span className={`settings-icon ${enabled ? "green" : "amber"}`}>
            {enabled ? <ShieldCheck size={20} /> : <ShieldAlert size={20} />}
          </span>
          <div>
            <h2>Yönetici parolası</h2>
            <p>Panelin tamamı tek bir yönetici parolasıyla korunur.</p>
          </div>
          <span className={`row-status ${enabled ? "valid" : "warning"}`}>{enabled ? "ETKİN" : "KAPALI"}</span>
        </div>

        {!enabled ? (
          <div className="settings-note">
            <AlertCircle size={16} />
            <p>
              Şu anda panele parola tanımlı değil; sayfayı açan herkes tüm verilere erişebilir.
              Kurum ağı dışında (internete açık) bir sunucuda çalıştırıyorsanız mutlaka parola belirleyin.
            </p>
          </div>
        ) : null}

        {enabled ? (
          <label className="security-field">
            Mevcut parola
            <input
              type={show ? "text" : "password"}
              value={current}
              onChange={(event) => setCurrent(event.target.value)}
              autoComplete="current-password"
              className="settings-input"
              placeholder="Değiştirmek veya kaldırmak için gerekli"
            />
          </label>
        ) : null}

        <div className="security-grid">
          <label className="security-field">
            {enabled ? "Yeni parola" : "Parola"}
            <div className="input-with-icon">
              <button
                type="button"
                aria-label={show ? "Parolayı gizle" : "Parolayı göster"}
                onClick={() => setShow((value) => !value)}
              >
                {show ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
              <input
                type={show ? "text" : "password"}
                value={next}
                onChange={(event) => setNext(event.target.value)}
                autoComplete="new-password"
                className="settings-input"
                placeholder={`En az ${MIN_PASSWORD_LENGTH} karakter`}
              />
            </div>
          </label>
          <label className="security-field">
            Yeni parola (tekrar)
            <input
              type={show ? "text" : "password"}
              value={repeat}
              onChange={(event) => setRepeat(event.target.value)}
              autoComplete="new-password"
              className="settings-input"
              placeholder="Aynı parolayı tekrar girin"
            />
          </label>
        </div>

        {error ? <p role="alert" className="security-error">{error}</p> : null}

        <div className="security-actions">
          <button className="settings-btn primary" type="button" disabled={busy || !next} onClick={() => void save()}>
            <KeyRound size={14} />
            {busy ? "Kaydediliyor…" : enabled ? "Parolayı güncelle" : "Parolayı belirle"}
          </button>
          {enabled ? (
            <button className="settings-btn" type="button" disabled={busy || !current} onClick={() => void removeLock()}>
              <LockKeyhole size={14} />
              Kilidi kaldır
            </button>
          ) : null}
          <button className="settings-btn" type="button" onClick={async () => { await logoutAdmin(); await refresh(); notify("Oturum kapatıldı.", true); }}>
            <LogOut size={14} />
            Oturumu kapat
          </button>
        </div>
      </section>

      <section className="settings-card">
        <div className="section-heading">
          <span className="settings-icon blue"><MonitorCog size={20} /></span>
          <div>
            <h2>Oturum nasıl çalışır?</h2>
            <p>Kurulumunuza göre üç farklı çalışma biçimi vardır.</p>
          </div>
        </div>
        <div className="system-info-list">
          <div><span>Windows / kendi sunucunuz</span><b>HttpOnly çerez · 12 saat</b></div>
          <div><span>GitHub Pages (tarayıcı içi veritabanı)</span><b>Yerel etiket · 12 saat</b></div>
          <div><span>Parola saklama biçimi</span><b>PBKDF2-SHA256 · 210.000 tur</b></div>
          <div><span>Yanlış giriş sınırı</span><b>15 dakikada 10 deneme</b></div>
          <div><span>Parola değişince</span><b>Tüm oturumlar kapanır</b></div>
          <div><span>Oturum imza sırrı</span><b>Veritabanında saklanır</b></div>
          <div><span>Personel sorgu ekranı (/personel)</span><b>Açıktır (kilit kapsamı dışında)</b></div>
        </div>
        <div className="settings-note">
          <ShieldCheck size={16} />
          <p>
            Sunucu kurulumlarında ilk parolayı ayarlara girmeden de açabilirsiniz: paneli{" "}
            <code>{'P26_ADMIN_PASSWORD="…" npm start'}</code> ile başlatırsanız bu değer bir kez
            doğrulanır ve veritabanına özeti yazılır; ardından ortam değişkenini kaldırabilirsiniz.
            Panel yeniden başladığında (değişken tanımlı değilse) oturumlar düşer, tekrar giriş gerekir.
          </p>
        </div>
        <div className="settings-note">
          <AlertCircle size={16} />
          <p>
            Bu kilit tek yönetici içindir: rol/yetki ayrımı ve kullanıcı hesabı yoktur. GitHub Pages
            sürümünde veritabanı zaten sizin tarayıcınızda durduğu için kilit bir ekran kilidi
            düzeyindedir; cihazı paylaşan kişiler tarayıcı verilerinize ulaşabilir. Parolayı
            unutursanız verinizi kaybetmemek için yedeklerinizi saklayın.
          </p>
        </div>
      </section>
    </div>
  );
}
