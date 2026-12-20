/**
 * Kümeleme/dizinleme yardımcıları — **lineer** tek geçiş.
 *
 * Neden ayrı modül: hem sunucu (`src/lib/server/*`) hem dışa aktarım hem de
 * tarayıcı köprüsü bu yardımcılara ihtiyaç duyuyor; çekirdek modüle bağımlılık
 * döngüsü oluşturmadan kullanılabilmeleri için yaprak modülde duruyorlar.
 *
 * Paneldeki sıcak yolların bir kısmı `liste.filter(x => x.id === …)` ile
 * **eşleşme başına tam liste** tarıyordu. 260 kişilik bir servtte görünmüyor
 * (ölçüldü: puantaj dışa aktarımı 0,54 s), ama aynı kod kişi × gün × satır
 * sayısıyla çarpıyor: 5.000 kişilik bir hastanede dakikalar yerine saniyeler.
 */

/** Satırları anahtara göre gruplar; gruplar kaynak sırasını korur. */
export function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const list = out.get(k);
    if (list) list.push(row);
    else out.set(k, [row]);
  }
  return out;
}

/**
 * `Array.prototype.find` anlamıyla **ilk** eşleşmeyi tutan dizin.
 *
 * Tekrar eden anahtarlarda sonrakiler atılır — böylece `find` ile birebir
 * aynı satır döner ve dışa aktarım çıktısı bayt bayt değişmez.
 */
export function indexFirst<T>(rows: readonly T[], key: (row: T) => string): Map<string, T> {
  const out = new Map<string, T>();
  for (const row of rows) {
    const k = key(row);
    if (!out.has(k)) out.set(k, row);
  }
  return out;
}
