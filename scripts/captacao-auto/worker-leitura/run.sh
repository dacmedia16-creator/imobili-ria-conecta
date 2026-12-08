#!/usr/bin/env bash
# Empacota worker.ts com o wrangler (mesmo bundler/runtime do deploy) e executa no workerd local (`wrangler dev
# --local`), sem rede externa. Exige: PDF finalizado -> data do registro; data limite -> sem data base (G2 preservado
# pelo envelope_incompleto); papel digitalizado -> data do corpo; arquivo quebrado -> pdf_lido=false e sem data base.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../../.." && pwd)
PORTA=${PORTA:-8799}
LOG=$(mktemp)
cd "$DIR"
"$RAIZ/node_modules/.bin/wrangler" dev --local --port "$PORTA" --config wrangler.json > "$LOG" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null || true; wait $PID 2>/dev/null || true; rm -f "$LOG"' EXIT
for _ in $(seq 1 90); do
  if curl -sf "http://127.0.0.1:$PORTA/" -o /dev/null; then break; fi
  kill -0 $PID 2>/dev/null || { tail -30 "$LOG"; echo "ERRO: wrangler dev saiu"; exit 1; }
  sleep 1
done
J=$(curl -sf "http://127.0.0.1:$PORTA/") || { tail -30 "$LOG"; echo "ERRO: worker não respondeu"; exit 1; }
echo "$J"
ESPERADO='{"finalizado":{"pdf_lido":true,"registro_lido":true,"data_registro":"2026-10-09","data_base":"2026-10-09","data_fonte":"registro","rodadas":1,"envelope_incompleto":false},"data_limite":{"pdf_lido":true,"registro_lido":true,"data_registro":null,"data_base":null,"data_fonte":null,"rodadas":1,"envelope_incompleto":true},"data_limite_sem_assinaturas":{"pdf_lido":true,"registro_lido":true,"data_registro":null,"data_base":null,"data_fonte":null,"rodadas":1,"envelope_incompleto":true},"papel":{"pdf_lido":true,"registro_lido":false,"data_registro":null,"data_base":"2026-10-01","data_fonte":"corpo","rodadas":null,"envelope_incompleto":null},"falha":{"pdf_lido":false,"registro_lido":false,"data_registro":null,"data_base":null,"data_fonte":null,"rodadas":null,"envelope_incompleto":null}}'
OUT=$(printf '%s' "$J" | sed -E 's/^.*"out":(\{.*\})\}$/\1/')
[ "$OUT" = "$ESPERADO" ] || { echo "ERRO: resultado no Worker diferente do esperado"; exit 1; }
echo "WORKER OK: leitor empacotado roda no workerd (5/5 casos: finalizado, data limite com/sem assinatura, papel, falha)"
