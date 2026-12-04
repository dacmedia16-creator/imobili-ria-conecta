#!/usr/bin/env bash
# Mídia "Outro" exige o "Qual?" (migration 20270213120000, t_c15327e2) numa ÚNICA transação revertida:
# hash antes -> migration -> suíte -> rollback -> hash -> reaplica -> ROLLBACK. Nada fica gravado.
# Obs.: o rollback volta as funções à versão de PRODUÇÃO (04/12); se a homologação estiver atrás, o hash
# final difere do inicial só nas 2 RPCs da lista — a igualdade vale no ensaio desfeito em produção.
# Sai com código != 0 se: o psql falhar (ON_ERROR_STOP), houver qualquer "FALHA:", faltar a linha TOTAL,
# o total não for ESPERADO/ESPERADO, ou faltar algum marco ([migration ok], [rollback ok], [reaplicada ok]).
# Uso: PSQL="psql <conn homologação>" bash supabase/tests/run-midia-outro-detalhe.sh  (nunca produção)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PSQL="${PSQL:?defina PSQL (banco local descartável ou homologação; nunca produção)}"
ESPERADO=42  # número de mod_test.check da suíte midia_outro_detalhe.sql (24 do gatilho + 18 da lista/permissões)
MIG="$ROOT/supabase/migrations/20270213120000_midia_outro_detalhe.sql"
RB="$ROOT/docs/sql/rollback/20270213120000_midia_outro_detalhe.rollback.sql"
strip() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);\s*$' "$1"; }
HASH="SELECT 'hash: ' || md5(string_agg(p.oid::regprocedure::text || '=' || md5(pg_get_functiondef(p.oid)) || '/' || coalesce(array_to_string(p.proacl, ','), ''), ' ' ORDER BY p.oid::regprocedure::text)) || ' coluna=' || (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='sales' AND column_name='midia_outro_detalhe') || ' check=' || (SELECT count(*) FROM pg_constraint WHERE conname='sales_midia_outro_detalhe_tamanho') FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('bloquear_avanco_sem_midia','list_vendas_comerciais_paginadas','list_vendas_comerciais_paginadas_fila');"
OUT="$(mktemp)"
trap 'rm -f "$OUT"' EXIT
set +e
{
  echo "BEGIN;"
  echo "\\echo [antes]"
  echo "$HASH"
  strip "$MIG"
  echo "\\echo [migration ok]"
  echo "SAVEPOINT s1;"
  echo "\\echo [suite midia_outro_detalhe]"
  strip "$HERE/midia_outro_detalhe.sql"
  echo "RESET ROLE;"
  echo "ROLLBACK TO SAVEPOINT s1;"
  strip "$RB"
  echo "\\echo [rollback ok]"
  echo "$HASH"
  strip "$MIG"
  echo "\\echo [reaplicada ok]"
  echo "ROLLBACK;"
} | $PSQL -X -q -At -v ON_ERROR_STOP=1 >"$OUT" 2>&1
RC=${PIPESTATUS[1]}
set -e
grep -E "^\[|^(ok|FALHA|TOTAL=|hash)|ERROR|LINE|DETAIL|CONTEXT|psql:" "$OUT" || true
falhou=0
[ "$RC" -eq 0 ] || { echo "RUNNER: psql saiu com código $RC"; falhou=1; }
n_falha=$(grep -c '^FALHA:' "$OUT" || true)
[ "$n_falha" -eq 0 ] || { echo "RUNNER: $n_falha asserção(ões) com FALHA"; falhou=1; }
total=$(grep -E '^TOTAL=' "$OUT" | tail -1 || true)
[ "$total" = "TOTAL=$ESPERADO/$ESPERADO" ] || { echo "RUNNER: esperado TOTAL=$ESPERADO/$ESPERADO, veio '${total:-nenhum}'"; falhou=1; }
for m in '[migration ok]' '[rollback ok]' '[reaplicada ok]'; do
  grep -qxF "$m" "$OUT" || { echo "RUNNER: marco ausente $m"; falhou=1; }
done
if [ "$falhou" -ne 0 ]; then echo "RUNNER: FALHOU"; exit 1; fi
echo "RUNNER: OK ($total)"
