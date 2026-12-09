"use client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { subscribeAnnouncements } from "@/lib/announce";

/** Ekranda görünmez, tüm sayfalar için tek canlı bölge. */
const visuallyHidden: CSSProperties = {
  position: "absolute", width: 1, height: 1, margin: -1, padding: 0,
  overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: 0,
};

/**
 * Tüm sayfaların kaydetme, silme ve geri alma mesajlarını duyuran tek bölge.
 *
 * Aynı mesaj art arda gelse de ekran okuyucu yeniden okusun diye metin önce
 * boşaltılır, kısa bir beklemeden sonra yeniden yazılır.
 */
export default function GlobalAnnouncer() {
  const [text, setText] = useState("");
  const sequence = useRef(0);
  useEffect(() => subscribeAnnouncements(message => {
    const current = ++sequence.current;
    setText("");
    window.setTimeout(() => { if (sequence.current === current) setText(message); }, 60);
  }), []);
  return (
    <div
      data-global-announcer=""
      role="status"
      aria-live="polite"
      aria-atomic="true"
      style={visuallyHidden}
    >{text}</div>
  );
}
