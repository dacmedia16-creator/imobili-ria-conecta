#!/usr/bin/env bash
# "Cancelar envio e corrigir" (migration 20270320120000, cartão t_56fe674e) numa ÚNICA transação revertida:
#   0) ponto de partida = exclusive_transition depois da F1 #543 (md5 d1fcacac…) e as 2 funções novas ainda não existem;
#   1) ANTES da migration a suíte TEM de falhar (as funções não existem: "falhou antes");
#   2) migration -> atributos das 3 funções -> suíte (TOTAL fixo, nenhuma FALHA);
#   3) rollback -> funções novas somem, exclusive_transition volta ao md5 da F1 e o catálogo de funções
#      do schema public fica igual ao de antes; reaplica (idempotência do arquivo) -> ROLLBACK.
# Nada fica gravado. Nunca usar com produção.
# Uso: PSQL="docker exec -i <container> psql -U supabase_admin -d postgres" bash supabase/tests/run-clicksign-cancelar-corrigir.sh
# Sai com código != 0 em erro do psql, asserção falsa/NULL, total diferente do esperado ou controle divergente.
# PRIVACIDADE: erro do PostgreSQL pode trazer dado de cliente (ERROR/DETAIL/CONTEXT/LINE). Este runner nunca
# imprime texto vindo do banco: stdout e stderr do psql vão para arquivo temporário e, na tela, só saem códigos
# fixos e linhas de uma lista branca (marcadores, TOTAL numérico, hashes). Regressão com psql falso:
# src/lib/runners-cancelar-corrigir-sem-vazamento.test.ts.
set -euo pipefail
exec 2>/dev/null
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PSQL="${PSQL:-}"
[ -n "$PSQL" ] || { echo "ERRO: defina PSQL (banco local descartável; nunca produção)"; exit 2; }
V=20270320120000
MIG="$ROOT/supabase/migrations/${V}_captacao_cancelar_corrigir.sql"
RB="$ROOT/supabase/rollback/${V}_captacao_cancelar_corrigir.sql"
SUITE="$HERE/clicksign_cancelar_corrigir.sql"
ESPERADOS=58
MD5_F1_ET=d1fcacac1a2211676dd71f81e737baad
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

OUT="$(mktemp)"
trap 'rm -f "$OUT"' EXIT
{
  echo "BEGIN;"
  echo "$MD5_ET"
  echo "$NOVAS"
  echo "$FP"
  echo "$ATRIB"
  # 1) Falhou antes: sem a migration a chamada tem de dar erro (função inexistente) -> savepoint.
  echo "SAVEPOINT antes;"
  echo "\\set ON_ERROR_STOP 0"
  echo "SELECT 'antes_existe=' || (to_regprocedure('public.clicksign_capture_canceled_corrigir(uuid,uuid,text)') IS NOT NULL);"
  echo "SELECT public.clicksign_capture_cancel_authorize('00000000-0000-4000-8000-000000000000'::uuid);"
  echo "\\set ON_ERROR_STOP 1"
  echo "ROLLBACK TO SAVEPOINT antes;"
  echo "\\echo [antes ok]"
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
} | $PSQL -X -q -At -v ON_ERROR_STOP=1 > "$OUT" 2>&1 && rc=0 || rc=$?

falha() { echo "ERRO: $*"; exit 1; }
# O único erro SQL esperado é o do "falhou antes" (antes da linha [antes ok]); qualquer outro reprova.
nerros="$(awk '/ERROR|psql:/ {n++} END {print n+0}' "$OUT")"
nerros_depois="$(awk '$0=="[antes ok]" {on=1; next} on && /ERROR|psql:/ {n++} END {print n+0}' "$OUT")"
[ "$rc" = 0 ] || falha "erro_sql rc=$rc linhas_erro=$nerros (sem saída do banco)"
grep -qx '\[antes ok\]' "$OUT" || falha "erro_sql: não chegou ao controle 'falhou antes' (linhas_erro=$nerros)"
[ "$nerros_depois" = 0 ] || falha "erro_sql rc=0 linhas_erro_depois_do_controle=$nerros_depois (sem saída do banco)"
grep -qx '\[reaplicada ok\]' "$OUT" || falha "não chegou ao fim"

linha() { grep -E "^$1" "$OUT" | sed -n "${2}p" || true; }
# Lista branca do que vai para a tela: marcadores fixos, TOTAL numérico, hashes hexadecimais e contagens.
awk '/^\[(antes ok|migration ok|rollback ok|reaplicada ok)\]$/ || /^TOTAL=[0-9]+ ok=[0-9]+ falhas=[0-9]+$/ \
  || /^md5_et=[0-9a-f]+$/ || /^novas=[0-9]+$/ || /^antes_existe=(true|false)$/' "$OUT" | sed 's/^/  /'

[ "$(linha md5_et= 1)" = "md5_et=$MD5_F1_ET" ] || falha "ponto de partida não é a exclusive_transition da F1"
[ "$(linha novas= 1)" = "novas=0" ] || falha "as funções novas já existiam antes da migration"
[ "$(linha antes_existe= 1)" = "antes_existe=false" ] || falha "controle 'falhou antes' não rodou"
grep -q 'function public.clicksign_capture_cancel_authorize(uuid) does not exist' "$OUT" \
  || falha "ANTES da migration a chamada deveria falhar (função inexistente)"
echo "  falhou antes: OK (sem a migration a função não existe)"
# Atributos: SECURITY DEFINER (true), search_path vazio; authorize STABLE (s), as outras VOLATILE (v). O dono
# varia por banco (local = supabase_admin; produção: exclusive_transition = mt_1b_definer), por isso fica de fora
# daqui e é comparado ANTES x DEPOIS para a exclusive_transition (CREATE OR REPLACE não pode trocar o dono).
SP='{"search_path=\"\""}'
ATR=$(linha atrib= 2)
for esperado in "clicksign_capture_cancel_authorize:true:s:$SP:" "clicksign_capture_canceled_corrigir:true:v:$SP:" \
                "exclusive_transition:true:v:$SP:"; do
  case " ${ATR#atrib=}" in *" $esperado"*) ;; *) falha "atributo inesperado (${esperado%%:*})" ;; esac
done
[ "$(linha atrib= 1 | sed 's/^atrib=//')" = "$(echo "$ATR" | sed 's/.* exclusive_transition:/exclusive_transition:/')" ] \
  || falha "exclusive_transition mudou de dono/atributos"
NF="$(grep -c '^FALHA' "$OUT" || true)"
grep -qx "TOTAL=$ESPERADOS ok=$ESPERADOS falhas=0" "$OUT" \
  || falha "suíte diferente de $ESPERADOS/$ESPERADOS (linhas_falha=$NF)"
[ "$NF" = 0 ] || falha "há asserção FALHA (linhas_falha=$NF)"
[ "$(linha md5_et= 2)" = "md5_et=$MD5_F1_ET" ] || falha "rollback não devolveu a exclusive_transition da F1"
[ "$(linha novas= 2)" = "novas=0" ] || falha "rollback não removeu as funções novas"
[ "$(linha fp= 1)" = "$(linha fp= 2)" ] || falha "catálogo de funções depois do rollback difere do de antes"
echo "OK: TOTAL=$ESPERADOS ok=$ESPERADOS falhas=0 · rollback = F1 (md5 $MD5_F1_ET) · catálogo igual · reaplicada"
