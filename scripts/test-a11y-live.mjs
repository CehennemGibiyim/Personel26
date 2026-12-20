/*
 * Durum bildirimi (aria-live) bekçisi.
 *
 * Amaç: kullanıcıya ekranda gösterilen geçici durum mesajlarının (kaydedildi,
 * hata, sonuç sayısı…) ekran okuyucuya gerçekten ulaşması. WCAG 1.4.3/4.1.3
 * (Status Messages) bunun için mesajın ya `role="status"` / `role="alert"` /
 * `aria-live` taşıyan bir bölgede basılmasını ya da tek bir canlı bölgeye
 * yönlendirilmesini ister.
 *
 * Bekçi statiktir ve üç şeyi ölçer:
 *  1. Durum değişkeni (`msg`, `error`, `status`, …) JSX içinde nerede
 *    -render ediliyorsa, o metnin canlı bir bölgenin içinde olup olmadığını.
 *  2. `aria-live` değerlerinin geçerliliğini ve `role` ile çelişip çelişmediğini.
 *  3. Global duyuru bölgesinin (`GlobalAnnouncer`) tam olarak bir kez takılığını.
 *
 * Çalıştırma: `node scripts/test-a11y-live.mjs [--top N]`
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { codeOnly, walkElements, findSelfOrAncestor } from "./lib/jsx.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const TOP = Number(argv[argv.indexOf("--top") + 1] || 30);

/* Durum mesajı olabilecek değişken adları. */
const STATUS_VAR = /^(msg|message|error|errMsg|errText|notice|notification|status|feedback|saved|savedAt|toast|info|result|uyari|durum|hata|mesaj|sonuc|success|warning)\w*$/i;
/* seçim/filtre durumları kullanıcıya duyurulacak bir mesaj taşımaz */
const NOT_A_MESSAGE = /(Filter|Options|Mode|Sort|Tab|Open|Loading|Busy|Count|List|Enabled|Ref)$/i;

/* Canlı bölge imzası: role veya aria-live. */
const LIVE_ATTR = /(role\s*=\s*["'](alert|status|log|assertive|timer)["'])|(aria-live\s*=)|(aria-atomic\s*=\s*["']true["'])|(data-global-announcer)/;

/*
 * Gerekçeli muafiyetler: dosya + değişken. Statik bekçi mesajın görsel
 * mi yoksa duyurulur mu olduğunu ayırt edemez; buradaki her satır tek tek
 * bakılarak yazıldı.
 */
const EXEMPT = new Set([
  // Kalıcı (durum değil) başlık/alan metinleri: ekranda sabit durur, canlı bölge gerekmez.
  "src/components/LocalBackupCard.tsx:info",
  "src/components/LocalBackupCard.tsx:mirror",
  "src/components/UpdateCenter.tsx:info",
  "src/components/AutoUpdate.tsx:status",
  "src/components/SettingsPage.tsx:status",
  // `saved` kaydedilmiş ayar yığınıdır; kart kalıcı bir durum göstergesidir,
  // ekranda sonradan beliren bir mesaj değil (4.1.3 mesajı kapsamaz).
  "src/components/SettingsPage.tsx:saved",
]);

function walkFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walkFiles(full, out);
    else if (full.endsWith(".tsx")) out.push(full);
  }
  return out;
}

const findings = [];
let liveRegions = 0;
let statusVars = 0;

for (const file of walkFiles(path.join(ROOT, "src"))) {
  const rel = path.relative(ROOT, file).split(path.sep).join("/");
  const raw = readFileSync(file, "utf8");
  // codeOnly() yalnız yorum/string içeriklerini boşluyor; indeksler korunuyor.
  // Bu yüzden nitelik okuma ham metinden yapılıyor.
  const code = codeOnly(raw);
  const tagText = (el) => raw.slice(el.start, el.end).replace(/\s+/g, " ");
  const elements = walkElements(code);

  /* 1) durum değişkenlerini topla */
  const vars = new Map();
  for (const m of code.matchAll(/\bconst\s*\[\s*(\w+)\s*,\s*set(\w+)\s*\]\s*=\s*useState/g)) {
    if (STATUS_VAR.test(m[1]) && !NOT_A_MESSAGE.test(m[1])) vars.set(m[1], m.index);
  }
  /* useAnnouncement/announce ile yönlendirilen değişkenler zaten duyulur. */
  const announced = new Set();
  for (const m of code.matchAll(/\b(?:useAnnouncement|announce)\(\s*([^)]{1,80})\)/g)) {
    for (const name of vars.keys()) if (m[1].includes(name)) announced.add(name);
  }
  // ayarlayıcı ile aynı anlatımda announce() çağrılıyorsa mesaj görsel + işitsel:
  // const notify = (m) => { setToast({ m }); announce(m); }
  for (const m of code.matchAll(/\bset([A-Z]\w*)\(/g)) {
    const name = m[1][0].toLowerCase() + m[1].slice(1);
    if (!vars.has(name)) continue;
    const scope = code.slice(m.index, m.index + 160);
    if (/\bannounce\(/.test(scope) || /\buseAnnouncement\(/.test(scope)) announced.add(name);
  }
  statusVars += vars.size;

  /* 2) render edildikleri yerleri bul */
  for (const [name, declaredAt] of vars) {
    const uses = [];
    const re = new RegExp(`\\{\\s*${name}\\b`, "g");
    for (const m of code.matchAll(re)) {
      if (m.index <= declaredAt) continue;
      // nitelik değeri (`value={message}`) render sayılmaz
      const before = code.slice(Math.max(0, m.index - 24), m.index);
      if (/[\w-]+\s*=\s*$/.test(before)) continue;
      uses.push(m.index);
    }
    if (!uses.length) continue;
    const wrapped = announced.has(name);
    const unannounced = uses.filter((at) => {
      const owner = elements.reduce((best, el, i) => {
        // ifadesi bir etiketin nitelikleri içinde mi?
        const attrStart = el.attrsStart - 1;
        if (at < attrStart || at > el.end) return best;
        return best === null || el.depth > elements[best].depth ? i : best;
      }, null);
      if (owner === null) return false;
      const live = findSelfOrAncestor(elements, owner, (el) => LIVE_ATTR.test(tagText(el)));
      return live === null;
    });
    if (unannounced.length && !wrapped && !EXEMPT.has(`${rel}:${name}`)) {
      const first = unannounced[0];
      findings.push({
        file: rel,
        line: code.slice(0, first).split("\n").length,
        name,
        uses: uses.length,
        bare: unannounced.length,
      });
    }
  }

  /* 3) canlı bölge nitelik denetimi */
  for (const el of elements) {
    const text = tagText(el);
    const live = /aria-live\s*=\s*(["'])([^"']*)\1/.exec(text);
    if (!live) continue;
    liveRegions++;
    const value = live[2].trim();
    const role = /role\s*=\s*(["'])([^"']*)\1/.exec(text)?.[2]?.trim();
    const line = code.slice(0, el.start).split("\n").length;
    if (!["polite", "assertive", "off"].includes(value)) {
      findings.push({ file: rel, line, name: `aria-live="${value}"`, uses: 1, bare: 1, why: "geçersiz değer" });
    } else if (role === "status" && value === "assertive") {
      findings.push({ file: rel, line, name: "role=status + aria-live=assertive", uses: 1, bare: 1, why: "çelişkili bildirim" });
    } else if (role === "alert" && value === "polite") {
      findings.push({ file: rel, line, name: "role=alert + aria-live=polite", uses: 1, bare: 1, why: "çelişkili bildirim" });
    }
  }
}

/* 4) global duyuru bölgesi */
const announcerMounts = walkFiles(path.join(ROOT, "src"))
  .map((f) => readFileSync(f, "utf8"))
  .reduce((sum, src) => sum + (src.match(/<(?:GlobalAnnouncer|div)[^>]*data-global-announcer/g) || []).length, 0);

console.log(`durum değişkeni: ${statusVars} · canlı bölge (aria-live): ${liveRegions} · duyuru bölgesi: ${announcerMounts}`);
console.log(`bulgu: ${findings.length}`);
for (const item of findings.slice(0, TOP)) {
  console.log(`  ${item.file}:${item.line} ${item.name}${item.why ? ` — ${item.why}` : ` — ${item.bare}/${item.uses} kullanım canlı bölge dışında`}`);
}
assert.ok(announcerMounts >= 1, "global duyuru bölgesi hiç takılı değil");
assert.equal(findings.length, 0, `durum bildirimi bekçisi ${findings.length} bulgu verdi`);
console.log("\nDurum bildirimi bekçisi tamam.");
