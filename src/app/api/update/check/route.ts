import { checkForUpdates } from "@/lib/server/update";
import { denyCrossOrigin } from "@/lib/server/guard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function message(error: unknown): string {
  return error instanceof Error ? error.message : "Güncelleme denetlenemedi.";
}

/**
 * Güncelleme beslemesini sunucu tarafında okur. Adres istemciden alınmaz;
 * yalnızca `P26_UPDATE_FEED` veya derlemeye gömülü varsayılan kullanılır.
 */
export async function POST(request: Request) {
  // Yabancı kaynaktan yazma/silme istekleri reddedilir (CSRF).
  const denied = denyCrossOrigin(request);
  if (denied) return denied;
  try {
    const result = await checkForUpdates();
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: message(error) }, { status: 502, headers: { "cache-control": "no-store" } });
  }
}
