#!/usr/bin/env bash
# Sunucuyu başlatır, /api/health hazır olana kadar bekler, verilen komutu çalıştırır.
# Komut başarısız olursa sunucu logunun son satırlarını CI çıktısına basar;
# böylece "adım düştü ama neden?" sorusu log indirmeden yanıtlanır.
#
# Kullanım:
#   bash scripts/run-with-server.sh "<çalıştırılacak komut>"
#
# Ortam değişkenleri:
#   PORT (3000)            sunucu portu
#   P26_HOST (127.0.0.1)   sunucunun dinleyeceği adres
#   TEST_BASE_URL          testlerin kullanacağı taban adres (varsayılan http://$P26_HOST:$PORT)
#   SERVER_LOG             sunucu log dosyası (varsayılan /tmp/personel26-server.log)
#   HEALTH_TIMEOUT (60)    sağlık kontrolü için saniye cinsinden üst sınır
set -uo pipefail

COMMAND="${1:-}"
if [ -z "$COMMAND" ]; then
  echo "Kullanım: scripts/run-with-server.sh \"<komut>\"" >&2
  exit 2
fi

# GitHub Actions'ta ham iş günlüğü yalnızca Actions arayüzünden okunabiliyor
# (günlük, izinli olmayan bir blob alanına yönlendiriyor). Bu yüzden test adımı
# düştüğünde son satırları bir check-run açıklaması olarak API'ye yazıyoruz:
# `gh api repos/<depo>/check-runs/<id>` ile (ve Actions sayfasında "Annotations"
# başlığında) görünür. Ağ hatası olursa sessizce geçer — testin sonucu değişmez.
post_failure_annotation() {
  [ -n "${GITHUB_TOKEN:-}" ] || return 0
  [ -n "${GITHUB_REPOSITORY:-}" ] || return 0
  [ -n "${GITHUB_SHA:-}" ] || return 0
  command -v python3 >/dev/null 2>&1 || return 0
  local payload
  payload="$(LOG_PATH="$LOG" RUNNER_CMD="$COMMAND" python3 - <<'PYJSON'
import json, os
try:
    lines = open(os.environ["LOG_PATH"], encoding="utf-8", errors="replace").read().splitlines()
except OSError:
    lines = ["(sunucu günlüğü okunamadı)"]
tail = "\n".join(lines[-45:])
# Testin kendi çıktısı (hangi `check` düştü) sunucu günlüğünden daha önemli:
# ci-api-tests.sh onu P26_FAIL_LOG dosyasına yazıyor.
try:
    test_out = open(os.environ.get("P26_FAIL_LOG", "/tmp/personel26-failure.log"),
                    encoding="utf-8", errors="replace").read().splitlines()
except OSError:
    test_out = []
summary = "Komut: %s\n\n**Test çıktısı (son):\n**\n```\n%s\n```\n\n**Sunucu günlüğü (son):\n**\n```\n%s\n```" % (
    os.environ.get("RUNNER_CMD", ""), "\n".join(test_out[-60:]), tail)
print(json.dumps({
    "name": "Test düştü — sunucu günlüğü",
    "head_sha": os.environ["GITHUB_SHA"],
    "status": "completed",
    "conclusion": "neutral",
    "output": {"title": "Test adımı başarısız (günlüğün sonu)", "summary": summary[:60000]},
}))
PYJSON
)"
  curl -fsS --max-time 20 -X POST "https://api.github.com/repos/$GITHUB_REPOSITORY/check-runs" \
    -H "Authorization: Bearer $GITHUB_TOKEN" \
    -H "Accept: application/vnd.github+json" \
    -d "$payload" >/dev/null 2>&1 || echo "UYARI: check-run açıklaması gönderilemedi." >&2
}

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PORT="${PORT:-3000}"
BIND_HOST="${P26_HOST:-127.0.0.1}"
BASE_URL="${TEST_BASE_URL:-http://$BIND_HOST:$PORT}"
LOG="${SERVER_LOG:-/tmp/personel26-server.log}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-60}"

if [ -f .next/standalone/server.js ]; then
  mkdir -p .next/standalone/.next/static .next/standalone/public
  cp -r .next/static/. .next/standalone/.next/static/
  cp -r public/. .next/standalone/public/
  SERVER_CMD=(node .next/standalone/server.js)
elif [ -f .next/BUILD_ID ]; then
  SERVER_CMD=(npx --no-install next start -H "$BIND_HOST" -p "$PORT")
else
  echo "HATA: Derlenmiş uygulama bulunamadı. Önce 'npm run build' çalıştırın." >&2
  exit 2
fi

: > "$LOG"
HOSTNAME="$BIND_HOST" "${SERVER_CMD[@]}" >>"$LOG" 2>&1 &
SERVER_PID=$!
cleanup() {
  kill "$SERVER_PID" 2>/dev/null || true
  wait "$SERVER_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

READY=0
for _ in $(seq 1 "$HEALTH_TIMEOUT"); do
  if curl -fsS --max-time 2 "$BASE_URL/api/health" >/dev/null 2>&1; then
    READY=1
    break
  fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    break
  fi
  sleep 1
done

if [ "$READY" -ne 1 ]; then
  echo "HATA: Sunucu $BASE_URL adresinde hazır olmadı." >&2
  echo "=== Sunucu logu (son 80 satır): $LOG ===" >&2
  tail -n 80 "$LOG" >&2
  post_failure_annotation
  exit 1
fi

TEST_BASE_URL="$BASE_URL" bash -c "$COMMAND"
STATUS=$?

if [ "$STATUS" -ne 0 ]; then
  echo "" >&2
  echo "=== Testler düştü; sunucu logu (son 80 satır): $LOG ===" >&2
  tail -n 80 "$LOG" >&2
  post_failure_annotation
fi

exit "$STATUS"
