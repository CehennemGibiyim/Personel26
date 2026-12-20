/*
 * Gerçek DOM kontrast yürüyücüsü (tarayıcıya enjekte edilir).
 *
 * Neden ayrı bir dosya ve neden düz script?
 *  • `page.addScriptTag()` yalnızca script metni kabul eder; ESM modül
 *    enjekte edilemez. Bu dosya bu yüzden `globalThis` üzerine takar ve
 *    Node tarafında `node:vm` ile aynı kaynak üzerinden test edilir
 *    (`scripts/test-a11y-contrast-dom.mjs`) — yani tarayıcı olmadan da
 *    matematik ve yürüyüş kuralları doğrulanabiliyor.
 *  • Statik bekçi (`scripts/test-a11y-contrast.mjs`) sınıfları okur; Tailwind
 *    v4'ün `oklch` paleti ve `bg-gradient-*` kullanımında gerçek boya
 *    değerini ancak tarayıcı çözür. Bu dosya `getComputedStyle` ile çalışır.
 *
 * Ölçüm kuralı (WCAG 1.4.3):
 *  • Yalnız **kendi metni olan** görünür öğeler denetlenir.
 *  • Metin rengi, birikeli opaklıkla birlikte üst üste bindirilir (alfa
 *    kompoziti), zemin de aynı zincirle çözülür.
 *  • Gradyan zeminde durakların her biri denenir ve **en dezavantajlı**
 *    (en düşük oran) kullanılır — tahmin değil, kötü senaryo.
 *  • Eşik: ≥24px veya ≥18,66px + ≥700 → 3:1, değilse 4,5:1.
 *  • Görsel olmayan metin (sr-only, clip, 0×1 kutu, `aria-hidden`) kapsam
 *    dışı; ekran okuyucu metni kontrast yükümlülüğü taşımaz.
 */
(function attachContrastDom(global) {
  var RGB_RE = /^rgba?\(([^)]+)\)$/i;
  var HSL_RE = /^hsla?\(([^)]+)\)$/i;
  var OKLCH_RE = /^oklch\(([^)]+)\)$/i;
  var OKLAB_RE = /^oklab\(([^)]+)\)$/i;
  var COLOR_RE = /^color\(\s*([\w-]+)([^)]*)\)$/i;
  var HEX_RE = /^#([0-9a-f]{3,8})$/i;
  var NAMED = {
    transparent: null,   // katman yok sayılır (statik kütüphane ile aynı)
    currentcolor: null,
    white: [255, 255, 255, 1],
    black: [0, 0, 0, 1],
  };

  function clamp255(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }
  function num(token) {
    if (token == null) return NaN;
    var t = String(token).trim();
    if (t === "none") return NaN;
    if (/^[-+]?\d*\.?\d+%$/.test(t)) return (parseFloat(t) / 100);
    return parseFloat(t);
  }

  function encodeGamma(linear) {
    var c = linear <= 0.0031308 ? 12.92 * linear : 1.055 * Math.pow(linear, 1 / 2.4) - 0.055;
    return clamp255(Math.round(c * 255));
  }

  /* Ottosson OKLab → sRGB (2020). */
  function oklabToRgb(L, a, b) {
    var l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    var m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    var s_ = L - 0.0894841775 * a - 1.291485548 * b;
    var l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
    return [
      encodeGamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
      encodeGamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
      encodeGamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    ];
  }

  function hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360 / 360;
    var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    var p = 2 * l - q;
    function hue(t) {
      if (t < 0) t += 1; if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    }
    return [Math.round(hue(h + 1 / 3) * 255), Math.round(hue(h) * 255), Math.round(hue(h - 1 / 3) * 255)];
  }

  /** CSS renk metnini [r,g,b,a] (0-255, 0-1) yapar; çözülemezse null. */
  function parseColor(input) {
    if (!input) return null;
    var text = String(input).trim().toLowerCase();
    if (!text) return null;
    if (NAMED.hasOwnProperty(text)) {
      var named = NAMED[text];
      return named ? named.slice() : null;
    }
    if (text === "none") return null;
    var m = HEX_RE.exec(text);
    if (m) {
      var h = m[1];
      if (h.length === 3 || h.length === 4) {
        return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16),
          h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1];
      }
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16),
        h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1];
    }
    m = RGB_RE.exec(text);
    if (m) {
      var parts = m[1].split(/[\/,\s]+/).filter(Boolean).map(num);
      return [clamp255(parts[0]), clamp255(parts[1]), clamp255(parts[2]), parts.length > 3 ? Math.min(1, Math.max(0, parts[3])) : 1];
    }
    m = HSL_RE.exec(text);
    if (m) {
      var hp = m[1].split(/[\/,\s]+/).filter(Boolean);
      var rgb = hslToRgb(parseFloat(hp[0]), num(hp[1]), num(hp[2]));
      return [rgb[0], rgb[1], rgb[2], hp.length > 3 ? Math.min(1, Math.max(0, num(hp[3]))) : 1];
    }
    m = OKLCH_RE.exec(text);
    if (m) {
      // oklch(L C H[/ A]) — L yüzde ya da 0-1, C nötr, H derece
      var op = m[1].split(/[\/,\s]+/).filter(Boolean).map(num);
      var L = op[0] > 1 ? op[0] / 100 : op[0];
      var chroma = op[1] || 0;
      var angle = (op[2] || 0) * Math.PI / 180;
      var c2 = oklabToRgb(L, chroma * Math.cos(angle), chroma * Math.sin(angle));
      return [c2[0], c2[1], c2[2], op.length > 3 ? Math.min(1, Math.max(0, op[3])) : 1];
    }
    m = OKLAB_RE.exec(text);
    if (m) {
      var ap = m[1].split(/[\/,\s]+/).filter(Boolean).map(num);
      var La = ap[0] > 1 ? ap[0] / 100 : ap[0];
      var c3 = oklabToRgb(La, ap[1] || 0, ap[2] || 0);
      return [c3[0], c3[1], c3[2], ap.length > 3 ? Math.min(1, Math.max(0, ap[3])) : 1];
    }
    m = COLOR_RE.exec(text);
    if (m) {
      var space = m[1];
      var cp = m[2].split(/[\/,\s]+/).filter(Boolean).map(num);
      if (space === "srgb" || space === "srgb-linear") {
        var vals = [cp[0], cp[1], cp[2]].map(function (v) { return space === "srgb" ? Math.round(v * 255) : encodeGamma(v); });
        return [clamp255(vals[0]), clamp255(vals[1]), clamp255(vals[2]), cp.length > 3 ? Math.min(1, Math.max(0, cp[3])) : 1];
      }
      if (space === "display-p3" || space === "a98-rgb") {
        /* Geniş gam: yeşil/anahtar kelimeler sRGB ile yeterince yakındır;
         * oransal/gamut dışı renklerde hata payı bırakılır. */
        return [clamp255(Math.round(cp[0] * 255)), clamp255(Math.round(cp[1] * 255)), clamp255(Math.round(cp[2] * 255)),
          cp.length > 3 ? Math.min(1, Math.max(0, cp[3])) : 1];
      }
      return null;
    }
    return null;
  }

  /** `linear-gradient(...)` metnindeki tüm renk duraklarını çözer. */
  function gradientStops(image) {
    if (!image || image === "none") return [];
    if (!/gradient\(/i.test(image)) return [];
    var out = [];
    var re = /(rgba?\([^)]*\)|hsla?\([^)]*\)|oklch\([^)]*\)|oklab\([^)]*\)|color\([^)]*\)|#[0-9a-fA-F]{3,8})/g;
    var m;
    while ((m = re.exec(image))) {
      var color = parseColor(m[1]);
      if (color) out.push(color);
    }
    return out;
  }

  function composite(foreground, background) {
    var a = foreground[3] === undefined ? 1 : foreground[3];
    if (a >= 1) return [foreground[0], foreground[1], foreground[2], 1];
    var b = background || [255, 255, 255, 1];
    var ba = b[3] === undefined ? 1 : b[3];
    var outA = a + ba * (1 - a);
    if (outA <= 0) return [0, 0, 0, 0];
    return [
      (foreground[0] * a + b[0] * ba * (1 - a)) / outA,
      (foreground[1] * a + b[1] * ba * (1 - a)) / outA,
      (foreground[2] * a + b[2] * ba * (1 - a)) / outA,
      outA,
    ];
  }

  function channel(v) {
    var c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  function luminance(rgb) {
    return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
  }

  function ratio(foreground, background) {
    var a = luminance(foreground), b = luminance(background);
    var hi = Math.max(a, b), lo = Math.min(a, b);
    return (hi + 0.05) / (lo + 0.05);
  }

  function thresholdFor(fontSizePx, fontWeight) {
    var weight = Number(fontWeight) || 400;
    if (fontSizePx >= 24 || (fontSizePx >= 18.66 && weight >= 700)) return 3;
    return 4.5;
  }

  /* ── DOM yürüyüşü ───────────────────────────────────────────────────── */

  function styleOf(win, el) { return win.getComputedStyle(el); }

  function ownText(el) {
    var text = "";
    for (var i = 0; i < el.childNodes.length; i++) {
      var n = el.childNodes[i];
      if (n.nodeType === 3) text += n.nodeValue;
    }
    return text.replace(/\s+/g, " ").trim();
  }

  function opacityChain(win, el) {
    var total = 1, node = el;
    while (node && node.nodeType === 1) {
      total *= Number(styleOf(win, node).opacity);
      node = node.parentElement;
    }
    return Number.isFinite(total) ? total : 1;
  }

  /**
   * WCAG 1.4.3 "pasif arayüz bileşeni" istisnası: devre dışı bırakılmış
   * öğenin metni kontrast yükümlülüğü taşımaz. Doğrulandı: `disabled:opacity-40`
   * taşıyan düğmeler beyaz/üstü-sky-500 ölçümünde 1,58:1 görünüp 52 sahte
   * ihlal üretti (görevli olmayan durum).
   */
  function isInactive(el) {
    var node = el;
    while (node && node.nodeType === 1) {
      if (node.disabled === true) return true;
      if (node.getAttribute && node.getAttribute("aria-disabled") === "true") return true;
      node = node.parentElement;
    }
    return false;
  }

  function isHiddenFromSight(win, el, cs) {
    if (cs.visibility === "hidden" || cs.display === "none") return true;
    if (el.getAttribute && el.getAttribute("aria-hidden") === "true") return true;
    var rects = el.getClientRects();
    if (!rects.length) return true;
    var w = 0, h = 0;
    for (var i = 0; i < rects.length; i++) {
      w = Math.max(w, rects[i].width); h = Math.max(h, rects[i].height);
    }
    if (w < 2 || h < 2) return true; // sr-only / çizilmeyen
    var clip = cs.clip || "";
    if (/rect\(0px,\s*0px,\s*0px,\s*0px\)|rect\(0px 0px 0px 0px\)/.test(clip)) return true;
    if (cs.clipPath && cs.clipPath !== "none" && /inset\(5/.test(cs.clipPath)) return true;
    return false;
  }

  /**
   * Öğenin boya zeminini zincirle çözer.
   * @returns {{solids:number[][], worst:boolean, source:string}} solids: üst üste
   *   bindirilecek opak katmanlar; `worst` gerçek bir gradyan içeriyorsa true.
   */
  function backgroundsOf(win, el) {
    var layers = [];
    var gradient = false;
    var node = el;
    while (node && node.nodeType === 1) {
      var cs = styleOf(win, node);
      var stops = gradientStops(cs.backgroundImage);
      if (stops.length) {
        gradient = true;
        layers.push({ stops: stops, alpha: 1 });
      }
      var bg = parseColor(cs.backgroundColor);
      if (bg) {
        var alpha = bg[3] === undefined ? 1 : bg[3];
        if (alpha > 0) layers.push({ stops: [bg], alpha: alpha });
        if (alpha >= 1) break;
      }
      node = node.parentElement;
    }
    /*
     * Yürüyüş içten dışa; boyama sırası dıştan içe. Katmanlar ters
     * çevrilmezse alt sayfa zemini üstteki yarı saydam paneli ezer ve ölçüm
     * yanlış çıkar (birim testte yakalandı: 1,78 ≠ 1,89).
     */
    layers.reverse();
    return { layers: layers, gradient: gradient };
  }

  /** Katmanları beyaz/siyah varsayılanı üzerine bindirip olası zeminleri üretir. */
  function resolveSurfaces(layers, base) {
    var combos = [base];
    for (var i = 0; i < layers.length; i++) {
      var stops = layers[i].stops;
      var next = [];
      for (var c = 0; c < combos.length; c++) {
        for (var s = 0; s < stops.length; s++) {
          next.push(composite(stops[s], combos[c]));
        }
      }
      combos = next;
      if (combos.length > 64) combos = combos.slice(0, 64);
    }
    return combos;
  }

  /**
   * Sayfadaki tüm görünür metinleri ölçer.
   *
   * @param {Window} win
   * @param {{root?:Element, base:string, exclude?:string[], include?:string[]}} opts
   * @returns {{measured:number, violations:Array, gradients:number, skipped:number, lowest:number}}
   */
  function p26ContrastAudit(win, opts) {
    opts = opts || {};
    var root = opts.root || win.document.body;
    var base = parseColor(opts.base) || [7, 11, 20, 1];
    var exclude = opts.exclude || [];
    var include = opts.include || [];
    var excludeRe = exclude.length ? new RegExp(exclude.join("|"), "i") : null;
    var includeRe = include.length ? new RegExp(include.join("|"), "i") : null;
    var violations = [];
    var measured = 0, gradients = 0, skipped = 0, lowest = Infinity;

    var all = root.querySelectorAll("*");
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      var text = ownText(el);
      if (!text) continue;
      var cs = styleOf(win, el);
      if (isHiddenFromSight(win, el, cs)) { skipped++; continue; }
      if (isInactive(el)) { skipped++; continue; }
      var selector = el.tagName.toLowerCase() + (typeof el.className === "string" && el.className ? "." + el.className.split(/\s+/).filter(Boolean).slice(0, 3).join(".") : "");
      if (excludeRe && excludeRe.test(selector)) { skipped++; continue; }
      if (includeRe && !includeRe.test(selector)) { skipped++; continue; }

      var size = parseFloat(cs.fontSize) || 16;
      var weight = cs.fontWeight || "400";
      var opacity = opacityChain(win, el);
      if (opacity <= 0.02) { skipped++; continue; }
      var color = parseColor(cs.color);
      if (!color) { skipped++; continue; }
      color = [color[0], color[1], color[2], (color[3] === undefined ? 1 : color[3]) * opacity];

      var bg = backgroundsOf(win, el);
      var surfaces = resolveSurfaces(bg.layers, base);
      if (bg.gradient) gradients++;

      var need = thresholdFor(size, weight);
      var best = null;
      for (var s = 0; s < surfaces.length; s++) {
        var fg = composite(color, surfaces[s]);
        var value = ratio(fg, surfaces[s]);
        if (!best || value < best.value) best = { value: value, fg: fg, bg: surfaces[s] };
      }
      if (best.value < lowest) lowest = best.value;
      measured++;
      if (best.value < need - 0.005) {
        violations.push({
          selector: selector.slice(0, 120),
          text: text.slice(0, 60),
          size: Math.round(size * 100) / 100,
          weight: weight,
          needed: need,
          value: Math.round(best.value * 100) / 100,
          fg: best.fg.map(function (v, k) { return k < 3 ? Math.round(v) : Math.round(v * 100) / 100; }),
          bg: best.bg.map(function (v, k) { return k < 3 ? Math.round(v) : Math.round(v * 100) / 100; }),
          gradient: bg.gradient,
        });
      }
    }
    violations.sort(function (a, b) { return a.value - b.value; });
    return {
      measured: measured,
      violations: violations,
      gradients: gradients,
      skipped: skipped,
      lowest: lowest === Infinity ? null : Math.round(lowest * 100) / 100,
    };
  }

  global.p26ContrastAudit = p26ContrastAudit;
  global.p26ContrastDom = {
    parseColor: parseColor, gradientStops: gradientStops, composite: composite,
    luminance: luminance, ratio: ratio, thresholdFor: thresholdFor, ownText: ownText, isInactive: isInactive,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
