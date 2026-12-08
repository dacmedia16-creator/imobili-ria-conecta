#!/usr/bin/env bash
# Busca de Vendas pelo nome do corretor (migration 20270328120000, t_aef944a2) numa ÚNICA transação desfeita:
# prepara a base com os corpos de PRODUÇÃO (rollback) -> fase antes -> migration -> fase depois -> rollback
# -> fase rollback (md5 = produção) -> reaplica a migration -> ROLLBACK. Nada fica gravado.
# Na homologação faltam a coluna sales.midia_outro_detalhe (20270213120000) e os corpos atuais: o runner
# cria a coluna e instala os corpos de produção DENTRO da transação.
# Sai != 0 se: o psql falhar (ON_ERROR_STOP), houver "FALHA:", o total não for exatamente
# ESPERADO/ESPERADO, faltar marco, ou houver linha fora do formato (a saída só tem códigos e contagens).
# Uso: PSQL="bash <...>/hq.sh -" bash supabase/tests/run-vendas-busca-nome-corretor.sh  (nunca produção)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PSQL="${PSQL:?defina PSQL (banco descartável ou homologação; nunca produção)}"
ESPERADO=84  # 2 da fase antes + 76 da fase depois + 6 da fase rollback
MIG="${MIG:-$ROOT/supabase/migrations/20270328120000_vendas_busca_nome_corretor.sql}"
RB="$ROOT/docs/sql/rollback/20270328120000_vendas_busca_nome_corretor.rollback.sql"
SUITE="$HERE/vendas_busca_nome_corretor.sql"
strip() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);\s*$' "$1"; }
OUT="$(mktemp)"
trap 'rm -f "$OUT"' EXIT
set +e
{
  echo "BEGIN;"
  echo "SET LOCAL lock_timeout = '20s';"
  echo "SET LOCAL client_min_messages = warning;"
  echo "ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS midia_outro_detalhe text;"
  strip "$RB"
  echo "\\echo [base producao ok]"
  echo "\\set bvt_fase antes"
  echo "\\ir $SUITE"
  echo "\\echo [antes ok]"
  strip "$MIG"
  echo "\\echo [migration ok]"
  echo "\\set bvt_fase depois"
  echo "\\ir $SUITE"
  echo "\\echo [depois ok]"
  strip "$RB"
  echo "\\echo [rollback ok]"
  echo "\\set bvt_fase rollback"
  echo "\\ir $SUITE"
  strip "$MIG"
  echo "\\echo [reaplicada ok]"
  echo "ROLLBACK;"
} | $PSQL >"$OUT" 2>&1
RC=${PIPESTATUS[1]}
[ -z "${BVT_DEBUG_OUT:-}" ] || cp "$OUT" "$BVT_DEBUG_OUT"  # depuração local: saída bruta (nunca anexar ao PR)
set -e
falhou=0
# Só linhas no formato esperado são impressas; qualquer outra (erro do banco com texto livre) vira contagem.
fora=$(grep -c -v -E '^(\[[a-z ]+ ok\]|ok: [A-Za-z0-9_:=/,.-]+|FALHA: [A-Za-z0-9_:=/,.-]+|TOTAL=[0-9]+/[0-9]+|SET|)$' "$OUT" || true)
grep -E '^(\[[a-z ]+ ok\]|ok: [A-Za-z0-9_:=/,.-]+|FALHA: [A-Za-z0-9_:=/,.-]+|TOTAL=[0-9]+/[0-9]+)$' "$OUT" || true
[ "$fora" -eq 0 ] || { echo "RUNNER: $fora linha(s) fora do formato (conteúdo omitido)"; falhou=1; }
[ "$RC" -eq 0 ] || { echo "RUNNER: psql saiu com código $RC"; falhou=1; }
n_falha=$(grep -c '^FALHA:' "$OUT" || true)
[ "$n_falha" -eq 0 ] || { echo "RUNNER: $n_falha asserção(ões) com FALHA"; falhou=1; }
n_total=$(grep -c -E '^TOTAL=' "$OUT" || true)
total=$(grep -E '^TOTAL=' "$OUT" | tail -1 || true)
[ "$n_total" -eq 1 ] && [ "$total" = "TOTAL=$ESPERADO/$ESPERADO" ] || { echo "RUNNER: esperado 1 linha TOTAL=$ESPERADO/$ESPERADO, veio $n_total: '${total:-nenhum}'"; falhou=1; }
for m in '[base producao ok]' '[antes ok]' '[migration ok]' '[depois ok]' '[rollback ok]' '[reaplicada ok]'; do
  [ "$(grep -cxF "$m" "$OUT" || true)" -eq 1 ] || { echo "RUNNER: marco ausente ou repetido $m"; falhou=1; }
done
if [ "$falhou" -ne 0 ]; then echo "RUNNER: FALHOU"; exit 1; fi
echo "RUNNER: OK ($total)"
