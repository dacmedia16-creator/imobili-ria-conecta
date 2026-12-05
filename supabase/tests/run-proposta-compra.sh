#!/usr/bin/env bash
# Proposta de compra (migration 20261109120000, t_4cff61a6) + A4-01 (20261205210000, t_62d49441) numa ÚNICA transação
# revertida (homologação ou clone, nunca produção):
#   [PRE_SQL] -> fingerprint A -> up -> A4-01 -> suíte -> rollback A4-01 -> rollback -> fingerprint == A -> ROLLBACK.
# Nada fica gravado.
# Uso: PGCONN="<conninfo da homologação>" bash supabase/tests/run-proposta-compra.sh
#   PRE_SQL=<arquivo>  SQL rodado DENTRO da transação antes de tudo (ex.: supabase/tests/proposta_compra_pre_homolog.sql,
#                      que tira da homologação a versão antiga do módulo para a migration do repo subir limpa).
#   SEM_A4=1           controle negativo: roda a suíte com a função ANTIGA (os casos A4-01 devem FALHAR).
#   SO_ESTRUTURA=1     só up/rollback, sem suíte.
# Sai com erro se: psql falhar, aparecer ERROR, houver FALHA, o TOTAL for diferente do número de asserções da suíte
# ou o fingerprint final for diferente do inicial (sem "|| true"; aprendizados 04-05/12).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PGCONN="${PGCONN:?defina PGCONN (homologação ou clone, nunca produção)}"
V=20261109120000
A4=20261205210000_a4_01_proposta_link_vencida
strip() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);\s*$' "$1"; }
FP="SELECT 'FP=' || md5(coalesce((SELECT string_agg(x, ',' ORDER BY x) FROM (
  SELECT 'fn:'||p.oid::regprocedure::text||':'||p.prosecdef::text||':'||coalesce(p.proacl::text,'')||':'||coalesce(p.proconfig::text,'')||':'||md5(p.prosrc) x
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
  UNION ALL SELECT 'rel:'||c.relname||':'||c.relrowsecurity::text||':'||coalesce(c.relacl::text,'') FROM pg_class c WHERE c.relnamespace='public'::regnamespace
  UNION ALL SELECT 'col:'||table_name||'.'||column_name FROM information_schema.columns WHERE table_schema='public'
  UNION ALL SELECT 'con:'||conrelid::regclass::text||'.'||conname||':'||md5(pg_get_constraintdef(oid)) FROM pg_constraint WHERE connamespace='public'::regnamespace
  UNION ALL SELECT 'pol:'||schemaname||'.'||tablename||'.'||policyname||':'||md5(coalesce(qual,'')||coalesce(with_check,'')) FROM pg_policies
  UNION ALL SELECT 'tg:'||tgrelid::regclass::text||'.'||tgname||':'||tgenabled::text FROM pg_trigger WHERE NOT tgisinternal
  UNION ALL SELECT 'vault:'||name FROM vault.secrets
  UNION ALL SELECT 'mod:'||organization_id||':'||module||':'||enabled FROM public.organization_modules
  UNION ALL SELECT 'org:'||id||':'||md5(row(o.*)::text) FROM public.organizations o) s),''));"
# Asserções esperadas = chamadas pg_temp.ok( na suíte (cada uma grava exatamente 1 linha em r).
ESPERADO=$(awk '/FUNCTION pg_temp\.ok\(/ { next } { n += gsub(/pg_temp\.ok\(/, "") } END { print n + 0 }' "$HERE/proposta_compra.sql")
FP4="${FP/FP=/FP4=}"
OUT="$(mktemp)"
trap 'rm -f "$OUT"' EXIT
set +e
{
  echo "BEGIN;"
  if [ -n "${PRE_SQL:-}" ]; then strip "$PRE_SQL"; echo "\\echo [pre ok]"; fi
  echo "$FP"
  strip "$ROOT/supabase/migrations/${V}_proposta_compra.sql"
  echo "\\echo [migration ok]"
  echo "$FP4"
  if [ "${SEM_A4:-0}" != "1" ]; then
    strip "$ROOT/supabase/migrations/${A4}.sql"
    echo "\\echo [a4-01 ok]"
  fi
  if [ "${SO_ESTRUTURA:-0}" != "1" ]; then
    echo "SAVEPOINT suite;"
    strip "$HERE/proposta_compra.sql"
    echo "RESET ROLE;"
    echo "ROLLBACK TO SAVEPOINT suite;"
  fi
  if [ "${SEM_A4:-0}" != "1" ]; then
    strip "$ROOT/supabase/rollback/${A4}.sql"
    echo "\\echo [a4-01 rollback ok]"
  fi
  echo "$FP4"
  strip "$ROOT/supabase/rollback/${V}_proposta_compra.sql"
  echo "\\echo [rollback ok]"
  echo "$FP"
  echo "ROLLBACK;"
} | psql "$PGCONN" -X -q -At -v ON_ERROR_STOP=1 >"$OUT" 2>&1
RC=$?
set -e
awk '/^\[[a-z0-9 -]+ ok\]|^(ok|FALHA|TOTAL=|FP4?=)|ERROR|LINE|DETAIL|CONTEXT|psql:/' "$OUT"
erro() { echo "RUNNER FALHOU: $*" >&2; exit 1; }
[ "$RC" -eq 0 ] || erro "psql saiu com código $RC"
[ "$(awk '/ERROR|psql:/ { n++ } END { print n + 0 }' "$OUT")" -eq 0 ] || erro "erro de SQL na saída"
if [ "${SO_ESTRUTURA:-0}" != "1" ]; then
  LINHA=$(awk '/^TOTAL=/ { l = $0 } END { print l }' "$OUT")
  [ "$LINHA" = "TOTAL=$ESPERADO ok=$ESPERADO falhas=0" ] || erro "esperado TOTAL=$ESPERADO ok=$ESPERADO falhas=0, veio: '$LINHA'"
fi
# A4-01: impressão digital logo antes da A4-01 == logo depois do rollback dela (reversão exata).
[ "$(awk '/^FP4=/ { n++ } END { print n + 0 }' "$OUT")" -eq 2 ] || erro "esperados 2 fingerprints FP4"
[ "$(awk '/^FP4=/ { print }' "$OUT" | sort -u | awk 'END { print NR }')" -eq 1 ] || erro "rollback da A4-01 não volta ao estado anterior"
# Ciclo completo (antes da 20261109120000 == depois do rollback dela): só sem PRE_SQL. Na homologação atual, as
# migrations posteriores (locação etc.) mudam funções que o rollback da 20261109120000 devolve à versão antiga.
if [ -z "${PRE_SQL:-}" ]; then
  [ "$(awk '/^FP=/ { print }' "$OUT" | sort -u | awk 'END { print NR }')" -eq 1 ] || erro "fingerprint final diferente do inicial"
fi
echo "RUNNER OK (TOTAL=$ESPERADO, rollback da A4-01 com fingerprint igual)"
