#!/usr/bin/env bash
# "Cancelar envio e corrigir" (migration 20270316120000, cartão t_56fe674e) numa ÚNICA transação revertida:
#   0) ponto de partida = exclusive_transition depois da F1 #543 (md5 d1fcacac…) e as 2 funções novas ainda não existem;
#   1) ANTES da migration a suíte TEM de falhar (as funções não existem: "falhou antes");
#   2) migration -> atributos das 3 funções -> suíte (TOTAL fixo, nenhuma FALHA);
#   3) rollback -> funções novas somem, exclusive_transition volta ao md5 de produção e o catálogo de funções
#      do schema public fica igual ao de antes; reaplica (idempotência do arquivo) -> ROLLBACK.
# Nada fica gravado. Nunca usar com produção.
# Uso: PSQL="docker exec -i <container> psql -U supabase_admin -d postgres" bash supabase/tests/run-clicksign-cancelar-corrigir.sh
# Sai com código != 0 em erro do psql, asserção falsa/NULL, total diferente do esperado ou controle divergente.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PSQL="${PSQL:?defina PSQL (banco local descartável ou homologação; nunca produção)}"
V=20270316120000
MIG="$ROOT/supabase/migrations/${V}_captacao_cancelar_corrigir.sql"
RB="$ROOT/supabase/rollback/${V}_captacao_cancelar_corrigir.sql"
SUITE="$HERE/clicksign_cancelar_corrigir.sql"
ESPERADOS=58
MD5_PROD_ET=d1fcacac1a2211676dd71f81e737baad
strip() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
MD5_ET="SELECT 'md5_et=' || md5(pg_get_functiondef('public.exclusive_transition(uuid,text,text)'::regprocedure));"
NOVAS="SELECT 'novas=' || count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
  AND proname IN ('clicksign_capture_cancel_authorize', 'clicksign_capture_canceled_corrigir');"
FP="SELECT 'fp=' || md5(coalesce((SELECT string_agg('fn:'||p.oid::regprocedure::text||':'||p.prosecdef::text||':'
  ||coalesce(p.proacl::text,'')||':'||pg_get_userbyid(p.proowner)||':'||coalesce(p.proconfig::text,'')||':'||md5(p.prosrc), ','
  ORDER BY p.oid::regprocedure::text) FROM pg_proc p WHERE p.pronamespace='public'::regnamespace),''));"
ATRIB="SELECT 'atrib=' || string_agg(p.proname || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':'
  || coalesce(p.proconfig::text, '') || ':' || pg_get_userbyid(p.proowner), ' ' ORDER BY p.proname)
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN ('clicksign_capture_cancel_authorize', 'clicksign_capture_canceled_corrigir', 'exclusive_transition');"

OUT=$({
  echo "BEGIN;"
  echo "$MD5_ET"
  echo "$NOVAS"
  echo "$FP"
  echo "$ATRIB"
  # 1) Falhou antes: a suíte roda sem a migration e tem de dar erro (funções inexistentes) -> savepoint.
  echo "SAVEPOINT antes;"
  echo "\\set ON_ERROR_STOP 0"
  echo "SELECT 'antes_existe=' || (to_regprocedure('public.clicksign_capture_canceled_corrigir(uuid,uuid,text)') IS NOT NULL);"
  echo "SELECT public.clicksign_capture_cancel_authorize('00000000-0000-4000-8000-000000000000'::uuid);"
  echo "\\set ON_ERROR_STOP 1"
  echo "ROLLBACK TO SAVEPOINT antes;"
  strip "$MIG"
  echo "\\echo [migration ok]"
  echo "$ATRIB"
  echo "SAVEPOINT suite;"
  strip "$SUITE"
  echo "RESET ROLE;"
  echo "ROLLBACK TO SAVEPOINT suite;"
  strip "$RB"
  echo "\\echo [rollback ok]"
  echo "$MD5_ET"
  echo "$NOVAS"
  echo "$FP"
  strip "$MIG"
  echo "\\echo [reaplicada ok]"
  echo "ROLLBACK;"
} | $PSQL -X -q -At -v ON_ERROR_STOP=1 2>&1) || { echo "$OUT" | grep -v -E '^(ok   )' ; echo "ERRO: psql falhou"; exit 1; }

echo "$OUT" | grep -E '^\[|^(ok|FALHA|TOTAL=|md5_et=|novas=|fp=|atrib=|antes_existe=|inactive_result=)|ERROR' | sed 's/^/  /'
linha() { echo "$OUT" | grep -E "^$1" | sed -n "${2}p"; }
falha() { echo "ERRO: $*"; exit 1; }

[ "$(linha md5_et= 1)" = "md5_et=$MD5_PROD_ET" ] || falha "ponto de partida não é a exclusive_transition de produção"
[ "$(linha novas= 1)" = "novas=0" ] || falha "as funções novas já existiam antes da migration"
[ "$(linha antes_existe= 1)" = "antes_existe=false" ] || falha "controle 'falhou antes' não rodou"
echo "$OUT" | grep -q 'function public.clicksign_capture_cancel_authorize(uuid) does not exist' \
  || falha "ANTES da migration a chamada deveria falhar (função inexistente)"
echo "  falhou antes: OK (sem a migration a função não existe)"
# Atributos: SECURITY DEFINER (true), search_path vazio; authorize STABLE (s), as outras VOLATILE (v). O dono
# varia por banco (local = supabase_admin; produção: exclusive_transition = mt_1b_definer), por isso fica de fora
# daqui e é comparado ANTES x DEPOIS para a exclusive_transition (CREATE OR REPLACE não pode trocar o dono).
SP='{"search_path=\"\""}'
ATR=$(linha atrib= 2)
for esperado in "clicksign_capture_cancel_authorize:true:s:$SP:" "clicksign_capture_canceled_corrigir:true:v:$SP:" \
                "exclusive_transition:true:v:$SP:"; do
  case " ${ATR#atrib=}" in *" $esperado"*) ;; *) falha "atributo inesperado: falta '$esperado' em $ATR" ;; esac
done
[ "$(linha atrib= 1 | sed 's/^atrib=//')" = "$(echo "$ATR" | sed 's/.* exclusive_transition:/exclusive_transition:/')" ] \
  || falha "exclusive_transition mudou de dono/atributos"
TOT=$(linha TOTAL= 1)
[ "$TOT" = "TOTAL=$ESPERADOS ok=$ESPERADOS falhas=0" ] || falha "suíte: $TOT (esperado TOTAL=$ESPERADOS ok=$ESPERADOS falhas=0)"
[ "$(echo "$OUT" | grep -c '^FALHA')" = 0 ] || falha "há asserção FALHA"
[ "$(linha md5_et= 2)" = "md5_et=$MD5_PROD_ET" ] || falha "rollback não devolveu a exclusive_transition de produção"
[ "$(linha novas= 2)" = "novas=0" ] || falha "rollback não removeu as funções novas"
[ "$(linha fp= 1)" = "$(linha fp= 2)" ] || falha "catálogo de funções depois do rollback difere do de antes"
echo "$OUT" | grep -q '^\[reaplicada ok\]' || falha "migration não reaplicou"
echo "OK: $TOT · rollback = produção (md5 $MD5_PROD_ET) · catálogo igual · reaplicada"
