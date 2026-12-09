"use client";
import { useEffect } from "react";

/**
 * Tek global duyuru bölgesi için basit yayın kanalı.
 *
 * Sayfalar görsel bildirimlerini kendi yerlerinde gösterir; ekran okuyucu
 * kullanıcıları için aynı metin buradan tek bir aria-live bölgesine gider.
 * Böylece her sayfada ayrı canlı bölge oluşmaz ve mesaj iki kez okunmaz.
 */
type Listener = (message: string) => void;

const listeners = new Set<Listener>();

/** Mesajı global duyuru bölgesine gönderir. Boş metin yok sayılır. */
export function announce(message: string) {
  const text = message.trim();
  if (!text) return;
  listeners.forEach(listener => listener(text));
}

/** Global duyuru bölgesini mesajlara bağlar. Temizleyici döndürür. */
export function subscribeAnnouncements(listener: Listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Mesaj değiştiğinde global duyuru bölgesine bildirir. */
export function useAnnouncement(message: string | null | undefined) {
  useEffect(() => {
    if (message) announce(message);
  }, [message]);
}
