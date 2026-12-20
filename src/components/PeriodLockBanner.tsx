"use client";
/**
 * Kilitli dönem şeridi (Puantaj ve Nöbet ekranlarının üstünde okunur).
 *
 * Kilit sunucuda uygulanır (423); bu şerit yalnızca "kaydetmiyor" sürprizini
 * işlem hatasıyla karşılaşmadan önce açıklar. Durum Paylaşılır önbellekten
 * gelir: Ayarlar → Dönem Kilidi değiştiğinde olay yayınlanır ve şerit
 * yeniden yükleme olmadan güncellenir (bkz. src/lib/period-lock-client.ts).
 */
import { LockKeyhole } from "lucide-react";
import { usePeriodLock } from "@/lib/period-lock-client";
import { periodLabel } from "@/lib/periods";

export default function PeriodLockBanner({ year, month }: { year: number; month: number }) {
  const { key, state, locked } = usePeriodLock(year, month);
  if (!locked || !key) return null;
  // Otomatik kural mı, elle mi kilitlenmiş — kullanıcıya doğru yol söylensin.
  const automatic = !(state?.locked ?? []).includes(key);
  return (
    <div
      className="flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-xs"
      style={{ background: "rgba(245,158,11,0.14)", border: "1px solid rgba(245,158,11,0.45)", color: "#f4b740" }}
      role="status"
    >
      <LockKeyhole size={14} />
      <b>{periodLabel(key)} dönemi kilitli.</b>
      <span>
        Kayıtları görüntüleyip dışa aktarabilirsiniz; değişiklik sunucu tarafından reddedilir.
        {automatic ? " Nedeni: geçmiş ayları otomatik kilitleme kuralı." : " Kilidi Ayarlar → Dönem Kilidi bölümünden kaldırabilirsiniz."}
      </span>
    </div>
  );
}
