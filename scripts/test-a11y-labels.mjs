import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Personel26 — etiket/odak bekçisi (16. tur, tarayıcı gerektirmez).
 *
 * Kaynak kodda çalışma zamanında kurulan `<Field label=...>` bağlantısını tam
 * olarak çözmek mümkün değil; bu bekçi bu yüzden *yapısal* değişmezleri denetler:
 *
 *   A. `<Field>` blokları
 *      - iç içe geçmez (bağlantı tek çocukta kurulur, iç içe blok belirsizleştirir)
 *      - `label` özelliği vardır
 *      - birden fazla kontrollü öğe içeriyorsa `as="group"` olmalıdır
 *        (aksi hâlde etiket yalnızca ilk çocuğa bağlanır, diğerleri adsız kalır)
 *      - tek çocuğu etiketlenebilir bir öğe olmalıdır (`input/select/textarea`
 *        veya ui-kit sarmalayıcıları); `<div>` gibi sarmalayıcıya `id` vermek
 *        `label[for]` bağını boşa çıkarır
 *   B. `<Field>`/`<label>` dışında kalan kontroller kendi erişilebilir adını
 *      taşımmalıdır (`aria-label`, `aria-labelledby`, `title`, `placeholder`)
 *   C. Tablolar adlandırılmalı (`aria-label`/`caption`) ve `<thead>` hücreleri
 *      `scope` taşımalıdır
 *   D. Odak çizgisi: `outline` kaldıran her kural listelenmiş olmalı, odak
 *      imzası üreten kuralların hiçbiri silinmemiş olmalıdır (WCAG 2.4.7)
 *
 * Çalıştırma: node scripts/test-a11y-labels.mjs
 */

// Bekçinin hangi ağacı tarayacağı (negatif test için P26_A11Y_ROOT ile değiştirilebilir).
const ROOT = process.env.P26_A11Y_ROOT
  ? path.resolve(process.env.P26_A11Y_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONTROL = /<(input|select|textarea|TextInput|SelectInput|TextArea)\b/g;
const NATIVE_OR_WRAPPER = new Set(["input", "select", "textarea", "TextInput", "SelectInput", "TextArea"]);

/** JSX/TS dosyasından blok ve satır yorumlarını düşürür (desenler yorumda kalmasın). */
function codeOnly(source) {
  const withoutBlock = source.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "));
  return withoutBlock.replace(/^\s*\/\/.*$/gm, "");
}

/**
 * JSX açılış etiketini dengeli tarar: `{...}` ifadeleri içindeki `>` (ör. `=>`)
 * etiketi bitirmez. (start) `<ad` indeksinden nitelik metnini ve etiket sonunu
 * döndürür.
 */
function readOpenTag(code, start) {
  const nameMatch = /^<([A-Za-z][\w.]*)/.exec(code.slice(start));
  if (!nameMatch) return null;
  let depth = 0;
  let quote = "";
  for (let i = start + nameMatch[0].length; i < code.length; i++) {
    const ch = code[i];
    if (quote) {
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") { quote = ch; continue; }
    if (ch === "{") { depth++; continue; }
    if (ch === "}") { depth--; continue; }
    if (ch === ">" && depth === 0) {
      return { name: nameMatch[1], attrs: code.slice(start + nameMatch[0].length, i), end: i + 1 };
    }
  }
  return null;
}

/** Verilen adlardaki açılış etiketlerini (ad, nitelikler, indeks) üretir. */
function* openTags(code, names) {
  const pattern = new RegExp(`<(${names.join("|")})\\b`, "g");
  let match;
  while ((match = pattern.exec(code))) {
    const tag = readOpenTag(code, match.index);
    if (!tag) continue;
    yield { ...tag, index: match.index };
    pattern.lastIndex = tag.end;
  }
}

function firstTag(fragment) {
  const match = /<([A-Za-z][\w.]*)/.exec(fragment);
  return match ? match[1] : "";
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith(".tsx")) out.push(full);
  }
  return out;
}

const findings = [];
function report(kind, file, line, detail) {
  findings.push({ kind, file: path.relative(ROOT, file), line, detail });
}

const lineOf = (source, index) => source.slice(0, index).split("\n").length;

const files = walk(path.join(ROOT, "src"));

// ── A + B: Field blokları ve kontroller ──────────────────────────────────
const fieldBlocks = [];
for (const file of files) {
  const raw = readFileSync(file, "utf8");
  const code = codeOnly(raw);

  // A) Field blokları
  const fieldRe = /<Field\b/g;
  let match;
  while ((match = fieldRe.exec(code))) {
    const tag = readOpenTag(code, match.index);
    if (!tag) continue;
    const openTag = code.slice(match.index, tag.end);
    const bodyStart = tag.end;
    fieldRe.lastIndex = bodyStart;
    const close = code.indexOf("</Field>", bodyStart);
    if (close === -1) continue;
    const body = code.slice(bodyStart, close);
    const line = lineOf(code, match.index);
    fieldBlocks.push({ file, line, start: match.index, end: close });
    if (/<Field\b/.test(body)) report("field:içe-içe", file, line, "Field içinde Field");
    if (!/\blabel=/.test(openTag)) report("field:etiketsiz", file, line, openTag.slice(0, 70));

    const controls = [...body.matchAll(CONTROL)].map((m) => m[1]);
    const asGroup = /\bas="group"/.test(openTag);
    if (controls.length >= 2 && !asGroup) {
      report("field:çok-çocuk-grupsuz", file, line, `${controls.length} kontrol var, as="group" yok`);
    }
    if (controls.length === 0) {
      const buttons = (body.match(/<button\b/g) || []).length;
      if (buttons >= 2 && !asGroup) {
        report("field:düğme-destesi", file, line, `${buttons} düğme var, as="group" yok`);
      }
    }
    if (controls.length === 1 && !asGroup) {
      // Etiket tek çocuğa bağlanır; çocuk sarmalayıcı ise bağlantı boşa gider.
      const wrapper = firstTag(body);
      if (wrapper && !NATIVE_OR_WRAPPER.has(wrapper)) {
        report("field:sarmalayıcı-çocuk", file, line, `tek çocuk <${wrapper}>, etiket ona yapışıyor`);
      }
    }
  }

  // B) Field/label dışında kalan kontroller
  const insideBlock = (index) => fieldBlocks.some((b) => b.file === file && index > b.start && index < b.end);
  for (const m of openTags(code, ["input", "select", "textarea", "TextInput", "SelectInput", "TextArea"])) {
    const attrs = m.attrs;
    if (/type=["']hidden["']/.test(attrs)) continue;
    if (insideBlock(m.index)) continue;
    // ui-kit sarmalayıcıları adı çağırandan alır ({...props}).
    if (/\{\.\.\.(props|rest)\}/.test(attrs)) continue;
    const before = code.slice(Math.max(0, m.index - 900), m.index);
    const wrappedInLabel = /<label\b(?![\s\S]*<\/label>)/.test(before.slice(before.lastIndexOf("<label")));
    // `id="sa-bit"` + `htmlFor="sa-bit"` ya da `id={x}` + `htmlFor={x}` eşleşmesi
    const idLiteral = /id="([^"]+)"/.exec(attrs);
    const idExpr = /id=\{\s*([^}]+?)\s*\}/.exec(attrs);
    const boundById = idLiteral
      ? code.includes(`htmlFor="${idLiteral[1]}"`)
      : Boolean(idExpr) && code.includes(`htmlFor={${idExpr[1]}}`);
    const named = /aria-label=|aria-labelledby=|title=|placeholder=|htmlFor=/.test(attrs) || boundById;
    if (!named && !wrappedInLabel) {
      report("kontrol:adsız", file, lineOf(code, m.index), `<${m.name}> ${attrs.replace(/\s+/g, " ").trim().slice(0, 80)}`);
      continue;
    }
    // Yalnız `title`/`placeholder` ile adlanan alan (Field bağı veya sarmalayan
    // <label> yoksa) kırılgandır: dolu alanda placeholder kaybolur, ipucu ise
    // ekran okuyucuda garantili duyurulmaz (WCAG 3.3.7 / 1.3.1).
    const weakOnly = boundById
      ? false
      : !/aria-label=|aria-labelledby=/.test(attrs) && /title=|placeholder=/.test(attrs);
    if (weakOnly && !wrappedInLabel) {
      report("kontrol:zayıf-ad", file, lineOf(code, m.index), `<${m.name}> ${attrs.replace(/\s+/g, " ").trim().slice(0, 80)}`);
    }
  }

  // B2) Kendi alanıyla ilişkisi olmayan <label>: ne htmlFor ne sarmalanan kontrol
  for (const m of code.matchAll(/<label\b/g)) {
    const tag = readOpenTag(code, m.index);
    if (!tag) continue;
    if (/htmlFor=|aria-label=/.test(tag.attrs)) { continue; }
    const close = code.indexOf("</label>", tag.end);
    const body = code.slice(tag.end, close === -1 ? tag.end + 200 : close);
    if (!/<(input|select|textarea|TextInput|SelectInput|TextArea)\b/.test(body)) {
      report("label:ilgisiz", file, lineOf(code, m.index), tag.attrs.replace(/\s+/g, " ").trim().slice(0, 50));
    }
  }

  // C) Tablo semantiği
  for (const m of openTags(code, ["table"])) {
    const tail = code.slice(m.index, m.index + 700);
    if (!/aria-label=/.test(m.attrs) && !/<caption/.test(tail)) {
      report("table:adsız", file, lineOf(code, m.index), `<table> ${m.attrs.replace(/\s+/g, " ").trim().slice(0, 60)}`);
    }
  }
  for (const m of code.matchAll(/<thead>[\s\S]*?<\/thead>/g)) {
    const headers = [...openTags(m[0], ["th"])].filter((h) => !/scope=/.test(h.attrs));
    if (headers.length) {
      report("table:scope-yok", file, lineOf(code, m.index), `${headers.length} başlık hücresi scope taşımıyor`);
    }
  }
}

// ── D: Odak çizgisi ──────────────────────────────────────────────────────
const CSS_FILES = ["src/app/globals.css", "src/app/settings.css"];
// `outline` kaldıran kural seçicileri; her biri aynı dosyada bir odak imzasıyla
// dengelenmek zorunda. Yeni bir tane eklenirse önce burada listelenmeli.
const OUTLINE_BASELINE = [
  "src/app/globals.css|.pui .day-inp",
  "src/app/globals.css|.pui .o-inp",
  "src/app/globals.css|.roster-select",
  "src/app/settings.css|.settings-input",
];
// Odak imzası üreten kuralların silinmesini de engelleyen desenler.
const FOCUS_AFFORDANCES = [
  ["src/app/globals.css", /\binput:focus-visible,\s*select:focus-visible,\s*textarea:focus-visible\s*{[^}]*outline:\s*2px/],
  ["src/app/globals.css", /\.pui \.day-inp:focus-visible,[^{]*{[^}]*outline:\s*2px/],
  ["src/app/globals.css", /a:focus-visible,\s*button:focus-visible[\s\S]{0,160}?outline:\s*2px/],
  ["src/app/globals.css", /\.skip-link:focus\s*{[^}]*outline:\s*2px/],
  ["src/app/settings.css", /\.search-modal-input input:focus-visible\s*{[^}]*outline:2px/],
  ["src/app/settings.css", /\.theme-search input:focus-visible\s*{[^}]*outline:2px/],
  ["src/app/settings.css", /\.settings-root button:focus-visible[\s\S]{0,200}?outline/],
  ["src/app/settings.css", /\.settings-input:focus\s*{[^}]*box-shadow/],
];

for (const rel of CSS_FILES) {
  const css = readFileSync(path.join(ROOT, rel), "utf8");
  for (const m of css.matchAll(/([^{}]*)\{([^}]*outline:\s*(?:none|0)[^}]*)\}/g)) {
    const selector = m[1].trim().replace(/\s+/g, " ");
    if (/:focus/.test(selector)) continue; // odak kuralının kendisiyse sorun değil
    if (!OUTLINE_BASELINE.some((entry) => entry === `${rel}|${selector}`)) {
      report("css:outline-kaldırma", path.join(ROOT, rel), lineOf(css, m.index), `listelenmemiş seçici: ${selector.slice(0, 60)}`);
    }
  }
  for (const [file, pattern] of FOCUS_AFFORDANCES) {
    if (file !== rel) continue;
    assert.ok(pattern.test(css), `css:odak-imzası-eksik — ${rel} içinde beklenen kural bulunamadı: ${pattern.source.slice(0, 60)}`);
  }
}

// ── Sonuç ────────────────────────────────────────────────────────────────
const byKind = new Map();
for (const finding of findings) byKind.set(finding.kind, (byKind.get(finding.kind) ?? 0) + 1);
for (const kind of [...byKind.keys()].sort()) {
  console.log(`\n── ${kind} (${byKind.get(kind)}) ──`);
  for (const f of findings.filter((x) => x.kind === kind).slice(0, 20)) {
    console.log(`  ${f.file}:${f.line}  ${f.detail}`);
  }
}
console.log(`\n${files.length} kaynak dosyası, ${fieldBlocks.length} <Field> bloğu tarandı · bulgu: ${findings.length}`);
assert.equal(findings.length, 0, `${findings.length} erişilebilirlik bulgusu var (ilk: ${findings[0]?.file}:${findings[0]?.line} ${findings[0]?.detail})`);
console.log("Erişilebilirlik bekçisi geçti: etiket bağlantıları, tablo semantiği ve odak imzaları tam.");
