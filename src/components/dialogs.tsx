"use client";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Info, X } from "lucide-react";
import { cx } from "@/components/ui-kit";
import {
  closeDialog, getCurrentDialog, openDialog, subscribeDialogs,
  type DialogEntry, type DialogRequest,
} from "@/lib/dialog-store";

/**
 * window.confirm yerine: uygulama içinde, odak tuzağı ve Esc desteğiyle açılan
 * onay penceresi. Onaylanırsa true, vazgeçilirse/Esc ile kapanırsa false döner.
 */
export function confirmDialog(options: Omit<DialogRequest, "kind"> | string): Promise<boolean> {
  const request = typeof options === "string" ? { message: options } : options;
  return openDialog({ ...request, kind: "confirm" });
}

/** window.alert yerine: tek düğmeli bilgi penceresi. */
export function alertDialog(options: Omit<DialogRequest, "kind"> | string): Promise<boolean> {
  const request = typeof options === "string" ? { message: options } : options;
  return openDialog({ ...request, kind: "alert" });
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Onay/bilgi penceresini çizen tek bileşen. Uygulama kökünde bir kez yer alır;
 * istekler `confirmDialog` / `alertDialog` ile gelir.
 *
 * Erişilebilirlik: role="alertdialog", aria-modal, başlık/açıklama bağlantısı,
 * açılışta odak taşıma, Tab/Shift+Tab tuzağı, Esc ile kapatma ve kapanışta
 * odağı açan öğeye geri verme.
 */
export function DialogHost() {
  const [entry, setEntry] = useState<DialogEntry | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const restoreRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const sync = () => setEntry(getCurrentDialog());
    sync();
    return subscribeDialogs(sync);
  }, []);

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

  useEffect(() => {
    if (!entry) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // Modal da Esc dinliyor; onay penceresi açıkken yalnızca bu kapanmalı.
        event.preventDefault();
        event.stopPropagation();
        closeDialog(false);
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
  const confirmLabel = entry.confirmLabel ?? (alert ? "Tamam" : "Onayla");
  const confirmOnFocus = !entry.danger || alert;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-[fadeIn_.15s_ease]"
      data-dialog={entry.kind}
      onMouseDown={(event) => { if (event.target === event.currentTarget) closeDialog(false); }}
    >
      <div
        ref={panelRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="p26-dialog-title"
        aria-describedby="p26-dialog-message"
        className="panel w-full max-w-md max-h-[90vh] overflow-y-auto shadow-2xl shadow-black/50 animate-[popIn_.18s_ease]"
      >
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-white/10">
          <h2 id="p26-dialog-title" className="text-white font-semibold text-xs flex items-center gap-2">
            {entry.danger && !alert
              ? <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
              : <Info className="w-4 h-4 text-sky-300 shrink-0" />}
            {entry.title ?? (alert ? "Bilgi" : "Onay gerekli")}
          </h2>
          <button
            type="button"
            aria-label="Pencereyi kapat"
            onClick={() => closeDialog(false)}
            className="text-white/40 hover:text-white transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 space-y-4">
          <p id="p26-dialog-message" className="text-white/75 text-xs leading-relaxed whitespace-pre-line">{entry.message}</p>
          <div className="flex justify-end gap-2">
            {!alert && (
              <button
                type="button"
                data-dialog-action="cancel"
                data-autofocus={entry.danger ? "" : undefined}
                onClick={() => closeDialog(false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-white/80 hover:bg-white/12 hover:text-white hover:border-white/25 transition active:scale-[.97] cursor-pointer"
              >
                {entry.cancelLabel ?? "Vazgeç"}
              </button>
            )}
            <button
              type="button"
              data-dialog-action="confirm"
              data-autofocus={confirmOnFocus ? "" : undefined}
              onClick={() => closeDialog(true)}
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
