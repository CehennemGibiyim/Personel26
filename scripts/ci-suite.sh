#!/usr/bin/env bash
# Tek bir test süitini koşmadan önce şema güncellemesini uygular.
#
# Neden ayrı betik: GitHub Actions adımı içinde JSON gömlemek (tırnak kaçışları)
# workflow dosyasını kırabilecek gereksiz bir karmaşıklık; burada okunabilir kalıyor.
#
# Ayrıca süit düştüğünde hangi kontrolün öldüğünü `::error::` satırı olarak
# basıyor: Actions ham günlüğü her yerden okunamıyor (günlük, erişimi kısıtlı
# bir blob alanına yönlendiriyor) ama ANOTASYONLAR API üzerinden okunabiliyor:
#   gh api repos/<depo>/check-runs/<id>/annotations --jq '.[].message'
#
# Kullanım (run-with-server.sh TEST_BASE_URL'i sunucu hazır olduktan sonra verir):
#   bash scripts/run-with-server.sh "bash scripts/ci-suite.sh test-settings-api.mjs"
set -euo pipefail

: "${TEST_BASE_URL:?TEST_BASE_URL gerekli}"
SCRIPT="${1:?çalıştırılacak süit dosyası verin (scripts/ altında)}"

# FAIL_LOG, aşağıdaki hata yolundan ÖNCE tanımlı olmalı: `set -u` altında
# tanımsız değişkene erişim betiği oracıkta düşürüyor ve anotasyon hiç
# basılamıyordu (koşu 1997eed'de tanının boş olmasının gerçek nedeni).
FAIL_LOG="${P26_FAIL_LOG:-/tmp/personel26-failure.log}"
: > "$FAIL_LOG"

# Bazı süitler (test-backup-roundtrip) paylaşımlı veritabanını TRUNCATE ediyor ve
# şema sürüm işaretini de siliyor; bu adım süitleri sıraya bağımlı olmaktan çıkarır.
if ! curl -fsS -X POST "$TEST_BASE_URL/api/database" \
  -H 'Content-Type: application/json' \
  --data-binary '{"action":"update","confirm":"GÜNCELLE"}' >/dev/null; then
  echo "HATA: şema güncellemesi uygulanamadı ($TEST_BASE_URL/api/database)." >&2
  echo "Olası neden: panelde yönetici parolası tanımlı (401) — app_settings id='admin' satırını silin." >&2
  echo "sema-guncellemesi-basarisiz: sunucu yanit vermedi ya da uç 401/404 döndü" >> "$FAIL_LOG"
  exit 1
fi


# Adım herhangi bir nedenle (şema güncellemesi, sunucu, node) başarısız olursa
# son satırlar anotasyon olarak görünsün: önceki koşuda `curl -fsS` düştü ve
# hiçbir iz kalmadı, bu yüzden tanı yapılamadı.
on_exit() {
  local code=$?
  [ "$code" -eq 0 ] && return 0
  local tail_lines
  tail_lines="$(tail -n 4 "$FAIL_LOG" 2>/dev/null | tr '\n' '|' | tr -d '\r')"
  echo "::error::ci-suite(${SCRIPT:-?}) beklenmedik çıkış ${code} — son satırlar: ${tail_lines:0:300}"
}
trap on_exit EXIT

STATUS=0
node "scripts/$SCRIPT" 2>&1 | tee "$FAIL_LOG" || STATUS=$?
if [ "$STATUS" -ne 0 ]; then
  # Kaçışlar: workflow komutlarında % ve satır sonu özel anlamlıdır.
  reason="$(grep -m1 -oE 'AssertionError \[ERR_ASSERTION\]: .*|Error: .*|✓ [A-ZÇĞİÖŞÜ].*' "$FAIL_LOG" | tail -1)"
  [ -n "$reason" ] || reason="$(tail -n 3 "$FAIL_LOG" | tr '\n' ' ')"
  lastpass="$(grep -E '^(PASS|   ✓) ' "$FAIL_LOG" | tail -1)"
  echo "::error::${SCRIPT} düştü (exit ${STATUS}) — ${reason//%/%25}"
  [ -n "$lastpass" ] && echo "::notice::${SCRIPT} son geçen kontrol: ${lastpass//%/%25}"
  exit "$STATUS"
fi
