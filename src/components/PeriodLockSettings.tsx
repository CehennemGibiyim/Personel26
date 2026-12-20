"use client";
/**
 * Ayarlar → Dönem Kilidi sekmesi.
 *
 * Kilit, kapanmış (bordrosu çıkarılmış) ayların verisini korur: kilitli bir
 * dönemde puantaj, izin, nöbet ve haftalık düzeltme yazma/silme işlemleri
 * sunucuda **423** ile reddedilir (bkz. src/lib/server/period-lock.ts).
 * Görüntüleme, dışa aktarım ve yedekten geri yükleme engellenmez.
 *
 * Uç: GET/POST /api/period-locks.
 */
import { useCallback, useEffect, useState } from "react";
import { CalendarCheck, LockKeyhole, ShieldCheck, AlertCircle, Info, Unlock } from "lucide-react";
import { cx } from "@/components/ui-kit";
import { fetchPeriodLocks, updatePeriodLock, usePeriodLock, type PeriodLockState } from "@/lib/period-lock-client";
import { periodLabel } from "@/lib/periods";

type Toast = (message: string, error?: boolean) => void;

type MonthRow = { key: string; label: string; locked: boolean; explicit: boolean };

/** Sunucudan gelen `months` dizisini sadeleştirir (yalnızca anahtar + ad + durum). */
function toRows(state: PeriodLockState & { months?: MonthRow[] } | null): MonthRow[] {
  const months = (state as (PeriodLockState & { months?: MonthRow[] }) | null)?.months;
  if (Array.isArray(months) && months.length) {
    return months.map((row) => ({
      key: row.key,
      label: row.label || periodLabel(row.key),
      locked: row.locked === true,
      explicit: row.explicit === true,
    }));
  }
  return [];
}

export default function PeriodLockSettings({ notify }: { notify: Toast }) {
  const [state, setState] = useState<(PeriodLockState & { months?: MonthRow[] }) | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    void fetchPeriodLocks(true).then((next) => setState(next as (PeriodLockState & { months?: MonthRow[] }) | null));
  }, []);
  useEffect(() => { load(); }, [load]);

  const rows = toRows(state);
  const auto = state?.autoLockPrevious === true;
  const lockedCount = state?.effective?.length ?? 0;

  const toggle = useCallback(async (key: string, locked: boolean) => {
    if (busy) return;
    setBusy(key);
    setError(null);
    const result = await updatePeriodLock({ month: key, locked });
    setBusy(null);
    if (!result.ok) {
      setError(result.error ?? "Dönem kilidi kaydedilemedi.");
      return;
    }
    setState(result.state as (PeriodLockState & { months?: MonthRow[] }) | null);
    notify(`${periodLabel(key)} ${locked ? "kilitlendi." : "kilidi kaldırıldı."}`, !locked);
  }, [busy, notify]);

  const setAuto = useCallback(async (flag: boolean) => {
    if (busy) return;
    setBusy("auto");
    const result = await updatePeriodLock({ autoLockPrevious: flag });
    setBusy(null);
    if (!result.ok) {
      setError(result.error ?? "Tercih kaydedilemedi.");
      return;
    }
    setState(result.state as (PeriodLockState & { months?: MonthRow[] }) | null);
    notify(flag ? "Geçmiş aylar otomatik olarak kilitlenecek." : "Otomatik dönem kilidi kapatıldı.", !flag);
  }, [busy, notify]);

  const thisMonth = state?.current ? toRows(state).find((row) => row.key === state.current) : null;

  return (
    <div className="system-layout">
      <section className="settings-card">
        <div className="section-heading">
          <span className={cx("settings-icon", lockedCount ? "green" : "amber")}>
            {lockedCount ? <ShieldCheck size={20} /> : <LockKeyhole size={20} />}
          </span>
          <div>
            <h2>Dönem kilidi</h2>
            <p>Bordrosu tamamlanan ayları yanlışlıkla değişmekten koruyun.</p>
          </div>
          <span className={cx("row-status", lockedCount ? "valid" : "warning")}>
            {lockedCount ? `${lockedCount} DÖNEM KİLİTLİ` : "KİLİT YOK"}
          </span>
        </div>

        <div className="settings-toggle-row">
          <CalendarCheck size={19} />
          <div>
            <h3>Geçmiş ayları otomatik kilitle</h3>
            <p>İçinde bulunulan ay dışındaki tüm eski aylar kilitli sayılır. Elle kilitler bunun üzerine eklenir.</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={auto}
            aria-label="Geçmiş ayları otomatik kilitle"
            className={cx("settings-switch", auto && "on")}
            disabled={busy === "auto"}
            onClick={() => void setAuto(!auto)}
          >
            <span />
          </button>
        </div>

        {error ? <p role="alert" className="security-error">{error}</p> : null}

        <div className="period-lock-list" role="group" aria-label="Aylara göre dönem kilidi">
          {rows.map((row) => (
            <div className="period-lock-row" key={row.key}>
              <div>
                <b>{row.label}</b>
                <small>
                  {row.explicit ? "elle kilitlendi" : row.locked ? "otomatik kural nedeniyle kilitli" : "açık"}
                  {row.key === state?.current ? " · içinde bulunulan ay" : ""}
                </small>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={row.locked}
                aria-label={`${row.label} dönemi kilidi`}
                className={cx("settings-switch", row.locked && "on")}
                disabled={Boolean(busy) || (row.locked && !row.explicit)}
                onClick={() => void toggle(row.key, !row.locked)}
              >
                <span />
              </button>
            </div>
          ))}
          {!rows.length && <p className="settings-empty">Dönem listesi alınamadı. Veritabanı bağlantısını denetleyin.</p>}
        </div>

        {auto ? (
          <div className="settings-note">
            <Info size={16} />
            <p>
              Otomatik kural açıkken eski aylar tek tek açılamaz; kuralı kapatın veya ayı
              listeden denetleyin. İçinde bulunulan ay ({thisMonth?.label ?? periodLabel(state?.current ?? "")}) kuraldan etkilenmez.
            </p>
          </div>
        ) : null}
      </section>

      <section className="settings-card">
        <div className="section-heading">
          <span className="settings-icon blue"><Unlock size={20} /></span>
          <div>
            <h2>Kilit neyi engeller?</h2>
            <p>Denetim sunucu tarafındadır; arayüzde düğme gizlemekle yetinilmez.</p>
          </div>
        </div>
        <div className="system-info-list">
          <div><span>Puantaj hücresi yazma/silme</span><b>Engellenir (423)</b></div>
          <div><span>İzin talebi, onay ve red</span><b>Engellenir (423)</b></div>
          <div><span>Nöbet ataması ve çizelge taslağı</span><b>Engellenir (423)</b></div>
          <div><span>Haftalık manuel düzeltme</span><b>Engellenir (423)</b></div>
          <div><span>Şablon uygulama (kilitli ay)</span><b>Engellenir (423)</b></div>
          <div><span>Personel / servis silme (kilitli veri varsa)</span><b>Engellenir (423)</b></div>
          <div><span>Görüntüleme, Excel ve PDF</span><b>Serbest</b></div>
          <div><span>Yedekten geri yükleme</span><b>Serbest (kurtarma yolu)</b></div>
        </div>
        <div className="settings-note">
          <AlertCircle size={16} />
          <p>
            Kilit, paneli internete açmadan önceki parola kilidinden (Ayarlar → Güvenlik)
            bağımsızdır ve onun yerine geçmez. Kilidi kaldırmak için panele giriş yapmış
            olmanız yeterlidir; kilitli dönemin verisi silinmez, yalnızca değişmez kalır.
          </p>
        </div>
      </section>
    </div>
  );
}
