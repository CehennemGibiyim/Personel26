#!/usr/bin/env bash
# CI'daki API/arayüz testlerinin tek giriş noktası. Sunucuyu
# scripts/run-with-server.sh başlatır; bu betik önce şema güncellemesini
# uygular, sonra testleri sırayla çalıştırır.
set -euo pipefail

: "${TEST_BASE_URL:?TEST_BASE_URL gerekli}"

curl -fsS -X POST "$TEST_BASE_URL/api/database" \
  -H 'Content-Type: application/json' \
  -d '{"action":"update","confirm":"GÜNCELLE"}' > /dev/null

node scripts/test-settings-api.mjs
node scripts/test-backup-roundtrip.mjs
node scripts/test-settings-browser.mjs
# Yönetici giriş ekranı (arayüz kapısı + Güvenlik sekmesi) — Chrome gerekir.
node scripts/test-admin-ui-browser.mjs
# Açılış (bootstrap) davranışı: paneli her açılışta yeniden başlatmayı gerektirdiği
# için sunucuyu kendisi başlatır (P26_TEST_PORT, varsayılan 3123);
# dokunma hakkı olmayan 2031-03 tarihli kendi satırlarını kurar ve temizler.
node scripts/test-boot-recalc.mjs
# Yönetici parolası/oturum süiti paylaşılan veritabanını kilitler; bu yüzden en
# son koşar ve her yolda kilidi temizler (bkz. scripts/test-admin-auth.mjs).
node scripts/test-admin-auth.mjs
