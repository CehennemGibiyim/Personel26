"use client";
import { useEffect, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { APP_VERSION, BROWSER_ONLY, INSTALLER_URL } from "@/lib/app-info";
import { RESTART_TIMEOUT_SHORT_MESSAGE, restartTimeoutMs } from "@/lib/update-restart";
import { fetchUpdateCheck } from "@/lib/update-client";
import { isNewerVersion } from "@/lib/version-utils";
import type { UpdateState, UpdateStatus } from "@/lib/update-types";

/** Bu sürümden eski kurulumlar kendi kendine güncellenemez; bir kez kurulum dosyası gerekir. */
const MANUAL_INSTALL_FLOOR = "1.8.2";

const RUNNING_STATES: UpdateState[] = ["downloading", "verifying", "extracting", "stopping", "backing-up", "installing", "restarting"];

const STATE_LABEL: Record<UpdateState, string> = {
  idle: "Hazır",
  downloading: "Paket indiriliyor",
  verifying: "Paket doğrulanıyor",
  extracting: "Paket açılıyor",
  stopping: "Uygulama kapatılıyor",
  "backing-up": "Güvenlik yedeği alınıyor",
  installing: "Yeni sürüm kuruluyor",
  restarting: "Uygulama yeniden başlatılıyor",
  done: "Güncelleme tamamlandı",
  error: "Güncelleme tamamlanamadı",
};

/**
 * Uygulama açılınca yeni sürümü kendi kendine kurar.
 *
 * Panel açıldıktan birkaç saniye sonra sessizce denetlenir. Yeni sürüm varsa
 * paket indirilir, doğrulanır, SQL güvenlik yedeği alınır ve uygulama yeniden
 * başlatılır. İşlem sürerken alttaki şeritte ilerleme görünür. Tarayıcı
 * sürümünde ve güncellemenin desteklenmediği ortamlarda hiçbir şey yapılmaz.
 */
export default function AutoUpdate() {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  // Yeniden başlatma zaman aşımına düştüyse ilerleme yerine kurulum dosyası gösterilir.
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    if (BROWSER_ONLY) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // "Yeniden başlatılıyor" durumunun ilk görüldüğü an.
    let restartSince = 0;

    /**
     * Şeridi "yeniden başlatılıyor" yapar. Süre dolduysa zaman aşımı uyarısı
     * gösterilir; izleme sürer, güncelleme gecikmeli biterse sayfa yenilenir.
     */
    const markRestarting = () => {
      if (!restartSince) restartSince = Date.now();
      if (Date.now() - restartSince >= restartTimeoutMs()) {
        setTimedOut(true);
        return;
      }
      setStatus({ state: "restarting", message: "Uygulama yeniden başlatılıyor…" });
    };

    const wait = (ms: number) => new Promise<void>(resolve => { timer = setTimeout(resolve, ms); });

    const poll = async () => {
      while (!stopped) {
        await wait(2000);
        if (stopped) return;
        try {
          const response = await fetch("/api/update/status", { cache: "no-store" });
          if (!response.ok) {
            markRestarting();
            continue;
          }
          const data = await response.json() as { status: UpdateStatus | null };
          const next = data.status;
          if (next?.state === "restarting") {
            // Sunucu yeniden başlıyor; şerit zaman aşımından sonra da izler.
            markRestarting();
            continue;
          }
          restartSince = 0;
          setTimedOut(false);
          setStatus(next);
          if (next?.state === "done") {
            // Yeni sürüm açılıyor; sayfa kendini yeniler.
            await wait(1500);
            if (!stopped) window.location.reload();
            return;
          }
          if (next?.state === "error") return;
        } catch {
          // Sunucu yeniden başlarken istek birkaç saniye başarısız olur.
          markRestarting();
        }
      }
    };

    const run = async () => {
      // Açılış işleri bitsin: denetim birkaç saniye sonra başlar.
      await wait(6000);
      if (stopped) return;
      let check;
      try {
        check = await fetchUpdateCheck();
      } catch (reason) {
        // Çevrimdışı ya da kaynak yok: kullanıcıyı rahatsız etme, günlüğe yaz.
        console.warn("Otomatik güncelleme denetimi başarısız:", reason instanceof Error ? reason.message : reason);
        return;
      }
      if (stopped || !check.updateAvailable || check.blocked) return;
      try {
        const response = await fetch("/api/update/apply", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({ version: check.latestVersion, confirm: "GÜNCELLE" }),
        });
        if (!response.ok) {
          // Desteklenmiyor, zaten güncel veya başka bir işlem sürüyor.
          const detail = await response.json().catch(() => null) as { error?: string } | null;
          console.warn(`Otomatik güncelleme başlatılamadı (HTTP ${response.status}):`, detail?.error ?? "");
          return;
        }
        const data = await response.json().catch(() => null) as { message?: string } | null;
        setStatus({ state: "downloading", message: data?.message ?? `v${check.latestVersion} indiriliyor…` });
        await poll();
      } catch {
        // Başlatılamadıysa panel Ayarlar bölümünde elle denemeye izin verir.
      }
    };

    void run();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!BROWSER_ONLY && timedOut) {
    return <div className="auto-update-bar auto-update-manual" role="alert">
      <span className="auto-update-icon"><Download size={16} /></span>
      <div className="auto-update-text">
        <b>Yeniden başlatma zaman aşımına uğradı</b>
        <small>{RESTART_TIMEOUT_SHORT_MESSAGE} Durum izleniyor; güncelleme tamamlanırsa sayfa yenilenir.</small>
      </div>
      <a className="auto-update-link" href={INSTALLER_URL}>Kurulum dosyası</a>
    </div>;
  }
  if (!status || !RUNNING_STATES.includes(status.state)) {
    // 1.8.2 öncesi kurulumlarda güncelleme yardımcı süreci çalışmıyordu: bu
    // kullanıcılar yeni sürüme yalnız kurulum dosyasıyla geçebilir.
    if (!BROWSER_ONLY && isNewerVersion(MANUAL_INSTALL_FLOOR, APP_VERSION)) {
      return <div className="auto-update-bar auto-update-manual" role="alert">
        <span className="auto-update-icon"><Download size={16} /></span>
        <div className="auto-update-text">
          <b>Bir kez elle kurulum gerekli</b>
          <small>Bu sürüm (v{APP_VERSION}) kendi kendine güncellenemiyor. Kurulum dosyasını bir kez çalıştırın.</small>
        </div>
        <a className="auto-update-link" href={INSTALLER_URL}>Kurulum dosyası</a>
      </div>;
    }
    return null;
  }
  const percent = typeof status.percent === "number" && status.percent > 0 ? status.percent : null;

  return <div className="auto-update-bar" role="status" aria-live="polite">
    <span className="auto-update-icon">{status.state === "restarting" ? <Download size={16} /> : <Loader2 size={16} className="animate-spin" />}</span>
    <div className="auto-update-text">
      <b>{STATE_LABEL[status.state]}</b>
      <small>{status.message}</small>
    </div>
    {percent !== null && <span className="auto-update-percent">{percent}%</span>}
  </div>;
}
