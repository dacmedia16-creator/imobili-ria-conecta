#!/usr/bin/env bash
# Nome da locação = ID do imóvel (migration 20270206120000, t_161120ca) numa ÚNICA transação revertida (homologação ou
# clone, NUNCA produção): impressão digital A -> migration -> suíte -> rollback -> impressão digital == A -> ROLLBACK.
# Nada fica gravado. Uso: PGCONN="<conninfo da homologação>" bash supabase/tests/run-locacao-codigo-imovel.sh
#   ou, num clone local isolado: PSQL="docker exec -i <container> psql -U supabase_admin -h localhost -d postgres" ...
# Controle negativo: MIG=/dev/null roda a suíte sem a migration (deve FALHAR).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
if [ -z "${PSQL:-}" ]; then
  PGCONN="${PGCONN:?defina PGCONN ou PSQL (homologação ou clone, nunca produção)}"
  PSQL="psql $PGCONN"
fi
case "$PSQL" in *xvvymgurpchhlmbpjbgc*) echo "PRODUCAO RECUSADA"; exit 1;; esac
MIG="${MIG:-$ROOT/supabase/migrations/20270206120000_locacao_codigo_imovel.sql}"
RB="$ROOT/supabase/rollback/20270206120000_locacao_codigo_imovel.rollback.sql"
strip() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);\s*$' "$1" || true; }
FP="SELECT 'FP=' || md5(coalesce((SELECT string_agg(x, ',' ORDER BY x) FROM (
  SELECT 'fn:'||p.oid::regprocedure::text||':'||p.prosecdef::text||':'||pg_get_userbyid(p.proowner)||':'||coalesce((SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(p.proacl) a),'')||':'||coalesce(p.proconfig::text,'')||':'||md5(pg_get_functiondef(p.oid)) x
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.prokind = 'f'
  UNION ALL SELECT 'loc:'||id||':'||md5(row(l.*)::text) FROM public.locacoes l) s),''));"
{
  echo "BEGIN;"
  echo "$FP"
  if [ "$MIG" != /dev/null ]; then strip "$MIG"; fi
  echo "\\echo [migration ok]"
  echo "SAVEPOINT suite;"
  strip "$HERE/locacao-codigo-imovel.sql"
  echo "ROLLBACK TO SAVEPOINT suite;"
  if [ "$MIG" != /dev/null ]; then strip "$RB"; fi
  echo "\\echo [rollback ok]"
  echo "$FP"
  echo "ROLLBACK;"
} | $PSQL -X -q -At -b -v ON_ERROR_STOP=1 2>&1 | grep -E "^\[(migration|rollback)|^(ok|FALHA|TOTAL=|FP=)|ERROR|LINE|DETAIL|CONTEXT|psql:|WARNING" | tee /dev/stderr \
  | { OUT="$(cat)"; FPS="$(grep '^FP=' <<<"$OUT" | sort -u | wc -l)"
      if grep -qE '^FALHA|ERROR|psql:' <<<"$OUT" || ! grep -q 'falhas=0' <<<"$OUT" || [ "$FPS" != 1 ]; then
        echo "RESULTADO: FALHOU"; exit 1; fi; echo "RESULTADO: OK"; }
