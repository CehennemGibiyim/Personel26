import { readFileSync } from "node:fs";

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

/* Ottosson OKLab → sRGB; Tailwind v4 renk paletini bu biçimde verir. */
function oklabToRgb(L, a, b) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3, m = m_ ** 3, s2 = s_ ** 3;
  const enc = (v) => Math.max(0, Math.min(255, Math.round(((v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)) * 255) / 255 * 255));
  return [
    enc(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s2),
    enc(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s2),
    enc(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s2),
  ];
}

/** "#070b14", "rgb(7 11 20)", "rgba(148,163,184,.14)", "hsl(217 91% 60%)",
 *  "oklch(58.5% 0.233 277.117)" → [r,g,b,a] */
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
  const oklch = /^oklch\(([^)]+)\)$/.exec(value.replace(/\s*,\s*/g, " ").trim());
  if (oklch) {
    const parts = oklch[1].split(/[\s/]+/).filter(Boolean).map((token) => (token.endsWith("%") ? parseFloat(token) / 100 : Number.parseFloat(token)));
    if (Number.isNaN(parts[0])) return null;
    const L = parts[0] > 1 ? parts[0] / 100 : parts[0];
    const chroma = parts[1] || 0;
    const angle = ((parts[2] || 0) * Math.PI) / 180;
    const [r, g, b] = oklabToRgb(L, chroma * Math.cos(angle), chroma * Math.sin(angle));
    return [r, g, b, parts.length > 3 ? Math.min(1, Math.max(0, parts[3])) : 1];
  }
  const oklab = /^oklab\(([^)]+)\)$/.exec(value.replace(/\s*,\s*/g, " ").trim());
  if (oklab) {
    const parts = oklab[1].split(/[\s/]+/).filter(Boolean).map((token) => (token.endsWith("%") ? parseFloat(token) / 100 : Number.parseFloat(token)));
    if (Number.isNaN(parts[0])) return null;
    const L = parts[0] > 1 ? parts[0] / 100 : parts[0];
    const [r, g, b] = oklabToRgb(L, parts[1] || 0, parts[2] || 0);
    return [r, g, b, parts.length > 3 ? Math.min(1, Math.max(0, parts[3])) : 1];
  }
  const fn = /^(rgba?|hsla?)\(([^)]+)\)$/.exec(value.replace(/\s+/g, " ").replace(/\s*([,/])\s*/g, "$1"));
  if (!fn) return null;
  const parts = fn[2].split("/").flatMap((chunk) => chunk.trim().split(/[\s,]+/));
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

/**
 * Göreceli parlaklık (WCAG tanımı).
 *
 * Eşik olarak WCAG 2.0 metnindeki 0,03928 değil **sRGB standardının 0,04045**
 * değeri kullanılıyor: axe-core ve Chrome DevTools kontrast ölçeri de bu
 * değeri kullanır; fark en fazla ~0,001 oran birimidir ama iki bekçinin
 * (statik + DOM) aynı matematği üretmesi için tek sabit şart.
 */
export function luminance([r, g, b]) {
  const channel = (v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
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

/**
 * Tailwind v4 paleti: `node_modules/tailwindcss/theme.css` içindeki
 * `--color-<ad>: oklch(...)` satırlarını `{ "indigo-500": [r,g,b,1] }` yapar.
 *
 * Gradyan dolguları (`bg-gradient-to-r from-indigo-500 to-cyan-500`) statik
 * kaynakta renk metni olarak durur; palet çözülmeden o yüzey ölçülemez.
 * Dosya yoksa (bağımlılık kurulu değilse) boş harita döner — bekçi o zaman
 * gradyan yüzeyleri ölçmez, sessizce yanlış saymaz.
 */
export function tailwindPalette(themeCssPath) {
  const map = new Map();
  let css = null;
  try { css = readFileSync(themeCssPath, "utf8"); } catch { return map; }
  for (const match of css.matchAll(/--color-([a-z0-9-]+):\s*([^;]+);/g)) {
    const color = parseColor(match[2].trim());
    if (color) map.set(match[1], color);
  }
  return map;
}

/**
 * Sınıf yığınundan gradyan duraklarını çözer.
 * `bg-gradient-to-*` yoksa null döner (düz dolgu).
 */
export function gradientStops(tokens, palette) {
  if (!tokens.some((token) => /^(bg-gradient|bg-linear)-to-/.test(token))) return null;
  const stops = [];
  for (const token of tokens) {
    const match = /^(?:from|via|to)-(white|black|[a-z]+-\d{2,3}|\[#[0-9a-fA-F]{3,8}\])(?:\/(\d{1,3}|\[[0-9.]+\]))?$/.exec(token);
    if (!match) continue;
    const color = match[1].startsWith("[")
      ? parseColor(match[1].slice(1, -1))
      : match[1] === "white" ? [255, 255, 255, 1]
        : match[1] === "black" ? [0, 0, 0, 1]
          : palette.get(match[1]);
    if (!color) continue;
    /*
     * Alfa modifier'ı gerçekten uygulanmalı: `from-sky-500/25` veya
     * `from-emerald-500/[.07]` yok sayılırsa yüzey olması gerekenden koyu
     * çıkar ve ölçüm yanlış geçer. Köşeli ayraçlı biçim kesirdir (0-1).
     */
    let alpha = 1;
    if (match[2]) alpha = match[2].startsWith("[") ? Number(match[2].slice(1, -1)) : Number(match[2]) / 100;
    if (!Number.isFinite(alpha)) alpha = 1;
    stops.push([color[0], color[1], color[2], Math.min(1, Math.max(0, alpha))]);
  }
  return stops.length ? stops : [];
}
