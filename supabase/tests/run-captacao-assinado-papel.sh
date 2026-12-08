#!/usr/bin/env bash
# Suíte da B1 (cartão t_2f8dfddf): anexar o contrato assinado em PAPEL na captação normal. Numa transação só, DESFEITA
# no fim (ROLLBACK). Nada fica gravado. Nunca rodar em produção: usar uma CÓPIA da produção (banco local descartável,
# sem rede) ou a homologação no estado de produção.
#   0) confere md5 + atributos das 2 funções alteradas contra o lido na PRODUÇÃO em 08/12/2026 (ponto de partida);
#   1) dados fictícios (2 organizações) -> FASE=antes: os testes de comportamento novo TÊM de falhar ("falhou antes");
#   2) migration -> atributos = produção + funções/políticas novas com dono/ACL esperados -> migration DE NOVO
#      (idempotente) -> FASE=depois: tudo passa;
#   3) rollback SQL -> md5 e atributos = produção, funções/políticas novas somem, catálogo igual ao do início.
# Uso: PSQL="docker exec -i b1-pg psql -X -U postgres -d postgres -q -At -v ON_ERROR_STOP=1" bash supabase/tests/run-captacao-assinado-papel.sh
#      MUTACAO=1 ... tira a trava do envelope ativo (linha SEM_TRAVA_ENVELOPE): a suíte TEM de falhar.
#      MUTACAO=2 ... deixa register_document aceitar o assinado normal sem a porta (linha SEM_PORTA): a suíte TEM de falhar.
# Sai com código 1 em erro do psql, asserção falsa ou número de testes diferente do esperado.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql lendo SQL do stdin, com ON_ERROR_STOP)}"
V=20270312120000
MIG="$RAIZ/supabase/migrations/${V}_captacao_assinado_papel.sql"
RB="$RAIZ/docs/sql/rollback/${V}_captacao_assinado_papel.rollback.sql"
ESPERADOS=87
FALHAS_ANTES_ESPERADAS=12
# md5(pg_get_functiondef) e atributos lidos na PRODUÇÃO em 08/12/2026.
MD5_PROD="exclusive_aprovar_auto:50b7daac6679a136851101d599d5af43,exclusive_register_document:2b142e479000c160739463ea18a05ef2"
NOMES="'exclusive_register_document', 'exclusive_aprovar_auto'"
MD5_AGORA="SELECT string_agg(p.proname || ':' || md5(pg_get_functiondef(p.oid)), ',' ORDER BY p.proname) FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ($NOMES)"
ATRIB_PROD='exclusive_aprovar_auto:postgres:true:v:{"search_path=\"\""}:{postgres=X/postgres,mt_1b_definer=X/postgres} exclusive_register_document:mt_1b_definer:true:v:{"search_path=\"\""}:{mt_1b_definer=X/mt_1b_definer,authenticated=X/mt_1b_definer,service_role=X/mt_1b_definer}'
ATRIB="SELECT string_agg(p.proname || ':' || pg_get_userbyid(p.proowner) || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':'
  || coalesce(p.proconfig::text, '') || ':' || coalesce(p.proacl::text, ''), ' ' ORDER BY p.proname) FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ($NOMES)"
# Funções novas: porta (dono mt_1b_definer, só authenticated/service_role) e regra (dono postgres, STABLE).
ATRIB_NOVAS_ESPERADO='exclusive_anexar_assinado_papel:mt_1b_definer:true:v:{"search_path=\"\""}:{mt_1b_definer=X/mt_1b_definer,authenticated=X/mt_1b_definer,service_role=X/mt_1b_definer} exclusive_pode_anexar_papel:postgres:true:s:{"search_path=\"\""}:{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres,mt_1b_definer=X/postgres}'
ATRIB_NOVAS="SELECT coalesce(string_agg(p.proname || ':' || pg_get_userbyid(p.proowner) || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':'
  || coalesce(p.proconfig::text, '') || ':' || coalesce(p.proacl::text, ''), ' ' ORDER BY p.proname), 'nenhuma') FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('exclusive_anexar_assinado_papel', 'exclusive_pode_anexar_papel')"
POLS="SELECT coalesce(string_agg(policyname || ':' || cmd || ':' || roles::text, ' ' ORDER BY policyname), 'nenhuma') FROM pg_policies
  WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname LIKE 'exclusive_storage_papel%'"
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
mig() {
  case "${MUTACAO:-0}" in
    1) sem_tx "$MIG" | sed "s/^                       WHERE e.capture_id = c.id AND e.status IN ('sending', 'running'))\$/                       WHERE false) -- SEM_TRAVA_ENVELOPE/" ;;
    2) sem_tx "$MIG" | sed "s/    IF position('function public.exclusive_anexar_assinado_papel(uuid,text,text,date)' IN _ctx) = 0 THEN/    IF false THEN -- SEM_PORTA/" ;;
    *) sem_tx "$MIG" ;;
  esac
}
if [ "${MUTACAO:-0}" != 0 ]; then
  if diff -q <(sem_tx "$MIG") <(mig) > /dev/null; then echo "ERRO: MUTACAO=${MUTACAO} não alterou a migration"; exit 1; fi
  echo "MUTACAO=${MUTACAO}: diff aplicado à migration:"; diff <(sem_tx "$MIG") <(mig) || [ $? -eq 1 ]
fi
# Catálogo de funções do public + políticas do storage.objects (o rollback tem de devolver igual).
FP="SELECT md5(coalesce((SELECT string_agg(x, ',' ORDER BY x) FROM (
  SELECT 'fn:'||p.oid::regprocedure::text||':'||p.prosecdef::text||':'||coalesce(p.proacl::text,'')||':'||pg_get_userbyid(p.proowner)||':'||md5(p.prosrc) x
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
  UNION ALL SELECT 'pol:'||policyname||':'||cmd||':'||coalesce(qual,'')||':'||coalesce(with_check,'') FROM pg_policies
   WHERE schemaname='storage' AND tablename='objects') s),''))"
OUT=$({
  echo "BEGIN;"
  cat "$DIR/captacao_assinado_papel_base.sql"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'controle: ponto de partida = md5 de producao (08/12) das 2 funcoes', ($MD5_AGORA) = '$MD5_PROD', ($MD5_AGORA);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'controle: atributos das 2 funcoes = producao (dono, DEFINER, search_path, ACL)', ($ATRIB) = \$a\$$ATRIB_PROD\$a\$, ($ATRIB);"
  echo "CREATE TEMP TABLE _fp AS SELECT ($FP) AS h;"
  echo "SELECT set_config('suite.fase', 'antes', true);"
  cat "$DIR/captacao_assinado_papel.sql"
  mig
  echo "INSERT INTO _t (nome, ok, info) SELECT 'migration: atributos das 2 funcoes alteradas iguais aos de producao', ($ATRIB) = \$a\$$ATRIB_PROD\$a\$, ($ATRIB);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'migration: 2 funcoes novas com dono, DEFINER, volatilidade, search_path e ACL esperados', ($ATRIB_NOVAS) = \$a\$$ATRIB_NOVAS_ESPERADO\$a\$, ($ATRIB_NOVAS);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'migration: 2 politicas novas no storage (INSERT e SELECT, so authenticated)', ($POLS) = 'exclusive_storage_papel_insert:INSERT:{authenticated} exclusive_storage_papel_read:SELECT:{authenticated}', ($POLS);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'migration: exclusive_aprovar_auto continua sem EXECUTE para anon/authenticated/service_role',
    NOT has_function_privilege('anon', 'public.exclusive_aprovar_auto(uuid,text)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.exclusive_aprovar_auto(uuid,text)', 'EXECUTE')
    AND NOT has_function_privilege('service_role', 'public.exclusive_aprovar_auto(uuid,text)', 'EXECUTE'), NULL;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'migration: anon nao executa a porta nem a regra',
    NOT has_function_privilege('anon', 'public.exclusive_anexar_assinado_papel(uuid,text,text,date)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.exclusive_pode_anexar_papel(uuid,uuid)', 'EXECUTE'), NULL;"
  echo "CREATE TEMP TABLE _fp_mig AS SELECT ($FP) AS h;"
  mig
  echo "INSERT INTO _t (nome, ok, info) SELECT 'idempotencia: migration rodada 2 vezes deixa o catalogo igual', h = ($FP), 'ok' FROM _fp_mig;"
  echo "SELECT set_config('suite.fase', 'depois', true);"
  cat "$DIR/captacao_assinado_papel.sql"
  sem_tx "$RB"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: md5 das 2 funcoes volta ao de producao', ($MD5_AGORA) = '$MD5_PROD', ($MD5_AGORA);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: atributos das 2 funcoes = producao', ($ATRIB) = \$a\$$ATRIB_PROD\$a\$, 'ok';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: funcoes e politicas novas removidas', ($ATRIB_NOVAS) = 'nenhuma' AND ($POLS) = 'nenhuma', 'ok';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: catalogo de funcoes e politicas do storage volta igual (fingerprint)', h = ($FP), 'ok' FROM _fp;"
  echo "SELECT CASE WHEN ok THEN 'OK   ' ELSE 'FAIL ' END || nome || ' [' || coalesce(info, '') || ']' FROM _t ORDER BY n;"
  echo "SELECT 'RESULTADO ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM _t;"
  echo "ROLLBACK;"
} | $PSQL 2>&1) || { echo "$OUT" | tail -40; echo "ERRO: psql falhou"; exit 1; }
printf '%s\n' "$OUT" | grep -E '^(OK|FAIL) |^RESULTADO|WARNING|ERROR'
# Contagens com awk (sempre imprime um número): nenhum erro é mascarado, todos derrubam o runner.
FALHAS_ANTES=$(printf '%s\n' "$OUT" | awk '/^FAIL ANTES \(esperado FALHAR\)/ {n++} END {print n+0}')
OK_ANTES=$(printf '%s\n' "$OUT" | awk '/^OK   ANTES \(esperado FALHAR\)/ {n++} END {print n+0}')
FALHAS_DEPOIS=$(printf '%s\n' "$OUT" | awk '/^FAIL / && !/ANTES \(esperado FALHAR\)/ {n++} END {print n+0}')
TOTAL=$(printf '%s\n' "$OUT" | awk '/^(OK|FAIL) / {n++} END {print n+0}')
[ "$FALHAS_ANTES" = "$FALHAS_ANTES_ESPERADAS" ] && [ "$OK_ANTES" = 0 ] \
  || { echo "ERRO: na fase antes deviam falhar $FALHAS_ANTES_ESPERADAS (falharam $FALHAS_ANTES, passaram $OK_ANTES)"; exit 1; }
[ "$FALHAS_DEPOIS" = 0 ] || { echo "ERRO: $FALHAS_DEPOIS falha(s) fora do esperado"; exit 1; }
[ "$TOTAL" = "$ESPERADOS" ] || { echo "ERRO: esperava $ESPERADOS testes, rodaram $TOTAL"; exit 1; }
echo "SUITE: OK (falhou antes / passa depois / negativos com o motivo certo / tudo ou nada / storage / jornadas papel e Clicksign / idempotente / rollback = produção)"
