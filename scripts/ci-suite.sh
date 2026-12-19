#!/usr/bin/env bash
# Tek bir test süitini koşmadan önce şema güncellemesini uygular.
#
# Neden ayrı betik: GitHub Actions adımı içinde JSON gömlemek (tırnak kaçışları)
# workflow dosyasını kırabilecek gereksiz bir karmaşıklık; burada okunabilir kalıyor.
#
# Kullanım (run-with-server.sh TEST_BASE_URL'i sunucu hazır olduktan sonra verir):
#   bash scripts/run-with-server.sh "bash scripts/ci-suite.sh test-settings-api.mjs"
set -euo pipefail

: "${TEST_BASE_URL:?TEST_BASE_URL gerekli}"
SCRIPT="${1:?çalıştırılacak süit dosyası verin (scripts/ altında)}"

# Bazı süitler (test-backup-roundtrip) paylaşımlı veritabanını TRUNCATE ediyor ve
# şema sürüm işaretini de siliyor; bu adım süitleri sıraya bağımlı olmaktan çıkarır.
curl -fsS -X POST "$TEST_BASE_URL/api/database" \
  -H 'Content-Type: application/json' \
  --data-binary '{"action":"update","confirm":"GÜNCELLE"}' >/dev/null

node "scripts/$SCRIPT"
