"use client";
import { useState, useEffect } from "react";
import { UserPlus, Check, Users, Pencil, Power, FileSignature, Plus, ArrowRightLeft, GitMerge } from "lucide-react";
import { Modal, Btn, Field, TextInput, SelectInput, cx } from "@/components/ui-kit";
import type { Department, Personnel, PersonnelType, StaffGroup } from "@/lib/shared";
import { staffGroupMeta, listStaffGroups, suggestedGroupForTitle, makeCustomGroup, cleanCustomLabel, isBuiltinStaffGroup } from "@/lib/shared";
import { confirmDialog } from "@/components/dialogs";
import { personnelInDepartment, PERSONNEL_TYPE_META, PERSONNEL_TYPE_ORDER, TITLE_SUGGESTIONS, cyclePersonnelType } from "@/lib/shared";

async function api(path: string, method: string, body: unknown) {
  const res = await fetch(path, {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "İşlem başarısız");
  return data;
}

// ═════════════════════════════════════════════════════════════
// Personel Ekle Modal
// ═════════════════════════════════════════════════════════════
export function AddPersonnelModal({ departments, defaultDeptId, defaultGroup = "SAGLIK", onAdded, onClose }: {
  departments: Department[]; defaultDeptId: string; defaultGroup?: StaffGroup;
  onAdded: (p: Personnel) => void; onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [tcNo, setTcNo] = useState("");
  const [title, setTitle] = useState("");
  const [type, setType] = useState<PersonnelType>(defaultGroup === "DESTEK" ? "ISCI" : "MEMUR");
  const [group, setGroup] = useState<StaffGroup>(defaultGroup);
  const [groupTouched, setGroupTouched] = useState(false);
  const [deptIds, setDeptIds] = useState<string[]>([defaultDeptId]);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  async function handleSave() {
    if (!name.trim() || !deptIds.length) return;
    setSaving(true); setErr("");
    try {
      const data = await api("/api/personnel", "POST", {
        name, tcNo: tcNo || null, title: title || null, personnelType: type, staffGroup: group, departmentIds: deptIds,
      });
      onAdded(data.personnel);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Kaydedilemedi");
    } finally { setSaving(false); }
  }

  return (
    <Modal title={<><UserPlus className="w-4 h-4 text-sky-400" /> Personel Ekle</>} onClose={onClose}>
      <div className="space-y-4">
        <Field label="Ad Soyad">
          <TextInput
            autoFocus value={name} placeholder="AD SOYAD"
            onChange={e => setName(e.target.value.toUpperCase())}
            onKeyDown={e => e.key === "Enter" && handleSave()}
          />
        </Field>
        <Field label="TC Kimlik No (opsiyonel)" hint="TC no, personelin şifresiz sorgu ekranında (/personel) doğrulama için kullanılır.">
          <TextInput
            value={tcNo} placeholder="11 haneli TC no" inputMode="numeric"
            onChange={e => setTcNo(e.target.value.replace(/\D/g, "").slice(0, 11))}
          />
        </Field>
        <Field label="Ünvan (opsiyonel)" hint="Listeyi açarak seçebilir veya serbest yazabilirsiniz.">
          <input
            value={title}
            onChange={e => { setTitle(e.target.value); const g = suggestedGroupForTitle(e.target.value); if (g && !groupTouched) setGroup(g); }}
            list="add-title-suggest"
            placeholder="Hemşire, Temizlik Personeli, Aşçı, Şoför…"
            className="w-full bg-white/[.07] border border-white/15 rounded-lg px-3 py-2 text-white text-xs outline-none focus:border-sky-400/70 placeholder:text-white/50"
          />
          <datalist id="add-title-suggest">
            {TITLE_SUGGESTIONS.map(t => <option key={t} value={t} />)}
          </datalist>
        </Field>
        <Field label="Departman" as="group">
          <div className="grid grid-cols-2 gap-2">
            {departments.map(d => (
              <label key={d.id} className="flex items-center gap-2 text-white/80 text-xs bg-white/5 hover:bg-white/[.08] rounded-lg px-2.5 py-2 cursor-pointer transition">
                <input
                  type="checkbox" checked={deptIds.includes(d.id)} className="accent-sky-400"
                  onChange={e => setDeptIds(prev => e.target.checked ? [...new Set([...prev, d.id])] : prev.filter(id => id !== d.id))}
                />
                {d.name}
              </label>
            ))}
          </div>
        </Field>
        <Field label="Personel Grubu *" hint="Her grubun ayrı nöbet çizelgesi ve ayrı puantajı vardır." as="group">
          <div className="grid grid-cols-2 gap-2">
            {listStaffGroups().map(g => (
              <button
                key={g} type="button" onClick={() => { setGroup(g); setGroupTouched(true); }}
                className={cx(
                  "py-2.5 rounded-xl border text-xs font-medium transition",
                  group === g ? staffGroupMeta(g).tab : "bg-white/5 border-white/15 sg-tab-off hover:border-white/30"
                )}
              >
                <div className="text-xs font-bold mb-0.5">{staffGroupMeta(g).short}</div>
                <div className="text-[10px] opacity-70">{staffGroupMeta(g).desc}</div>
              </button>
            ))}
          </div>
        </Field>
        <Field label="Personel Sınıfı" as="group">
          <div className="grid grid-cols-2 gap-2">
            {(["MEMUR", "ISCI"] as const).map(t => (
              <button
                key={t} onClick={() => setType(t)}
                className={cx(
                  "py-3 rounded-xl border text-xs font-medium transition",
                  type === t
                    ? t === "MEMUR" ? "bg-sky-500/25 border-sky-400/70 text-sky-200" : "bg-amber-500/25 border-amber-400/70 text-amber-200"
                    : "bg-white/5 border-white/15 text-white/50 hover:border-white/30"
                )}
              >
                <div className="text-sm font-bold mb-0.5">{t === "MEMUR" ? "Memur" : "İşçi"}</div>
                <div className="text-[10px] opacity-70">{t === "MEMUR" ? "40 saat / hafta" : "45 saat / hafta"}</div>
              </button>
            ))}
          </div>
        </Field>
        {err && <p className="text-rose-300 text-xs bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">{err}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <Btn onClick={onClose}>İptal</Btn>
          <Btn variant="primary" onClick={handleSave} disabled={!name.trim() || !deptIds.length || saving}>
            <Check className="w-4 h-4" /> {saving ? "Kaydediliyor…" : "Ekle"}
          </Btn>
        </div>
      </div>
    </Modal>
  );
}

// ═════════════════════════════════════════════════════════════
// Personel Yönetim Modal (düzenle / pasife al)
// ═════════════════════════════════════════════════════════════
export function PersonnelManageModal({ department, personnel, onChanged, onClose }: {
  department: Department; personnel: Personnel[]; onChanged: () => void; onClose: () => void;
}) {
  const [list, setList] = useState<Personnel[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editTc, setEditTc] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    async function load() {
      const res = await fetch("/api/personnel");
      const data = await res.json();
      setList((data.personnel ?? []).filter((p: Personnel) => personnelInDepartment(p, department.id))
        .sort((a: Personnel, b: Personnel) => Number(b.isActive) - Number(a.isActive) || a.name.localeCompare(b.name, "tr")));
    }
    load();
  }, [department.id]);

  async function toggleActive(p: Personnel) {
    await api("/api/personnel", "PATCH", { id: p.id, isActive: !p.isActive });
    setList(prev => prev.map(x => x.id === p.id ? { ...x, isActive: !x.isActive } : x));
    onChanged();
  }
  async function toggleType(p: Personnel) {
    const nt = p.personnelType === "ISCI" ? "MEMUR" : "ISCI";
    await api("/api/personnel", "PATCH", { id: p.id, personnelType: nt });
    setList(prev => prev.map(x => x.id === p.id ? { ...x, personnelType: nt } : x));
    onChanged();
  }
  function startEdit(p: Personnel) {
    setEditingId(p.id);
    setEditName(p.fullName || p.name);
    setEditTc(p.tcNo || "");
    setEditTitle(p.title || "");
  }
  async function saveEdit(p: Personnel) {
    const trimmed = editName.trim().toLocaleUpperCase("tr");
    if (!trimmed) { setEditingId(null); return; }
    setSaving(true);
    await api("/api/personnel", "PATCH", {
      id: p.id, name: trimmed, fullName: trimmed,
      tcNo: editTc.replace(/\D/g, "").slice(0, 11) || null,
      title: editTitle.trim() || null,
    });
    setSaving(false);
    setList(prev => prev.map(x => x.id === p.id ? { ...x, name: trimmed, fullName: trimmed, tcNo: editTc || null, title: editTitle || null } : x));
    setEditingId(null);
    onChanged();
  }

  return (
    <Modal wide title={<><Users className="w-4 h-4 text-sky-400" /> Personel Yönetimi — {department.name}</>} onClose={onClose}>
      <div className="space-y-1.5 max-h-[55vh] overflow-y-auto pr-1">
        {list.length === 0 && <p className="text-white/50 text-xs py-6 text-center">Bu departmanda personel yok.</p>}
        {list.map(p => (
          <div key={p.id} className={cx("flex items-center gap-2 rounded-xl border px-3 py-2 transition", p.isActive ? "bg-white/[.04] border-white/10" : "bg-white/[.02] border-white/5 opacity-50")}>
            {editingId === p.id ? (
              <div className="flex-1 grid grid-cols-3 gap-2">
                <TextInput aria-label={`${p.name} — ad soyad`} autoFocus onFocus={e => e.target.select()} value={editName} onChange={e => setEditName(e.target.value.toUpperCase())} onKeyDown={e => e.key === "Enter" && saveEdit(p)} />
                <TextInput aria-label={`${p.name} — TC kimlik no`} value={editTc} placeholder="TC No" inputMode="numeric" onChange={e => setEditTc(e.target.value.replace(/\D/g, "").slice(0, 11))} onKeyDown={e => e.key === "Enter" && saveEdit(p)} />
                <TextInput aria-label={`${p.name} — ünvan`} value={editTitle} placeholder="Ünvan" onChange={e => setEditTitle(e.target.value)} onKeyDown={e => e.key === "Enter" && saveEdit(p)} />
              </div>
            ) : (
              <div className="flex-1 min-w-0">
                <div className="text-white text-xs font-medium truncate">{p.name}</div>
                <div className="text-white/50 text-[11px] truncate">
                  {p.title || "Ünvan yok"}{p.tcNo ? ` · TC: ${p.tcNo}` : ""}
                </div>
              </div>
            )}
            <button onClick={() => toggleType(p)} title={`${PERSONNEL_TYPE_META[p.personnelType]?.label ?? p.personnelType} (${PERSONNEL_TYPE_META[p.personnelType]?.weekly ?? ""}/hf) — tıkla değiştir`}
              className={cx("text-[10px] font-bold px-1.5 py-1 rounded shrink-0 transition hover:opacity-70 border",
                PERSONNEL_TYPE_META[p.personnelType]?.badge ?? "bg-white/10 text-white/60 border-white/15")}>
              {PERSONNEL_TYPE_META[p.personnelType]?.upper ?? p.personnelType}
            </button>
            {editingId === p.id ? (
              <Btn small variant="success" onClick={() => saveEdit(p)} disabled={saving}><Check className="w-3.5 h-3.5" /></Btn>
            ) : (
              <Btn small onClick={() => startEdit(p)} title="Düzenle"><Pencil className="w-3.5 h-3.5" /></Btn>
            )}
            <Btn small variant={p.isActive ? "danger" : "success"} onClick={() => toggleActive(p)} title={p.isActive ? "Pasife al" : "Aktifleştir"}>
              <Power className="w-3.5 h-3.5" />
            </Btn>
          </div>
        ))}
      </div>
    </Modal>
  );
}

// ═════════════════════════════════════════════════════════════
// İmza Alanları Modal
// ═════════════════════════════════════════════════════════════
export function SignatureModal({ department, onSaved, onClose }: {
  department: Department; onSaved: (d: Department) => void; onClose: () => void;
}) {
  const [f, setF] = useState({
    sorumluHemsire: department.sorumluHemsire ?? "",
    hemsireUnvan: department.hemsireUnvan ?? "Sorumlu Hemşire",
    saglikBakimMuduru: department.saglikBakimMuduru ?? "",
    saglikBakimUnvan: department.saglikBakimUnvan ?? "Sağlık Bakım Hizmetleri Müdürü",
    bashekim: department.bashekim ?? "",
    bashekimUnvan: department.bashekimUnvan ?? "Başhekim",
  });
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true);
    const data = await api("/api/departments", "PATCH", { id: department.id, ...f });
    onSaved(data.department);
    setSaving(false);
    onClose();
  }
  const rows: [keyof typeof f, keyof typeof f, string][] = [
    ["hemsireUnvan", "sorumluHemsire", "1. İmza"],
    ["saglikBakimUnvan", "saglikBakimMuduru", "2. İmza"],
    ["bashekimUnvan", "bashekim", "3. İmza"],
  ];
  return (
    <Modal title={<><FileSignature className="w-4 h-4 text-amber-400" /> İmza Alanları — {department.name}</>} onClose={onClose}>
      <div className="space-y-4">
        {rows.map(([unvanKey, nameKey, label]) => (
          <div key={label} className="grid grid-cols-[1fr_1.2fr] gap-2 items-end">
            <Field label={`${label} Ünvan`}>
              <TextInput value={f[unvanKey]} onChange={e => setF(p => ({ ...p, [unvanKey]: e.target.value }))} />
            </Field>
            <Field label="Ad Soyad">
              <TextInput value={f[nameKey]} onChange={e => setF(p => ({ ...p, [nameKey]: e.target.value.toUpperCase() }))} />
            </Field>
          </div>
        ))}
        <div className="flex justify-end gap-2">
          <Btn onClick={onClose}>İptal</Btn>
          <Btn variant="primary" onClick={save} disabled={saving}><Check className="w-4 h-4" /> Kaydet</Btn>
        </div>
      </div>
    </Modal>
  );
}


const GROUP_SUGGESTIONS = ["Anestezi Teknikerleri", "Laboratuvar", "Güvenlik", "Radyoloji", "Hasta Karşılama", "Sekreter"];

/** Silinmiş ama geri alınabilir grup: "+ Özel" panelinde 5 dakika boyunca listelenir. */
export type DeletedGroupRow = {
  group: StaffGroup; label: string; columns: number; deletedAt: string; expiresAt: string; remainingMs: number;
};

/**
 * "+ Özel" düğmesiyle yeni nöbet grubu ekler; kalem düğmesiyle açıldığında
 * seçili grubun adını düzenler. Özel grupta personel ve nöbet sütunları yeni
 * ada taşınır; yerleşik grupta yalnız görünen ad değişir.
 */
export function CustomGroupModal({ existing, editing = null, hidden = [], deleted = [], onAdd, onRename, onRestore, onRestoreDeleted, onTransfer, onMerge, onClose }: {
  existing: StaffGroup[];
  editing?: StaffGroup | null;
  hidden?: StaffGroup[];
  /** Son 5 dakikada silinen gruplar (sayfa yenilense de sunucudan gelir). */
  deleted?: DeletedGroupRow[];
  onAdd: (id: StaffGroup) => void;
  onRename: (from: StaffGroup, to: StaffGroup) => void;
  onRestore?: (id: StaffGroup) => void;
  onRestoreDeleted?: (id: StaffGroup) => void;
  onTransfer?: (from: StaffGroup, to: StaffGroup) => Promise<void>;
  onMerge?: (from: StaffGroup, to: StaffGroup) => Promise<void>;
  onClose: () => void;
}) {
  const builtin = Boolean(editing && isBuiltinStaffGroup(editing));
  const [name, setName] = useState(() => (editing ? staffGroupMeta(editing).label : ""));
  const [err, setErr] = useState("");
  const [target, setTarget] = useState<StaffGroup | "">("");
  const [busy, setBusy] = useState(false);
  const targets = existing.filter(g => g !== editing);

  /** Personelin tamamını hedef gruba taşır; birleştirmede kaynak grubun tanımı da silinir. */
  async function move(kind: "transfer" | "merge") {
    if (!editing || !target || busy) return;
    const fromLabel = staffGroupMeta(editing).label;
    const toLabel = staffGroupMeta(target).label;
    const message = kind === "merge"
      ? `"${fromLabel}" grubu "${toLabel}" ile birleştirilsin mi?\n\nTüm personel ve nöbet sütunları "${toLabel}" grubuna taşınır; "${fromLabel}" grubu silinir. Bu işlem geri alınamaz.`
      : `"${fromLabel}" grubundaki tüm personel "${toLabel}" grubuna taşınsın mı?\n\nGrup tanımı ve nöbet sütunları yerinde kalır.`;
    const confirmed = await confirmDialog({
      title: kind === "merge" ? "Grupları birleştir" : "Personeli taşı",
      message,
      confirmLabel: kind === "merge" ? "Birleştir" : "Taşı",
      danger: kind === "merge",
    });
    if (!confirmed) return;
    setBusy(true); setErr("");
    try {
      if (kind === "merge") await onMerge?.(editing, target);
      else await onTransfer?.(editing, target);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Taşıma yapılamadı.");
    } finally {
      setBusy(false);
    }
  }
  function submit() {
    const preview = cleanCustomLabel(name);
    if (!preview) { setErr("Grup adı en az 2 karakter olmalıdır."); return; }
    // Aynı adla başka grup varsa (büyük/küçük harf ve Türkçe duyarsız) reddedilir.
    const lower = preview.toLocaleLowerCase("tr");
    if (existing.some(g => g !== editing && staffGroupMeta(g).label.toLocaleLowerCase("tr") === lower)) {
      setErr("Bu adla başka bir nöbet grubu var. Farklı bir ad seçin.");
      return;
    }
    if (editing) {
      const target = builtin ? preview : makeCustomGroup(preview);
      if (target === editing || (builtin && preview === staffGroupMeta(editing).label)) { onClose(); return; }
      onRename(editing, target);
    } else {
      const id = makeCustomGroup(preview);
      if (!id) { setErr("Grup adı en az 2 karakter olmalıdır."); return; }
      onAdd(id);
    }
    onClose();
  }
  const preview = cleanCustomLabel(name);
  const dup = !editing && existing.some(g => staffGroupMeta(g).label.toLocaleLowerCase("tr") === preview.toLocaleLowerCase("tr"));
  return (
    <Modal title={editing
      ? <><Pencil className="w-4 h-4 text-sky-300" /> {builtin ? "Nöbet Grubunu Düzenle" : "Özel Nöbet Grubunu Düzenle"}</>
      : <><Plus className="w-4 h-4 text-rose-300" /> Özel Nöbet Grubu Ekle</>} onClose={onClose}>
      <div className="space-y-4">
        <Field label="Grup adı">
          <TextInput
            value={name}
            autoFocus
            maxLength={30}
            placeholder="örn. Anestezi Teknikerleri"
            onChange={e => { setName(e.target.value); setErr(""); }}
            onKeyDown={e => e.key === "Enter" && submit()}
          />
        </Field>
        <div>
          <div className="text-white/50 text-[10px] font-bold uppercase tracking-wider mb-1.5">Hızlı seçim</div>
          <div className="flex flex-wrap gap-1.5">
            {GROUP_SUGGESTIONS.map(t => (
              <button key={t} type="button" onClick={() => { setName(t); setErr(""); }}
                className="px-2.5 py-1 rounded-lg border border-white/10 bg-white/[.04] text-white/60 hover:text-white hover:border-white/30 text-[11px] font-semibold transition cursor-pointer">
                {t}
              </button>
            ))}
          </div>
        </div>
        {dup && <p className="text-amber-300/90 text-[11px]">Bu adla bir grup zaten var; ekleyince o gruba geçilir.</p>}
        {editing && (onTransfer || onMerge) && (
          <div className="rounded-xl border border-white/10 bg-white/[.04] p-3 space-y-2">
            <div className="text-white/50 text-[10px] font-bold uppercase tracking-wider">Toplu taşıma</div>
            <div className="flex flex-wrap items-center gap-2">
              <SelectInput
                aria-label="Hedef grup"
                className="flex-1 min-w-[170px]"
                value={target}
                disabled={busy}
                onChange={e => { setTarget(e.target.value as StaffGroup | ""); setErr(""); }}
              >
                <option value="">Hedef grup seçin</option>
                {targets.map(g => <option key={g} value={g}>{staffGroupMeta(g).label}</option>)}
              </SelectInput>
              {onTransfer && (
                <Btn variant="primary" onClick={() => move("transfer")} disabled={!target || busy}>
                  <ArrowRightLeft className="w-3.5 h-3.5" /> Personeli taşı
                </Btn>
              )}
              {!builtin && onMerge && (
                <Btn variant="danger" onClick={() => move("merge")} disabled={!target || busy}>
                  <GitMerge className="w-3.5 h-3.5" /> Birleştir
                </Btn>
              )}
            </div>
            <p className="text-white/50 text-[11px] leading-relaxed">
              Taşıma, bu gruptaki tüm personeli tek işlemde hedefe geçirir; kaynak grup boş kalır ve silinebilir.
              {!builtin && onMerge ? " Birleştirme personelle birlikte nöbet sütunlarını da taşır ve bu grubu siler." : ""}
            </p>
          </div>
        )}
        {err && <p className="text-rose-300 text-[11px]" role="alert">{err}</p>}
        {!editing && deleted.length > 0 && (
          <div className="rounded-xl border border-white/10 bg-white/[.04] p-3">
            <div className="text-white/50 text-[10px] font-bold uppercase tracking-wider mb-2">Son silinen gruplar</div>
            <div className="flex flex-wrap gap-1.5">
              {deleted.map(row => {
                const minutes = Math.max(1, Math.ceil(row.remainingMs / 60000));
                return (
                  <button
                    key={row.group}
                    type="button"
                    disabled={!onRestoreDeleted}
                    onClick={() => { onRestoreDeleted?.(row.group); onClose(); }}
                    title={`${minutes} dakika içinde geri yüklenebilir${row.columns ? `; ${row.columns} nöbet sütunu geri gelir` : ""}`}
                    className="px-2.5 py-1 rounded-lg border border-white/15 bg-white/[.05] text-white/70 hover:text-white hover:border-white/30 text-[11px] font-semibold transition cursor-pointer disabled:opacity-50 disabled:cursor-default"
                  >
                    {row.label} — geri yükle ({minutes} dk, {row.columns} sütun)
                  </button>
                );
              })}
            </div>
            <p className="text-white/50 text-[10px] mt-2 leading-relaxed">
              Silinen gruplar ve nöbet sütunları 5 dakika boyunca burada durur; süre dolunca listeden kendiliğinden kalkar.
            </p>
          </div>
        )}
        {!editing && hidden.length > 0 && onRestore && (
          <div className="rounded-xl border border-white/10 bg-white/[.04] p-3">
            <div className="text-white/50 text-[10px] font-bold uppercase tracking-wider mb-2">Gizlenen gruplar</div>
            <div className="flex flex-wrap gap-1.5">
              {hidden.map(g => (
                <button key={g} type="button" onClick={() => { onRestore(g); onClose(); }}
                  className="px-2.5 py-1 rounded-lg border border-white/15 bg-white/[.05] text-white/70 hover:text-white hover:border-white/30 text-[11px] font-semibold transition cursor-pointer">
                  {staffGroupMeta(g).label} — geri aç
                </button>
              ))}
            </div>
          </div>
        )}
        <p className="text-white/50 text-[11px] leading-relaxed">
          {editing
            ? builtin
              ? "Yerleşik grubun görünen adı değişir; personel, nöbet sütunları ve puantaj aynı grupta kalır."
              : "Ad değişince personel, nöbet sütunları ve puantaj aynı grubu izlemeye devam eder; yeni ad her yerde görünür."
            : "Grup, sekmelerin yanında kendi nöbet çizelgesi ve puantajıyla açılır. Personeli Personel Yönetimi'nden bu gruba atarsınız."}
        </p>
        <div className="flex justify-end gap-2">
          <Btn onClick={onClose}>İptal</Btn>
          <Btn variant="primary" onClick={submit}><Check className="w-4 h-4" /> {editing ? "Kaydet" : "Ekle"}</Btn>
        </div>
      </div>
    </Modal>
  );
}
