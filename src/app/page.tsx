import { connection } from "next/server";
import { cookies } from "next/headers";
import { ensureSeeded, getBootstrap, ensureDailyBackup } from "@/lib/server/core";
import AppShell, { type BootstrapPayload } from "@/components/AppShell";
import BrowserDbGate from "@/components/BrowserDbGate";
import AdminGate from "@/components/AdminGate";
import { hasValidSessionFromToken, isAuthEnabled } from "@/lib/server/admin";
import { ADMIN_COOKIE } from "@/lib/admin-auth";

/**
 * GitHub Pages (statik) derlemesinde veritabanı tarayıcıda çalışır:
 * sayfa sunucuda veri çekmez, panel hazır olduğunda istemci `/api/bootstrap`
 * çağrısını tarayıcı içindeki köprüden yapar.
 */
const BROWSER_DB = process.env.NEXT_PUBLIC_P26_BROWSER_DB === "1";

export default async function Home() {
  if (BROWSER_DB) {
    return (
      <BrowserDbGate>
        {/* Köprü modunda kararı src/lib/browser-db/bridge.ts verir; bu kapı
            yalnızca giriş ekranını gösterir (veritabanı zaten bu tarayıcıda). */}
        <AdminGate>
          <AppShell />
        </AdminGate>
      </BrowserDbGate>
    );
  }

  // Sunuculu sürüm: veri her istekte tazelenir (statik üretim yerine istek anında).
  await connection();

  // Yönetici kilidi tanımlıysa ve çerez yoksa sayfanın sunucu tarafında veri
  // yüklemesini kesiyoruz: `/api/*` zaten src/proxy.ts ile korumalı, ama bu
  // sayfadaki SSR yüklemesi proxy'den geçmediği için tek istisnadır.
  const cookieStore = await cookies();
  const authEnabled = await isAuthEnabled();
  const authorized = await hasValidSessionFromToken(cookieStore.get(ADMIN_COOKIE)?.value ?? null);

  // Sunucu tarafında veriyi hazırla; olası bir hata sayfayı düşürmesin —
  // istemci tarafı yedek yükleme (loadBootstrap) devreye girer.
  let data: BootstrapPayload | undefined;
  if (authorized) {
    try {
      await ensureSeeded();
      ensureDailyBackup().catch(() => {});
      const boot = await getBootstrap();
      const now = new Date();
      data = {
        ...(boot as unknown as BootstrapPayload),
        today: { year: now.getFullYear(), month: now.getMonth() },
      };
    } catch {
      data = undefined;
    }
  }
  return (
    <AdminGate initial={{ enabled: authEnabled, authenticated: !authEnabled || authorized }}>
      <AppShell initialData={data} />
    </AdminGate>
  );
}
