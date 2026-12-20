"use client";
import {
  Children, cloneElement, isValidElement, useEffect, useId, useRef,
  type ReactElement, type ReactNode,
} from "react";
import Image from "next/image";
import { X, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { MONTHS } from "@/lib/shared";
import { useAvatarSrc } from "@/components/avatar-src";
import { isDialogOpen } from "@/lib/dialog-store";
import { lockBodyScroll, unlockBodyScroll } from "@/lib/scroll-lock";

export function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

// ─── Modal ───
export const MODAL_FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Modal paneli davranışı: açılışta odağı panele taşır, Tab/Shift+Tab tuzağı
 * kurar, Esc ile kapatır ve kapanışta odağı açan öğeye geri verir.
 *
 * Panel `data-modal-panel` taşımalıdır; böylece üst üste açılan panellerde
 * tuşları yalnızca en üstteki (sonuncu) işler. `active` false iken panel
 * kapalıdır: dinleyiciler ve odak taşıma devre dışı kalır. Panel açıkken
 * gövde kaydırması da kilitlenir.
 */
export function useModalPanel(onClose: () => void, active = true) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();

  // Panel açıkken arkadaki sayfa kaydırılmaz; kapanınca kaydırma geri gelir.
  useEffect(() => {
    if (!active) return;
    lockBodyScroll();
    return unlockBodyScroll;
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    const target = panel?.querySelector<HTMLElement>("[data-autofocus]")
      ?? panel?.querySelector<HTMLElement>(`[data-modal-body] ${MODAL_FOCUSABLE}`)
      ?? panel?.querySelector<HTMLElement>(MODAL_FOCUSABLE)
      ?? panel;
    target?.focus();
    return () => {
      if (previous && previous.isConnected) previous.focus();
    };
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const panel = panelRef.current;
      // Onay penceresi açıkken Esc/Tab yalnızca onu yönetir; alttaki modal kapanmaz.
      if (!panel || isDialogOpen()) return;
      // Üst üste açılan modallerde yalnızca en üstteki (sonuncu) tuşları işler.
      const panels = [...document.querySelectorAll<HTMLElement>("[data-modal-panel]")];
      if (panels[panels.length - 1] !== panel) return;
      if (event.key === "Escape") { event.preventDefault(); onClose(); return; }
      if (event.key !== "Tab") return;
      const items = [...panel.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE)];
      if (!items.length) { event.preventDefault(); panel.focus(); return; }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!panel.contains(active)) { event.preventDefault(); first.focus(); return; }
      if (event.shiftKey && active === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose, active]);

  return { panelRef, titleId };
}

/**
 * Panel biçimindeki modal.
 *
 * Erişilebilirlik: role="dialog" + aria-modal, başlık bağlantısı (aria-labelledby),
 * açılışta odağın panele taşınması, Tab/Shift+Tab tuzağı, Esc ile kapatma ve
 * kapanışta odağın açan öğeye geri verilmesi.
 */
export function Modal({ title, description, icon, onClose, children, wide }: {
  title: ReactNode; description?: ReactNode; icon?: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean;
}) {
  const { panelRef, titleId } = useModalPanel(onClose);
  const descriptionId = useId();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-[fadeIn_.15s_ease]" onClick={onClose}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        data-modal-panel=""
        className={cx(
          "panel max-h-[90vh] overflow-y-auto shadow-2xl shadow-black/50 animate-[popIn_.18s_ease] outline-none",
          wide ? "w-full max-w-3xl" : "w-full max-w-md"
        )}
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10 sticky top-0 bg-[#101827]/95 backdrop-blur z-10 rounded-t-2xl">
          <h2 id={titleId} className="text-white font-semibold text-xs flex items-center gap-2">{icon}{title}</h2>
          <button type="button" aria-label="Pencereyi kapat" data-modal-close="" onClick={onClose} className="inline-flex h-8 w-8 -mr-1 shrink-0 items-center justify-center rounded-lg text-white/50 hover:text-white hover:bg-white/10 transition cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        {description && <p id={descriptionId} className="px-5 pt-3 text-white/50 text-xs leading-relaxed">{description}</p>}
        <div className="p-5" data-modal-body="">{children}</div>
      </div>
    </div>
  );
}

// ─── Butonlar ───
export function Btn({ children, onClick, variant = "ghost", disabled, title, small }: {
  children: ReactNode; onClick?: () => void; variant?: "ghost" | "primary" | "danger" | "success" | "amber";
  disabled?: boolean; title?: string; small?: boolean;
}) {
  const styles = {
    ghost: "bg-white/5 hover:bg-white/12 border-white/10 text-white/80 hover:text-white",
    primary: "bg-sky-700/95 hover:bg-sky-600 border-sky-300/30 text-white on-dark shadow-lg shadow-sky-950/40",
    danger: "bg-rose-700/95 hover:bg-rose-600 border-rose-300/30 text-white on-dark",
    success: "bg-emerald-700/95 hover:bg-emerald-600 border-emerald-300/30 text-white on-dark",
    amber: "bg-amber-500/85 hover:bg-amber-400 border-amber-300/30 text-amber-950",
  }[variant];
  return (
    <button
      onClick={onClick} disabled={disabled} title={title}
      className={cx(
        "inline-flex items-center gap-1.5 rounded-lg border font-medium transition active:scale-[.97] disabled:opacity-40 disabled:pointer-events-none",
        small ? "px-2.5 py-1.5 text-xs" : "px-3 py-1.5 text-xs",
        styles
      )}
    >
      {children}
    </button>
  );
}

// ─── Form elemanları ───
/**
 * Etiketli form alanı.
 *
 * **Neden `htmlFor`:** eski hâlinde `<label>` ile alan yan yana duruyordu ama
 * aralarında bağ yoktu (`htmlFor`/`id` yok, `<label>` alanı sarmıyordu).
 * Sonuçta ekran okuyucu alanı "metin düzenleme / açılır liste" diye
 * anons ediyordu ve etikete tıklayınca alana odaklanmıyordu — paneldeki
 * 50'den fazla form alanının tamamı etkileniyordu (WCAG 1.3.1 / 3.3.2 / 4.1.2).
 *
 * Tek çocuk varsa onun `id`'si üstlenilir (çocukta zaten `id` varsa o
 * kullanılır), yoksa `useId()` ile üretilir. Birden fazla kontrol içeren
 * (düğme/ON-OFF grupları) alanlar için `as="group"` verilir: o durumda
 * `<label>` yerine `role="group" + aria-label` kullanılır — bir etiketi
 * aynı anda birkaç kontrole bağlamak doğru değildir.
 */
/** Etiket doğrudan bağlanamayan kabı/öğeyi tanımlar (id bunlara yapışmaz). */
const NON_LABELABLE_TAGS = new Set([
  "div", "span", "p", "section", "article", "ul", "ol", "li", "table", "tbody",
  "tr", "td", "button", "a", "label", "fieldset", "datalist",
]);

export function Field({ label, children, hint, as }: {
  label: string; children: ReactNode; hint?: string; as?: "group";
}) {
  const autoId = useId();
  const single = isValidElement(children) && Children.count(children) === 1;
  // Etiket yalnızca gerçek bir form alanına bağlanabilir; `<div>` gibi
  // sarmalayıcıya verilen `id` `label[for]` bağını boşa çıkarır. Bu durumda
  // alan topluluğu `role="group"` olarak adlandırılır.
  const childType = single ? (children as ReactElement).type : null;
  const labelable = single && !(typeof childType === "string" && NON_LABELABLE_TAGS.has(childType));
  const existingId = labelable ? (children.props as { id?: unknown }).id : undefined;
  const controlId = typeof existingId === "string" && existingId ? existingId : autoId;

  if (as === "group" || !labelable) {
    return (
      <div role="group" aria-label={label}>
        <span aria-hidden="true" className="text-white/50 text-[11px] font-medium uppercase tracking-wider block mb-1.5">{label}</span>
        {children}
        {hint && <p className="text-white/50 text-[10px] mt-1">{hint}</p>}
      </div>
    );
  }

  return (
    <div>
      <label htmlFor={controlId} className="text-white/50 text-[11px] font-medium uppercase tracking-wider block mb-1.5">{label}</label>
      {single
        ? cloneElement(children as ReactElement<{ id?: string }>, { id: controlId })
        : children}
      {hint && <p className="text-white/50 text-[10px] mt-1">{hint}</p>}
    </div>
  );
}

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={cx(
        "w-full bg-white/[.07] border border-white/15 rounded-lg px-3 py-2 text-white text-xs outline-none focus:border-sky-400/70 focus:ring-2 focus:ring-sky-500/20 transition placeholder:text-white/50",
        props.className
      )}
    />
  );
}

export function SelectInput(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={cx(
        "w-full bg-white/[.07] border border-white/15 rounded-lg px-3 py-2 text-white text-xs outline-none focus:border-sky-400/70 transition [&>option]:bg-slate-900",
        props.className
      )}
    />
  );
}

export function TextArea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={cx(
        "w-full bg-white/[.07] border border-white/15 rounded-lg px-3 py-2 text-white text-xs outline-none focus:border-sky-400/70 focus:ring-2 focus:ring-sky-500/20 transition placeholder:text-white/50 min-h-[90px]",
        props.className
      )}
    />
  );
}

// ─── Profil fotoğrafı (yoksa baş harfler) ───
export function Avatar({ person, size = 36, className, ring }: {
  person: { id: string; name: string; hasAvatar?: boolean; avatarUpdatedAt?: string | null };
  size?: number; className?: string; ring?: boolean;
}) {
  // Fotoğraf adresi: sunuculu sürümde API, statik (GitHub Pages) sürümde
  // tarayıcı veritabanından üretilen blob adresi.
  const src = useAvatarSrc(person);
  const initials = person.name.split(/\s+/).filter(Boolean).map(x => x[0]).join("").slice(0, 2).toLocaleUpperCase("tr");
  return (
    <span
      className={cx(
        "inline-flex items-center justify-center overflow-hidden shrink-0 rounded-xl border border-white/10",
        !src && "bg-gradient-to-br from-sky-500/25 to-violet-500/25 text-white font-bold",
        ring && "ring-2 ring-sky-400/40",
        className
      )}
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.32)) }}
      title={person.name}
    >
      {src
        ? <Image src={src} alt={person.name} width={size} height={size} unoptimized className="w-full h-full object-cover" />
        : initials}
    </span>
  );
}

export function Badge({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold whitespace-nowrap", className)}>
      {children}
    </span>
  );
}

export function Spinner({ label = "Yükleniyor…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-white/50 text-xs">
      <Loader2 className="w-4 h-4 animate-spin" /> {label}
    </div>
  );
}

export function EmptyState({ icon, title, desc }: { icon?: ReactNode; title: string; desc?: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-14 text-center gap-2">
      <div className="text-white/50">{icon}</div>
      <div className="text-white/60 font-medium text-xs">{title}</div>
      {desc && <div className="text-white/50 text-xs max-w-xs">{desc}</div>}
    </div>
  );
}

// ─── Ay navigasyonu ───
// HİDRASYON GÜVENLİĞİ: render sırasında new Date() KULLANILMAZ.
// Sunucu ve istemci saatleri farklı olabilir; tarih yalnızca
// olay işleyicileri içinde okunur.
export function MonthNav({ year, month, onChange }: {
  year: number; month: number; onChange: (y: number, m: number) => void;
}) {
  function go(delta: number) {
    const d = new Date(year, month + delta, 1);
    onChange(d.getFullYear(), d.getMonth());
  }
  return (
    <div className="flex items-center gap-1 bg-white/[.06] border border-white/10 rounded-xl p-1">
      <button type="button" onClick={() => go(-1)} className="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 transition cursor-pointer" title="Önceki ay">
        <ChevronLeft className="w-4 h-4 pointer-events-none" />
      </button>
      <span className="px-3 py-1 rounded-lg text-xs font-bold text-white min-w-[104px] text-center select-none">
        {MONTHS[month]} {year}
      </span>
      <button type="button" onClick={() => go(1)} className="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 transition cursor-pointer" title="Sonraki ay">
        <ChevronRight className="w-4 h-4 pointer-events-none" />
      </button>
    </div>
  );
}

// ─── Onay diyaloğu (confirm yerine) ───
export function useConfirm() {
  const ref = useRef<{ resolve: (v: boolean) => void } | null>(null);
  return { ref };
}
