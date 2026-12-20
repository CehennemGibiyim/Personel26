"use client";
import { useState } from "react";
import { Printer } from "lucide-react";
import { Modal, Btn, TextArea } from "@/components/ui-kit";

export type PrintSection = { key: string; label: string; desc: string };

/** Birim+ay için saklanan seçimler ve dipnot (modül yalnızca istemcide açılır). */
function readSaved(storageKey: string): { values: Record<string, boolean>; note: string } {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) {
      const p = JSON.parse(saved);
      if (p && typeof p === "object") {
        return {
          values: p.values && typeof p.values === "object" ? p.values : {},
          note: typeof p.note === "string" ? p.note : "",
        };
      }
    }
  } catch { /* yok say */ }
  return { values: {}, note: "" };
}

/**
 * Yazdırma öncesi seçim penceresi:
 * çıktıya girecek bölümler + isteğe bağlı dipnot.
 * Seçimler ve dipnot, birim+ay bazında hatırlanır (localStorage).
 */
export default function PrintOptionsModal({
  title = "Yazdırma öncesi seçim",
  sections,
  storageKey,
  notePlaceholder = "Bu aya ait açıklama veya dipnot yazın…",
  noteHint,
  onConfirm,
  onClose,
}: {
  title?: string;
  sections: PrintSection[];
  storageKey: string;
  notePlaceholder?: string;
  noteHint?: string;
  onConfirm: (values: Record<string, boolean>, note: string) => void;
  onClose: () => void;
}) {
  const [values, setValues] = useState<Record<string, boolean>>(
    () => ({ ...Object.fromEntries(sections.map(s => [s.key, true])), ...readSaved(storageKey).values })
  );
  const [note, setNote] = useState(() => readSaved(storageKey).note);

  function confirm() {
    try { localStorage.setItem(storageKey, JSON.stringify({ values, note })); } catch { /* yok say */ }
    onConfirm(values, note);
  }

  return (
    <Modal
      title={<><Printer className="w-4 h-4 text-amber-400" /> {title}</>}
      description="Çıktıda görmek istediğiniz bölümleri seçin."
      onClose={onClose}
    >
      <div className="space-y-3">

        {sections.map(s => (
          <label
            key={s.key}
            className={`flex items-start gap-3 rounded-xl border px-3.5 py-3 cursor-pointer transition ${
              values[s.key]
                ? "bg-sky-500/[.08] border-sky-400/40"
                : "bg-white/[.04] border-white/10 hover:border-white/25"
            }`}
          >
            <input
              type="checkbox"
              checked={values[s.key] ?? true}
              onChange={e => setValues(v => ({ ...v, [s.key]: e.target.checked }))}
              className="accent-sky-400 mt-0.5"
            />
            <span>
              <span className="block text-white text-xs font-bold">{s.label}</span>
              <span className="block text-white/50 text-[11px]">{s.desc}</span>
            </span>
          </label>
        ))}

        <div>
          <div className="text-white/50 text-[11px] font-medium uppercase tracking-wider mb-1.5">Dipnot</div>
          <TextArea
            aria-label="Yazdırma dipnotu"
            value={note}
            onChange={e => setNote(e.target.value)}
            placeholder={notePlaceholder}
            className="min-h-[84px]"
          />
          {noteHint && <p className="text-white/50 text-[10px] mt-1">{noteHint}</p>}
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Btn onClick={onClose}>İptal</Btn>
          <Btn variant="primary" onClick={confirm}><Printer className="w-4 h-4" /> Önizlemeyi aç</Btn>
        </div>
      </div>
    </Modal>
  );
}
