/*
 * Küçük bir JSX gezgini: açılış etiketlerini, nitelik metnini ve ata zincirini
 * döndürür. Tam bir çözümleyici değil; yorumları ve string/koşu ifadelerini
 * atlayarak ilerler (accessibility bekçileri için yeterli).
 */

const VOID = new Set(["input", "img", "br", "hr", "input", "meta", "link", "area", "col", "source", "track", "wbr"]);

/** Yorumları ve string/koşu (template literal) içeriklerini boşlukla değiştirir. */
export function codeOnly(src) {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end === -1 ? src.length : end + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
      continue;
    }
    if (ch === "/" && src[i + 1] === "/") {
      const end = src.indexOf("\n", i);
      const stop = end === -1 ? src.length : end;
      out += " ".repeat(stop - i);
      i = stop;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      let inner = "";
      while (j < src.length && src[j] !== ch) {
        if (src[j] === "\\") { inner += "  "; j += 2; continue; }
        inner += src[j]; j++;
      }
      // template literal içindeki ${...} ifadeleri koda dahildir
      if (ch === "`" && inner.includes("${")) {
        out += " " + inner.replace(/[^$\{}]/g, " ") + " ";
      } else {
        out += " ".repeat(j - i + 1);
      }
      i = j + 1;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/** `start` konumundaki açılış etiketini okur. */
export function readOpenTag(code, start) {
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
      return {
        name: name[1], attrs, attrsStart,
        selfClosing: ch === "/" || VOID.has(name[1].toLowerCase()),
        end: i + 1,
      };
    }
  }
  return null;
}

/**
 * Tüm açılış etiketlerini ata zinciriyle dizer.
 *
 * @returns {{name:string, attrs:string, start:number, end:number, line:number, parent:number|null, depth:number}[]}
 */
export function walkElements(code) {
  const out = [];
  const stack = [];
  let index = 0;
  while (index < code.length) {
    const next = code.indexOf("<", index);
    if (next === -1) break;
    if (code[next + 1] === "/") {
      const close = code.indexOf(">", next);
      if (stack.length && close > next) stack.pop();
      index = close + 1;
      continue;
    }
    const tag = /^<[A-Za-z]/.test(code.slice(next)) ? readOpenTag(code, next) : null;
    if (!tag) { index = next + 1; continue; }
    const element = {
      name: tag.name,
      attrs: tag.attrs,
      attrsStart: tag.attrsStart,
      start: next,
      end: tag.end,
      line: code.slice(0, next).split("\n").length,
      parent: stack.length ? stack[stack.length - 1] : null,
      depth: stack.length,
    };
    out.push(element);
    if (!tag.selfClosing) stack.push(out.length - 1);
    index = tag.end;
  }
  return out;
}

/** Bir etiketin kendisi ve ataları arasında predicate ile ilk eşleşmeyi bulur. */
export function findSelfOrAncestor(elements, index, predicate) {
  let cursor = index;
  while (cursor !== null && cursor !== undefined) {
    if (predicate(elements[cursor])) return elements[cursor];
    cursor = elements[cursor].parent;
  }
  return null;
}
