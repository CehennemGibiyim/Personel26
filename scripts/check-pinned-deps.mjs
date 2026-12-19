#!/usr/bin/env node
/**
 * Bağımlılık sabitliği denetimi (`npm run check:deps`).
 *
 * Personel26 iki yere "ürün" olarak paketleniyor:
 *   • Windows taşınabilir uygulaması — `.next/standalone` sunucusu + gömülü Node
 *   • GitHub Pages sürümü — tarayıcıda çalışan PGlite/WASM motoru
 * Bu yüzden çalışma zamanında kullanılan hiçbir paket kayan bir aralıkla
 * (`^16.3.7` gibi) tanımlı olmamalı: aralık, kilit dosyası silinir veya
 * `npm install` ile yenilenirse sessizce başka bir sürüm getirir. Ölçülen
 * örnek: `next: ^16.3.7` tanımı kilitte 16.4.5'e kaymıştı.
 *
 * Kurallar (yalnızca `dependencies` — geliştirme araçları ürüne girmez):
 *   1. Sürüm tam olmalı (`16.4.5`) ya de URL/dosya gibi sabit bir kaynak olmalı.
 *      `^`, `~`, `*`, `x`, `latest`, aralık (`>=1 <2`) kabul edilmez.
 *   2. `package-lock.json` kök girdileri `package.json` ile birebir aynı olmalı
 *      (değilse `npm ci` "lock file ... does not match" ile düşer).
 *   3. `eslint-config-next`, `next` ile aynı sürümde olmalı (Next'in lint
 *      kuralları derleyici sürümüyle birlikte gelir; fark = sessiz kural kaybı).
 *   4. `--installed` verilirse `node_modules` içindeki gerçek sürümler de
 *      karşılaştırılır (kilit bozulmuşsa burada yakalanır).
 *
 * ÇIKIŞ: 0 = uygun, 1 = kural ihlali, 2 = dosya okunamadı.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const checkInstalled = process.argv.includes("--installed");

function readJson(relative) {
  const file = path.join(root, relative);
  if (!existsSync(file)) {
    console.error(`HATA: ${relative} bulunamadı.`);
    process.exit(2);
  }
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    console.error(`HATA: ${relative} çözümlenemedi: ${error.message}`);
    process.exit(2);
  }
}

const pkg = readJson("package.json");
const lock = readJson("package-lock.json");
const deps = pkg.dependencies ?? {};
const lockRootDeps = lock.packages?.[""]?.dependencies ?? {};
const lockRootDevDeps = lock.packages?.[""]?.devDependencies ?? {};

const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const FIXED_SOURCE = /^(?:https?:\/\/|file:|link:|workspace:|npm:)/;

const problems = [];

// 1) Çalışma zamanı paketleri tam sürümle sabitlenmeli
for (const [name, range] of Object.entries(deps)) {
  if (EXACT.test(range) || FIXED_SOURCE.test(range)) continue;
  problems.push(
    `package.json → dependencies["${name}"] = "${range}" kayan bir aralık. ` +
      `Tam sürüm kullanın (ör. "${lock.packages[`node_modules/${name}`]?.version ?? range.replace(/^[\^~]/, "")}").`,
  );
}

// 2) Kilit dosyası kök girdileri package.json ile aynı olmalı
for (const [name, range] of Object.entries(deps)) {
  const locked = lockRootDeps[name];
  if (locked === undefined) {
    problems.push(`package-lock.json kök girdisinde "${name}" yok — kilit ile package.json senkron değil.`);
  } else if (locked !== range) {
    problems.push(`package-lock.json kök girdisi "${name}" = "${locked}", package.json = "${range}" (npm ci düşer).`);
  }
}

// 3) eslint-config-next, next ile aynı sürümde olmalı
const nextRange = deps.next ?? pkg.devDependencies?.next;
const configNextRange = pkg.devDependencies?.["eslint-config-next"];
if (nextRange && configNextRange && EXACT.test(nextRange) && configNextRange !== nextRange) {
  problems.push(
    `eslint-config-next ("${configNextRange}") next ("${nextRange}") ile aynı sürümde olmalı; ` +
      "Next'in lint kuralları derleyiciyle birlikte gelir.",
  );
}

// 4) (isteğe bağlı) kurulu sürümler
if (checkInstalled) {
  for (const [name, range] of Object.entries(deps)) {
    if (!EXACT.test(range)) continue; // kayan aralık zaten yukarıda raporlandı
    const manifest = path.join(root, "node_modules", name, "package.json");
    if (!existsSync(manifest)) {
      problems.push(`node_modules/${name} kurulu değil ('npm ci' çalıştırın).`);
      continue;
    }
    let installed = null;
    try {
      installed = JSON.parse(readFileSync(manifest, "utf8")).version;
    } catch (error) {
      problems.push(`node_modules/${name}/package.json okunamadı: ${error.message}`);
      continue;
    }
    if (installed !== range) {
      problems.push(`node_modules/${name} = ${installed}, package.json = ${range} (kilit bozulmuş).`);
    }
  }
}

if (problems.length) {
  console.error(`Bağımlılık sabitliği: ${problems.length} sorun`);
  for (const problem of problems) console.error(`  • ${problem}`);
  console.error(
    "\nYükseltme usulü: ikisini birlikte ve tam sürümle değiştirin, sonra kilit + testler:\n" +
      "  npm install next@16.5.3 eslint-config-next@16.5.3 --save-exact\n" +
      "  npm run check:deps && npm run typecheck && npm run lint && npm run build && npm run pages:build && npm run smoke",
  );
  process.exit(1);
}

console.log(
  `Bağımlılık sabitliği OK: ${Object.keys(deps).length} çalışma zamanı paketi tam sürümle sabit` +
    `${checkInstalled ? " ve node_modules ile birebir aynı" : ""}.`,
);
