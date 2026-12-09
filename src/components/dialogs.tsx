"use client";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { AlertTriangle, Info, X } from "lucide-react";
import { cx } from "@/components/ui-kit";
import {
  closeDialog, getCurrentDialog, openDialog, subscribeDialogs,
  type DialogEntry, type DialogRequest,
} from "@/lib/dialog-store";
import { lockBodyScroll, unlockBodyScroll } from "@/lib/scroll-lock";

/**
 * window.confirm yerine: uygulama içinde, odak tuzağı ve Esc desteğiyle açılan
 * onay penceresi. Onaylanırsa true, vazgeçilirse/Esc ile kapanırsa false döner.
 */
export function confirmDialog(options: Omit<DialogRequest, "kind"> | string): Promise<boolean> {
  const request = typeof options === "string" ? { message: options } : options;
  return openDialog({ ...request, kind: "confirm" }).then((value) => value === true);
}

/** window.alert yerine: tek düğmeli bilgi penceresi. */
export function alertDialog(options: Omit<DialogRequest, "kind"> | string): Promise<boolean> {
  const request = typeof options === "string" ? { message: options } : options;
  return openDialog({ ...request, kind: "alert" }).then((value) => value === true);
}

/**
 * window.prompt yerine: tek satırlık metin isteyen pencere. Metinle onaylanırsa
 * girilen değer (boş olabilir), vazgeçilirse/Esc ile kapanırsa null döner.
 */
export function promptDialog(options: Omit<DialogRequest, "kind">): Promise<string | null> {
  return openDialog({ ...options, kind: "prompt" }).then((value) => (typeof value === "string" ? value : null));
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Onay/bilgi/girdi penceresini çizen tek bileşen. Uygulama kökünde bir kez yer alır;
 * istekler `confirmDialog` / `alertDialog` / `promptDialog` ile gelir.
 *
 * Erişilebilirlik: role="alertdialog" (girdi için role="dialog"), aria-modal,
 * başlık/açıklama bağlantısı, açılışta odak taşıma, Tab/Shift+Tab tuzağı,
 * Esc ile kapatma ve kapanışta odağı açan öğeye geri verme.
 */
export function DialogHost() {
  const [entry, setEntry] = useState<DialogEntry | null>(null);
  // Girdi penceresinde yazılan metin, ait olduğu istek ile birlikte tutulur;
  // yeni istek geldiğinde eski taslak kendiliğinden geçersiz olur.
  const [draft, setDraft] = useState<{ source: DialogEntry; value: string } | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const areaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const sync = () => setEntry(getCurrentDialog());
    sync();
    return subscribeDialogs(sync);
  }, []);

  // Pencere açıkken arkadaki sayfa kaydırılmaz; kapanınca kaydırma geri gelir.
  // Kuyruktaki pencere devralırken kilit kapanıp açılmaz (open sabit kalır).
  const open = entry !== null;
  useEffect(() => {
    if (!open) return;
    lockBodyScroll();
    return unlockBodyScroll;
  }, [open]);

  useEffect(() => {
    if (!entry) return;
    restoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    const target = panel?.querySelector<HTMLElement>("[data-autofocus]")
      ?? panel?.querySelector<HTMLElement>(FOCUSABLE);
    target?.focus();
    return () => {
      const previous = restoreRef.current;
      if (previous && previous.isConnected) previous.focus();
    };
  }, [entry]);

  const text = draft && draft.source === entry ? draft.value : (entry?.defaultValue ?? "");
  const cancel = () => closeDialog(entry?.kind === "prompt" ? null : false);
  const submit = () => closeDialog(entry?.kind === "prompt" ? text : true);

  // Çok satırlı alan içeriğe göre büyür; uzun metnin tamamı kaydırmadan görünür,
  // pencere sınırı aşılırsa panelin kendisi kaydırılır.
  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    area.style.height = "auto";
    // +2: kenarlık payı; böylece içerik alanın içine tam sığar.
    area.style.height = `${area.scrollHeight + 2}px`;
  }, [text, entry]);

  useEffect(() => {
    if (!entry) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // Modal da Esc dinliyor; onay penceresi açıkken yalnızca bu kapanmalı.
        event.preventDefault();
        event.stopPropagation();
        closeDialog(entry.kind === "prompt" ? null : false);
        return;
      }
      if (event.key !== "Tab") return;
      const panel = panelRef.current;
      const items = [...(panel?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!panel?.contains(active)) { event.preventDefault(); first.focus(); return; }
      if (event.shiftKey && active === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [entry]);

  if (!entry) return null;
  const alert = entry.kind === "alert";
  const prompt = entry.kind === "prompt";
  const confirmLabel = entry.confirmLabel ?? (alert ? "Tamam" : "Onayla");
  const confirmOnFocus = prompt || !entry.danger || alert;
  const title = entry.title ?? (alert ? "Bilgi" : prompt ? "Girdi gerekli" : "Onay gerekli");

  function onInputKeyDown(event: ReactKeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    if (event.key !== "Enter") return;
    // Çok satırlı alanda Enter yeni satır açar; göndermek için Ctrl/Cmd+Enter.
    if (event.currentTarget instanceof HTMLTextAreaElement && !event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    submit();
  }

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-[fadeIn_.15s_ease]"
      data-dialog={entry.kind}
      onMouseDown={(event) => { if (event.target === event.currentTarget) cancel(); }}
    >
      <div
        ref={panelRef}
        role={prompt ? "dialog" : "alertdialog"}
        aria-modal="true"
        aria-labelledby="p26-dialog-title"
        aria-describedby="p26-dialog-message"
        className={cx(
          "panel w-full max-h-[90vh] overflow-y-auto shadow-2xl shadow-black/50 animate-[popIn_.18s_ease]",
          prompt && entry.multiline ? "max-w-2xl" : "max-w-md"
        )}
      >
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-white/10">
          <h2 id="p26-dialog-title" className="text-white font-semibold text-xs flex items-center gap-2">
            {entry.danger && !alert
              ? <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
              : <Info className="w-4 h-4 text-sky-300 shrink-0" />}
            {title}
          </h2>
          <button
            type="button"
            aria-label="Pencereyi kapat"
            data-modal-close=""
            onClick={cancel}
            className="inline-flex h-8 w-8 -mr-1 shrink-0 items-center justify-center rounded-lg text-white/40 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 space-y-4">
          <p id="p26-dialog-message" className="text-white/75 text-xs leading-relaxed whitespace-pre-line">{entry.message}</p>
          {prompt && (
            <div>
              <label htmlFor="p26-dialog-input" className="text-white/50 text-[11px] font-medium uppercase tracking-wider block mb-1.5">
                {entry.inputLabel ?? "Metin"}
              </label>
              {entry.multiline ? (
                <textarea
                  id="p26-dialog-input"
                  ref={areaRef}
                  data-dialog-input=""
                  data-autofocus=""
                  rows={6}
                  spellCheck={false}
                  value={text}
                  placeholder={entry.placeholder}
                  onChange={(event) => setDraft({ source: entry, value: event.target.value })}
                  onKeyDown={onInputKeyDown}
                  className="w-full min-h-[9rem] resize-y overflow-hidden bg-white/[.07] border border-white/15 rounded-lg px-3 py-2 text-white text-xs leading-relaxed outline-none focus:border-sky-400/70 focus:ring-2 focus:ring-sky-500/20 transition placeholder:text-white/25"
                />
              ) : (
                <input
                  id="p26-dialog-input"
                  data-dialog-input=""
                  data-autofocus=""
                  type="text"
                  value={text}
                  placeholder={entry.placeholder}
                  onChange={(event) => setDraft({ source: entry, value: event.target.value })}
                  onKeyDown={onInputKeyDown}
                  className="w-full bg-white/[.07] border border-white/15 rounded-lg px-3 py-2 text-white text-xs outline-none focus:border-sky-400/70 focus:ring-2 focus:ring-sky-500/20 transition placeholder:text-white/25"
                />
              )}
            </div>
          )}
          <div className="flex justify-end gap-2">
            {!alert && (
              <button
                type="button"
                data-dialog-action="cancel"
                data-autofocus={entry.danger && !prompt ? "" : undefined}
                onClick={cancel}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-white/80 hover:bg-white/12 hover:text-white hover:border-white/25 transition active:scale-[.97] cursor-pointer"
              >
                {entry.cancelLabel ?? "Vazgeç"}
              </button>
            )}
            <button
              type="button"
              data-dialog-action="confirm"
              data-autofocus={confirmOnFocus && !prompt ? "" : undefined}
              onClick={submit}
              className={cx(
                "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium text-white shadow-lg transition active:scale-[.97] cursor-pointer",
                entry.danger
                  ? "border-rose-300/30 bg-rose-500/85 shadow-rose-950/40 hover:bg-rose-400"
                  : "border-sky-300/30 bg-sky-500/90 shadow-sky-950/40 hover:bg-sky-400"
              )}
            >
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
