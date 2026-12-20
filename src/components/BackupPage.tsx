"use client";
import { useEffect, useRef, useState } from "react";
import {
  HardDriveDownload, RefreshCw, Download, RotateCcw, DatabaseBackup, CheckCircle2,
  AlertTriangle, FileJson, ShieldCheck, Upload, Loader2, X,
} from "lucide-react";
import { Btn, Spinner, EmptyState, Badge, Modal, cx } from "@/components/ui-kit";
import { confirmDialog } from "@/components/dialogs";
import { downloadFromApi, lastBackupDownload } from "@/lib/download";
import LocalBackupCard from "@/components/LocalBackupCard";
import { useAnnouncement } from "@/lib/announce";


type BackupRow = {
  id: string; filename: string; kind: string; recordCounts: Record<string, number> | null; createdAt: string;
};

/** Sunucunun yedek başına verdiği doğrulama kararı. */
type VerifyResult = {
  id: string; filename: string; ok: boolean; rows: number; summary: string;
  errors: Array<{ table: string; message: string }>;
  warnings: Array<{ table: string; message: string }>;
};

/** POST /api/backup/verify (+ sunucuda .sql klasör denetimi) çıktısı. */
type CheckReport = {
  at: string; checked: number; ok: number; failed: number;
  results: VerifyResult[];
  files: { checked: number; ok: number; truncated: string[] } | null;
};

/** Ayarlarda duran son doğrulama özeti (sayfa yenilenince kaybolmasın). */
type LastCheck = { at: string; checked: number; ok: number; failed: number; filesChecked: number; truncatedFiles: string[] };

/** İndirilen/elle seçilen bir yedek dosyasının denetim sonucu. */
type FileCheck = { ok: boolean; errors: Array<{ table: string; message: string }>; warnings: Array<{ table: string; message: string }>; rows: number; summary: string };

/** Yedeğe giren veriler (tablo anahtarı → görünen ad). */
const BACKUP_CONTENT: [string, string][] = [
  ["personnel", "Personel"], ["departments", "Servisler ve imza alanları"], ["personnel_departments", "Personel–servis atamaları"],
  ["shift_schedules", "Nöbet çizelgeleri"], ["duty_columns", "Nöbet sütunları"], ["timesheet_entries", "Puantaj kayıtları"],
  ["leave_requests", "İzinler"], ["shift_swap_requests", "Değişim talepleri"], ["shift_templates", "Vardiya şablonları"],
  ["weekly_overrides", "Haftalık düzenlemeler"], ["holidays", "Tatiller"], ["announcements", "Duyurular"],
  ["app_settings", "Ayarlar ve özel nöbet grupları"], ["activity_logs", "İşlem günlüğü"],
];
/** Bu kadar günden uzun süredir yedek indirilmediyse hatırlatılır. */
const REMIND_AFTER_DAYS = 7;

const KIND_LABEL: Record<string, { label: string; cls: string }> = {
  AUTO: { label: "Otomatik", cls: "bg-sky-500/15 text-sky-300 border-sky-500/40" },
  MANUAL: { label: "Manuel", cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/40" },
  SAFETY: { label: "Güvenlik", cls: "bg-amber-500/15 text-amber-300 border-amber-500/40" },
};

export default function BackupPage() {
  const [items, setItems] = useState<BackupRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  useAnnouncement(msg);
  useAnnouncement(err);
  const [lastDl, setLastDl] = useState<Date | null>(null);
  const [nowMs, setNowMs] = useState<number | null>(null);
  const [imported, setImported] = useState<{ name: string; data: unknown; counts: Record<string, number>; check: FileCheck | null } | null>(null);
  const [check, setCheck] = useState<CheckReport | null>(null);
  const [lastCheck, setLastCheck] = useState<LastCheck | null>(null);
  const [confirm, setConfirm] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);
  async function fetchBackups(): Promise<{ rows: BackupRow[]; lastCheck: LastCheck | null }> {
    const res = await fetch("/api/backup");
    const data = await res.json();
    return { rows: data.backups ?? [], lastCheck: data.lastCheck ?? null };
  }

  /**
   * Yedekleri gerçek yükleyici doğrulayıcısından geçirir.
   *
   * Neden buton: panel "30 yedeğin var" diyor ama hiçbiri test edilmiyordu —
   * yarıda kesilmiş .sql veya elle kırpılmış JSON ancak geri yükleme
   * gecesinde ortaya çıkar. Burada aynı kontrol önceden yapılır.
   */
  async function verifyNow() {
    setBusy(true); setErr(""); setMsg("");
    try {
      const res = await fetch("/api/backup/verify", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Yedekler doğrulanamadı");
      let files: CheckReport["files"] = null;
      try {
        // .sql kopyası yalnızca sunucu kurulumlarında vardır; Pages köprüsünde
        // uç 404 döner ve sessizce atlanır.
        const folderRes = await fetch("/api/backup/folder", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "check" }),
        });
        if (folderRes.ok) {
          const folder = await folderRes.json();
          files = { checked: folder.checked ?? 0, ok: folder.ok ?? 0, truncated: folder.truncated ?? [] };
        }
      } catch { /* dosya yedeği yok */ }
      const report: CheckReport = { at: data.at, checked: data.checked, ok: data.ok, failed: data.failed, results: data.results ?? [], files };
      setCheck(report);
      if (report.failed || (files?.truncated.length ?? 0)) {
        setErr(`Doğrulama: ${report.failed} yedek bozuk${files?.truncated.length ? `, ${files.truncated.length} SQL dosyası eksik yazılmış` : ""}. Aşağıdaki ayrıntıya bakın.`);
      } else {
        setMsg(`Doğrulama: ${report.ok} yedek sorunsuz${files ? ` · ${files.checked} SQL dosyası tam` : ""}.`);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Yedekler doğrulanamadı");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let active = true;
    // Dakikada bir "şimdi"yi tazele; temizlikte interval kapanır.
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    void (async () => {
      // Önce veri çekilir; setState yalnızca ilk await'ten sonra çağrılır.
      try {
        const { rows, lastCheck: stored } = await fetchBackups();
        if (!active) return;
        setLastDl(lastBackupDownload());
        setNowMs(Date.now());
        setItems(rows);
        setLastCheck(stored);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  async function load() {
    setLoading(true);
    try {
      const { rows, lastCheck: stored } = await fetchBackups();
      setItems(rows);
      setLastCheck(stored);
    } finally { setLoading(false); }
  }

  async function createNow() {
    setBusy(true); setMsg(""); setErr("");
    try {
      const res = await fetch("/api/backup", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setMsg(`Yedek alındı: ${data.filename}`);
      await load();
    } catch (e) { setErr(e instanceof Error ? e.message : "Yedek alınamadı"); }
    finally { setBusy(false); }
  }

  async function downloadBackup(b: BackupRow) {
    // Sunucusuz (GitHub Pages) sürümde de çalışması için fetch + blob kullanılır.
    try {
      await downloadFromApi(`/api/backup/${b.id}`, b.filename);
      setLastDl(lastBackupDownload());
    } catch (e) {
      setErr(e instanceof Error ? e.message : "İndirme başarısız");
    }
  }

  async function restore(b: BackupRow) {
    const confirmed = await confirmDialog({
      title: "Yedeği geri yükle",
      message: `"${b.filename}" geri yüklenecek. Mevcut tüm veriler bu yedekle değiştirilecek (önce otomatik güvenlik yedeği alınır). Devam?`,
      confirmLabel: "Geri yükle",
      danger: true,
    });
    if (!confirmed) return;
    setBusy(true); setMsg(""); setErr("");
    try {
      const res = await fetch(`/api/backup/${b.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: "GERİ YÜKLE" }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setMsg("Geri yükleme tamamlandı. Sayfa yenileniyor…");
      setTimeout(() => window.location.reload(), 1200);
    } catch (e) { setErr(e instanceof Error ? e.message : "Geri yükleme başarısız"); setBusy(false); }
  }

  /** Başka bilgisayardan indirilen JSON yedeğini doğrular ve geri yüklemeye hazırlar. */
  async function readBackupFile(file: File) {
    setBusy(true); setMsg(""); setErr("");
    try {
      if (!/\.json$/i.test(file.name)) throw new Error("Lütfen panelden indirilen Personel26 JSON yedeğini seçin.");
      if (file.size > 30 * 1024 * 1024) throw new Error("Yedek dosyası en fazla 30 MB olabilir.");
      const input = JSON.parse(await file.text());
      const res = await fetch("/api/database", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "preview", data: input }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Yedek dosyası doğrulanamadı.");
      // Önizleme yalnız biçime bakar; FK yetimi / kırpılmış satır gibi
      // "yüklemeye kalkınca patlayacak" halleri burada ayrıca denetlenir.
      let check: FileCheck | null = null;
      try {
        const checkRes = await fetch("/api/backup/verify", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ data: input, filename: file.name }),
        });
        const checkData = await checkRes.json().catch(() => ({}));
        if (checkRes.ok && checkData.verdict) {
          const verdict = checkData.verdict as FileCheck & { counts: Record<string, number> };
          check = { ok: verdict.ok, errors: verdict.errors, warnings: verdict.warnings, rows: verdict.rows, summary: verdict.summary };
        }
      } catch { /* denetim yapılamazsa geri yükleme akışı yine çalışır */ }
      setConfirm("");
      setImported({ name: file.name, data: input, counts: data.counts ?? {}, check });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Yedek dosyası okunamadı");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function restoreImported() {
    if (!imported || confirm !== "GERİ YÜKLE") return;
    setBusy(true); setMsg(""); setErr("");
    try {
      const res = await fetch("/api/database", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "restore", data: imported.data, confirm }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Geri yükleme başarısız");
      setImported(null);
      setMsg("Geri yükleme tamamlandı. Tüm personel, nöbet, puantaj ve ayarlar geri getirildi. Sayfa yenileniyor…");
      setTimeout(() => window.location.reload(), 1400);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Geri yükleme başarısız");
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <LocalBackupCard notify={(message, error) => { if (error) { setErr(message); setMsg(""); } else { setMsg(message); setErr(""); } }} />
      <div className="panel p-4 flex flex-wrap items-center gap-3 border-violet-400/20 bg-violet-500/[.045]">
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-500/15 text-violet-300 ring-1 ring-violet-400/25"><Upload className="w-5 h-5" /></span>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold text-white">Başka bilgisayardan yedek taşıma</div>
          <div className="mt-0.5 text-[10.5px] leading-relaxed text-white/50">
            Eski bilgisayarda Yedekleme → bir yedeğin <b className="text-white/65">İndir</b> düğmesine basın. Bu bilgisayarda aşağıdan JSON dosyasını seçin; önce önizleme, sonra açık onayla geri yükleme yapılır.
          </div>
        </div>
        <Btn small variant="primary" onClick={() => fileRef.current?.click()} disabled={busy}>
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />} Yedek dosyası seç
        </Btn>
        <input
          ref={fileRef}
          type="file"
          aria-label="Geri yüklenecek JSON yedek dosyası"
          accept=".json,application/json"
          className="hidden"
          onChange={event => { const file = event.target.files?.[0]; if (file) void readBackupFile(file); }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-bold text-white flex items-center gap-2" style={{ fontFamily: "var(--font-grotesk)" }}>
          <DatabaseBackup className="w-4 h-4 text-emerald-400" /> Yedekleme
        </h2>
        <span className="text-white/50 text-xs">Günlük otomatik yedek · son 30 yedek saklanır</span>
        <div className="flex-1" />
        <Btn small onClick={load}><RefreshCw className="w-3.5 h-3.5" /></Btn>
        <Btn small onClick={verifyNow} disabled={busy} title="Yedeklerin gerçekten yüklenebilir olduğunu denetle">
          {busy && !check ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />} Yedekleri Doğrula
        </Btn>
        <Btn small variant="primary" onClick={createNow} disabled={busy}>
          <HardDriveDownload className="w-3.5 h-3.5" /> Şimdi Yedek Al
        </Btn>
      </div>

      {(() => {
        const days = lastDl && nowMs !== null ? Math.floor((nowMs - lastDl.getTime()) / 86400000) : null;
        const stale = days === null || days >= REMIND_AFTER_DAYS;
        return (
          <div className={cx("flex flex-wrap items-start gap-2 rounded-xl border px-4 py-2.5 text-xs", stale ? "bg-amber-500/10 border-amber-500/40 text-amber-100" : "bg-emerald-500/10 border-emerald-500/40 text-emerald-100")}>
            {stale ? <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> : <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />}
            <div className="min-w-0 flex-1">
              <div className="font-bold">
                Son indirilen yedek: {lastDl ? `${lastDl.toLocaleString("tr-TR")} (${days === 0 ? "bugün" : `${days} gün önce`})` : "henüz hiç indirilmedi"}
              </div>
              <div className="opacity-80 mt-0.5">
                {stale
                  ? "Uygulama içindeki yedekler veritabanıyla aynı yerde durur. Tarayıcı verisi silinirse veya disk bozulursa birlikte kaybolur. Aşağıdan bir yedeği İndir'le başka bir yere (USB, bulut) kaydedin."
                  : "Yedeğin bir kopyası bu bilgisayardan dışarı alınmış. Önemli değişikliklerden sonra yenilemeyi unutmayın."}
              </div>
            </div>
          </div>
        );
      })()}

      <details className="panel px-4 py-3 text-xs text-white/70">
        <summary className="cursor-pointer font-bold text-white/85">Bu yedeğe ne giriyor?</summary>
        <div className="mt-2.5 grid sm:grid-cols-2 gap-x-6 gap-y-1">
          {BACKUP_CONTENT.map(([key, label]) => {
            const n = items[0]?.recordCounts?.[key];
            return (
              <div key={key} className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{label}</span>
                {n !== undefined && <span className="text-white/50 ml-auto">{n.toLocaleString("tr-TR")} kayıt</span>}
              </div>
            );
          })}
        </div>
        <p className="mt-2.5 text-white/50 leading-relaxed">
          Kayıt sayıları en son yedeğe aittir. Yedeğe girmeyenler: bu tarayıcıya özel görünüm tercihleri (tema, yazdırma dipnotları) ve yedeklerin kendisi.
        </p>
      </details>

      {msg && <div className="flex items-center gap-2 bg-emerald-500/10 border border-emerald-500/40 text-emerald-200 text-xs rounded-xl px-4 py-2.5 anim-slide"><CheckCircle2 className="w-4 h-4" />{msg}</div>}
      {err && <div className="flex items-center gap-2 bg-rose-500/10 border border-rose-500/40 text-rose-200 text-xs rounded-xl px-4 py-2.5 anim-slide"><AlertTriangle className="w-4 h-4" />{err}</div>}

      {check && (
        <div className={cx("rounded-xl border px-4 py-3 text-xs anim-slide", check.failed || (check.files?.truncated.length ?? 0) ? "bg-amber-500/10 border-amber-500/40 text-amber-100" : "bg-emerald-500/10 border-emerald-500/40 text-emerald-100")}>
          <div className="flex items-center gap-2 font-bold">
            {check.failed || (check.files?.truncated.length ?? 0)
              ? <AlertTriangle className="w-4 h-4 shrink-0" />
              : <CheckCircle2 className="w-4 h-4 shrink-0" />}
            Yedek doğrulama sonucu · {new Date(check.at).toLocaleString("tr-TR")}
          </div>
          <div className="opacity-85 mt-1">
            {check.checked} yedek denetlendi · {check.ok} sorunsuz · {check.failed} bozuk
            {check.files ? ` · ${check.files.checked} SQL dosyası: ${check.files.truncated.length ? `${check.files.truncated.length} eksik yazılmış` : "hepsi tam"}` : ""}
          </div>
          {check.files?.truncated.length ? (
            <p className="mt-1.5 text-amber-200/90">
              Eksik yazılmış SQL dosyaları: {check.files.truncated.join(", ")}. Bunlar geri yüklemede yarıda
              kalır — yenisini alın.
            </p>
          ) : null}
          {check.results.some((row) => !row.ok || row.warnings.length) ? (
            <ul className="mt-2 space-y-1.5">
              {check.results.filter((row) => !row.ok || row.warnings.length).map((row) => (
                <li key={row.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <b className="text-white/85 break-all">{row.filename}</b>
                  {row.errors.map((issue) => (
                    <span key={`e-${issue.message}`} className="text-rose-200">{issue.message}</span>
                  ))}
                  {row.warnings.map((issue) => (
                    <span key={`w-${issue.message}`} className="opacity-70">{issue.message}</span>
                  ))}
                </li>
              ))}
            </ul>
          ) : null}
          <p className="mt-2 opacity-70">
            Denetim, geri yüklemede kullanılan doğrulayıcının kendisiyle yapılır: tablo listesi, kayıt sayıları,
            foreign key bütünlüğü ve izin tarih aralığı. Bozuk çıkan yedeğe güvenmeyin — hemen yenisini alın.
          </p>
        </div>
      )}

      {!check && lastCheck && (lastCheck.checked > 0 || lastCheck.filesChecked > 0) ? (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-white/50">
          <ShieldCheck className="w-3.5 h-3.5" />
          Son doğrulama {new Date(lastCheck.at).toLocaleString("tr-TR")} ·
          {lastCheck.checked} yedek / {lastCheck.ok} sorunsuz / {lastCheck.failed} bozuk
          {lastCheck.filesChecked ? ` · ${lastCheck.filesChecked} SQL dosyası` : ""}
          {lastCheck.truncatedFiles.length ? ` · ${lastCheck.truncatedFiles.length} eksik yazılmış` : ""}
        </div>
      ) : null}

      {loading ? <Spinner /> : items.length === 0 ? (
        <EmptyState icon={<DatabaseBackup className="w-8 h-8" />} title="Henüz yedek yok" desc="Uygulama her gün otomatik yedek alır; ayrıca manuel yedek oluşturabilirsiniz." />
      ) : (
        <div className="grid gap-2">
          {items.map((b, i) => {
            const kl = KIND_LABEL[b.kind] ?? KIND_LABEL.MANUAL;
            const total = Object.values(b.recordCounts ?? {}).reduce((s, n) => s + (n || 0), 0);
            return (
              <div key={b.id} className="panel px-4 py-3 flex flex-wrap items-center gap-x-3 gap-y-2 anim-slide" style={{ animationDelay: `${Math.min(i, 12) * 20}ms` }}>
                <FileJson className="w-4 h-4 text-white/50 shrink-0" />
                <div className="min-w-0">
                  <div className="text-white font-bold text-xs truncate">{b.filename}</div>
                  <div className="text-white/50 text-[11px]">
                    {new Date(b.createdAt).toLocaleString("tr-TR")} · {total.toLocaleString("tr-TR")} kayıt
                    {b.recordCounts ? ` · ${b.recordCounts.personnel ?? 0} personel, ${b.recordCounts.shift_schedules ?? 0} vardiya, ${b.recordCounts.timesheet_entries ?? 0} puantaj` : ""}
                  </div>
                </div>
                <Badge className={kl.cls}>{kl.label}</Badge>
                {(() => {
                  const verdict = check?.results.find((row) => row.id === b.id);
                  if (!verdict) return null;
                  return (
                    <Badge className={verdict.ok
                      ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                      : "bg-rose-500/15 text-rose-200 border-rose-500/40"}>
                      {verdict.ok ? "DOĞRULANDI" : "BOZUK"}
                    </Badge>
                  );
                })()}
                <div className="flex-1" />
                <Btn small onClick={() => downloadBackup(b)}>
                  <Download className="w-3.5 h-3.5" /> İndir
                </Btn>
                <Btn small variant="amber" onClick={() => restore(b)} disabled={busy}>
                  <RotateCcw className="w-3.5 h-3.5" /> Geri Yükle
                </Btn>
              </div>
            );
          })}
        </div>
      )}

      {imported && (
        <Modal
          title="Yedek dosyasını geri yükle"
          icon={<RotateCcw className="w-4 h-4 text-amber-300" />}
          onClose={() => { if (!busy) setImported(null); }}
        >
          <div className="space-y-4">
            <div className="flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-400/[.08] p-3 text-[11px] leading-relaxed text-amber-100/80">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              <p>Mevcut veriler bu yedekle değiştirilecek. İşlem öncesinde otomatik güvenlik yedeği alınır; yanlış dosya seçtiyseniz geri dönebilirsiniz.</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[.04] p-3">
              <div className="flex items-center gap-2 text-xs font-bold text-white"><FileJson className="h-4 w-4 text-violet-300" /> {imported.name}</div>
              <div className="mt-1 text-[10.5px] text-white/50">
                {imported.counts.personnel ?? 0} personel · {imported.counts.departments ?? 0} servis · {imported.counts.shift_schedules ?? 0} nöbet · {imported.counts.timesheet_entries ?? 0} puantaj · {imported.counts.shift_templates ?? 0} şablon
              </div>
              {imported.check && (
                <div className={cx("mt-2 rounded-lg border px-2.5 py-2 text-[11px] leading-relaxed",
                  imported.check.ok ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-100/80" : "bg-rose-500/10 border-rose-500/40 text-rose-100")}>
                  <div className="flex items-center gap-1.5 font-bold">
                    {imported.check.ok ? <ShieldCheck className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
                    {imported.check.ok ? "Dosya denetimi: yüklenebilir" : "Dosya denetimi: bu yedek bozuk"}
                  </div>
                  {imported.check.errors.map((issue) => <div key={issue.message} className="mt-0.5">{issue.message}</div>)}
                  {imported.check.warnings.map((issue) => <div key={issue.message} className="mt-0.5 opacity-70">{issue.message}</div>)}
                  {!imported.check.ok && (
                    <p className="mt-1 opacity-75">
                      Geri yükleme tek işlem içinde yapılır: yedek patlarsa işlem geri alınır ve
                      mevcut verileriniz korunur. Yine de doğru dosyayı seçtiğinizden emin olun.
                    </p>
                  )}
                </div>
              )}
            </div>
            <label className="block text-[12px] text-white/60">
              Onaylamak için <b className="text-white">GERİ YÜKLE</b> yazın
              <input
                autoFocus
                value={confirm}
                onChange={event => setConfirm(event.target.value)}
                placeholder="GERİ YÜKLE"
                className="mt-1.5 w-full rounded-lg border border-white/15 bg-white/[.06] px-3 py-2 text-xs text-white outline-none focus:border-amber-400/60"
              />
            </label>
            <div className="flex justify-end gap-2">
              <Btn small onClick={() => setImported(null)} disabled={busy}><X className="w-3.5 h-3.5" /> Vazgeç</Btn>
              <Btn small variant="amber" onClick={restoreImported} disabled={busy || confirm !== "GERİ YÜKLE"}>
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />} Güvenle geri yükle
              </Btn>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
