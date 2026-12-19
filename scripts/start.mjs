#!/usr/bin/env node
/**
 * `npm start` — üretim sunucusunu başlatır.
 *
 * Neden düz `next start` değil? `next.config.ts` `output: "standalone"`
 * kullanıyor (Windows taşınabilir paketi `node_modules` olmadan
 * `.next/standalone/server.js` ile çalışıyor). Bu modda `next start` panelin
 * gerçek çalışma biçimini taklit etmez ve şu uyarıyı basar:
 *
 *   ⚠ "next start" does not work with "output: standalone" configuration.
 *     Use "node .next/standalone/server.js" instead.
 *
 * Bu betik tek komutu iki yola çevirir:
 *   1) `.next/standalone/server.js` varsa → onu başlatır. Statik varlıklar
 *      standalone çıktısına kopyalanır (kopyalanmazsa CSS/JS ve ikonlar 404
 *      verir — `scripts/run-with-server.sh` de aynısını yapar).
 *   2) standalone yok ama derleme varsa → `next start`'a düşer (node_modules
 *      ile kurulan geliştirme ortamlarında hâlâ geçerli yol).
 *   3) hiç derleme yoksa → ne yapılacağını söyleyip 1 ile çıkar.
 *
 * Ortam değişkenleri çocuğa aynen aktarılır: PORT (varsayılan 3000),
 * HOSTNAME, DATABASE_URL, NODE_ENV…
 */
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const standaloneServer = path.join(root, ".next", "standalone", "server.js");
const standaloneDir = path.dirname(standaloneServer);
const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");

/** Sunucuyu başlatır ve sinyalleri ona iletir (Ctrl+C temiz kapansın). */
function launch(command, args, cwd, note) {
  console.log(`[start] ${note}`);
  const child = spawn(command, args, { cwd, env: process.env, stdio: "inherit" });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => child.kill(signal));
  }
  child.on("error", (error) => {
    console.error(`[start] sunucu başlatılamadı: ${error.message}`);
    process.exit(1);
  });
  child.on("exit", (code, signal) => process.exit(signal ? 0 : (code ?? 1)));
}

/**
 * Standalone çıktısı `.next/static` ve `public/` içeriğini taşımaz; bunlar
 * yoksa panel boş bir sayfa olarak açılır. Var olan dosyaların üstüne yazılır,
 * hiçbir şey silinmez (run-with-server.sh ile aynı davranış).
 */
function copyStaticAssets() {
  const pairs = [
    [path.join(root, ".next", "static"), path.join(standaloneDir, ".next", "static")],
    [path.join(root, "public"), path.join(standaloneDir, "public")],
  ];
  for (const [from, to] of pairs) {
    if (!existsSync(from)) continue;
    mkdirSync(path.dirname(to), { recursive: true });
    cpSync(from, to, { recursive: true });
  }
}

if (existsSync(standaloneServer)) {
  copyStaticAssets();
  launch(process.execPath, [standaloneServer], standaloneDir, "standalone sunucu: .next/standalone/server.js");
} else if (existsSync(path.join(root, ".next", "BUILD_ID")) && existsSync(nextBin)) {
  launch(
    process.execPath,
    [nextBin, "start"],
    root,
    "standalone çıktısı yok — `next start` ile başlatılıyor (tam görüntü için 'npm run build').",
  );
} else {
  console.error("HATA: başlatılacak derleme bulunamadı. Önce 'npm run build' çalıştırın.");
  if (existsSync(path.join(root, ".next"))) {
    const entries = readdirSync(path.join(root, ".next")).slice(0, 6).join(", ");
    console.error(`  Not: .next mevcut ama standalone/BUILD_ID yok (içerik: ${entries || "boş"}).`);
    console.error("  'npm run pages:build' .next dizinini statik dışa aktarımla değiştirir; sonrasında 'npm run build' gerekir.");
  }
  process.exit(1);
}
