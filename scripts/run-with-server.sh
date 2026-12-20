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

# Test adımı düştüğünde sunucu günlüğünün sonu buraya basılır. Düşen kontrolün
# adı ise scripts/ci-suite.sh içinde `::error::` satırı olarak yayınlanır —
# Actions ham günlüğü (blob yönlendirmesi nedeniyle) her yerden okunamazken
# anotasyonlar API ile okunabiliyor:
#   gh api repos/<depo>/check-runs/<id>/annotations --jq '.[].message'
# (Doğrulandı: PR #8 koşusunda "Giriş sonrası panel açılmadı — ekranda yazan: …"
# satırı bu yolla okundu. Aynı yolla check-run oluşturmak ise bu depo/koşum
# biçiminde çalışmadı; yetki isteyen ölü kod bırakmamak için kaldırıldı.)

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

# Port meşgulse tuzak var: `next start` bağlanamaz ama sağlık kontrolü AYNI
# porttaki BAYAT sunucuyu görür ve testler eski build'e karşı koşar. Doğrulandı:
# bayat bir panele karşı koşan DOM kontrast süiti 1748 sahte ihlal üretti
# (CSS chunk'ları 500 → sayfa başlıksız → her metin siyah). Önce port boş mu bak.
if curl -fsS --max-time 2 "$BASE_URL/api/health" >/dev/null 2>&1; then
  echo "HATA: $BASE_URL zaten yanıt veriyor; port meşgul." >&2
  echo "      Bayat sunucuya karşı test koşmamak için ya durdurun ya PORT=<boş port> verin." >&2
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
  exit 1
fi

# Kimlik doğrulaması: /api/health bayat bir sunucuda da 200 dönebilir, ama o
# sunucu kendi yığınlarını sunamaz (doğrulandı: yeniden build alınmış bayat
# panele karşı DOM kontrast süiti 500 dönen CSS chunk'ları yüzünden 1748 sahte
# ihlal üretti). HTML'de referans verilen ilk CSS/JS dosyalarını gerçekten
# indirerek sunucuya BU build'in hizmet ettiğini doğrular.
ASSETS="$(curl -fsS --max-time 8 "$BASE_URL/" 2>/dev/null | grep -o '/_next/static/[^"]*\.\(css\|js\)' | head -3)"
BAD_ASSETS=""
if [ -n "$ASSETS" ]; then
  for asset in $ASSETS; do
    CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 "$BASE_URL$asset")"
    [ "$CODE" = "200" ] || BAD_ASSETS="$BAD_ASSETS HTTP $CODE ${asset##*/}"
  done
fi
if [ -n "$BAD_ASSETS" ]; then
  echo "HATA: $BASE_URL kendi yığınlarını sunamıyor:$BAD_ASSETS" >&2
  echo "      Karşıdaki süreç bu build'e ait değil (bayat sunucu / eksik .next). Ölçümler geçersiz." >&2
  exit 1
fi

TEST_BASE_URL="$BASE_URL" bash -c "$COMMAND"
STATUS=$?

if [ "$STATUS" -ne 0 ]; then
  echo "" >&2
  echo "=== Testler düştü; sunucu logu (son 80 satır): $LOG ===" >&2
  tail -n 80 "$LOG" >&2
fi

exit "$STATUS"
