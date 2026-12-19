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
# Açılış (bootstrap) davranışı: paneli her açılışta yeniden başlatmayı gerektirdiği
# için sunucuyu kendisi başlatır (P26_TEST_PORT, varsayılan 3123). En sonda koşar;
# dokunma hakkı olmayan 2031-03 tarihli kendi satırlarını kurar ve temizler.
node scripts/test-boot-recalc.mjs
