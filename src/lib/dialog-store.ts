/**
 * Uygulama içi onay/bilgi/girdi penceresinin durumu. Tarayıcının window.confirm /
 * window.alert / window.prompt kutuları yerine tek bir pencere kullanılır; bu
 * modül React'ten bağımsızdır, böylece ui-kit ve testler de aynı durumu okuyabilir.
 */
export type DialogRequest = {
  kind: "confirm" | "alert" | "prompt";
  title?: string;
  /** Satır sonları korunur (whitespace-pre-line). */
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Yıkıcı işlemlerde onay düğmesi kırmızı, odak "Vazgeç" üzerinde başlar. */
  danger?: boolean;
  /** prompt: metin alanının etiketi (ekran okuyucu ve görsel etiket). */
  inputLabel?: string;
  /** prompt: alanın başlangıç değeri. */
  defaultValue?: string;
  /** prompt: boş alan için ipucu metni. */
  placeholder?: string;
  /** prompt: uzun metinler için çok satırlı alan; metnin tamamı görünür. */
  multiline?: boolean;
};

/** Onay/bilgi penceresi boolean, girdi penceresi metin ya da vazgeç (null) döner. */
export type DialogResult = boolean | string | null;

export type DialogEntry = DialogRequest & { resolve: (value: DialogResult) => void };

let current: DialogEntry | null = null;
const queue: DialogEntry[] = [];
const subscribers = new Set<() => void>();

function emit() {
  subscribers.forEach((notify) => notify());
}

export function subscribeDialogs(notify: () => void) {
  subscribers.add(notify);
  return () => { subscribers.delete(notify); };
}

export function getCurrentDialog() {
  return current;
}

/** Modal'ın Esc ile kapanmasını engellemek için: üstte onay penceresi var mı? */
export function isDialogOpen() {
  return current !== null;
}

/** Pencereyi kapatır; sırada bekleyen istek varsa onu açar. */
export function closeDialog(value: DialogResult) {
  const done = current;
  current = queue.shift() ?? null;
  done?.resolve(value);
  emit();
}

/** İsteği kuyruğa alır; pencere kapandığında sonuç değeri döner. */
export function openDialog(request: DialogRequest): Promise<DialogResult> {
  return new Promise((resolve) => {
    const entry: DialogEntry = { ...request, resolve };
    if (current) queue.push(entry);
    else { current = entry; emit(); }
  });
}
