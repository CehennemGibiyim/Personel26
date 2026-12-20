/**
 * Kontrast matematiği (WCAG 2.1 başarım ölçütü 1.4.3 / 1.4.11).
 *
 * Tek kaynakta dursun diye ayrıldı: statik denetçi (`test-a11y-contrast.mjs`)
 * CSS/JSX içindeki renk çiftlerini buradan ölçer, tarayıcı süiti de
 * (`test-a11y-contrast-browser.mjs`) aynı eşikleri kullanır.
 *
 * Renk çözücüler `rgb()/rgba()/hex/hsl()` ve `#rgb` biçimlerini tanır; saydam
 * renk, üst katmana `composite()` ile bindirilir — ekran okuyıcı değil,
 * piksel konuşuyoruz, yüzden alfa kaçınılmaz.
 */

/** "#070b14", "rgb(7 11 20)", "rgba(148,163,184,.14)", "hsl(217 91% 60%)" → [r,g,b,a] */
export function parseColor(input) {
  const value = String(input ?? "").trim().toLowerCase();
  if (!value || value === "transparent" || value === "none") return null;
  if (value === "currentcolor") return null;
  const hex = /^#([0-9a-f]{3,8})$/.exec(value);
  if (hex) {
    const h = hex[1];
    if (h.length === 3 || h.length === 4) {
      const r = parseInt(h[0] + h[0], 16), g = parseInt(h[1] + h[1], 16), b = parseInt(h[2] + h[2], 16);
      const a = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
      return [r, g, b, a];
    }
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1];
  }
  const fn = /^(rgba?|hsla?)\(([^)]+)\)$/.exec(value.replace(/\s+/g, " ").replace(/\s*([,/])\s*/g, "$1"));
  if (!fn) return null;
  const parts = fn[2].split("/").flatMap((chunk) => chunk.split(","));
  const nums = parts.map((part) => {
    if (part.endsWith("%")) return Number.parseFloat(part);
    return Number.parseFloat(part);
  });
  if (nums.some((n) => Number.isNaN(n))) return null;
  if (fn[1].startsWith("hsl")) {
    const [h, s, l] = nums;
    return [...hslToRgb(h, s, l), nums[3] === undefined ? 1 : nums[3]];
  }
  const [r, g, b] = nums;
  return [r, g, b, nums[3] === undefined ? 1 : nums[3]];
}

function hslToRgb(h, s, l) {
  const sat = s / 100, light = l / 100;
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const [r1, g1, b1] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x]
    : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
  const m = light - c / 2;
  return [(r1 + m) * 255, (g1 + m) * 255, (b1 + m) * 255].map((v) => Math.round(v));
}

/** Saydam ön rengi arka plana bindirir → [r,g,b] (alfa 1). */
export function composite(foreground, background) {
  const a = foreground[3];
  if (a >= 1) return [foreground[0], foreground[1], foreground[2], 1];
  const base = background ?? [255, 255, 255, 1];
  return [
    foreground[0] * a + base[0] * (1 - a),
    foreground[1] * a + base[1] * (1 - a),
    foreground[2] * a + base[2] * (1 - a),
    1,
  ];
}

/** Göreceli parlaklık (WCAG tanımı). */
export function luminance([r, g, b]) {
  const channel = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** İki renk arasındaki kontrat oranı (1:1 … 21:1). */
export function ratio(foreground, background) {
  const base = background ?? [255, 255, 255, 1];
  const a = luminance(composite(foreground, base));
  const b = luminance(base);
  const [hi, lo] = a >= b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * WCAG 1.4.3 eşiği: 18pt (24px) ve üzeri, veya 14pt (18,66px) ve üzeri koyu
 * (bold) yazı "büyük yazı" sayılır ve 3:1 yeter; altı için 4,5:1 gerekir.
 * Arayüz bileşeni/ikon için (1.4.11) 3:1.
 */
export function thresholdFor(fontSizePx, fontWeight) {
  const large = fontSizePx >= 24 || (fontSizePx >= 18.66 && Number(fontWeight ?? 400) >= 700);
  return large ? 3 : 4.5;
}

/** 12px altı yazı WCAG'de ayrı bir kademe değil ama pratikte daha sıkı okunur. */
export function band(ratioValue) {
  if (ratioValue >= 7) return "AAA";
  if (ratioValue >= 4.5) return "AA";
  if (ratioValue >= 3) return "AA-büyük";
  return "yetersiz";
}

export const fmtRatio = (value) => `${(Math.round(value * 100) / 100).toFixed(2)}:1`;
export const fmtRgb = ([r, g, b, a = 1]) => `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${Math.round(a * 100) / 100})`;
