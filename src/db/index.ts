import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

const databaseUrl = process.env.DATABASE_URL;

export const databaseConfigured = Boolean(databaseUrl);

const globalForDb = globalThis as typeof globalThis & {
  __arenaNextJsPostgresqlPool?: Pool;
};

export const pool =
  globalForDb.__arenaNextJsPostgresqlPool ??
  new Pool({
    connectionString: databaseUrl,
  });

/**
 * Boştaki (idle) bir bağlantı hata verdiğinde `pg` havuzu `error` olayı yayar.
 * Bu olayın bir yakalayıcısı yoksa hata `uncaughtException` olarak fırlar ve
 * tüm panel süreci düşer — Windows taşınabilir kurulumda (bilgisayar uykuya
 * geçtiğinde, PostgreSQL panel tarafından durdurulup yeniden başlatıldığında)
 * kullanıcı "kişiye ulaşılamıyor" ekranı görür.
 *
 * Havuz kendi içinde bozuk bağlantıyı kapatıp yenisini oluşturur; burada tek
 * yaptığımız hatayı günlüğe yazmak. Yakalayıcı yalnızca havuz bu modülde
 * ilk kez kurulduğunda eklenir; geliştirme modunda global değişkenden gelen
 * havuzda dinleyici zaten bağlıdır (çift kayıt olmaz).
 */
if (!globalForDb.__arenaNextJsPostgresqlPool) {
  pool.on("error", (error) => {
    console.error(
      "[db] Boştaki veritabanı bağlantısında hata (bağlantı havuzu kendini toparlar):",
      error instanceof Error ? error.message : error,
    );
  });
}

if (process.env.NODE_ENV !== "production") {
  globalForDb.__arenaNextJsPostgresqlPool = pool;
}

export const db = drizzle(pool);
