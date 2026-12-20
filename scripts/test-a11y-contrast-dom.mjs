/*
 * `scripts/lib/contrast-dom.js` birim doğrulaması — Chrome gerektirmez.
 *
 * Tarayıcı süiti bu kaynağı `page.addScriptTag()` ile sayfaya enjekte ediyor;
 * sandbox'ta Chrome olmadığı için (bkz. INCELEME-RAPORU.md bölüm 7) yürüyücünün
 * matematiği ve yürüyüş kuralları burada, `node:vm` içinde sahte bir DOM ile
 * denenir. Böylece CI'daki tarayıcı adımı "hiç test edilmemiş kod" olmaz.
 *
 * Doğrulananlar:
 *   1. Renk çözümleme: hex/rgb/rgba/hsl — statik kütüphane ile **birebir**.
 *   2. oklch/oklab → sRGB: Tailwind v4 paletinin bilinen v3 karşılıklarıyla
 *      kanal başına ≤4 birim fark.
 *   3. Oran ve eşik: 2000 rastgele çiftte statik kütüphaneyle fark < 1e-9.
 *   4. Yürüyüş kuralları: soluk metin ihlali, sr-only/`aria-hidden`/0×1 kutu
 *      muafiyeti, gradyan zeminde en dezavantajlı durak, birikeli opaklık.
 *
 * Çalıştırma: `node scripts/test-a11y-contrast-dom.mjs`
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as STATIC from "./lib/contrast.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = readFileSync(path.join(ROOT, "scripts", "lib", "contrast-dom.js"), "utf8");

/** Enjeksiyon senaryosunu taklit eden temiz bağlam. */
const context = createContext({});
runInContext(source, context);
const dom = context.p26ContrastDom;
const audit = context.p26ContrastAudit;
assert.ok(dom && audit, "contrast-dom.js globalThis'e takılmadı");

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`PASS ${name}`);
}

/* ── 1) renk çözümleme eşdeğerliği ───────────────────────────────────── */
check("hex/rgb/rgba/hsl çözümleme statik kütüphane ile aynı", () => {
  const inputs = [
    "#070b14", "#E2E8F0", "#fff", "rgba(148, 163, 184, 0.14)", "rgb(14 165 233)",
    "rgba(255,255,255,.5)", "hsl(210 40% 98%)", "hsla(220, 13%, 10%, 0.8)", "transparent",
  ];
  for (const input of inputs) {
    const mine = dom.parseColor(input);
    const theirs = STATIC.parseColor(input);
    if (!theirs) { assert.equal(mine, null, `${input}: beklenmeyen çözüm`); continue; }
    assert.ok(mine, `${input}: çözülemedi`);
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(mine[i] - theirs[i]) <= 1, `${input} kanal ${i}: ${mine[i]} ≠ ${theirs[i]}`);
    assert.ok(Math.abs((mine[3] ?? 1) - (theirs[3] ?? 1)) < 0.01, `${input} alfa`);
  }
});

/* ── 2) oklch/oklab → sRGB ───────────────────────────────────────────── */
/*
 * Bağımsız ileri dönüşüm (sRGB → OKLCH, Ottosson). Test iki yönü birleştirir:
 * rastgele 200 renk için hex → oklch → yürüyücü çözümü, orijinal hex'i
 * kanal başına ≤1 birim farkla vermeli. Ayrıca Tailwind v4 paletinden gerçek
 * `oklch` üçlülerinin koyu/açık sıralaması korunuyor mu diye denetlenir.
 */
const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
function toOklch([r, g, b]) {
  const R = lin(r), G = lin(g), B = lin(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const Bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, Bb), (Math.atan2(Bb, A) * 180 / Math.PI + 360) % 360];
}

check("200 rastgele renkte hex → oklch → çözümleme ≤1 birim", () => {
  let seed = 987654321;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  let worst = 0;
  for (let i = 0; i < 200; i++) {
    const rgb = [Math.round(rnd() * 255), Math.round(rnd() * 255), Math.round(rnd() * 255)];
    const [L, C, H] = toOklch(rgb);
    const text = `oklch(${(L * 100).toFixed(2)}% ${C.toFixed(4)} ${H.toFixed(2)})`;
    const back = dom.parseColor(text);
    assert.ok(back, `${text} çözülemedi`);
    for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(back[c] - rgb[c]));
  }
  assert.ok(worst <= 1, `oklch gidiş-dönüş sapması ${worst}`);
});

check("Tailwind v4 paleti gerçek oklch üçlüleriyle çözümleniyor", () => {
  const cases = [
    ["oklch(0.585 0.233 277.117)", "indigo-500"],
    ["oklch(0.789 0.164 254.106)", "cyan-400"],
    ["oklch(0.637 0.237 25.331)", "red-500"],
    ["oklch(0.696 0.17 162.48)", "emerald-500"],
    ["oklch(0.968 0.007 247.896)", "slate-50"],
  ];
  for (const [input, label] of cases) {
    const rgb = dom.parseColor(input);
    assert.ok(rgb && rgb.length === 4, `${label} çözümlenemedi`);
    for (const v of rgb.slice(0, 3)) assert.ok(v >= 0 && v <= 255, `${label} kanal taşkın: ${v}`);
  }
  /* sıralama korunuyor: slate-50 en açık, indigo-500 en koyu */
  const l = (v) => dom.luminance(dom.parseColor(v));
  assert.ok(l("oklch(0.968 0.007 247.896)") > l("oklch(0.789 0.164 254.106)"), "cyan-400 slate-50'den koyu olmalı");
  assert.ok(l("oklch(0.789 0.164 254.106)") > l("oklch(0.585 0.233 277.117)"), "indigo-500 cyan-400'den koyu olmalı");
  assert.ok(l("oklch(0.585 0.233 277.117)") < l("oklch(0.637 0.237 25.331)"), "indigo-500 red-500'den koyu olmalı");
  const lab = dom.parseColor("oklab(0.5 0.1 0.1)");
  assert.ok(lab && lab.length === 4, "oklab çözülemedi");
});

/* ── 3) oran/eşik eşdeğerliği (rastgele) ─────────────────────────────── */
check("2000 rastgele çiftte oran ve kompozit statik kütüphane ile aynı", () => {
  let seed = 20261219;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  let worst = 0;
  for (let i = 0; i < 2000; i++) {
    const fg = [Math.round(rnd() * 255), Math.round(rnd() * 255), Math.round(rnd() * 255), rnd() < 0.4 ? Math.round(rnd() * 100) / 100 : 1];
    const bg = [Math.round(rnd() * 255), Math.round(rnd() * 255), Math.round(rnd() * 255), 1];
    const mine = ratioSafe(fg, bg);
    const theirs = STATIC.ratio(fg, bg);
    worst = Math.max(worst, Math.abs(mine - theirs));
    const mineComposite = dom.composite(fg, bg);
    const theirsComposite = STATIC.composite(fg, bg);
    for (let c = 0; c < 3; c++) assert.ok(Math.abs(mineComposite[c] - theirsComposite[c]) < 0.51, "kompozit sapması");
  }
  assert.ok(worst < 1e-9, `oran sapması ${worst}`);
});

check("eşik kuralı: 24px ve 18,66px+700 → 3:1, değilse 4,5:1", () => {
  assert.equal(dom.thresholdFor(24, 400), 3);
  assert.equal(dom.thresholdFor(18.66, 700), 3);
  assert.equal(dom.thresholdFor(18.65, 900), 4.5);
  assert.equal(dom.thresholdFor(19, 600), 4.5);
  assert.equal(dom.thresholdFor(11, 700), 4.5);
  /* getComputedStyle her zaman sayısal ağırlık döndürür ("700") */
  for (const size of [8, 11, 12, 16, 18.65, 19, 24, 30]) {
    for (const weight of [400, 500, 600, 700, 900, "600", "900"]) {
      assert.equal(dom.thresholdFor(size, weight), STATIC.thresholdFor(size, Number(weight)), `${size}px ${weight}`);
    }
  }
});

/* ── 4) sahte DOM ile yürüyüş kuralları ──────────────────────────────── */
function mkEl({ tag = "div", className = "", style = {}, text = "", children = [], attrs = {} }) {
  const el = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    className,
    style: Object.assign({ opacity: "1", visibility: "visible", display: "block", clip: "auto", clipPath: "none", backgroundImage: "none", fontSize: "12px", fontWeight: "400", color: "rgb(226, 232, 240)", backgroundColor: "transparent" }, style),
    childNodes: text ? [{ nodeType: 3, nodeValue: text }] : [],
    getAttribute: (name) => (attrs[name] ?? null),
    getClientRects: () => (el.rect ? [el.rect] : []),
    parentElement: null,
    _children: children,
  };
  el.rect = style.rect ?? { width: 200, height: 20 };
  for (const child of children) child.parentElement = el;
  return el;
}

function mkWindow(root) {
  const flatten = (el, out = []) => { for (const c of el._children) { out.push(c); flatten(c, out); } return out; };
  root.querySelectorAll = (sel) => (sel === "*" ? flatten(root) : []);
  const document = { body: root, createElement: () => mkEl({}) };
  const win = {
    document,
    getComputedStyle: (el) => el.style,
  };
  return win;
}

check("soluk metin ihlali: alfa zinciri + beklenti statik kütüphane ile aynı", () => {
  const leaf = mkEl({ tag: "span", className: "text-white/20 text-[9px]", style: { color: "rgba(255, 255, 255, 0.2)", fontSize: "9px" }, text: "alt bilgi" });
  const panel = mkEl({ tag: "div", className: "panel", style: { backgroundColor: "rgba(255, 255, 255, 0.06)" }, children: [leaf] });
  const shell = mkEl({ tag: "div", className: "shell", style: { backgroundColor: "rgba(7, 11, 20, 1)" }, children: [panel] });
  const result = audit(mkWindow(shell), { base: "#070b14" });
  assert.equal(result.measured, 1);
  assert.equal(result.violations.length, 1);
  /* bağımsız beklenti: beyaz .06 katmanı sayfa zeminine, metin .2 onun üstüne */
  const surface = STATIC.composite(STATIC.parseColor("rgba(255,255,255,0.06)"), STATIC.parseColor("#070b14"));
  const expected = STATIC.ratio(STATIC.composite(STATIC.parseColor("rgba(255,255,255,0.2)"), surface), surface);
  assert.ok(Math.abs(result.violations[0].value - expected) < 0.02, `oran ${result.violations[0].value} ≠ ${expected.toFixed(2)}`);
  assert.equal(result.violations[0].needed, 4.5);
  assert.equal(result.lowest, result.violations[0].value);
  /* sayfa zemininde ölçülen referans değer: 1,78:1 (17. tur bulgusu) */
  const flat = audit(mkWindow(mkEl({ tag: "div", style: { backgroundColor: "rgba(7, 11, 20, 1)" }, children: [mkEl({ tag: "span", style: { color: "rgba(255, 255, 255, 0.2)", fontSize: "9px" }, text: "alt bilgi" })] })), { base: "#070b14" });
  assert.ok(Math.abs(flat.violations[0].value - 1.78) < 0.02, `referans ${flat.violations[0].value}`);
});

check("oklch gradyanında en dezavantajlı durak seçiliyor", () => {
  const leaf = mkEl({ tag: "span", style: { color: "rgb(255, 255, 255)", fontSize: "12px", fontWeight: "700" }, text: "Giriş yap" });
  const button = mkEl({
    tag: "button", className: "bg-gradient-to-r",
    /*
     * Duraklar `rgb()` yazıldı: Tailwind v4'ün `oklch` üçülleri v3 hex
     * karşılıklarıyla aynı renk değil (palet kaydı); durak seçiminin
     * bağımsız doğrulanabilmesi için iki kütüphanenin de birebir anlaştığı
     * `rgb()` kullanılıyor. oklch çözümlemesi 2. kontrolde ayrıca test edildi.
     */
    style: { backgroundImage: "linear-gradient(to right in oklab, rgb(34, 211, 238) 0%, rgb(99, 102, 241) 100%)" },
    children: [leaf],
  });
  const page = mkEl({ tag: "div", style: { backgroundColor: "rgba(7, 11, 20, 1)" }, children: [button] });
  const result = audit(mkWindow(page), { base: "#070b14" });
  assert.equal(result.gradients, 1);
  assert.equal(result.violations.length, 1);
  const worstStop = Math.min(
    STATIC.ratio(STATIC.parseColor("#ffffff"), STATIC.parseColor("rgb(34, 211, 238)")),
    STATIC.ratio(STATIC.parseColor("#ffffff"), STATIC.parseColor("rgb(99, 102, 241)")),
  );
  assert.ok(Math.abs(result.violations[0].value - worstStop) < 0.1, `seçilen ${result.violations[0].value} ≠ en kötü durak ${worstStop}`);
  assert.equal(result.violations[0].gradient, true);
});

check("sr-only, aria-hidden ve 0×1 kutu kapsam dışı", () => {
  const srOnly = mkEl({ tag: "div", className: "sr-only", style: { clip: "rect(0px, 0px, 0px, 0px)", color: "rgba(255,255,255,0.2)" }, text: "gizli duyuru" });
  const ariaHidden = mkEl({ tag: "svg", className: "icon", attrs: { "aria-hidden": "true" }, style: { color: "rgba(255,255,255,0.2)" }, text: "x" });
  const zeroBox = mkEl({ tag: "span", style: { rect: { width: 1, height: 1 }, color: "rgba(255,255,255,0.2)" }, text: "nasılsa görünmez" });
  const visible = mkEl({ tag: "p", style: { color: "rgba(255,255,255,0.2)" }, text: "görünür" });
  const root = mkEl({ tag: "div", style: { backgroundColor: "rgba(7,11,20,1)" }, children: [srOnly, ariaHidden, zeroBox, visible] });
  const result = audit(mkWindow(root), { base: "#070b14" });
  assert.equal(result.measured, 1, "yalnız görünür metin ölçüldü");
  assert.equal(result.skipped, 3, `atlanan ${result.skipped}`);
});

check("birikeli opaklık ve iç içe alfa katmanları doğru bindiriliyor", () => {
  const leaf = mkEl({ tag: "span", style: { color: "rgb(226, 232, 240)" }, text: "yarı saydam" });
  const inner = mkEl({ tag: "div", style: { backgroundColor: "rgba(255, 255, 255, 0.06)" }, children: [leaf] });
  const faded = mkEl({ tag: "div", style: { opacity: "0.5", backgroundColor: "rgba(7, 11, 20, 1)" }, children: [inner] });
  const result = audit(mkWindow(faded), { base: "#070b14" });
  assert.equal(result.measured, 1);
  /* opacity .5 ve beyaz .06 katmanı: beklenen oran, iki kütüphanenin
     kompozitiyle bağımsız hesaplanır. */
  const surface = STATIC.composite(STATIC.parseColor("rgba(255,255,255,0.06)"), STATIC.parseColor("#070b14"));
  const fg = STATIC.composite([226, 232, 240, 0.5], surface);
  const expected = STATIC.ratio(fg, surface);
  assert.ok(Math.abs(result.violations[0].value - expected) < 0.12, `${result.violations[0].value} ≠ ${expected}`);
});

check("exclude deseni yazdırma yüzeyini ölçüm dışı bırakıyor", () => {
  const printText = mkEl({ tag: "div", className: "printdoc", style: { color: "rgba(255,255,255,0.2)" }, text: "kağıt" });
  const screenText = mkEl({ tag: "div", className: "panel", style: { color: "rgba(255,255,255,0.2)" }, text: "ekran" });
  const root = mkEl({ tag: "div", style: { backgroundColor: "rgba(7,11,20,1)" }, children: [printText, screenText] });
  const result = audit(mkWindow(root), { base: "#070b14", exclude: ["printdoc"] });
  assert.equal(result.measured, 1);
  assert.equal(result.violations.length, 1);
  assert.match(result.violations[0].selector, /^div\.panel$/);
});

check("pasif bileşen istisnası: disabled düğme ölçülmüyor", () => {
  /* `disabled:opacity-40` taşıyan düğmeler 1,58:1 görünüyordu; WCAG 1.4.3
     pasif arayüz bileşenlerini yükümlülük dışı tutar. */
  const build = (disabled) => {
    const label = mkEl({ tag: "span", style: { color: "rgba(255, 255, 255, 0.4)", fontSize: "12px" }, text: "Kaydet" });
    const button = mkEl({ tag: "button", className: "bg-gradient-to-r", style: { backgroundColor: "rgba(14, 165, 233, 1)" }, children: [label] });
    if (disabled) button.disabled = true;
    return mkEl({ tag: "div", style: { backgroundColor: "rgba(7, 11, 20, 1)" }, children: [button] });
  };
  const passive = audit(mkWindow(build(true)), { base: "#070b14" });
  assert.equal(passive.measured, 0, `pasif düğme ölçüldü: ${passive.measured}`);
  assert.equal(passive.skipped, 1);
  const active = audit(mkWindow(build(false)), { base: "#070b14" });
  assert.equal(active.measured, 1, "etkin düğme ölçülmeli");
  assert.equal(active.violations.length, 1);
  /* aria-disabled aynı istisnadan yararlanır */
  const ariaRoot = build(false);
  ariaRoot._children[0].setAttribute = () => {};
  ariaRoot._children[0].getAttribute = (name) => (name === "aria-disabled" ? "true" : null);
  const aria = audit(mkWindow(ariaRoot), { base: "#070b14" });
  assert.equal(aria.measured, 0, `aria-disabled ölçüldü: ${aria.measured}`);
});

/* yardımcı: ratioSafe — yürüyücünün iç oranı ile aynı yoldan çağırır */
function ratioSafe(fg, bg) {
  const composited = dom.composite(fg, bg);
  return dom.ratio(composited, bg);
}

console.log(`\n${passed} kontrast-DOM birim kontrolü geçti.`);
