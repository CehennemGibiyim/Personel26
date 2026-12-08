/**
 * Uygulama içi onay/bilgi penceresinin durumu. Tarayıcının window.confirm /
 * window.alert kutuları yerine tek bir pencere kullanılır; bu modül React'ten
 * bağımsızdır, böylece ui-kit ve testler de aynı durumu okuyabilir.
 */
export type DialogRequest = {
  kind: "confirm" | "alert";
  title?: string;
  /** Satır sonları korunur (whitespace-pre-line). */
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Yıkıcı işlemlerde onay düğmesi kırmızı, odak "Vazgeç" üzerinde başlar. */
  danger?: boolean;
};

export type DialogEntry = DialogRequest & { resolve: (value: boolean) => void };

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
export function closeDialog(value: boolean) {
  const done = current;
  current = queue.shift() ?? null;
  done?.resolve(value);
  emit();
}

/** İsteği kuyruğa alır; pencere kapandığında onay (true) / vazgeç (false) döner. */
export function openDialog(request: DialogRequest): Promise<boolean> {
  return new Promise((resolve) => {
    const entry: DialogEntry = { ...request, resolve };
    if (current) queue.push(entry);
    else { current = entry; emit(); }
  });
}
