#!/usr/bin/env bash
# Sobe o banco falso + vite dev (código de ANTES e de DEPOIS) e roda a medição no Chrome. Dados fictícios.
# Uso: ANTES_DIR=<worktree da base> OUT_DIR=<pasta> PLAYWRIGHT_FROM=<package.json> bash e2e/feedback-imovelweb-390/rodar.sh
set -uo pipefail
AQUI="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="${OUT_DIR:?}"
mkdir -p "$OUT"
MP=54470
SK=sb_secret_mock_ficticio
MOCK_PORT=$MP MOCK_SERVICE_KEY=$SK node "$AQUI/e2e/feedback-imovelweb-390/mock-supabase.mjs" > "$OUT/mock.log" 2>&1 &
MOCKPID=$!
trap 'kill $MOCKPID 2>/dev/null; kill $VITEPID 2>/dev/null; pkill -f "vite dev --port 81[89]" 2>/dev/null' EXIT
sleep 1
rc=0
for par in "antes:${ANTES_DIR:?}:8181" "depois:$AQUI:8191"; do
  IFS=: read -r rot dir porta <<< "$par"
  (cd "$dir" && SUPABASE_URL=http://127.0.0.1:$MP VITE_SUPABASE_URL=http://127.0.0.1:$MP \
    SUPABASE_PUBLISHABLE_KEY=sb_publishable_mock VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_mock \
    SUPABASE_SERVICE_ROLE_KEY=$SK npx vite dev --port $porta --host 127.0.0.1 --strictPort) > "$OUT/vite-$rot.log" 2>&1 &
  VITEPID=$!
  for _ in $(seq 1 90); do curl -s -o /dev/null "http://127.0.0.1:$porta/" && break; sleep 2; done
  APP=http://127.0.0.1:$porta MOCK=http://127.0.0.1:$MP ROTULO=$rot OUT_DIR="$OUT" \
    node "$AQUI/e2e/feedback-imovelweb-390/medir.mjs" || rc=1
  kill $VITEPID 2>/dev/null; wait $VITEPID 2>/dev/null
done
exit $rc
