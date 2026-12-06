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
