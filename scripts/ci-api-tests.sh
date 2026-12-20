#!/usr/bin/env bash
# CI'daki API/arayüz testlerinin tek giriş noktası. Sunucuyu
# scripts/run-with-server.sh başlatır; bu betik önce şema güncellemesini
# uygular, sonra testleri sırayla çalıştırır.
set -euo pipefail

: "${TEST_BASE_URL:?TEST_BASE_URL gerekli}"

# Süitlerden biri düşerse hangi `check` satırının öldüğü Actions günlüğünden
# her zaman okunamıyor (günlük, erişimi kısıtlı bir blob alanına yönlendiriyor).
# Bu yüzden çıktı hem ekrana basılıyor hem P26_FAIL_LOG'a yazılıyor;
# scripts/run-with-server.sh onu check-run açıklamasına taşıyor.
FAIL_LOG="${P26_FAIL_LOG:-/tmp/personel26-failure.log}"
run_suite() {
  local script="$1"
  echo "── ${script}"
  if ! node "$script" 2>&1 | tee "$FAIL_LOG"; then
    echo "❌ Süit düştü: ${script}" >&2
    exit 1
  fi
}

curl -fsS -X POST "$TEST_BASE_URL/api/database" \
  -H 'Content-Type: application/json' \
  -d '{"action":"update","confirm":"GÜNCELLE"}' > /dev/null

run_suite scripts/test-settings-api.mjs
run_suite scripts/test-backup-roundtrip.mjs
run_suite scripts/test-settings-browser.mjs
# Yönetici giriş ekranı (arayüz kapısı + Güvenlik sekmesi) — Chrome gerekir.
run_suite scripts/test-admin-ui-browser.mjs
# Açılış (bootstrap) davranışı: paneli her açılışta yeniden başlatmayı gerektirdiği
# için sunucuyu kendisi başlatır (P26_TEST_PORT, varsayılan 3123);
# dokunma hakkı olmayan 2031-03 tarihli kendi satırlarını kurar ve temizler.
run_suite scripts/test-boot-recalc.mjs
# Dönem kilidi: 423 reddi, otomatik kural, ayar/yedek kalıcılığı.
# Süit kendi yazdıklarını ve kilitleri geri alır (finally).
run_suite scripts/test-period-lock.mjs
# Yönetici parolası/oturum süiti paylaşılan veritabanını kilitler; bu yüzden en
# son koşar ve her yolda kilidi temizler (bkz. scripts/test-admin-auth.mjs).
run_suite scripts/test-admin-auth.mjs
