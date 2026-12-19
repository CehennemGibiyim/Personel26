/**
 * Basit kayan pencere hız sınırı (in-memory).
 *
 * Neden: `/personel` sorgu ekranı şifresiz çalışıyor;
 * TC Kimlik No tek başına bir kişiyi tanımladığı için, hız sınırı olmayan bir uç
 * TC denemesiyle (veya tek bir TC'nin nöbet/izin/puantaj geçmişinin toplu
 * çekilmesiyle) kötüye kullanılabilir. README bu korumayı uzun süredir
 * "hız sınırlı" diye tanımlıyordu; bu modül o sözü karşılıyor.
 *
 * Neden dışarıdan bir paket değil: panel iki yerde çalışıyor — Next.js sunucusu ve
 * GitHub Pages'te tarayıcı içi köprü (aynı route kodu). Bu yüzden Node'a özel API
 * (express-rate-limit, redis, `req.ip`) kullanılamaz; yalnızca saf JS ile yazılır.
 *
 * Yalnızca BAŞARISIZ denemeler sayılır (`peek` + `record`): meşru bir
 * yöneticinin ardışık başarılı işlemleri kilitlenmeye yol açmamalıdır.
 * `check` geriye uyum için okuma + kayıt yapar.
 *
 * Sınır bellekte tutulur, süreç yeniden başladığında sıfırlanır. Bu bilinçli bir
 * kabaca-önlem (davranış) tercihidir: çok kullanıcılı sunucu kurulumunda tek
 * süreç zaten varsayılıdır; dağıtık/çok süreçli kurulumda anahtar başına
 * sınırlama paylaşılır değildir ve orada ters vekil (nginx/Cloudflare) tarafında
 * yapılması daha doğrudur.
 */

export interface RateResult {
  allowed: boolean;
  /** `allowed: false` ise tekrar denemeye kadar geçmesi gereken saniye. */
  retryAfterSec: number;
  /** Pencere içinde kalan kullanım hakkı. */
  remaining: number;
}

export interface RateLimiter {
  /** Sayacı okur VE bir deneme kaydeder (geriye uyumlu davranış). */
  check(key: string): RateResult;
  /** Yalnızca okur: sınır aşılıp aşılmadığını söyler, sayaç büyütmez. */
  peek(key: string): RateResult;
  /** Yalnızca hatalı denemelerde çağrılır: sayacı bir ilerletir. */
  record(key: string): RateResult;
  /** Yalnız test/teşhis için: tüm sayaçları sıfırlar. */
  reset(): void;
}

/** Süreçte tutulan anahtar sayısı için üst sınır (bellek koruması). */
const MAX_KEYS = 5000;

/**
 * @param limit     pencere başına en fazla istek
 * @param windowMs  pencere uzunluğu (milisaniye)
 */
export function createRateLimiter(limit: number, windowMs: number): RateLimiter {
  const hits = new Map<string, number[]>();

  function evaluate(key: string, record: boolean): RateResult {
      const now = Date.now();
      const since = now - windowMs;
      let list = hits.get(key);
      if (list) {
        list = list.filter((t) => t > since);
        if (list.length) {
          hits.set(key, list);
        } else {
          // Pencere boşaldı: anahtarı bırak, aşağıdan taze olarak yeniden kurulur.
          hits.delete(key);
          list = undefined;
        }
      }
      if (!list) {
        if (!record) {
          // Sınır aşımı yok ve kayıt istenmedi: boş anahtar oluşturmadan dön.
          return { allowed: true, retryAfterSec: 0, remaining: limit };
        }
        // Sınır aşıldıysa en eski anahtarları düşür; bellek büyümeye devam etmesin.
        if (hits.size >= MAX_KEYS) {
          const oldest = [...hits.entries()].sort((a, b) => (a[1][a[1].length - 1] ?? 0) - (b[1][b[1].length - 1] ?? 0));
          for (const [k] of oldest.slice(0, Math.ceil(MAX_KEYS / 5))) hits.delete(k);
        }
        list = [];
        hits.set(key, list);
      }

      if (list.length >= limit) {
        const oldest = list[0];
        return {
          allowed: false,
          retryAfterSec: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
          remaining: 0,
        };
      }

      if (record) list.push(now);
      return { allowed: true, retryAfterSec: 0, remaining: Math.max(0, limit - list.length) };
    }

  return {
    /**
     * Okuma + kayıt. Yeni kod mümkünse `peek` + `record` ikilisini kullanmalı:
     * başarılı isteklerin de sayılması olağan kullanımda kilitlenmeye yol açar
     * (ör. 5 kez üst üste ayar kaydeden yönetici).
     */
    check: (key: string) => evaluate(key, true),
    peek: (key: string) => evaluate(key, false),
    record: (key: string) => evaluate(key, true),
    reset() {
      hits.clear();
    },
  };
}

/**
 * İstek sahibinin anahtarı.
 *
 * Sunucuda gerçek istemci IP'si yalnızca ters vekil `X-Forwarded-For` eklerse
 * bilinir; eklenmiyorsa tüm istekler aynı anahtarı paylaşır — bu, doğrudan
 * (tek kullanıcılı) Windows kurulumunda sınırı boşa harcamaz ama çok kullanıcılı
 * bir kurulumda vekil başlığına güvenmek zorunda olduğumuzu da gösterir.
 */
export function clientKey(request: Request, scope: string): string {
  const fwd = request.headers.get("x-forwarded-for") ?? "";
  const ip = fwd.split(",")[0]?.trim() || request.headers.get("x-real-ip")?.trim() || "yerel";
  return `${scope}:${ip}`;
}

/** Sayısal ortam değişkeni; tanımsız/geçersizse varsayılanı kullanır. */
export function envNumber(name: string, fallback: number): number {
  const raw = typeof process !== "undefined" ? process.env?.[name] : undefined;
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
