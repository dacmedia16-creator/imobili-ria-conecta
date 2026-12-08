#!/usr/bin/env bash
# Suíte da F2 "tela do corretor" da aprovação automática da captação manual (SPEC t_29c5d321, cartão t_e37cca2b) na
# HOMOLOGAÇÃO, numa transação só, DESFEITA no fim (ROLLBACK). Nada fica gravado. Nunca rodar em produção.
#   0) estado de produção de 08/12/2026 antes da F1 (_prod.sql) + base fictícia do PR3b + migration F1 (20270315120000,
#      já aplicada em produção) -> confere que o ponto de partida = PRODUÇÃO ATUAL (md5 de exclusive_transition,
#      exclusive_auto_registrar, set_signed_on, confirmar_data, aprovar_auto);
#   1) suíte da F1 inteira (continua verde com a F2? roda de novo depois, ver 3) + fotografia do catálogo;
#   2) migration F2 -> atributos (dono, DEFINER, search_path, ACL) + corpo = produção + só a linha marcada
#      (AUTO_DATA_TRAVADA nas 2 RPCs de data, AUTO_ESCOLHA no registrar) -> suíte da F2 (T15, T16, tela, T21–T24,
#      T26 lado banco, matriz) -> regressão da F1 (T14) com a F2 aplicada;
#   3) rollback SQL da F2 -> md5 e atributos = produção atual, funções novas fora, catálogo igual (fingerprint).
# Uso: PSQL="bash <dir>/hw.sh -v ON_ERROR_STOP=1 -q -At" bash supabase/tests/run-captacao-auto-tela.sh
#      MUTACAO=1 ... tira o portão AUTO_DATA_TRAVADA das RPCs de data: a suíte TEM de falhar.
#      MUTACAO=2 ... informar_data aceita sobrescrever data lida do contrato: a suíte TEM de falhar.
#      MUTACAO=3 ... o registrar ignora a marca de "Enviar para o gestor" (AUTO_ESCOLHA): a suíte TEM de falhar.
#      MUTACAO=4 ... o envio não grava a data da leitura no servidor (AUTO_DATA_SERVIDOR): a suíte TEM de falhar.
#      MUTACAO=5 ... o registrar não chama o portão em 'valendo' (AUTO_PORTAO: legado sem regra B): TEM de falhar.
#      MUTACAO=6 ... a saída do erro ("Enviar para o gestor") ignora _so_encaminhar (AUTO_ENCAMINHAR): TEM de falhar.
# Sai com código 1 em erro do psql, asserção falsa ou número de testes diferente do esperado.
# Saída: só nome do teste, OK/FAIL e códigos/contagens (dados 100% fictícios; nenhum dado de cliente).
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin, com ON_ERROR_STOP)}"
F1="$RAIZ/supabase/migrations/20270315120000_captacao_auto_medir.sql"
MIG="$RAIZ/supabase/migrations/20270327120000_captacao_auto_tela.sql"
RB="$RAIZ/docs/sql/rollback/20270327120000_captacao_auto_tela.rollback.sql"
ESPERADOS=261
# md5(pg_get_functiondef) lido na PRODUÇÃO em 08/12/2026 (endpoint só leitura), já com a F1 aplicada.
MD5_PROD="exclusive_aprovar_auto:50b7daac6679a136851101d599d5af43,exclusive_auto_avaliar:1b2565764a92c9dcd17d40e7e870d9bf,exclusive_auto_registrar:674cdeede9ca962436fd9df62a7dd55a,exclusive_confirmar_data_assinatura:4c0ad0e6c234afa455760e1c91844eef,exclusive_set_signed_on:19ea7e02bb2972ea08f8b91d68432618,exclusive_transition:d1fcacac1a2211676dd71f81e737baad"
NOMES="'exclusive_aprovar_auto', 'exclusive_auto_avaliar', 'exclusive_auto_registrar', 'exclusive_confirmar_data_assinatura', 'exclusive_set_signed_on', 'exclusive_transition'"
MD5_AGORA="SELECT string_agg(p.proname || ':' || md5(pg_get_functiondef(p.oid)), ',' ORDER BY p.proname) FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ($NOMES)"
# Atributos das funções que a F2 recria (produção, 08/12/2026).
ATRIB_PROD='exclusive_auto_registrar:postgres:true:v:{"search_path=\"\""}:{postgres=X/postgres,mt_1b_definer=X/postgres} exclusive_confirmar_data_assinatura:mt_1b_definer:true:v:{"search_path=\"\""}:{mt_1b_definer=X/mt_1b_definer,authenticated=X/mt_1b_definer,service_role=X/mt_1b_definer} exclusive_set_signed_on:mt_1b_definer:true:v:{"search_path=\"\""}:{mt_1b_definer=X/mt_1b_definer,authenticated=X/mt_1b_definer,service_role=X/mt_1b_definer}'
ATRIB="SELECT string_agg(p.proname || ':' || pg_get_userbyid(p.proowner) || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':'
  || coalesce(p.proconfig::text, '') || ':' || coalesce(p.proacl::text, ''), ' ' ORDER BY p.proname) FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('exclusive_auto_registrar', 'exclusive_confirmar_data_assinatura', 'exclusive_set_signed_on')"
ATRIB_NOVAS_ESPERADO='exclusive_auto_data_travada:postgres:true:s:{"search_path=\"\""}:{postgres=X/postgres,mt_1b_definer=X/postgres} exclusive_auto_data_vigente:postgres:true:s:{"search_path=\"\""}:{postgres=X/postgres} exclusive_auto_enviar:postgres:true:v:{"search_path=\"\""}:{postgres=X/postgres,authenticated=X/postgres} exclusive_auto_enviar_gestor:postgres:true:v:{"search_path=\"\""}:{postgres=X/postgres,authenticated=X/postgres} exclusive_auto_informar_data:postgres:true:v:{"search_path=\"\""}:{postgres=X/postgres,authenticated=X/postgres} exclusive_auto_portao:postgres:true:v:{"search_path=\"\""}:{postgres=X/postgres} exclusive_auto_tela:postgres:true:s:{"search_path=\"\""}:{postgres=X/postgres,authenticated=X/postgres}'
ATRIB_NOVAS="SELECT string_agg(p.proname || ':' || pg_get_userbyid(p.proowner) || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':'
  || coalesce(p.proconfig::text, '') || ':' || coalesce(p.proacl::text, ''), ' ' ORDER BY p.proname) FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('exclusive_auto_data_travada', 'exclusive_auto_data_vigente', 'exclusive_auto_enviar', 'exclusive_auto_enviar_gestor', 'exclusive_auto_informar_data', 'exclusive_auto_portao', 'exclusive_auto_tela')"
# Corpo novo = produção + exatamente a linha marcada (o comentário de cabeçalho não entra em pg_get_functiondef).
SEM_MARCA() { echo "md5(regexp_replace(pg_get_functiondef('public.$1'::regprocedure), '\\n[^\\n]*-- $2', '', 'g'))"; }
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
mig() {
  case "${MUTACAO:-0}" in
    1) sem_tx "$MIG" | grep -v -- '-- AUTO_DATA_TRAVADA' ;;
    2) sem_tx "$MIG" | grep -v "  IF EXISTS (SELECT 1 FROM public.exclusive_auto_leitura WHERE id = _l AND data_base IS NOT NULL" \
         | grep -v "               AND data_fonte IS DISTINCT FROM 'corretor')" \
         | grep -v "  THEN RAISE EXCEPTION 'A data veio do contrato assinado: só o gestor corrige'; END IF;$" ;;
    3) sem_tx "$MIG" | grep -v -- '-- AUTO_ESCOLHA' ;;
    4) sem_tx "$MIG" | grep -v -- '-- AUTO_DATA_SERVIDOR' ;;
    5) sem_tx "$MIG" | grep -v -- '-- AUTO_PORTAO' ;;
    6) sem_tx "$MIG" | sed 's/OR coalesce(_so_encaminhar, false) THEN -- AUTO_ENCAMINHAR/THEN/' ;;
    *) sem_tx "$MIG" ;;
  esac
}
if [ "${MUTACAO:-0}" != 0 ]; then
  if diff -q <(sem_tx "$MIG") <(mig) > /dev/null; then echo "ERRO: MUTACAO=${MUTACAO} não alterou a migration"; exit 1; fi
  echo "MUTACAO=${MUTACAO}: $(diff <(sem_tx "$MIG") <(mig) | grep -c '^<') linha(s) removida(s) da migration"
fi
FP="SELECT md5(coalesce((SELECT string_agg(x, ',' ORDER BY x) FROM (
  SELECT 'fn:'||p.oid::regprocedure::text||':'||p.prosecdef::text||':'||coalesce(p.proacl::text,'')||':'||pg_get_userbyid(p.proowner)||':'||md5(p.prosrc) x
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
  UNION ALL SELECT 'tb:'||c.relname||':'||coalesce(c.relacl::text,'') FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind='r'
  UNION ALL SELECT 'pol:'||tablename||'.'||policyname FROM pg_policies WHERE schemaname='public') s),''))"
ok() { echo "INSERT INTO _t (nome, ok, info) SELECT \$n\$$1\$n\$, ($2), 'ok';"; }
OUT=$({
  echo "BEGIN;"
  cat "$DIR/captacao_auto_medir_prod.sql"
  cat "$DIR/captacao_fim_aprovacao_base.sql"
  sem_tx "$F1"
  ok "controle: ponto de partida = PRODUCAO ATUAL (F1 aplicada; md5 de 6 funcoes)" "($MD5_AGORA) = '$MD5_PROD'"
  ok "controle: atributos de set_signed_on, confirmar_data e auto_registrar = producao" "($ATRIB) = \$a\$$ATRIB_PROD\$a\$"
  ok "controle: funcoes da F2 ainda nao existem" "to_regprocedure('public.exclusive_auto_tela(uuid)') IS NULL"
  # Suíte da F1 (helpers + T4–T13): continua verde no ponto de partida.
  cat "$DIR/captacao_auto_medir.sql"
  echo "CREATE TEMP TABLE _fp AS SELECT ($FP) AS h;"
  echo "CREATE TEMP TABLE _caps_antes AS SELECT id, status, signed_on FROM public.exclusive_captures;"
  mig
  ok "migration F2: atributos de set_signed_on, confirmar_data e auto_registrar = producao (dono/ACL preservados)" "($ATRIB) = \$a\$$ATRIB_PROD\$a\$"
  ok "migration F2: 7 funcoes novas com dono, DEFINER, volatilidade, search_path e ACL esperados" "($ATRIB_NOVAS) = \$a\$$ATRIB_NOVAS_ESPERADO\$a\$"
  ok "migration F2: nenhuma captacao existente mudou (status/signed_on)" "NOT EXISTS (SELECT id, status, signed_on FROM public.exclusive_captures EXCEPT SELECT * FROM _caps_antes)"
  ok "migration F2: exclusive_set_signed_on = producao + so a linha AUTO_DATA_TRAVADA" "$(SEM_MARCA 'exclusive_set_signed_on(uuid,date)' AUTO_DATA_TRAVADA) = '19ea7e02bb2972ea08f8b91d68432618' AND pg_get_functiondef('public.exclusive_set_signed_on(uuid,date)'::regprocedure) LIKE '%-- AUTO_DATA_TRAVADA%'"
  ok "migration F2: exclusive_confirmar_data_assinatura = producao + so a linha AUTO_DATA_TRAVADA" "$(SEM_MARCA 'exclusive_confirmar_data_assinatura(uuid,date,date)' AUTO_DATA_TRAVADA) = '4c0ad0e6c234afa455760e1c91844eef' AND pg_get_functiondef('public.exclusive_confirmar_data_assinatura(uuid,date,date)'::regprocedure) LIKE '%-- AUTO_DATA_TRAVADA%'"
  ok "migration F2: exclusive_auto_registrar = producao (F1) + so as linhas AUTO_ESCOLHA e AUTO_PORTAO" "$(SEM_MARCA 'exclusive_auto_registrar(uuid,boolean)' '(AUTO_ESCOLHA|AUTO_PORTAO)') = '674cdeede9ca962436fd9df62a7dd55a' AND pg_get_functiondef('public.exclusive_auto_registrar(uuid,boolean)'::regprocedure) LIKE '%-- AUTO_ESCOLHA%' AND pg_get_functiondef('public.exclusive_auto_registrar(uuid,boolean)'::regprocedure) LIKE '%-- AUTO_PORTAO%'"
  ok "migration F2: NAO recria exclusive_transition, exclusive_aprovar_auto nem exclusive_auto_avaliar (md5 producao)" "($MD5_AGORA) LIKE 'exclusive_aprovar_auto:50b7daac6679a136851101d599d5af43,exclusive_auto_avaliar:1b2565764a92c9dcd17d40e7e870d9bf,%,exclusive_transition:d1fcacac1a2211676dd71f81e737baad'"
  ok "migration F2: 'valendo' continua impossivel de ligar pela RPC (so na F3)" "pg_get_functiondef('public.exclusive_auto_set_modo(uuid,text)'::regprocedure) LIKE '%NOT IN (''desligado'', ''so_registrar'')%'"
  cat "$DIR/captacao_auto_tela.sql"
  # Regressão T14 da F1 com a F2 aplicada (normal e demais ações iguais a produção).
  cat "$DIR/captacao_auto_medir_regressao.sql"
  sem_tx "$RB"
  ok "rollback F2: md5 das 6 funcoes volta ao de producao atual" "($MD5_AGORA) = '$MD5_PROD'"
  ok "rollback F2: atributos = producao" "($ATRIB) = \$a\$$ATRIB_PROD\$a\$"
  ok "rollback F2: 7 funcoes novas removidas; tabelas da F1 continuam" "to_regprocedure('public.exclusive_auto_tela(uuid)') IS NULL AND to_regprocedure('public.exclusive_auto_enviar(uuid)') IS NULL AND to_regprocedure('public.exclusive_auto_data_vigente(uuid)') IS NULL AND to_regprocedure('public.exclusive_auto_data_travada(uuid)') IS NULL AND to_regprocedure('public.exclusive_auto_informar_data(uuid,date)') IS NULL AND to_regprocedure('public.exclusive_auto_enviar_gestor(uuid,boolean,uuid,timestamptz,boolean)') IS NULL AND to_regprocedure('public.exclusive_auto_portao(uuid)') IS NULL AND to_regclass('public.exclusive_auto_leitura') IS NOT NULL"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback F2: catalogo de funcoes, tabelas e politicas volta igual (fingerprint)', h = ($FP), 'ok' FROM _fp;"
  echo "SELECT CASE WHEN ok THEN 'OK   ' ELSE 'FAIL ' END || nome FROM _t ORDER BY n;"
  echo "SELECT 'RESULTADO ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM _t;"
  echo "ROLLBACK;"
} | $PSQL 2>&1) || {
  # Diagnóstico local opcional (arquivo fora do repositório; nunca no PR/CI): RAW_LOG=/caminho.
  if [ -n "${RAW_LOG:-}" ]; then printf '%s\n' "$OUT" > "$RAW_LOG"; fi
  # Privacidade: em erro, só a linha do script e o SQLSTATE (nunca a mensagem livre do PostgreSQL).
  printf '%s\n' "$OUT" | awk 'match($0, /^psql:[^:]*:[0-9]+/) {print substr($0, RSTART, RLENGTH)} match($0, /SQL state: [0-9A-Z]{5}/) {print substr($0, RSTART, RLENGTH)}' | tail -n 3
  echo "ERRO: psql falhou"; exit 1; }
printf '%s\n' "$OUT" | grep -E '^(OK|FAIL) |^RESULTADO'
FALHAS=$(printf '%s\n' "$OUT" | awk '/^FAIL / {n++} END {print n+0}')
TOTAL=$(printf '%s\n' "$OUT" | awk '/^(OK|FAIL) / {n++} END {print n+0}')
[ "$FALHAS" = 0 ] || { echo "ERRO: $FALHAS falha(s)"; exit 1; }
[ "$TOTAL" = "$ESPERADOS" ] || { echo "ERRO: esperava $ESPERADOS testes, rodaram $TOTAL"; exit 1; }
echo "SUITE: OK ($TOTAL/$ESPERADOS; F1 verde / data travada so em valendo / informar_data so sem data / enviar ao gestor = envio de hoje marcado / matriz / rollback = producao)"
