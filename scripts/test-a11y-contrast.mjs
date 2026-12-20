/**
 * Kişi/JSX ve CSS renk çiftlerinin kontrat denetimi (17. tur).
 *
 * Kaynak taraması: renk matematiği `scripts/lib/contrast.mjs`'ten gelir.
 * İki kaynak taranır:
 *   1. `src` altındaki `.tsx` dosyaları — `className` içindeki `text-*` / `bg-*` dizileri. Her
 *      etiket için renk, JSX yığınındaki arka plan katmanları üzerine bindirilip
 *      oran bulunur; eşik yazı boyutundan (`text-[11px]`, `text-xs`…) gelir.
 *   2. `src/app/*.css` — aynı bildirim bloğunda `color` ve `background` taşıyan
 *      kurallar (tam çözüm) ve yalnız `color` taşıyan kurallar: zemin,
 *      seçicinin üst-bağlantısı (`.a .b` → `.a`) üzerinden çözülür.
 *
 * Çıktı: en kötü çiftlerin listesi + ratchet bekçisi. Ölçülen ihlal sayısının
 * bir anda düşürülemediği yerlerde `scripts/a11y-contrast-baseline.json`
 * tabanı aşımı engeller: sayı tabandan büyükse test düşer, küçükse taban
 * güncellemesi istenir (borç azalıyor mu?).
 *
 *   node scripts/test-a11y-contrast.mjs            # denetle
 *   node scripts/test-a11y-contrast.mjs --write     # tabanı güncelle
 *   node scripts/test-a11y-contrast.mjs --top 30    # en kötü 30 çift
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseColor, composite, ratio, thresholdFor, band, fmtRatio, fmtRgb, tailwindPalette, gradientStops } from "./lib/contrast.mjs";

const ROOT = process.env.P26_A11Y_ROOT ? path.resolve(process.env.P26_A11Y_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE_FILE = path.join(ROOT, "scripts", "a11y-contrast-baseline.json");
const argv = process.argv.slice(2);
const WRITE = argv.includes("--write");
// --top ayrımı: indexOf -1 iken argv[0] (ör. "--write") Number()'a gidip NaN
// üretiyordu; slice(0, NaN) boş dizi döndürdüğü için ihlal dökümü hiç
// basılmıyordu. Yalnızca bayrak gerçekten verilmişse okunur.
const topIndex = argv.indexOf("--top");
const TOP = Math.max(0, Number(topIndex >= 0 ? argv[topIndex + 1] : NaN) || 20);

/** Uygulamanın koyu zemini (globals.css `:root --bg`, `body color`). */
const PAGE_BG = parseColor("#070b14");
const PANEL_BG = parseColor("#0e1626");

/** Tailwind varsayılan paletinin bu depoda kullanılan üyeleri. */
const PALETTE = {
  slate: { 100: "#f1f5f9", 200: "#e2e8f0", 300: "#cbd5e1", 400: "#94a3b8", 500: "#64748b", 600: "#475569", 800: "#1e293b", 900: "#0f172a", 950: "#020617" },
  sky: { 100: "#e0f2fe", 200: "#bae6fd", 300: "#7dd3fc", 400: "#38bdf8", 500: "#0ea5e9", 600: "#0284c7", 700: "#0369a1" },
  emerald: { 100: "#d1fae5", 200: "#a7f3d0", 300: "#6ee7b7", 400: "#34d399", 500: "#10b981", 600: "#059669" },
  amber: { 100: "#fef3c7", 200: "#fde68a", 300: "#fcd34d", 400: "#fbbf24", 500: "#f59e0b", 600: "#d97706", 950: "#451a03" },
  rose: { 100: "#ffe4e6", 200: "#fecdd3", 300: "#fda4af", 400: "#fb7185", 500: "#f43f5e" },
  violet: { 200: "#ddd6fe", 300: "#c4b5fd", 400: "#a78bfa", 500: "#8b5cf6" },
  pink: { 300: "#f9a8d4", 400: "#f472b6" },
  fuchsia: { 300: "#f0abfc", 400: "#e879f9", 500: "#d946ef" },
  orange: { 300: "#fdba74", 400: "#fb923c", 500: "#f97316" },
  indigo: { 300: "#a5b4fc", 500: "#6366f1" },
  purple: { 500: "#a855f7" },
  teal: { 300: "#5eead4" },
  cyan: { 300: "#67e8f9" },
  yellow: { 300: "#fde047" },
};

const SIZE_CLASS = { "text-2xs": 10, "text-[9px]": 9, "text-[9.5px]": 9.5, "text-[10px]": 10, "text-[10.5px]": 10.5, "text-[11px]": 11, "text-[11.5px]": 11.5, "text-[12px]": 12, "text-xs": 12, "text-[13px]": 13, "text-sm": 14, "text-[15px]": 15, "text-base": 16, "text-lg": 18, "text-xl": 20, "text-2xl": 24, "text-3xl": 30, "text-4xl": 36, "text-5xl": 48 };

function codeOnly(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " ")).replace(/^\s*\/\/.*$/gm, "");
}

/** `text-white/40`, `text-sky-300`, `text-[#0b1221]` → RGBA; değilse null. */
function textColorOf(token) {
  if (!/^text-/.test(token)) return null;
  const alpha = /^text-(white|black)\/([0-9.]+)$/.exec(token);
  if (alpha) {
    const a = Number(alpha[2]) / 100;
    return alpha[1] === "black" ? [0, 0, 0, a] : [255, 255, 255, a];
  }
  const scale = /^text-(white|black)$/.exec(token);
  if (scale) return scale[1] === "black" ? [0, 0, 0, 1] : [255, 255, 255, 1];
  const palette = /^text-([a-z]+)-([0-9]{2,3})$/.exec(token);
  if (palette) return scaleColor(`${palette[1]}-${palette[2]}`);
  const bracket = /^text-\[(#[^\]]+|rgba?\([^\]]+\))\]$/.exec(token);
  if (bracket) return parseColor(bracket[1]);
  return null;
}

/** `bg-white/5`, `bg-[#0b1221]`, `bg-sky-500/25` → RGBA; değilse null. */
function bgColorOf(token) {
  if (!/^bg-/.test(token) || /^bg-(gradient|none|cover|contain)/.test(token)) return null;
  const alpha = /^bg-(white|black)\/([0-9.]+)$/.exec(token);
  if (alpha) return alpha[1] === "black" ? [0, 0, 0, Number(alpha[2]) / 100] : [255, 255, 255, Number(alpha[2]) / 100];
  const plain = /^bg-(white|black)$/.exec(token);
  if (plain) return plain[1] === "black" ? [0, 0, 0, 1] : [255, 255, 255, 1];
  const palette = /^bg-([a-z]+)-([0-9]{2,3})(?:\/([0-9.]+))?$/.exec(token);
  if (palette) {
    const base = scaleColor(`${palette[1]}-${palette[2]}`);
    if (!base) return null;
    return palette[3] ? [base[0], base[1], base[2], Number(palette[3]) / 100] : base;
  }
  const bracket = /^bg-\[(#[^\]]+|rgba?\([^\]]+\))\]$/.exec(token);
  if (bracket) return parseColor(bracket[1].replace(/_/g, " "));
  return null;
}

/*
 * Renk ölçeği iki kaynaktan gelir: asıl doğruluk **derlenen Tailwind v4
 * paletindendir** (`node_modules/tailwindcss/theme.css`, oklch → rgb). Gömülü
 * tablo yalnızca bağımlılık yoksa yedektir; v3 değerleri v4'ten ~%3 sapıyor
 * (emerald-500: 2,54 → 2,47:1), bu yüzden yedek kullanılırsa çıktıda belirtilir.
 */
const TW_PALETTE = tailwindPalette(path.join(ROOT, "node_modules", "tailwindcss", "theme.css"));
const PALETTE_SOURCE = TW_PALETTE.size ? `tailwind v4 theme.css (${TW_PALETTE.size} renk)` : "gömülü v3 yedeği";

/** `sky-500` gibi ölçek adını çözer. */
function scaleColor(name) {
  return TW_PALETTE.get(name) ?? parseColor(PALETTE[name.split("-")[0]]?.[name.split("-")[1]] ?? "") ?? null;
}

const WEIGHT_CLASS = { "font-thin": 100, "font-extralight": 200, "font-light": 300, "font-normal": 400, "font-medium": 500, "font-semibold": 600, "font-bold": 700, "font-extrabold": 800, "font-black": 900 };

/** `font-bold` → 700; değilse null. */
function weightOf(token) { return WEIGHT_CLASS[token] ?? null; }

/**
 * Öğenin içinde metin var mı? `text-white` taşıyan bir `<span>` yalnızca
 * `<LockKeyhole />` gibi bir ikon içeriyorsa WCAG 1.4.3 (metin) kapsamına
 * girmez; dekoratif grafik 1.4.11'dir ve o da süsleme için muaf tutar.
 */
function hasTextContent(code, tag) {
  if (tag.selfClosing) return false;
  let depth = 1, i = tag.end;
  while (i < code.length && depth > 0) {
    const next = code.indexOf("<", i);
    if (next === -1) break;
    const closing = code.startsWith("</", next);
    const selfClose = /^<[^>]*\/\s*>/.test(code.slice(next, next + 200));
    if (next > i && code.slice(i, next).trim()) return true; // etiketler arası metin
    if (code.slice(i, next).includes("{")) return true;      // {degisken} / {t("…")}
    if (closing) depth--;
    else if (!selfClose) depth++;
    const close = code.indexOf(">", next);
    i = close + 1;
  }
  return false;
}

const VOID = new Set(["input", "img", "br", "hr", "meta", "link", "source", "area", "col", "wbr"]);

function walkFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walkFiles(full, out);
    else if (full.endsWith(".tsx") || full.endsWith(".ts")) out.push(full);
  }
  return out;
}

function readOpenTag(code, start) {
  const name = /^<([A-Za-z][\w.]*)/.exec(code.slice(start));
  if (!name) return null;
  let depth = 0, quote = "";
  for (let i = start + name[0].length; i < code.length; i++) {
    const ch = code[i];
    if (quote) { if (ch === quote) quote = ""; continue; }
    if (ch === '"' || ch === "'" || ch === "`") { quote = ch; continue; }
    if (ch === "{") { depth++; continue; }
    if (ch === "}") { depth--; continue; }
    if ((ch === ">" || ch === "/") && depth === 0) {
      const attrsStart = start + name[0].length;
      const attrs = code.slice(attrsStart, ch === "/" ? i + 1 : i);
      return { name: name[1], attrs, attrsStart, selfClosing: ch === "/" || VOID.has(name[1].toLowerCase()), end: i + 1 };
    }
  }
  return null;
}

/** className niteliğindeki tüm dizisel öbekleri döndürür (string + template parçaları). */
function classChunks(attrs) {
  const match = /\bclassName=(["'`])/.exec(attrs);
  if (!match) return [];
  const quote = match[1];
  const start = match.index + match[0].length;
  const chunks = [];
  let current = "";
  for (let i = start; i < attrs.length; i++) {
    const ch = attrs[i];
    if (ch === quote && current) { chunks.push(current); current = ""; break; }
    if (ch === quote) break;
    if (ch === "{" ) break; // ifade kısmı: içindeki dizileri aşağıdaki tarama yakalar
    current += ch;
  }
  // ifadedeki (cx(...), ternary) dizileri de yakala
  for (const literal of attrs.matchAll(/(["'`])([^"'`]*\b(?:text|bg)-[^"'`]*)\1/g)) chunks.push(literal[2]);
  return chunks.filter(Boolean);
}

/** Etiket içindeki `className=` niteliğinin satırı (geliştirici için isabetli konum). */
function lineOfAttr(code, tag) {
  const rel = tag.attrs.search(/\bclassName=/);
  const at = rel >= 0 ? tag.attrsStart + rel : tag.attrsStart - 1;
  return code.slice(0, at).split("\n").length;
}

/*
 * Soluk metin tabanı: 11–12px yazıda 4,5:1 için beyaz üstü en düşük alfa /50
 * (ölçülen: /40 = 3,78:1 · /45 = 4,44:1 · /50 = 5,26:1). Alfa ölçeği yüzeyden
 * bağımsız sabit olduğu için ölçümden ayrı bir kural olarak denetlenir;
 * `disabled:` varyantı WCAG pasif bileşen istisnasıdır.
 */
const FAINT_FLOOR = 50;
const FAINT_TOKEN = /^(?:([\w-]+):)?text-(?:white|black|[a-z]+-\d+)\/(\d{1,2})(?:\[[^\]]*\))?$/;
const faint = [];
const results = [];
let unresolvedGradients = 0;
const unresolvedList = [];

// ── 1) TSX / JSX ────────────────────────────────────────────────────────
for (const file of walkFiles(path.join(ROOT, "src"))) {
  const raw = readFileSync(file, "utf8");
  const code = codeOnly(raw);
  const stack = [{ surface: PAGE_BG, variants: null, color: null, size: 12, weight: 600 }];
  let index = 0;
  while (index < code.length) {
    const next = code.indexOf("<", index);
    if (next === -1) break;
    if (code[next + 1] === "/") {
      const close = code.indexOf(">", next);
      if (stack.length > 1 && close > next) stack.pop();
      index = close + 1;
      continue;
    }
    const tag = /^<[A-Za-z]/.test(code.slice(next)) ? readOpenTag(code, next) : null;
    if (!tag) { index = next + 1; continue; }
    const tokens = [...new Set(classChunks(tag.attrs).flatMap((chunk) => chunk.split(/\s+/)).filter(Boolean))];
    for (const token of tokens) {
      const m = FAINT_TOKEN.exec(token);
      if (!m || /disabled/.test(m[1] || "")) continue;
      if (Number(m[2]) < FAINT_FLOOR) {
        faint.push({ file: path.relative(ROOT, file), line: lineOfAttr(code, tag), token });
      }
    }
    const own = tokens.filter((t) => /^text-/.test(t) || /^bg-/.test(t) || /^(?:from|via|to)-/.test(t));
    const bg = own.map(bgColorOf).find(Boolean) ?? null;
    const parent = stack[stack.length - 1];
    const surface = bg && Array.isArray(bg) ? composite(bg, parent.surface) : parent.surface;
    const color = own.map(textColorOf).find(Boolean) ?? parent.color;
    const size = own.reduce((acc, t) => (SIZE_CLASS[t] ?? acc), parent.size);
    const weight = own.map(weightOf).find(Boolean) ?? parent.weight;
    /*
     * Gradyan dolgu: durakların her biri yüzey adayıdır ve metin için
     * **en dezavantajlı** (en düşük oran) olan kullanılır — tahmin değil,
     * kötü senaryo. Palet çözülemezse (bağımlılık yok) sayaca yazılır.
     */
    const stops = gradientStops(tokens, TW_PALETTE);
    if (stops && !stops.length) {
      unresolvedGradients++;
      unresolvedList.push({ file: path.relative(ROOT, file), line: lineOfAttr(code, tag), tokens: own.join(" ").slice(0, 64) });
    }
    const variants = stops && stops.length
      ? stops.map((stop) => composite(stop, surface))
      : (bg ? null : parent.variants);
    if (color && Array.isArray(surface) && color !== parent.color && hasTextContent(code, tag)) {
      const candidates = variants && variants.length ? variants : [surface];
      let worst = null;
      for (const candidate of candidates) {
        if (!Array.isArray(candidate)) continue;
        const value = ratio(color, candidate);
        if (!worst || value < worst.value) worst = { value, candidate };
      }
      const threshold = thresholdFor(size, weight);
      results.push({
        kind: "jsx", file: path.relative(ROOT, file), line: lineOfAttr(code, tag),
        tokens: own.join(" ").slice(0, 60), size, weight, value: worst.value, threshold,
        fg: fmtRgb(composite(color, worst.candidate)), bg: fmtRgb(worst.candidate),
        gradient: Boolean(stops && stops.length),
        ok: worst.value >= threshold,
      });
    }
    if (!tag.selfClosing) stack.push({ surface, variants, color, size, weight });
    index = tag.end;
  }
}

// ── 2) CSS ──────────────────────────────────────────────────────────────
/**
 * CSS'i kaba ama dengeli dizer: yorumları atlar, `@media` içindeki kuralları
 * `media` alanıyla döndürür (yazdırma kuralları sonradan eleniyor), iç içe
 * süslü parantezleri sayar.
 */
/** `:is(a, b)` ve `svg:not(x)` içindeki virgülleri bölmeyen seçici ayırıcı. */
const STRIP_COMMENTS = (css) => css.replace(/\/\*[\s\S]*?\*\//g, " ");

function splitSelectors(head) {
  const out = [];
  let depth = 0, current = "";
  for (const ch of head) {
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    if (ch === "," && depth === 0) { out.push(current.trim().replace(/\s+/g, " ")); current = ""; continue; }
    current += ch;
  }
  out.push(current.trim().replace(/\s+/g, " "));
  return out.filter(Boolean);
}

function parseCss(css, media = "") {
  const rules = [];
  let i = 0;
  let preludeStart = 0;
  while (i < css.length) {
    const ch = css[i];
    if (ch === "/" && css[i + 1] === "*") {
      const close = css.indexOf("*/", i + 2);
      i = close === -1 ? css.length : close + 2;
      continue;
    }
    if (ch !== "{") { i++; continue; }
    const head = css.slice(preludeStart, i).trim();
    let j = i + 1;
    let depth = 1;
    const bodyStart = j;
    while (j < css.length && depth > 0) {
      const inner = css[j];
      if (inner === "/" && css[j + 1] === "*") {
        const close = css.indexOf("*/", j + 2);
        j = close === -1 ? css.length : close + 2;
        continue;
      }
      if (inner === "{") depth++;
      else if (inner === "}") { depth--; if (depth === 0) break; }
      j++;
    }
    /* Yorum metni bildirim değildir: `/* #075985 *​/` gibi bir hex açıklamanın
       içinde kalıyordu ve eşleştirildiğinde SAHTE ihlal üretti (doğrulandı:
       settings.css yorumundaki #075985 → 2,60:1 diye 2 sahte bulgu). */
    const body = css.slice(bodyStart, j).replace(/\/\*[\s\S]*?\*\//g, " ");
    if (head.startsWith("@")) rules.push(...parseCss(body, head.slice(0, 40)));
    else rules.push({ selectors: splitSelectors(STRIP_COMMENTS(head)), body, media, index: bodyStart });
    /* Yorum metni seçici sayılmaz: başlık yorumundaki "4,11:1" gibi onlu
       ayraçlar bölünerek sahte seçici üretiyordu (doğrulandı: 2 sahte
       ihlal, ikisi de yorum metninden). */
    i = j + 1;
    preludeStart = i;
  }
  return rules;
}

const SINGLE_COLOR = /^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\))/i;

/** `background: X` değerini tek renge indirir; gradyan/değişken/resim → null. */
function backgroundOf(body) {
  const match = /background(?:-color)?\s*:\s*([^;]+)/.exec(body);
  if (!match) return null;
  for (const candidate of match[1].trim().split(",")) {
    const token = candidate.trim();
    if (SINGLE_COLOR.test(token)) {
      const value = token.match(SINGLE_COLOR)[1];
      const parsed = parseColor(value);
      if (parsed) return parsed;
    }
  }
  return null;
}

/** Yalnız renk taşıyan kuralların zemini seçici zincirinden çözülür. */
const leadToken = (part) => /^[.#][\w-]+/.exec(part)?.[0] ?? part;

/**
 * Statik olarak çözülemeyen bağlamlar. Gerekçeli olmak zorunda — sessiz muafiyet
 * bekçinin değerini düşürür.
 *  - yazdırma yüzeyi kağıt/beyazdır (`.printdoc`), ekranla ilgisi yok
 *  - `[data-p26-light]` kuralları açık temaya aittir
 *  - tema karosu/önizlemesi: zemin kullanıcının seçtiği renktir
 */
const CONTEXTS = [
  // Yazdırma sayfası (`.printdoc` ve .print-/.sig-/.pw sınıfları) kağıt üstünde
  // her zaman açık zemindedir; ekran için geçerli değildir.
  {
    // Yazdırma belgesi kağıt üstünde açıktır; `.print-toolbar*` / `.print-fit*`
    // ise ekranda kalan araç çubuğudur (koyu zemin) — kapsam dışında tutulur.
    test: (selector) => /printdoc|print-title|print-payroll|sig-grid|sig-only|(^|[\s,.>])\.pw/.test(selector)
      && !/print-toolbar|print-fit/.test(selector),
    surface: "#ffffff", reason: "yazdırma yüzeyi",
  },
  { test: /data-p26-light/, surface: "#f8fafc", reason: "açık tema kuralı" },
  { test: /theme-check|theme-mini|swatch/, skip: true, reason: "zemin dinamik (tema karosu)" },
  // WCAG 1.4.3 "pasif arayüz bileşenleri" istisnası: devre dışı öğeler.
  { test: /:disabled|\[disabled\]|:read-only|option:disabled/, skip: true, reason: "pasif bileşen istisnası" },
  // Tema kartındaki illüstrasyon metin değil, ikon/şekil bloğudur: 1.4.3 değil
  // WCAG 1.4.11 (metin dışı контраст, 3:1) kapsamındadır.
  { test: /illustration-|protected-window|illustration-orbit/, min: 3, reason: "dekoratif şekil — 1.4.11 eşiği 3:1" },
];

for (const rel of ["src/app/globals.css", "src/app/settings.css"]) {
  const css = readFileSync(path.join(ROOT, rel), "utf8");
  const rules = parseCss(css).filter((rule) => !/print/.test(rule.media));
  const surfaces = new Map();
  for (const rule of rules) {
    const bg = backgroundOf(rule.body);
    if (!bg) continue;
    for (const selector of rule.selectors) {
      const last = selector.split(/[\s>]+/).filter(Boolean).pop();
      if (!last || /[\s>+~]/.test(last)) continue; // bileşik olmayan / zincirleme özne
      surfaces.set(leadToken(last), bg);
    }
  }
  for (const rule of rules) {
    const color = /(?<![-\w])color\s*:\s*([^;]+)/.exec(rule.body)?.[1];
    if (!color) continue;
    const parsed = color.trim().match(SINGLE_COLOR);
    const fg = parsed ? parseColor(parsed[1]) : null;
    if (!fg) continue;
    const own = backgroundOf(rule.body);
    for (const selector of rule.selectors) {
      const parts = selector.split(/[\s>+~]+/).filter(Boolean);
      const context = CONTEXTS.find((entry) => (typeof entry.test === "function" ? entry.test(selector) : entry.test.test(selector)));
      if (context?.skip) continue;
      let surface = own;
      if (!surface && context?.surface) surface = parseColor(context.surface);
      if (!surface) {
        for (let i = parts.length - 2; i >= 0 && !surface; i--) surface = surfaces.get(leadToken(parts[i])) ?? null;
      }
      if (!surface || !Array.isArray(surface)) {
        const rootLight = /^:root$|^body$/.test(selector) ? surfaces.get(leadToken(parts[0])) : null;
        surface = rootLight || (selector.startsWith(".settings") || selector.startsWith(".search") || selector.startsWith(".theme") ? parseColor("#0b121f") : PAGE_BG);
      }
      if (!Array.isArray(surface)) continue;
      const value = ratio(fg, surface);
      const size = Number(/font-size\s*:\s*([0-9.]+)px/.exec(rule.body)?.[1] ?? 0)
        || Number(/font-size:\s*([0-9.]+)px/.exec(rules.find((r) => r.selectors.some((x) => x === parts.slice(0, -1).join(" ")))?.body ?? "")?.[1] ?? 13);
      const weight = Number(/font-weight\s*:\s*([0-9]+)/.exec(rule.body)?.[1] ?? 400);
      results.push({
        kind: "css", file: rel, line: css.slice(0, rule.index).split("\n").length,
        tokens: selector.slice(0, 46), size, value,
        threshold: context?.min ?? thresholdFor(size, weight), fg: fmtRgb(composite(fg, surface)), bg: fmtRgb(surface),
        ok: value >= (context?.min ?? thresholdFor(size, weight)),
      });
    }
  }
}

// ── 3) Tema paleti ──────────────────────────────────────────────────────
/*
 * Panel 21 hazır tema taşıyor ve tema seçildiğinde `--s-muted`, `--panel`,
 * `--theme-accent` gibi tüm tokenlar o temanın değerlerine bağlanıyor
 * (settings.css:442). Yanikaynak'daki `/50` tabanı tek başına yetmez: temanın
 * kendi `muted` tonu da eşiği geçmelidir. 18. turda bulunan gerçek kusur:
 * altı açık temanın muted tonu 3,07–3,96:1 arasındaydı.
 *
 * Denetlenen çiftler: text/bg · text/sidebar · muted/bg · muted/panel ·
 * vurgu üstü etiket (onAccentColor'un aday kümesiyle aynı seçim mantığı).
 * Özel temalar kullanıcı rengi taşıdığı için burada ölçülemez — Chrome
 * süiti (`test-a11y-contrast-browser.mjs`) temayı uygulayıp ölçer.
 */
const THEME_RE = /\{ id: "([a-z]+)", name: "[^"]*", category: "(dark|light)", bg: "(#[0-9a-f]{6})", panel: "(#[0-9a-f]{6})", sidebar: "(#[0-9a-f]{6})", accent: "(#[0-9a-f]{6})", text: "(#[0-9a-f]{6})", muted: "(#[0-9a-f]{6})" \}/g;
const ON_ACCENT_CANDIDATES = ["bg", "text", "panel", "#ffffff", "#0b1220"];
const themeSource = readFileSync(path.join(ROOT, "src", "lib", "themes.ts"), "utf8");
const themes = [...themeSource.matchAll(THEME_RE)];
let themesBelow = 0;
for (const match of themes) {
  const [, id, category, bg, panel, sidebar, accent, text, muted] = match;
  const pairs = [
    ["text/bg", text, bg], ["text/sidebar", text, sidebar],
    ["muted/bg", muted, bg], ["muted/panel", muted, panel],
  ];
  for (const [label, fg, fgBg] of pairs) {
    const value = ratio(parseColor(fg), parseColor(fgBg));
    const ok = value >= 4.5;
    if (!ok) themesBelow++;
    results.push({
      kind: "tema", file: "src/lib/themes.ts", line: themeSource.slice(0, match.index).split("\n").length,
      tokens: `${id} · ${label}`, size: 13, value, threshold: 4.5, gradient: false,
      fg: fmtRgb(parseColor(fg)), bg: fmtRgb(parseColor(fgBg)), ok,
    });
  }
  /* vurgu üstü etiket: uygulama en iyi adayı seçiyor (onAccentColor) */
  const resolved = ON_ACCENT_CANDIDATES.map((key) => parseColor({ bg, text, panel, "#ffffff": "#ffffff", "#0b1220": "#0b1220" }[key] ?? key));
  const best = Math.max(...resolved.map((color) => ratio(color, parseColor(accent))));
  const okAccent = best >= 4.5;
  if (!okAccent) themesBelow++;
  results.push({
    kind: "tema", file: "src/lib/themes.ts", line: themeSource.slice(0, match.index).split("\n").length,
    tokens: `${id} · onAccent/${category}`, size: 13, value: best, threshold: 4.5, gradient: true,
    fg: fmtRgb(resolved[resolved.findIndex((c) => ratio(c, parseColor(accent)) === best)]), bg: fmtRgb(parseColor(accent)), ok: okAccent,
  });
}
const settingsCss = readFileSync(path.join(ROOT, "src", "app", "settings.css"), "utf8");
const onAccentWired = settingsCss.includes("var(--theme-on-accent");
assert.ok(themes.length >= 20, `tema kaynağı okunamadı (${themes.length} tema)`);
assert.ok(onAccentWired, "vurgu üstü etiket token'ı CSS'te kullanılmıyor (--theme-on-accent)");
/*
 * Yapısal değişmez: açık temada her alfa tonundaki beyaz metin tema soluk
 * rengine eşlenmeli. 18. turda yalnız /3X–/5X eşleniyordu; /60–/90 beyaz
 * panelde görünmez kalıyordu. Daraltılırsa bu satır düşer.
 */
assert.ok(
  /\[data-p26-light="true"\]\s*\[class\*="text-white\/\s*"\]/.test(settingsCss.replace(/\/\*[\\s\\S]*?\*\//g, "")) || settingsCss.includes('[class*="text-white/"]'),
  "açık temada text-white/NN eşlemesi eksik veya alfa ile sınırlandırılmış",
);
console.log(`tema paleti: ${themes.length} tema · ${themes.length * 5} çift · eşik altı ${themesBelow}`);

// ── Rapor ve ratchet ────────────────────────────────────────────────────
const bad = results.filter((r) => !r.ok).sort((a, b) => a.value - b.value);
const worst = bad.slice(0, TOP);
console.log(`palet: ${PALETTE_SOURCE} · çözülmeyen gradyan: ${unresolvedGradients}`);
for (const item of unresolvedList) console.log(`  ? ${item.file}:${item.line} ${item.tokens}`);
console.log(`ölçülen çift: ${results.length} · eşiğin altında: ${bad.length} · kritik (<3:1): ${bad.filter((r) => r.value < 3).length} · soluk taban ihlali: ${faint.length}`);
console.log(`\n── en kötü ${worst.length} çift ──`);
for (const item of worst) {
  console.log(`${item.kind} ${item.file}:${item.line} ${fmtRatio(item.value)} (gerekli ${fmtRatio(item.threshold)} → ${band(item.value)}, ${item.size}px) ${item.gradient ? "[gradyan] " : ""}${item.tokens}  [${item.fg} / ${item.bg}]`);
}

if (faint.length) {
  console.log(`\n── soluk metin tabanı altında (text-*/<${FAINT_FLOOR}) ──`);
  for (const item of faint.slice(0, TOP)) console.log(`jsx ${item.file}:${item.line} ${item.token}`);
}

const baseline = {
  measured: results.length, below: bad.length, critical: bad.filter((r) => r.value < 3).length,
  faint: faint.length, unresolved: unresolvedGradients, min: Math.round(Math.min(...results.map((r) => r.value)) * 100) / 100,
};
if (WRITE) {
  writeFileSync(BASELINE_FILE, `${JSON.stringify(baseline, null, 2)}\n`);
  console.log(`\ntaban yazıldı: ${path.relative(ROOT, BASELINE_FILE)}`);
} else {
  let stored = null;
  try { stored = JSON.parse(readFileSync(BASELINE_FILE, "utf8")); } catch { /* ilk koşum */ }
  if (!stored) {
    console.log("\nTABAN YOK — `node scripts/test-a11y-contrast.mjs --write` ile oluşturulmalı.");
    assert.ok(false, "kontrast tabanı eksik");
  }
  console.log(`\ntaban: altında ${stored.below} · kritik ${stored.critical} · taban altı soluk ${stored.faint} · çözülmeyen gradyan ${stored.unresolved ?? 0} · en düşük ${stored.min}`);
  assert.ok(unresolvedGradients <= (stored.unresolved ?? 0), `çözülmeyen gradyan sayısı artmış: ${stored.unresolved ?? 0} → ${unresolvedGradients}`);
  assert.ok(bad.length <= stored.below, `eşik altı çift sayısı artmış: ${stored.below} → ${bad.length}`);
  assert.ok(faint.length <= (stored.faint ?? 0), `soluk metin tabanı ihlali artmış: ${stored.faint ?? 0} → ${faint.length}`);
  assert.ok(baseline.critical <= stored.critical, `kritik (<3:1) çift sayısı artmış: ${stored.critical} → ${baseline.critical}`);
  assert.ok(baseline.min >= stored.min - 0.01, `en düşük oran gerilemiş: ${stored.min} → ${baseline.min}`);
  if (bad.length < stored.below || baseline.critical < stored.critical) {
    console.log("borç azalmış — tabanı güncelleyin: node scripts/test-a11y-contrast.mjs --write");
  }
}
console.log("\nKontrast bekçisi tamam.");
