"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle, CheckCircle2, Copy, FolderCog, FolderOpen, HardDriveDownload, Loader2, RefreshCw, RotateCcw, Save, ShieldCheck, Undo2,
} from "lucide-react";
import { BROWSER_ONLY } from "@/lib/app-info";
import { formatBytes } from "@/lib/version-utils";
import { confirmDialog } from "@/components/dialogs";

type BackupFile = { name: string; size: number; modifiedAt: string; /** pg_dump son satırı var mı? */ complete?: boolean };
type FolderInfo = {
  supported: boolean;
  reason: string | null;
  folder: string | null;
  custom: boolean;
  defaultFolder: string | null;
  /** Klasör değişmeden önce kullanılan ve hâlâ yedek içeren klasör. */
  previousFolder: string | null;
  previousFiles: number;
  files: BackupFile[];
  retentionDays: number;
  /** Harici kopya (ayna) durumu; sunucu `GET /api/backup/folder` ile taşır. */
  mirror?: MirrorInfo;
};

/** `app_settings.lastBackupMirror` özeti. */
type MirrorSummary = {
  at: string; target: string; jsonCopied: number; sqlCopied: number;
  verified: number; failed: string[]; bytes: number;
};

type MirrorInfo = { configured: boolean; folder: string | null; exists: boolean; last: MirrorSummary | null };

type DesktopBridge = {
  isDesktop?: boolean;
  pickBackupFolder?: (current?: string | null) => Promise<string | null>;
};

declare global {
  interface Window {
    personel26Desktop?: DesktopBridge;
  }
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("tr-TR", { dateStyle: "short", timeStyle: "short" });
}

/**
 * Windows kurulumunda yedeklerin toplandığı klasör.
 *
 * Elle yedek alma, klasör yolunu kopyalama, klasörü açma, yedek klasörünü
 * değiştirme ve kapanışta otomatik yedek isteme bu karttan yönetilir.
 * GitHub Pages sürümünde dosya sistemi olmadığı için yalnızca bilgilendirme
 * gösterilir.
 */
export default function LocalBackupCard({ notify }: { notify: (message: string, error?: boolean) => void }) {
  const [info, setInfo] = useState<FolderInfo | null>(null);
  const [loading, setLoading] = useState(!BROWSER_ONLY);
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [savingPath, setSavingPath] = useState(false);
  const [picking, setPicking] = useState(false);
  const [checking, setChecking] = useState(false);
  const [mirror, setMirror] = useState<MirrorInfo | null>(null);
  const [mirrorDraft, setMirrorDraft] = useState("");
  const [mirrorEditing, setMirrorEditing] = useState(false);
  const [mirrorBusy, setMirrorBusy] = useState(false);
  // notify her render'da yeni bir fonksiyon olabilir; yükleme döngüsünü önlemek
  // için güncel referansı tutulur, yükleme yalnızca bir kez çalışır.
  const notifyRef = useRef(notify);
  useEffect(() => { notifyRef.current = notify; }, [notify]);

  async function fetchFolderInfo(): Promise<FolderInfo> {
    const response = await fetch("/api/backup/folder", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data?.error ?? "Yedek klasörü okunamadı.");
    const info = data as FolderInfo;
    setMirror(info.mirror ?? null);
    return info;
  }

  /**
   * `.sql` kopyalarının sonunu denetletir (pg_dump tamamlanma işareti).
   * Sunucu tarafı `dumpLooksComplete()` dosyanın yalnızca son 1 KB'ını okur;
   * burada amaç sonucu **kullanıcıya göstermek** — kesik yedek sessiz kalarak
   * "yedek var" güvenliği üretmemeli.
   */
  async function verifyFiles() {
    setChecking(true);
    try {
      const response = await fetch("/api/backup/folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "check" }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error ?? "Yedekler doğrulanamadı.");
      const truncated: string[] = data?.truncated ?? [];
      if (truncated.length) notify(`${truncated.length} SQL yedeği eksik yazılmış: ${truncated.join(", ")}`, true);
      else notify(`${data?.checked ?? 0} SQL yedeği doğrulandı, hepsi tam.`);
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Yedekler doğrulanamadı.", true);
    } finally {
      setChecking(false);
    }
  }

  async function saveMirror(folder: string | null) {
    setMirrorBusy(true);
    try {
      const response = await fetch("/api/backup/folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set-mirror", folder: folder ?? "" }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error ?? "Harici kopya hedefi kaydedilemedi.");
      setMirror(data?.mirror ?? null);
      setMirrorEditing(false);
      notify(data?.folder ? `Harici kopya hedefi: ${data.folder}` : "Harici kopya hedefi kaldırıldı.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Harici kopya hedefi kaydedilemedi.", true);
    } finally {
      setMirrorBusy(false);
    }
  }

  async function runMirror() {
    setMirrorBusy(true);
    try {
      const response = await fetch("/api/backup/folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "mirror" }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error ?? "Harici kopya oluşturulamadı.");
      const summary = data?.summary as MirrorSummary | undefined;
      setMirror(await (await fetch("/api/backup/folder", { cache: "no-store" })).json().then((x) => x?.mirror ?? null));
      if (summary?.failed?.length) {
        notify(`Harici kopya: ${summary.verified} dosya doğrulandı, ${summary.failed.length} dosya kopyalanamadı.`, true);
      } else {
        notify(`Harici kopya tamam: ${summary?.verified ?? 0} dosyanın SHA-256 sağlama doğrulandı.`);
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : "Harici kopya oluşturulamadı.", true);
    } finally {
      setMirrorBusy(false);
    }
  }

  const load = useCallback(async () => {
    if (BROWSER_ONLY) return;
    try {
      setInfo(await fetchFolderInfo());
    } catch (error) {
      notifyRef.current(error instanceof Error ? error.message : "Yedek klasörü okunamadı.", true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (BROWSER_ONLY) return;
    let active = true;
    // Önce klasör bilgisi çekilir; setState yalnızca await sonrası ve iptal
    // edilmediyse çağrılır. Temizlikte geç gelen yanıt yok sayılır.
    void (async () => {
      try {
        const next = await fetchFolderInfo();
        if (!active) return;
        setInfo(next);
      } catch (error) {
        if (!active) return;
        notifyRef.current(error instanceof Error ? error.message : "Yedek klasörü okunamadı.", true);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  async function create() {
    setBusy(true);
    try {
      const response = await fetch("/api/backup/folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create" }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error ?? "Yedek alınamadı.");
      notify(data.file ? `Yedek alındı: ${data.file}` : "Yedek alındı.");
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Yedek alınamadı.", true);
    } finally {
      setBusy(false);
    }
  }

  async function restore(fileName: string) {
    const ok = await confirmDialog({
      title: "Yedeği geri yükle",
      message: `"${fileName}" yedeği geri yüklenecek.\n\n` +
        "Mevcut veriler bu yedekteki hâline dönecek. Önce otomatik güvenlik yedeği alınır. Devam edilsin mi?",
      confirmLabel: "Geri yükle",
      danger: true,
    });
    if (!ok) return;
    setRestoring(fileName);
    try {
      const response = await fetch("/api/backup/folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "restore", fileName }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error ?? "Yedek geri yüklenemedi.");
      notify(`Geri yükleme tamamlandı: ${fileName}. Sayfayı yenileyin.`);
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Yedek geri yüklenemedi.", true);
    } finally {
      setRestoring(null);
    }
  }

  async function openFolder() {
    try {
      const response = await fetch("/api/backup/folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "open" }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error ?? "Klasör açılamadı.");
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : "Klasör açılamadı.", true);
    }
  }

  async function copyPath() {
    if (!info?.folder) return;
    try {
      await navigator.clipboard.writeText(info.folder);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      notify("Yol kopyalanamadı. Yolu seçip elle kopyalayabilirsiniz.", true);
    }
  }

  function startEdit() {
    setDraft(info?.folder ?? "");
    setEditing(true);
  }

  async function pick() {
    const bridge = window.personel26Desktop;
    if (!bridge?.pickBackupFolder) {
      notify("Klasör seçme penceresi yalnızca Personel26 masaüstü uygulamasında açılır. Yolu elle yazabilirsiniz.", true);
      return;
    }
    setPicking(true);
    try {
      const chosen = await bridge.pickBackupFolder(draft || info?.folder || null);
      if (chosen) setDraft(chosen);
    } catch {
      notify("Klasör seçilemedi. Yolu elle yazabilirsiniz.", true);
    } finally {
      setPicking(false);
    }
  }

  async function saveFolder(reset = false) {
    setSavingPath(true);
    try {
      const response = await fetch("/api/backup/folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reset ? { action: "reset-folder" } : { action: "set-folder", folder: draft }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error ?? "Yedek klasörü değiştirilemedi.");
      const next = data as FolderInfo;
      setInfo(next);
      setEditing(false);
      // Yedekler taşınmıyor: eski klasörde kalan dosyaların yeri açıkça söylenir.
      const leftover = next.previousFolder && next.previousFiles > 0
        ? ` Önceki klasördeki ${next.previousFiles} yedek ${next.previousFolder} konumunda duruyor; yeni listeye taşınmadı.`
        : "";
      notify((reset
        ? "Yedek klasörü kurulum klasöründeki backups dizinine döndürüldü."
        : `Yedek klasörü değiştirildi: ${next.folder}.`) + leftover);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Yedek klasörü değiştirilemedi.", true);
    } finally {
      setSavingPath(false);
    }
  }

  if (BROWSER_ONLY) {
    return <div className="settings-card local-backup">
      <div className="section-heading">
        <span className="settings-icon blue"><HardDriveDownload size={19} /></span>
        <div><h3>Yedekler nerede?</h3><p>Tarayıcı sürümünde dosya sistemi kullanılmaz.</p></div>
      </div>
      <div className="settings-note">
        <ShieldCheck size={16} />
        <p>Web sürümünde veriler tarayıcınızda saklanır. Yedekleri JSON olarak indirip güvenli bir yerde tutabilirsiniz; Windows kurulumunda yedekler kurulum klasöründeki <code>backups</code> dizinine yazılır.</p>
      </div>
    </div>;
  }

  return <div className="settings-card local-backup">
    <div className="section-heading">
      <span className="settings-icon green"><HardDriveDownload size={19} /></span>
      <div>
        <h3>SQL yedek klasörü</h3>
        <p>Elle ve kapanışta alınan SQL yedekleri bu klasörde toplanır.</p>
      </div>
      <span className="row-status valid">{info?.retentionDays ?? 7} gün saklanır</span>
    </div>

    {info?.folder && <div className="backup-path">
      <code title={info.folder}>{info.folder}</code>
      <button className="settings-btn small" onClick={copyPath}>
        {copied ? <CheckCircle2 size={13} /> : <Copy size={13} />} {copied ? "Kopyalandı" : "Yolu kopyala"}
      </button>
      <button className="settings-btn small" onClick={openFolder}><FolderOpen size={13} /> Klasörü aç</button>
    </div>}

    {info?.previousFolder && info.previousFiles > 0 && <div className="settings-note backup-folder-previous">
      <AlertTriangle size={16} />
      <p>
        Önceki yedek klasörü: <code>{info.previousFolder}</code>. Oradaki <b>{info.previousFiles}</b> yedek dosyası
        yeni klasöre taşınmadı ve aşağıdaki listede görünmez. Gerekirse o klasörden elle kopyalayabilirsiniz.
      </p>
    </div>}

    {info?.supported && <div className="backup-folder-setting">
      {!editing ? <div className="backup-folder-setting-row">
        <div>
          <b>Yedek klasörünü değiştir{info.custom && <span className="tiny-tag">ÖZEL</span>}</b>
          <p>{info.custom
            ? "Yedekler seçtiğiniz klasöre yazılır. Kurulum klasöründen bağımsızdır."
            : "Varsayılan olarak kurulum klasöründeki backups dizini kullanılır."}</p>
        </div>
        <div className="backup-folder-setting-actions">
          <button className="settings-btn small" onClick={startEdit}><FolderCog size={13} /> Klasörü değiştir</button>
          {info.custom && <button className="settings-btn small" onClick={() => void saveFolder(true)} disabled={savingPath}>
            {savingPath ? <Loader2 size={13} className="animate-spin" /> : <Undo2 size={13} />} Varsayılana döndür
          </button>}
        </div>
      </div> : <>
        <label className="backup-folder-input">Yedek klasörü
          <input
            className="settings-input"
            value={draft}
            onChange={event => setDraft(event.target.value)}
            placeholder="D:\\Personel26 Yedek"
            spellCheck={false}
            autoFocus
          />
        </label>
        <div className="backup-folder-setting-actions">
          <button className="settings-btn small" onClick={() => void pick()} disabled={picking || savingPath}>
            {picking ? <Loader2 size={13} className="animate-spin" /> : <FolderOpen size={13} />} Gözat…
          </button>
          <button className="settings-btn small primary" onClick={() => void saveFolder(false)} disabled={savingPath || !draft.trim()}>
            {savingPath ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Kaydet
          </button>
          <button className="settings-btn small" onClick={() => setEditing(false)} disabled={savingPath}>Vazgeç</button>
        </div>
        <p className="backup-folder-hint">
          Tam yol girin (ör. <code>D:\Personel26 Yedek</code>). Klasör yoksa oluşturulur ve yazma izni hemen denenir.
          Klasör değiştirildiğinde eski klasördeki yedekler taşınmaz. Varsayılana dönmek için <b>Varsayılana döndür</b> düğmesini kullanın.
        </p>
      </>}
    </div>}

    {!info?.supported && <div className="settings-note">
      <AlertTriangle size={16} />
      <p>{loading ? "Yedek klasörü denetleniyor…" : info?.reason ?? "Yedek klasörü bu çalışma biçiminde kullanılamıyor."}</p>
    </div>}

    {info?.supported && <>
      <div className="backup-folder-actions">
        <button className="settings-btn primary" disabled={busy || !!restoring || editing} onClick={create}>
          {busy ? <Loader2 size={15} className="animate-spin" /> : <HardDriveDownload size={15} />} Şimdi yedek al
        </button>
        <button className="settings-btn" disabled={busy || !!restoring} onClick={load}><RefreshCw size={15} /> Yenile</button>
        <button className="settings-btn" disabled={checking || busy} onClick={verifyFiles} title="Dosyaların sonunu denetle (pg_dump tamamlanma işareti)">
          {checking ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} />} SQL bütünlüğünü doğrula
        </button>
        <span className="settings-muted">Program kapatılırken de otomatik yedek alınır (en fazla 15 dakikada bir).</span>
      </div>

      {(() => {
        const broken = (info?.files ?? []).filter((file) => file.complete === false);
        if (!broken.length) return null;
        return <div className="settings-note backup-folder-broken">
          <AlertTriangle size={16} />
          <p><b>{broken.length} SQL yedeği eksik yazılmış:</b> {broken.map((file) => file.name).join(", ")}. Bunlar
          geri yüklemede yarıda kalır. Yazma kesintisi genelde disk dolu, antivirüs müdahalesi veya
          güç kesilmesi nedeniyle olur — <b>yenisini alın</b>.</p>
        </div>;
      })()}

      <div className="backup-folder-files">
        {info.files.slice(0, 6).map(file => <div className="backup-file-row" key={file.name}>
          <HardDriveDownload size={14} />
          <span className="backup-file-name" title={file.name}>{file.name}</span>
          <span className="backup-file-meta">
            {formatBytes(file.size)} · {formatDate(file.modifiedAt)}
            {file.complete === false && <b className="backup-file-broken" title="pg_dump tamamlanma işareti yok: dosya yarıda yazılmış, geri yüklemede patlar.">EKSIK YAZILMIŞ</b>}
          </span>
          <button
            className="backup-file-restore"
            disabled={!!restoring || busy}
            onClick={() => void restore(file.name)}
            title={`${file.name} yedeğini geri yükle`}
          >
            {restoring === file.name ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />}
            {restoring === file.name ? "Yükleniyor" : "Geri yükle"}
          </button>
        </div>)}
        {!info.files.length && <div className="backup-file-empty">
          <HardDriveDownload size={18} />
          <span>{loading
            ? "Yedekler yükleniyor…"
            : info.previousFolder && info.previousFiles > 0
              ? `Bu klasörde henüz yedek yok. Önceki klasördeki ${info.previousFiles} yedek ${info.previousFolder} konumunda duruyor.`
              : "Bu klasörde henüz yedek yok. İlk yedeği Şimdi yedek al ile oluşturun."}</span>
        </div>}
      </div>
    </>}

    <div className="backup-mirror">
      <div className="backup-mirror-head">
        <div>
          <b>Harici kopya</b>
          <p>
            Yedekler veritabanıyla aynı makinede durur; disk arızasında ikisi birlikte gider. Buradan bir
            USB disk/harici SSD/ağ paylaşımı hedefi seçin: panelden indirilen JSON yedekleriyle aynı biçimde
            kopyalanır ve her kopyanın <b>SHA-256</b> sağlama toplamı kaynakla karşılaştırılır.
            {info?.supported ? " SQL kopyaları da hedefe taşınır (tamamlanmış olanlar; eksik yazılmış dosyalar kopyalanmaz)." : " Panelden indirilen JSON yedekleri kopyalanır."}
          </p>
        </div>
        <div className="backup-mirror-actions">
          <button
            className="settings-btn small"
            onClick={() => { setMirrorDraft(mirror?.folder ?? ""); setMirrorEditing(true); }}
            disabled={mirrorBusy}
          >
            <FolderCog size={13} /> {mirror?.configured ? "Hedefi değiştir" : "Hedef seç"}
          </button>
          <button className="settings-btn small primary" onClick={runMirror} disabled={mirrorBusy || !mirror?.configured}>
            {mirrorBusy ? <Loader2 size={13} className="animate-spin" /> : <HardDriveDownload size={13} />} Şimdi kopyala
          </button>
        </div>
      </div>

      {mirrorEditing && <>
        <label className="backup-folder-input">Harici kopya klasörü
          <input
            className="settings-input"
            value={mirrorDraft}
            onChange={(event) => setMirrorDraft(event.target.value)}
            placeholder="E:\Personel26-Harici-Yedek  veya  \\sunucu\paylasim\yedek"
            spellCheck={false}
            autoFocus
          />
        </label>
        <div className="backup-folder-setting-actions">
          <button className="settings-btn small primary" onClick={() => saveMirror(mirrorDraft.trim())} disabled={mirrorBusy || !mirrorDraft.trim()}>
            {mirrorBusy ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Kaydet ve dene
          </button>
          {mirror?.configured && <button className="settings-btn small" onClick={() => saveMirror(null)} disabled={mirrorBusy}>
            <Undo2 size={13} /> Hedefi kaldır
          </button>}
          <button className="settings-btn small" onClick={() => setMirrorEditing(false)} disabled={mirrorBusy}>Vazgeç</button>
        </div>
        <p className="backup-folder-hint">
          Tam (mutlak) yol girin. Klasör yoksa oluşturulur ve yazma izni hemen denenir. Hedef, yedek klasörünün
          kendisi olamaz. Kaldırmak hedefte duran kopyaları silmez.
        </p>
      </>}

      {mirror?.configured && !mirrorEditing && (mirror.last ? <div className="backup-mirror-status">
        <span>HEDEF</span><b title={mirror.folder ?? ""}>{mirror.folder}</b>
        <span>SON KOPYA</span><b>{formatDate(mirror.last.at)}</b>
        <span>DOĞRULANAN</span><b>{mirror.last.verified} dosya · {formatBytes(mirror.last.bytes)}</b>
        {mirror.last.failed.length > 0 && <span className="row-status warning">{mirror.last.failed.length} başarısız</span>}
        {!mirror.exists && <span className="row-status warning">HEDEF GÖRÜN MÜYOR? Klasör şu an açık değil</span>}
      </div> : <p className="backup-folder-hint">Hedef seçildi: <code>{mirror.folder}</code>. İlk kopya için <b>Şimdi kopyala</b> düğmesini kullanın.</p>)}

      {mirror?.configured && !mirror.exists && mirror.last && <div className="settings-note">
        <AlertTriangle size={16} />
        <p>Seçili harici hedef şu anda erişilemiyor (USB disk takılı değil ya da ağ paylaşımı kapalı). Kopyalama
        yapmadan önce diski bağlayın; panel hedefi ezmez, yalnızca hata gösterir.</p>
      </div>}

      {mirror?.last?.failed.length ? <div className="settings-note backup-mirror-failed">
        <AlertTriangle size={16} />
        <div>
          <b>Son kopyada doğrulanamayan dosyalar</b>
          <ul>{mirror.last.failed.slice(0, 8).map((line) => <li key={line}>{line}</li>)}</ul>
        </div>
      </div> : null}

      <div className="backup-mirror-help">
        <p><b>Neden SHA-256?</b> USB belleğe yazılan dosyalar sessizce yarım kalabilir. Panel her kopyayı yazdıktan
        sonra yeniden okuyup sağlama toplamını kaynakla karşılaştırır; eşleşmeyen dosya <b>başarısız</b> olarak listelenir.</p>
        <p><b>Otomatik mi?</b> Kopyalama şimdilik elle (veya kapanış yedeğinden sonra) yapılır. Hedefin takılı
        olmadığı bir anda otomatik kopya, boş bir diske karşı bile <i>yedek aldım</i> sanısı üretebileceği için bilinçli olarak elle bırakıldı.</p>
      </div>
    </div>
  </div>;
}
