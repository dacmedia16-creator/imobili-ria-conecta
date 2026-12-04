#!/usr/bin/env bash
# Mídia "Outro" exige o "Qual?" (migration 20270213120000, t_c15327e2) numa ÚNICA transação revertida:
# hash antes -> migration -> suíte -> rollback -> confere hash igual -> reaplica. Nada fica gravado.
# Obs.: o rollback volta as funções à versão de PRODUÇÃO (04/12); se a homologação estiver atrás, o hash
# final difere do inicial só nas 2 RPCs da lista — a igualdade vale no ensaio desfeito em produção.
# Uso: PSQL="psql <conn homologação>" bash supabase/tests/run-midia-outro-detalhe.sh  (nunca produção)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PSQL="${PSQL:?defina PSQL (banco local descartável ou homologação; nunca produção)}"
MIG="$ROOT/supabase/migrations/20270213120000_midia_outro_detalhe.sql"
RB="$ROOT/docs/sql/rollback/20270213120000_midia_outro_detalhe.rollback.sql"
strip() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);\s*$' "$1"; }
HASH="SELECT 'hash: ' || md5(string_agg(p.oid::regprocedure::text || '=' || md5(pg_get_functiondef(p.oid)) || '/' || coalesce(array_to_string(p.proacl, ','), ''), ' ' ORDER BY p.oid::regprocedure::text)) || ' coluna=' || (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='sales' AND column_name='midia_outro_detalhe') || ' check=' || (SELECT count(*) FROM pg_constraint WHERE conname='sales_midia_outro_detalhe_tamanho') FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('bloquear_avanco_sem_midia','list_vendas_comerciais_paginadas','list_vendas_comerciais_paginadas_fila');"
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
} | $PSQL -X -q -At -v ON_ERROR_STOP=1 2>&1 | grep -E "^\[|^(ok|FALHA|TOTAL=|hash)|ERROR|LINE|DETAIL|CONTEXT|psql:" || true
