"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  ChevronDown, ClipboardList, CalendarClock, LayoutTemplate, CalendarDays, Repeat, Users, Scale, ShieldAlert, Megaphone, DatabaseBackup, Menu, X, Building2, Plus, Fingerprint, HeartPulse, MonitorDown, Stethoscope, SprayCan, Wrench, Pencil, Trash2, Check, Settings2, Ellipsis, Database, LockKeyhole, Banknote, CircleHelp, Maximize2, Minimize2,
} from "lucide-react";
import type { Department, Personnel, Holiday, ShiftTemplate, StaffGroup } from "@/lib/shared";
import { staffGroupMeta, staffGroupOf, personnelInDepartment, listStaffGroups, setExtraGroups, makeCustomGroup, isCustomGroup, isBuiltinStaffGroup, parseStaffGroup, setStaffGroupNames, setHiddenStaffGroups, hiddenBuiltinGroups } from "@/lib/shared";
import { MonthNav, Btn, Modal, Field, TextInput, cx } from "@/components/ui-kit";
import { CustomGroupModal, type DeletedGroupRow } from "@/components/modals";
import { downloadPanelPreview } from "@/lib/download-preview";
import PuantajPage from "@/components/PuantajPage";
import MaasBordroPage from "@/components/MaasBordroPage";
import NobetPage from "@/components/NobetPage";
import TemplatesPage from "@/components/TemplatesPage";
import LeavesPage from "@/components/LeavesPage";
import SwapPage from "@/components/SwapPage";
import PersonnelPage from "@/components/PersonnelPage";
import AnalysisPage from "@/components/AnalysisPage";
import WarningsPage from "@/components/WarningsPage";
import NotesPage from "@/components/NotesPage";
import BackupPage from "@/components/BackupPage";
import HelpPage from "@/components/HelpPage";
import SettingsPage from "@/components/SettingsPage";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings";
import { DialogHost, alertDialog, confirmDialog } from "@/components/dialogs";
import GlobalAnnouncer from "@/components/GlobalAnnouncer";
import AutoUpdate from "@/components/AutoUpdate";
import { SessionBadge } from "@/components/AdminGate";
import { announce, useAnnouncement } from "@/lib/announce";
import { APP_VERSION, BROWSER_ONLY } from "@/lib/app-info";
import { fetchUpdateCheck } from "@/lib/update-client";
import { latestReleaseNotes } from "@/lib/release-notes";
import { isNewerVersion } from "@/lib/version-utils";

type PageKey =
  | "nobet" | "puantaj" | "bordro" | "sablon" | "personel" | "izin" | "degisim"
  | "analiz" | "uyarilar" | "duyuru" | "yedek" | "yardim" | "ayarlar";

/** Renkli, yuvarlatılmış simge kutusu (logodaki gibi gradyanlı zemin üzerinde beyaz simge). */
function NavIcon({ grad, size = "md", active = true, children }: { grad: string; size?: "sm" | "md" | "lg"; active?: boolean; children: React.ReactNode }) {
  const box = size === "lg" ? "w-8 h-8 rounded-[10px]" : size === "sm" ? "w-6 h-6 rounded-lg" : "w-7 h-7 rounded-lg";
  return (
    <span className={cx("inline-flex items-center justify-center shrink-0 bg-gradient-to-br text-white shadow-md transition", box, grad, active ? "shadow-black/40 ring-1 ring-white/20" : "opacity-80 group-hover:opacity-100 shadow-black/30")}>
      {children}
    </span>
  );
}

const NAV: { key: PageKey; label: string; icon: React.ReactNode; desc: string; grad: string }[] = [
  { key: "nobet", label: "Nöbet Çizelgesi", icon: <CalendarClock className="w-[17px] h-[17px]" />, desc: "Vardiya atamaları", grad: "from-violet-500 to-purple-600" },
  { key: "puantaj", label: "Puantaj", icon: <ClipboardList className="w-[17px] h-[17px]" />, desc: "Aylık çalışma cetveli", grad: "from-sky-500 to-blue-600" },
  { key: "bordro", label: "Maaş Bordro", icon: <Banknote className="w-[17px] h-[17px]" />, desc: "Otomatik ücret hesaplama", grad: "from-emerald-500 to-cyan-600" },
  { key: "sablon", label: "Vardiya Şablonları", icon: <LayoutTemplate className="w-[17px] h-[17px]" />, desc: "2'li / 3'lü düzenler", grad: "from-fuchsia-500 to-pink-600" },
  { key: "personel", label: "Personel Yönetimi", icon: <Users className="w-[17px] h-[17px]" />, desc: "Ekle, düzenle, departman ata", grad: "from-cyan-500 to-sky-600" },
  { key: "izin", label: "İzin Yönetimi", icon: <CalendarDays className="w-[17px] h-[17px]" />, desc: "Talepler ve onay akışı", grad: "from-emerald-500 to-teal-600" },
  { key: "degisim", label: "Değişim Talepleri", icon: <Repeat className="w-[17px] h-[17px]" />, desc: "Nöbet takası", grad: "from-orange-500 to-amber-600" },
  { key: "analiz", label: "Adalet Analizi", icon: <Scale className="w-[17px] h-[17px]" />, desc: "Nöbet dağılımı", grad: "from-yellow-500 to-orange-500" },
  { key: "uyarilar", label: "Mevzuat Uyarıları", icon: <ShieldAlert className="w-[17px] h-[17px]" />, desc: "Dinlenme ve limitler", grad: "from-rose-500 to-red-600" },
  { key: "duyuru", label: "Duyurular", icon: <Megaphone className="w-[17px] h-[17px]" />, desc: "Servis bildirimleri", grad: "from-pink-500 to-rose-600" },
  { key: "yedek", label: "Yedekleme", icon: <DatabaseBackup className="w-[17px] h-[17px]" />, desc: "Veri güvenliği", grad: "from-indigo-500 to-blue-700" },
  { key: "yardim", label: "Yardım & Kılavuz", icon: <CircleHelp className="w-[17px] h-[17px]" />, desc: "Kurulum, video ve SSS", grad: "from-emerald-500 to-teal-600" },
  { key: "ayarlar", label: "Ayarlar", icon: <Settings2 className="w-[17px] h-[17px]" />, desc: "Kurum, görünüm ve sistem", grad: "from-slate-500 to-slate-700" },
];

const MONTH_PAGES: PageKey[] = ["nobet", "puantaj", "bordro", "sablon", "izin", "degisim", "analiz", "uyarilar"];
/** Personel grubuna (Hemşire/Sağlık · Temizlik/Destek) göre ayrı çalışan sayfalar */
const GROUP_PAGES: PageKey[] = ["puantaj", "nobet", "sablon", "analiz", "uyarilar"];

export type BootstrapPayload = {
  departments: Department[];
  personnel: Personnel[];
  holidays: Holiday[];
  templates: ShiftTemplate[];
  /** Sunucu tarihi: SSR ve istemci aynı ay ile başlar (hidrasyon uyumu). */
  today?: { year: number; month: number };
};

async function fetchBootstrap(): Promise<BootstrapPayload> {
  const res = await fetch("/api/bootstrap", { cache: "no-store" });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Bağlantı hatası");
  return data as BootstrapPayload;
}

export default function AppShell({ initialData }: { initialData?: BootstrapPayload }) {
  const [departments, setDepartments] = useState<Department[]>(() => initialData?.departments ?? []);
  const [personnel, setPersonnel] = useState<Personnel[]>(() => initialData?.personnel ?? []);
  const [holidays, setHolidays] = useState<Holiday[]>(() => initialData?.holidays ?? []);
  const [templates, setTemplates] = useState<ShiftTemplate[]>(() => initialData?.templates ?? []);
  const [selectedDept, setSelectedDept] = useState(() => initialData?.departments?.[0]?.id ?? "");
  // KRİTİK: İlk render'da sunucu tarihini kullan. new Date() kullanmak,
  // sunucu ve kullanıcı bilgisayarının saatleri farklıysa hidrasyon
  // uyuşmazlığına ve tüm tıklamaların ölmesine (donuk sayfa) yol açar.
  const [year, setYear] = useState(() => initialData?.today?.year ?? new Date().getFullYear());
  const [month, setMonth] = useState(() => initialData?.today?.month ?? new Date().getMonth());
  const [page, setPage] = useState<PageKey>("ayarlar");
  const [staffGroup, setStaffGroup] = useState<StaffGroup>("SAGLIK");
  // Panel açılırken güncelleme sessizce denetlenir; yeni sürüm varsa
  // kenar çubuğundaki Ayarlar maddesinde rozet görünür.
  const [updateVersion, setUpdateVersion] = useState<string | null>(() => {
    if (!BROWSER_ONLY) return null;
    // Statik derlemede güncelleme sunucusu yok; gömülü sürüm notları değişmez.
    const latest = latestReleaseNotes();
    return latest && isNewerVersion(latest.version, APP_VERSION) ? latest.version : null;
  });
  // Elle eklenen nöbet grupları veritabanında (ayarlar tablosu) saklanır; böylece yedeğe girer.
  const [customGroups, setCustomGroups] = useState<StaffGroup[]>([]);
  // Yerleşik grupların görünen adları ve sekmeden gizlenenler de ayarlarda saklanır.
  const [groupNames, setGroupNames] = useState<Record<string, string>>({});
  const [hiddenGroups, setHiddenGroups] = useState<string[]>([]);
  // Silinen özel grup kısa süre "Geri al" bildirimiyle geri getirilebilir.
  const [undoDelete, setUndoDelete] = useState<{ group: StaffGroup; label: string; columns: number } | null>(null);
  useEffect(() => {
    if (!undoDelete) return;
    // Silme mesajı tek global duyuru bölgesine gider; görsel çubuk düğme taşır.
    announce(`"${undoDelete.label}" grubu silindi${undoDelete.columns ? ` (${undoDelete.columns} nöbet sütunu)` : ""}. "Geri al" düğmesiyle geri yükleyebilirsiniz.`);
    const timer = setTimeout(() => setUndoDelete(null), 20000);
    return () => clearTimeout(timer);
  }, [undoDelete]);
  // Silinen gruplar sunucuda 5 dakika durur; "+ Özel" paneli bu listeden geri yükler.
  // Bildirim kapansa ya da sayfa yenilense de liste kaybolmaz.
  const [deletedGroups, setDeletedGroups] = useState<DeletedGroupRow[]>([]);
  useEffect(() => {
    if (!deletedGroups.length) return;
    const timer = setInterval(() => {
      const now = Date.now();
      setDeletedGroups(prev => {
        const next = prev.filter(row => Date.parse(row.expiresAt) > now);
        return next.length === prev.length ? prev : next;
      });
    }, 15000);
    return () => clearInterval(timer);
  }, [deletedGroups]);
  // Sekme/pencere kapanırken kurulum klasörüne otomatik SQL yedeği istenir.
  // Sunucu 15 dakikada en fazla bir kapanış yedeği alır; hangi sayfa açık
  // olursa olsun çalışması için dinleyici burada tutulur.
  useEffect(() => {
    if (BROWSER_ONLY) return;
    const handler = () => {
      const blob = new Blob([JSON.stringify({ action: "close" })], { type: "application/json" });
      navigator.sendBeacon("/api/backup/folder", blob);
    };
    window.addEventListener("pagehide", handler);
    return () => window.removeEventListener("pagehide", handler);
  }, []);
  useEffect(() => {
    if (BROWSER_ONLY) return;
    let cancelled = false;
    fetchUpdateCheck()
      .then(result => {
        if (!cancelled && result.updateAvailable && isNewerVersion(result.latestVersion, APP_VERSION)) {
          setUpdateVersion(result.latestVersion);
        }
      })
      .catch(() => { /* sessiz: çevrimdışıyken rozet gösterilmez */ });
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/custom-groups", { cache: "no-store" });
        const data = await res.json();
        let list: StaffGroup[] = Array.isArray(data.groups) ? data.groups : [];
        if (data.names && typeof data.names === "object") setGroupNames(data.names as Record<string, string>);
        if (Array.isArray(data.hidden)) setHiddenGroups(data.hidden as StaffGroup[]);
        if (Array.isArray(data.deleted)) setDeletedGroups(data.deleted as DeletedGroupRow[]);
        // Eski sürümde yalnız tarayıcıda tutulan gruplar varsa veritabanına taşı.
        let legacy: StaffGroup[] = [];
        try {
          const raw = JSON.parse(localStorage.getItem("p26-custom-groups") || "[]");
          if (Array.isArray(raw)) legacy = raw.map(parseStaffGroup).filter(isCustomGroup);
        } catch {}
        const missing = legacy.filter(g => !list.includes(g));
        if (missing.length) {
          list = [...list, ...missing];
          const put = await fetch("/api/custom-groups", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ groups: list }) });
          if (!put.ok) { setCustomGroups(list); return; }
        }
        try { localStorage.removeItem("p26-custom-groups"); } catch {}
        setCustomGroups(list);
      } catch {}
    })();
  }, []);
  async function saveCustomGroups(list: StaffGroup[]) {
    setCustomGroups(list);
    try {
      await fetch("/api/custom-groups", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ groups: list }) });
    } catch {}
  }
  /** Sunucunun döndürdüğü grup durumunu (liste + adlar + gizliler) uygular. */
  function applyGroupState(data: unknown) {
    if (!data || typeof data !== "object") return;
    const payload = data as { groups?: unknown; names?: unknown; hidden?: unknown; deleted?: unknown };
    if (Array.isArray(payload.groups)) setCustomGroups(payload.groups as StaffGroup[]);
    if (payload.names && typeof payload.names === "object") setGroupNames(payload.names as Record<string, string>);
    if (Array.isArray(payload.hidden)) setHiddenGroups(payload.hidden as string[]);
    if (Array.isArray(payload.deleted)) setDeletedGroups(payload.deleted as DeletedGroupRow[]);
  }
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  useEffect(() => {
    const sync = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      // Tarayıcı tam ekran izni vermezse kısayol/klavye yolu kullanılabilir.
    }
  }
  const [showDeptModal, setShowDeptModal] = useState<false | "add" | "edit">(false);
  const [deptOpen, setDeptOpen] = useState(false);
  const deptRef = useRef<HTMLDivElement | null>(null);
  const [bootError, setBootError] = useState("");
  const [settingsDirty, setSettingsDirty] = useState(false);
  // Grup işlemlerinde sunucu hatası (ör. 409: personelli grup) sayfa içinde gösterilir.
  const [groupError, setGroupError] = useState("");
  async function navigate(key: PageKey) {
    if (page === "ayarlar" && key !== "ayarlar" && settingsDirty) {
      const leave = await confirmDialog({
        title: "Kaydedilmemiş ayarlar",
        message: "Kaydedilmemiş ayarlarınız var. Kaydetmeden bu sayfadan ayrılmak istiyor musunuz?",
        confirmLabel: "Ayrıl",
        cancelLabel: "Ayarlarda kal",
        danger: true,
      });
      if (!leave) return;
    }
    setPage(key); setSidebarOpen(false);
  }
  useEffect(() => {
    const listener = (event: Event) => setSettingsDirty(Boolean((event as CustomEvent).detail));
    window.addEventListener("p26-dirty", listener);
    return () => window.removeEventListener("p26-dirty", listener);
  }, []);
  const [preferences, setPreferences] = useState<AppSettings>(DEFAULT_SETTINGS);
  useEffect(() => {
    let active = true;
    // Önbellekteki ayarlar await sonrası uygulanır; ilk boyama sunucu HTML'iyle aynı kalır.
    void (async () => {
      let stored: AppSettings | null = null;
      try {
        const raw = localStorage.getItem("p26-settings");
        if (raw) stored = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
      } catch { stored = null; }
      await Promise.resolve();
      if (active && stored) setPreferences(stored);
    })();
    const handler = (event: Event) => setPreferences((event as CustomEvent<AppSettings>).detail);
    window.addEventListener("p26-settings", handler);
    return () => { active = false; window.removeEventListener("p26-settings", handler); };
  }, []);

  /** İmza alanı gibi servis bilgileri kaydedilince tüm sayfalar (puantaj, nöbet çıktısı) güncel veriyi görsün. */
  const updateDepartment = useCallback((d: Department) => {
    setDepartments(prev => prev.map(x => x.id === d.id ? { ...x, ...d } : x));
  }, []);

  const applyBootstrap = useCallback((data: BootstrapPayload) => {
    setDepartments(data.departments ?? []);
    setPersonnel(data.personnel ?? []);
    setHolidays(data.holidays ?? []);
    setTemplates(data.templates ?? []);
    setSelectedDept(prev => (prev && data.departments?.some((d: Department) => d.id === prev)) ? prev : data.departments?.[0]?.id ?? "");
  }, []);

  const loadBootstrap = useCallback(async () => {
    try {
      applyBootstrap(await fetchBootstrap());
    } catch (e) {
      setBootError(e instanceof Error ? e.message : "Yüklenemedi");
    }
  }, [applyBootstrap]);

  useEffect(() => {
    if (initialData?.departments?.length) return;
    let active = true;
    void (async () => {
      // Önce veri çekilir; setState yalnızca ilk await'ten sonra çağrılır.
      try {
        const data = await fetchBootstrap();
        if (active) applyBootstrap(data);
      } catch (e) {
        if (active) setBootError(e instanceof Error ? e.message : "Yüklenemedi");
      }
    })();
    return () => { active = false; };
  }, [initialData, applyBootstrap]);

  // Dışına tıklayınca veya ESC ile servis menüsünü kapat
  useEffect(() => {
    if (!deptOpen) return;
    const outside = (e: MouseEvent) => {
      if (deptRef.current && !deptRef.current.contains(e.target as Node)) setDeptOpen(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setDeptOpen(false); };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", esc);
    };
  }, [deptOpen]);

  const deptName = departments.find(d => d.id === selectedDept)?.name ?? "";
  // Ayarlardaki adlar/gizliler listeye girmeden önce uygulanır (liste ve
  // meta bilgileri aynı render'da tutarlı olsun).
  setStaffGroupNames(groupNames);
  setHiddenStaffGroups(hiddenGroups);
  setExtraGroups(customGroups);
  const allGroups = listStaffGroups(personnel);
  setExtraGroups(allGroups);
  // Seçili grup silinmiş (ya da yedekten dönmüş) olabilir: listede yoksa geçerli ilk gruba düşer.
  const activeGroup: StaffGroup = allGroups.includes(staffGroup) ? staffGroup : allGroups[0];
  // Seçili grubun personeli: puantaj/nöbet hesapları yalnızca bu listeyle yapılır
  const groupPersonnel = personnel.filter(p => staffGroupOf(p) === activeGroup);
  const groupCount = (g: StaffGroup) =>
    personnel.filter(p => p.isActive && staffGroupOf(p) === g && personnelInDepartment(p, selectedDept)).length;
  const showGroup = GROUP_PAGES.includes(page);
  // "+ Özel" ekleme paneli ile kalem düğmesinin düzenleme paneli aynı bileşeni kullanır.
  const [groupModal, setGroupModal] = useState<{ mode: "add" } | { mode: "edit"; group: StaffGroup } | null>(null);
  function addCustomGroup(id: StaffGroup) {
    if (!allGroups.includes(id)) saveCustomGroups([...customGroups, id]);
    setStaffGroup(id);
  }
  /**
   * Grubu yeniden adlandırır. Özel grupta personel ve nöbet sütunları yeni ada
   * taşınır; yerleşik grupta yalnız görünen ad değişir (kimlik aynı kalır).
   */
  async function renameCustomGroup(from: StaffGroup, to: StaffGroup) {
    const builtin = isBuiltinStaffGroup(from);
    try {
      const res = await fetch("/api/custom-groups", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        // Sunucu özel grupta "OZEL:" önekini kendisi kurar; yerleşik grupta
        // yalnızca görünen ad gider.
        body: JSON.stringify({ action: "rename", from, to: builtin ? to : staffGroupMeta(to).label }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Grup güncellenemedi.");
      applyGroupState(data);
      if (builtin) return;
      const list: StaffGroup[] = Array.isArray(data.groups) ? data.groups : customGroups.map(x => (x === from ? to : x));
      setCustomGroups(list);
      setPersonnel(prev => prev.map(p => (staffGroupOf(p) === from ? { ...p, staffGroup: to } : p)));
      if (activeGroup === from) setStaffGroup(to);
    } catch (e) {
      void alertDialog({ title: "Grup güncellenemedi", message: e instanceof Error ? e.message : "Grup güncellenemedi." });
    }
  }
  /**
   * Özel grubu ve nöbet sütunlarını siler; personeli olan grubu sunucu silmez.
   * Yerleşik grupta silme yerine gizleme yapılır; veri korunur.
   */
  async function removeCustomGroup(g: StaffGroup) {
    const builtin = isBuiltinStaffGroup(g);
    const label = staffGroupMeta(g).label;
    setGroupError("");
    const confirmed = await confirmDialog({
      title: builtin ? "Grubu sekmelerden gizle" : "Grubu sil",
      message: builtin
        ? `"${label}" grubu sekmelerden gizlensin mi?\n\nPersonel ve çizelgeler silinmez; grubu "+ Özel" panelinden geri açabilirsiniz.`
        : `"${label}" grubu silinsin mi? Grubun nöbet sütunları da silinir; personeli olan gruplar silinemez.\n\nYanlışsa silme sonrası 5 dakika içinde "Geri al" ile geri yükleyebilirsiniz.`,
      confirmLabel: builtin ? "Gizle" : "Sil",
      danger: !builtin,
    });
    if (!confirmed) return;
    try {
      const res = await fetch("/api/custom-groups", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: builtin ? "hide" : "delete", group: g }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || (builtin ? "Grup gizlenemedi." : "Grup silinemedi."));
      applyGroupState(data);
      if (activeGroup === g) setStaffGroup("SAGLIK");
      if (builtin) announce(`"${label}" grubu sekmelerden gizlendi.`);
      if (!builtin) {
        setUndoDelete({
          group: g,
          label: staffGroupMeta(g).label,
          columns: Number(data.undo?.columns ?? 0),
        });
      }
    } catch (e) {
      // 409 dahil sunucu reddi sayfa içinde, sekmelerin altında gösterilir.
      setGroupError(e instanceof Error ? e.message : "Grup silinemedi.");
    }
  }
  /** Silinen özel grubu ve nöbet sütunlarını geri yükler (5 dakikalık pencere). */
  async function restoreDeletedGroup(g: StaffGroup) {
    setUndoDelete(null);
    try {
      const res = await fetch("/api/custom-groups", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "restore-deleted", from: g }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Grup geri alınamadı.");
      applyGroupState(data);
      setDeletedGroups(prev => prev.filter(row => row.group !== g));
      setStaffGroup(g);
      announce(`"${staffGroupMeta(g).label}" grubu geri getirildi.`);
    } catch (e) {
      void alertDialog({ title: "Grup geri alınamadı", message: e instanceof Error ? e.message : "Grup geri alınamadı." });
    }
  }
  /**
   * Grubun tüm personelini hedefe taşır (transfer) veya personelle birlikte
   * nöbet sütunlarını taşıyıp kaynak grubu siler (merge). Sunucu tek
   * transaction'da yazar; başarıda personel listesi tazelenir.
   */
  async function moveGroupPersonnel(action: "transfer" | "merge", from: StaffGroup, to: StaffGroup) {
    const res = await fetch("/api/custom-groups", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, from, to: isBuiltinStaffGroup(to) ? to : staffGroupMeta(to).label }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Grup taşınamadı.");
    applyGroupState(data);
    await loadBootstrap();
    setStaffGroup(to);
  }
  /** Gizlenen yerleşik grubu sekmelere geri getirir. */
  async function restoreStaffGroup(g: StaffGroup) {
    try {
      const res = await fetch("/api/custom-groups", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "show", group: g }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Grup geri açılamadı.");
      applyGroupState(data);
      setStaffGroup(g);
    } catch (e) {
      void alertDialog({ title: "Grup geri açılamadı", message: e instanceof Error ? e.message : "Grup geri açılamadı." });
    }
  }
  const groupIcon = (g: StaffGroup) => g === "SAGLIK" ? Stethoscope : g === "DESTEK" ? SprayCan : g === "TEKNISYEN" ? Wrench : ClipboardList;
  const groupSwitch = (compact = false) => (
    <div className="flex items-center gap-1 bg-white/[.05] border border-white/10 rounded-xl p-1 max-w-full overflow-x-auto" role="tablist" aria-label="Personel grubu">
      {allGroups.map(g => {
        const Icon = groupIcon(g);
        const meta = staffGroupMeta(g);
        return (
          <span key={g} className="inline-flex items-center shrink-0">
            <button
              type="button"
              role="tab"
              aria-selected={activeGroup === g}
              onClick={() => { setStaffGroup(g); setGroupError(""); }}
              title={`${meta.label} — ${meta.desc}`}
              className={cx(
                "px-2.5 py-1.5 rounded-lg border text-xs font-bold transition cursor-pointer whitespace-nowrap",
                activeGroup === g ? meta.tab : "border-transparent sg-tab-off"
              )}
            >
              <Icon className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />{compact ? meta.short.split(" ")[0] : meta.short}
              <span className="ml-1 opacity-75">({groupCount(g)})</span>
            </button>
            {/* Yerleşik gruplar da düzenlenebilir; sağlık grubu varsayılan olduğu için gizlenemez. */}
            {activeGroup === g && (
              <span className="inline-flex items-center ml-0.5 shrink-0">
                <button type="button" aria-label="Grubu düzenle" title={isBuiltinStaffGroup(g) ? "Grubun görünen adını değiştir" : "Grubu düzenle (adını değiştir)"} onClick={() => setGroupModal({ mode: "edit", group: g })} className="p-1 rounded text-white/50 hover:text-sky-300 cursor-pointer"><Pencil className="w-3 h-3" /></button>
                {g !== "SAGLIK" && (
                  <button type="button" aria-label="Grubu sil" title={isBuiltinStaffGroup(g) ? "Grubu sekmelerden gizle (veri silinmez)" : "Grubu sil (personeli yoksa)"} onClick={() => removeCustomGroup(g)} className="p-1 rounded text-white/50 hover:text-rose-300 cursor-pointer"><Trash2 className="w-3 h-3" /></button>
                )}
              </span>
            )}
          </span>
        );
      })}
      <button type="button" onClick={() => setGroupModal({ mode: "add" })} title="Elle yeni nöbet grubu ekle" className="px-2 py-1.5 rounded-lg border border-dashed border-white/20 text-white/50 hover:text-white hover:border-white/40 text-xs font-bold transition cursor-pointer whitespace-nowrap shrink-0">
        <Plus className="w-3.5 h-3.5 inline -mt-0.5" /> Özel
      </button>
    </div>
  );
  const navItem = NAV.find(n => n.key === page)!;

  return (
    <div className={cx("screen-root min-h-screen lg:flex", page === "ayarlar" && "settings-screen")}>
      {/* Klavye kullanıcısı ilk Tab'da menüyü atlayıp içeriğe geçer. */}
      <a href="#p26-main" className="skip-link">İçeriğe geç</a>
      {/* Yeni sürüm varsa indirme ve kurulum kendi kendine başlar. */}
      <AutoUpdate />
      {/* Mobil üst çubuk */}
      <div className="lg:hidden flex items-center gap-2 px-3 py-2.5 border-b border-white/10 bg-[#0a1020]/95 backdrop-blur sticky top-0 z-40">
        <button aria-label="Menüyü aç" onClick={() => setSidebarOpen(true)} className="p-2 rounded-lg bg-white/5 text-white/70 hover:text-white transition"><Menu className="w-4 h-4" /></button>
        <NavIcon grad={navItem.grad} size="sm">{navItem.icon}</NavIcon>
        <div className="text-white font-bold text-xs">{navItem.label}</div>
        <div className="flex-1" />
        {MONTH_PAGES.includes(page) && (
          <MonthNav year={year} month={month} onChange={(y, m) => { setYear(y); setMonth(m); }} />
        )}
        <button
          type="button"
          onClick={toggleFullscreen}
          aria-label={isFullscreen ? "Tam ekrandan çık" : "Tam ekran"}
          title={isFullscreen ? "Tam ekrandan çık" : "Tam ekran"}
          className="p-2 rounded-lg bg-white/5 border border-white/10 text-white/55 hover:text-white transition"
        >
          {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
        </button>
      </div>

      {/* Kenar çubuğu */}
      <aside className={cx(
        "fixed inset-y-0 left-0 z-50 w-[264px] bg-[#090e1b] border-r border-white/[.09] flex flex-col transition-transform duration-300 lg:sticky lg:top-0 lg:bottom-auto lg:left-auto lg:z-auto lg:h-screen lg:translate-x-0 lg:overflow-hidden",
        sidebarOpen ? "translate-x-0 shadow-2xl shadow-black" : "-translate-x-full"
      )}>
        <div className="px-4 pt-5 pb-4 border-b border-white/[.08]">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-sky-500 to-violet-600 flex items-center justify-center shadow-lg shadow-sky-950/50">
              {preferences.logo ? <Image src={preferences.logo} alt="Kurum logosu" width={40} height={40} unoptimized className="w-full h-full object-cover rounded-xl" /> : <HeartPulse className="w-5 h-5 text-white" />}
            </div>
            <div>
              <div className="text-white font-black text-[15px] leading-tight" style={{ fontFamily: "var(--font-grotesk)" }}>{preferences.shortName}</div>
              <div className="text-white/50 text-[10px] font-medium tracking-wide">Puantaj & Nöbet Yönetimi</div>
            </div>
            <button onClick={() => setSidebarOpen(false)} className="lg:hidden ml-auto p-1.5 text-white/50 hover:text-white"><X className="w-4 h-4" /></button>
          </div>
        </div>

        <nav className="flex-1 min-h-0 overflow-y-auto px-2.5 py-3 space-y-0.5">
          <div className="shell-nav-label">ÇALIŞMA ALANI</div>
          {NAV.map(n => (
            <div key={n.key}>
            {n.key === "analiz" && <div className="shell-nav-label">YÖNETİM</div>}
            <button
              key={n.key}
              aria-current={page === n.key ? "page" : undefined}
              type="button"
              onClick={() => navigate(n.key)}
              className={cx(
                "w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-left transition cursor-pointer select-none group",
                page === n.key
                  ? "bg-gradient-to-r from-sky-500/20 to-sky-500/5 border border-sky-400/30 text-white shadow-[inset_2px_0_0_0_#38bdf8]"
                  : "text-white/55 hover:text-white hover:bg-white/[.05] border border-transparent"
              )}
            >
              <span className="pointer-events-none"><NavIcon grad={n.grad} active={page === n.key}>{n.icon}</NavIcon></span>
              <span className="flex-1 min-w-0 pointer-events-none">
                <span className="block text-xs font-bold leading-tight">{n.label}</span>
                <span className="block text-[10px] opacity-60 truncate">{n.desc}</span>
              </span>
              {n.key === "ayarlar" && updateVersion && (
                <span className="shell-nav-badge" title={`Yeni sürüm v${updateVersion} hazır`}>v{updateVersion}</span>
              )}
            </button>
            </div>
          ))}
        </nav>

        {page !== "ayarlar" && <div className="px-3 py-3 border-t border-white/[.08] space-y-2">
          <Link
            href="/personel"
            className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 hover:bg-emerald-500/15 transition text-xs font-bold"
          >
            <Fingerprint className="w-4 h-4" />
            <span>
              Personel Sorgu Ekranı
              <span className="block text-[9.5px] font-medium opacity-60">Şifresiz · TC ile giriş</span>
            </span>
          </Link>
          <PreviewDownloadButton />
          <p className="text-white/50 text-[9px] px-1 leading-relaxed">
            İzinli personelin nöbet listesinden çıkarılması, dinlenme süreleri ve mükerrer vardiya koruması aktiftir.
          </p>
        </div>}
        {page === "ayarlar" && <div className="settings-sidebar-footer">
          <div className="sidebar-workspace"><Database size={16} /><div><b>Kurum çalışma alanı</b><small>{departments.length > 0 ? "PostgreSQL bağlantısı etkin" : "Bağlantı hazırlanıyor"}</small></div></div>
          <div className="sidebar-user-card"><span className="user-avatar">YK</span><div><b>Yönetici</b><small>Kurum yönetimi</small></div><details className="sidebar-tools"><summary aria-label="Ek araçlar"><Ellipsis size={17} /></summary><div><Link href="/personel"><Fingerprint size={14} /> Personel sorgu ekranı</Link><PreviewDownloadButton /></div></details></div>
          <div className="sidebar-version">
            <LockKeyhole size={9} /> Kurum içi kullanım
            <span>v{APP_VERSION}</span>
            {/* Yönetici kilidi açıksa oturumu buradan kapatıyoruz (Ayarlar → Güvenlik). */}
            <SessionBadge />
          </div>
        </div>}
      </aside>
      {sidebarOpen && <div className="fixed inset-0 z-40 bg-black/60 lg:hidden" onClick={() => setSidebarOpen(false)} />}

      {/* İçerik */}
      <main id="p26-main" tabIndex={-1} className="flex-1 min-w-0 relative z-0 outline-none">
        {page !== "ayarlar" && <header className="hidden lg:block sticky top-0 z-30 bg-[#070b14]/90 backdrop-blur-md border-b border-white/[.07]">
          {/* 1. satır — Departmanlar: en üstte, yan yana, tek satır (taşarsa yatay kaydırma) */}
          <div className={cx("items-center gap-2 px-6 pt-3 pb-2.5 border-b border-white/[.05]", page === "yardim" ? "hidden" : "flex")}>
            <span className="flex items-center gap-1.5 text-white/50 text-[10px] font-bold uppercase tracking-widest shrink-0">
              <Building2 className="w-3.5 h-3.5" /> Servisler / Departman
            </span>
            <div className="relative" ref={deptRef}>
              <button
                type="button"
                onClick={() => setDeptOpen(v => !v)}
                aria-haspopup="listbox"
                aria-expanded={deptOpen}
                title="Servis değiştir"
                className={cx(
                  "px-3 py-1.5 rounded-lg border text-xs font-bold transition cursor-pointer whitespace-nowrap flex items-center gap-1.5 min-w-[160px] justify-between",
                  selectedDept
                    ? "bg-sky-500/20 border-sky-400/60 text-sky-200 shadow-[0_0_14px_-2px_rgba(56,189,248,.4)]"
                    : "bg-white/[.04] border-white/10 text-white/50 hover:text-white"
                )}
              >
                <span className="truncate">{(departments.find(d => d.id === selectedDept)?.name ?? "Servis seçin")}</span>
                <ChevronDown className="w-3.5 h-3.5 opacity-70 shrink-0" />
              </button>
              {deptOpen && (
                <div
                  role="listbox"
                  className="absolute left-0 top-full mt-1.5 z-50 min-w-[260px] max-h-[60vh] overflow-y-auto rounded-xl border border-white/15 bg-[#0f1626]/98 backdrop-blur shadow-2xl shadow-black/60 p-1.5 no-scrollbar"
                >
                  {departments.length === 0 ? (
                    <div className="px-3 py-2 text-white/50 text-xs">Henüz servis yok</div>
                  ) : (
                    departments.map(d => (
                      <button
                        key={d.id}
                        type="button"
                        role="option"
                        aria-selected={d.id === selectedDept}
                        onClick={() => { setSelectedDept(d.id); setDeptOpen(false); }}
                        className={cx(
                          "w-full text-left px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer flex items-center justify-between gap-2",
                          d.id === selectedDept ? "bg-sky-500/25 text-sky-100" : "text-white/80 hover:bg-white/10"
                        )}
                      >
                        <span className="truncate">{d.name}</span>
                        {d.id === selectedDept && <Check className="w-3.5 h-3.5 text-sky-300 shrink-0" />}
                      </button>
                    ))
                  )}
                  <div className="border-t border-white/10 mt-1.5 pt-1.5 flex gap-1">
                    <button type="button" onClick={() => { setDeptOpen(false); setShowDeptModal("add"); }} className="flex-1 text-[11px] font-bold px-2 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/70 hover:text-white transition flex items-center justify-center gap-1"><Plus className="w-3 h-3" /> Yeni servis</button>
                    <button type="button" onClick={() => { setDeptOpen(false); setShowDeptModal("edit"); }} className="flex-1 text-[11px] font-bold px-2 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/70 hover:text-white transition flex items-center justify-center gap-1"><Pencil className="w-3 h-3" /> Yönet</button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 2. satır — Sayfa başlığı (sol) · Ekip sekmeleri + Ay seçici (sağ) */}
          <div className="flex items-center gap-3 px-6 py-3 flex-wrap">
            <div className="min-w-0 mr-auto flex items-center gap-3">
              <NavIcon grad={navItem.grad} size="lg">{navItem.icon}</NavIcon>
              <div className="min-w-0">
                <h1 className="text-white font-black text-base leading-tight truncate" style={{ fontFamily: "var(--font-grotesk)" }}>{navItem.label}</h1>
                <p className="text-white/50 text-[11px] truncate">{navItem.desc}{page !== "yardim" && deptName ? ` · ${deptName}` : ""}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap justify-end">
              {showGroup && groupSwitch()}
              {MONTH_PAGES.includes(page) && (
                <MonthNav year={year} month={month} onChange={(y, m) => { setYear(y); setMonth(m); }} />
              )}
              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? "Tam ekrandan çık" : "Tam ekran"}
                title={isFullscreen ? "Tam ekrandan çık" : "Tam ekran"}
                className="p-2 rounded-lg bg-white/[.06] border border-white/10 text-white/50 hover:text-white hover:bg-white/10 transition"
              >
                {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </header>}

        {/* Mobil departman menüsü */}
        <div className={cx("lg:hidden px-3 py-2 flex items-center gap-1.5 border-b border-white/[.07]", (page === "ayarlar" || page === "yardim") && "!hidden")}>
          <div className="relative flex-1" ref={deptRef}>
            <button
              type="button"
              onClick={() => setDeptOpen(v => !v)}
              aria-haspopup="listbox"
              aria-expanded={deptOpen}
              className={cx(
                "w-full px-3 py-1.5 rounded-lg border text-[12px] font-bold transition cursor-pointer flex items-center gap-1.5 justify-between",
                selectedDept ? "bg-sky-500/20 border-sky-400/60 text-sky-200" : "bg-white/[.04] border-white/10 text-white/60"
              )}
            >
              <span className="truncate flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-white/50" />{(departments.find(d => d.id === selectedDept)?.name ?? 'Servis seçin')}
              </span>
              <ChevronDown className="w-3.5 h-3.5 opacity-70 shrink-0" />
            </button>
            {deptOpen && (
              <div role="listbox" className="absolute left-0 right-0 top-full mt-1.5 z-50 max-h-[60vh] overflow-y-auto rounded-xl border border-white/15 bg-[#0f1626]/98 backdrop-blur shadow-2xl shadow-black/60 p-1.5 no-scrollbar">
                {departments.length === 0 ? (
                  <div className="px-3 py-2 text-white/50 text-xs">Henüz servis yok</div>
                ) : (
                  departments.map(d => (
                    <button
                      key={d.id}
                      type="button"
                      role="option"
                      aria-selected={d.id === selectedDept}
                      onClick={() => { setSelectedDept(d.id); setDeptOpen(false); }}
                      className={cx(
                        "w-full text-left px-3 py-2 rounded-lg text-xs font-semibold transition cursor-pointer flex items-center justify-between gap-2",
                        d.id === selectedDept ? "bg-sky-500/25 text-sky-100" : "text-white/85 hover:bg-white/10"
                      )}
                    >
                      <span className="truncate">{d.name}</span>
                      {d.id === selectedDept && <Check className="w-3.5 h-3.5 text-sky-300 shrink-0" />}
                    </button>
                  ))
                )}
                <div className="border-t border-white/10 mt-1.5 pt-1.5 flex gap-1">
                  <button type="button" onClick={() => { setDeptOpen(false); setShowDeptModal("add"); }} className="flex-1 text-[11px] font-bold px-2 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/75 transition flex items-center justify-center gap-1"><Plus className="w-3 h-3" /> Yeni</button>
                  <button type="button" onClick={() => { setDeptOpen(false); setShowDeptModal("edit"); }} className="flex-1 text-[11px] font-bold px-2 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/75 transition flex items-center justify-center gap-1"><Pencil className="w-3 h-3" /> Yönet</button>
                </div>
              </div>
            )}
          </div>
        </div>
        {/* Mobil grup seçimi */}
        {showGroup && <div className="lg:hidden px-3 pt-2">{groupSwitch(true)}</div>}
        {showGroup && groupError && (
          <div
            role="alert"
            data-group-error=""
            className="mx-3 sm:mx-5 lg:mx-6 mt-3 flex items-start gap-2 bg-rose-500/10 border border-rose-500/40 text-rose-200 text-xs rounded-xl px-4 py-2.5 anim-slide"
          >
            <span className="flex-1 leading-relaxed">{groupError}</span>
            <button
              type="button"
              aria-label="Hatayı kapat"
              onClick={() => setGroupError("")}
              className="p-0.5 rounded text-rose-300/70 hover:text-rose-100 transition cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className={page === "ayarlar" ? "" : "px-3 sm:px-5 lg:px-6 py-4 max-w-[1600px]"}>
          {selectedDept && (
            <>
              {page === "puantaj" && (
                <PuantajPage
                  key={`p-${activeGroup}`}
                  departments={departments} personnel={groupPersonnel} holidays={holidays}
                  selectedDept={selectedDept} year={year} month={month} staffGroup={activeGroup}
                  onPersonnelChanged={loadBootstrap}
                  onDepartmentUpdated={updateDepartment}
                />
              )}
              {page === "nobet" && (
                <NobetPage key={`n-${activeGroup}`} onDepartmentUpdated={updateDepartment} departments={departments} personnel={groupPersonnel} holidays={holidays} selectedDept={selectedDept} year={year} month={month} staffGroup={activeGroup} />
              )}
              {page === "bordro" && <MaasBordroPage departments={departments} personnel={personnel} holidays={holidays} selectedDept={selectedDept} year={year} month={month} />}
              {page === "sablon" && (
                <TemplatesPage
                  departments={departments} personnel={groupPersonnel} templates={templates} staffGroup={activeGroup}
                  selectedDept={selectedDept} year={year} month={month} onTemplatesChanged={loadBootstrap}
                />
              )}
              {page === "izin" && <LeavesPage departments={departments} personnel={personnel} selectedDept={selectedDept} year={year} />}
              {page === "degisim" && <SwapPage departments={departments} personnel={personnel} selectedDept={selectedDept} year={year} month={month} />}
              {page === "personel" && <PersonnelPage departments={departments} selectedDept={selectedDept} onPersonnelChanged={loadBootstrap} />}
              {page === "analiz" && <AnalysisPage key={`a-${staffGroup}`} departments={departments} personnel={groupPersonnel} holidays={holidays} selectedDept={selectedDept} year={year} month={month} />}
              {page === "uyarilar" && <WarningsPage key={`w-${staffGroup}`} departments={departments} personnel={groupPersonnel} selectedDept={selectedDept} year={year} month={month} />}
              {page === "duyuru" && <NotesPage departments={departments} selectedDept={selectedDept} />}
            </>
          )}
          {page === "yedek" && <BackupPage />}
          {page === "yardim" && <HelpPage />}
          {page === "ayarlar" && <SettingsPage departments={departments} onPersonnelChanged={loadBootstrap} onOpenPersonnel={() => navigate("personel")} onOpenHelp={() => navigate("yardim")} />}
        </div>
      </main>
      {groupModal && (
        <CustomGroupModal
          existing={allGroups}
          editing={groupModal.mode === "edit" ? groupModal.group : null}
          hidden={hiddenBuiltinGroups()}
          deleted={deletedGroups}
          onAdd={addCustomGroup}
          onRename={renameCustomGroup}
          onRestore={restoreStaffGroup}
          onRestoreDeleted={restoreDeletedGroup}
          onTransfer={(from, to) => moveGroupPersonnel("transfer", from, to)}
          onMerge={(from, to) => moveGroupPersonnel("merge", from, to)}
          onClose={() => setGroupModal(null)}
        />
      )}

      <DialogHost />
      <GlobalAnnouncer />

      {undoDelete && (
        <div data-undo-bar="" role="region" aria-label="Silme bildirimi" className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[70] w-[min(92vw,460px)] rounded-xl border border-white/15 bg-[#0f172a]/95 backdrop-blur shadow-2xl shadow-black/70 px-4 py-3 flex items-center gap-3">
          <Trash2 className="w-4 h-4 text-rose-300 shrink-0" />
          <span className="text-white/85 text-xs flex-1 leading-snug">
            &quot;{undoDelete.label}&quot; grubu silindi{undoDelete.columns ? ` (${undoDelete.columns} nöbet sütunu)` : ""}.
          </span>
          <button
            type="button"
            onClick={() => restoreDeletedGroup(undoDelete.group)}
            className="px-2.5 py-1.5 rounded-lg bg-sky-500/20 border border-sky-400/40 text-sky-200 hover:bg-sky-500/30 text-xs font-bold transition cursor-pointer shrink-0"
          >Geri al</button>
          <button type="button" aria-label="Bildirimi kapat" onClick={() => setUndoDelete(null)} className="p-1 rounded text-white/50 hover:text-white transition cursor-pointer shrink-0"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {showDeptModal && (
        <DeptManageModal
          selectedId={selectedDept}
          startWithAdd={showDeptModal === "add"}
          onClose={() => setShowDeptModal(false)}
          onChanged={async (focusId) => { await loadBootstrap(); if (focusId) setSelectedDept(focusId); }}
        />
      )}
    </div>
  );
}

function PreviewDownloadButton() {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function handleClick() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    const res = await downloadPanelPreview();
    setBusy(false);
    if (!res.ok) {
      setFailed(true);
      setTimeout(() => setFailed(false), 4000);
    }
  }
  return (
    <button
      onClick={handleClick}
      disabled={busy}
      title="Nöbet Çizelgesi ekranının statik kopyasını index.html olarak indir"
      className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-sky-500/10 border border-sky-500/25 text-sky-300 hover:bg-sky-500/15 active:scale-[.98] transition text-xs font-bold text-left disabled:opacity-60"
    >
      <MonitorDown className={`w-4 h-4 shrink-0 ${busy ? "animate-pulse" : ""}`} />
      <span>
        {busy ? "Hazırlanıyor…" : failed ? "Tekrar Dene — Yeni Sekme Açıldı" : "Arayüzü index.html Olarak İndir"}
        <span className="block text-[9.5px] font-medium opacity-60">Tek dosya · paylaşılabilir · internetsiz açılır</span>
      </span>
    </button>
  );
}

type DeptRow = Department & { stats?: { personnel: number; schedules: number; columns: number } };

async function fetchDepartments(): Promise<DeptRow[]> {
  const res = await fetch("/api/departments", { cache: "no-store" });
  const data = await res.json();
  return data.departments ?? [];
}

/**
 * Servis / Departman Yönetimi: ekleme, ad düzeltme ve silme tek pencerede.
 * Silmede personel kayıtları korunur; yalnızca servise ait nöbet atamaları silinir.
 */
function DeptManageModal({ selectedId, startWithAdd, onClose, onChanged }: {
  selectedId: string;
  startWithAdd?: boolean;
  onClose: () => void;
  onChanged: (focusId?: string) => Promise<void> | void;
}) {
  const [rows, setRows] = useState<DeptRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState("");
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  useAnnouncement(msg?.text);

  const load = useCallback(async () => {
    setLoading(true);
    try { setRows(await fetchDepartments()); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    let active = true;
    void (async () => {
      // Önce veri çekilir; setState yalnızca ilk await'ten sonra çağrılır.
      try {
        const rows = await fetchDepartments();
        if (active) setRows(rows);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  async function call(method: string, body: unknown) {
    const res = await fetch("/api/departments", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "İşlem başarısız");
    return data;
  }

  async function add() {
    if (newName.trim().length < 2 || busy) return;
    setBusy(true); setMsg(null);
    try {
      const data = await call("POST", { name: newName });
      setNewName("");
      setMsg({ kind: "ok", text: `"${data.department.name}" eklendi.` });
      await load();
      await onChanged(data.department.id);
    } catch (e) { setMsg({ kind: "err", text: e instanceof Error ? e.message : "Eklenemedi" }); }
    finally { setBusy(false); }
  }

  async function saveEdit(d: DeptRow) {
    if (busy) return;
    if (editName.trim() === d.name) { setEditId(null); return; }
    setBusy(true); setMsg(null);
    try {
      const data = await call("PATCH", { id: d.id, name: editName });
      setEditId(null);
      setMsg({ kind: "ok", text: `"${d.name}" → "${data.department.name}" olarak düzeltildi.` });
      await load();
      await onChanged();
    } catch (e) { setMsg({ kind: "err", text: e instanceof Error ? e.message : "Kaydedilemedi" }); }
    finally { setBusy(false); }
  }

  async function remove(d: DeptRow) {
    if (busy) return;
    const st = d.stats ?? { personnel: 0, schedules: 0, columns: 0 };
    const lines = [
      `"${d.name}" servisi silinsin mi?`,
      "",
      st.personnel ? `• ${st.personnel} personel SİLİNMEZ — yalnızca bu servisle bağları kaldırılır (başka servisi olan oraya aktarılır).` : "• Bu serviste kayıtlı personel yok.",
      st.schedules ? `• Bu servise ait ${st.schedules} nöbet ataması ve nöbet sütunları SİLİNİR.` : "• Nöbet ataması yok.",
      "• Personelin puantaj kayıtları korunur.",
      "",
      "Bu işlem geri alınamaz. Öncesinde Yedekleme sayfasından yedek almanız önerilir.",
    ];
    const confirmed = await confirmDialog({
      title: "Servisi sil",
      message: lines.join("\n"),
      confirmLabel: "Sil",
      danger: true,
    });
    if (!confirmed) return;
    setBusy(true); setMsg(null);
    try {
      await call("DELETE", { id: d.id });
      setMsg({ kind: "ok", text: `"${d.name}" silindi.` });
      await load();
      await onChanged();
    } catch (e) { setMsg({ kind: "err", text: e instanceof Error ? e.message : "Silinemedi" }); }
    finally { setBusy(false); }
  }

  return (
    <Modal wide title={<><Building2 className="w-4 h-4 text-sky-400" /> Servis / Departman Yönetimi</>} onClose={onClose}>
      <div className="space-y-4">
        {/* Ekleme */}
        <div className="flex gap-2">
          <TextInput
            aria-label="Yeni servis adı"
            autoFocus={startWithAdd}
            value={newName}
            onChange={e => setNewName(e.target.value)}
            onKeyDown={e => e.key === "Enter" && add()}
            placeholder="Yeni servis adı, ör. Cerrahi Servisi"
          />
          <Btn variant="primary" onClick={add} disabled={newName.trim().length < 2 || busy}>
            <Plus className="w-4 h-4" /> Ekle
          </Btn>
        </div>

        {msg && (
          <div className={cx(
            "text-xs rounded-lg px-3 py-2 border",
            msg.kind === "ok" ? "bg-emerald-500/10 border-emerald-500/40 text-emerald-200" : "bg-rose-500/10 border-rose-500/40 text-rose-200"
          )}>{msg.text}</div>
        )}

        {/* Liste */}
        <div className="space-y-1.5 max-h-[52vh] overflow-y-auto pr-1">
          {loading && <p className="text-white/50 text-xs py-6 text-center">Yükleniyor…</p>}
          {!loading && rows.length === 0 && (
            <p className="text-white/50 text-xs py-6 text-center">Henüz servis yok. Yukarıdan ilk servisinizi ekleyin.</p>
          )}
          {rows.map(d => {
            const st = d.stats ?? { personnel: 0, schedules: 0, columns: 0 };
            const editing = editId === d.id;
            return (
              <div key={d.id} className={cx(
                "flex items-center gap-2 rounded-xl border px-3 py-2 transition",
                d.id === selectedId ? "bg-sky-500/[.08] border-sky-400/40" : "bg-white/[.04] border-white/10"
              )}>
                {editing ? (
                  <TextInput
                    aria-label={`Servis adı — ${d.name}`}
                    autoFocus
                    value={editName}
                    onFocus={e => e.target.select()}
                    onChange={e => setEditName(e.target.value)}
                    onKeyDown={e => { if (e.key === "Enter") saveEdit(d); if (e.key === "Escape") setEditId(null); }}
                  />
                ) : (
                  <div className="flex-1 min-w-0">
                    <div className="text-white text-xs font-bold truncate">
                      {d.name}
                      {d.id === selectedId && <span className="ml-2 text-[10px] font-semibold text-sky-300">seçili</span>}
                    </div>
                    <div className="text-white/50 text-[11px]">
                      {st.personnel} personel · {st.schedules} nöbet ataması
                    </div>
                  </div>
                )}
                {editing ? (
                  <>
                    <Btn small variant="success" onClick={() => saveEdit(d)} disabled={busy || editName.trim().length < 2}>
                      <Check className="w-3.5 h-3.5" /> Kaydet
                    </Btn>
                    <Btn small onClick={() => setEditId(null)}>Vazgeç</Btn>
                  </>
                ) : (
                  <>
                    <Btn small onClick={() => { setEditId(d.id); setEditName(d.name); setMsg(null); }} title="Adı düzelt">
                      <Pencil className="w-3.5 h-3.5" /> Düzenle
                    </Btn>
                    <Btn small variant="danger" onClick={() => remove(d)} disabled={busy} title="Servisi sil">
                      <Trash2 className="w-3.5 h-3.5" />
                    </Btn>
                  </>
                )}
              </div>
            );
          })}
        </div>

        <p className="text-white/50 text-[11px] leading-relaxed">
          Ad düzeltmesi tüm sayfalara ve çıktılara hemen yansır; nöbet ve puantaj kayıtları korunur.
          İmza alanlarını (Sorumlu Hemşire, Müdür, Başhekim) Puantaj sayfasındaki “İmza Alanları” düğmesinden düzenleyebilirsiniz.
        </p>
        <div className="flex justify-end">
          <Btn onClick={onClose}>Kapat</Btn>
        </div>
      </div>
    </Modal>
  );
}
