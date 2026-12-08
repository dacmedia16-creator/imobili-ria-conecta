#!/usr/bin/env bash
# Suíte da F1 "medir" da aprovação automática da captação manual (SPEC t_29c5d321, cartão t_5e4d5f24) na
# HOMOLOGAÇÃO, numa transação só, DESFEITA no fim (ROLLBACK). Nada fica gravado. Nunca rodar em produção.
#   0) põe a homologação no estado de PRODUÇÃO de 08/12/2026 (_prod.sql) e confere md5 das funções de que a F1 depende;
#   1) dados fictícios (base do PR3b: 2 organizações, gestor de outra equipe, admin da outra org) + fotografia;
#   2) migration -> atributos (dono, DEFINER, search_path, ACL) das funções novas e de exclusive_transition ->
#      suíte de comportamento (T4–T13 + matriz) -> T14: exclusive_transition = produção + só as 2 linhas novas;
#   3) rollback SQL -> md5 e atributos = produção, tabelas novas fora, catálogo igual (fingerprint).
# Uso: PSQL="bash <dir>/hw.sh -v ON_ERROR_STOP=1 -q -At" bash supabase/tests/run-captacao-auto-medir.sh
#      MUTACAO=1 ... tira o gancho de registro do 'enviar' (linha AUTO_REGISTRA): a suíte TEM de falhar.
#      MUTACAO=2 ... o avaliador passa a ler form_data.data_assinatura (T6): a suíte TEM de falhar.
#      MUTACAO=3 ... trava e compara nome e CPF em listas independentes (par trocado passaria): TEM de falhar.
#      MUTACAO=4 ... gravar_leitura aceita documento substituído (caminho diferente): TEM de falhar.
# Sai com código 1 em erro do psql, asserção falsa ou número de testes diferente do esperado.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin, com ON_ERROR_STOP)}"
V=20270315120000
MIG="$RAIZ/supabase/migrations/${V}_captacao_auto_medir.sql"
RB="$RAIZ/docs/sql/rollback/${V}_captacao_auto_medir.rollback.sql"
ESPERADOS=143
# md5(pg_get_functiondef) lido na PRODUÇÃO em 08/12/2026 (endpoint só leitura).
MD5_PROD="exclusive_aprovar_auto:50b7daac6679a136851101d599d5af43,exclusive_confirmar_data_assinatura:4c0ad0e6c234afa455760e1c91844eef,exclusive_corrigir_data_assinatura:daffd75951d42ba7e75f354e45aa8eaf,exclusive_register_document:2b142e479000c160739463ea18a05ef2,exclusive_set_signed_on:19ea7e02bb2972ea08f8b91d68432618,exclusive_transition:d1694227e1c42eae02d4eba80eadce4c,exclusive_venda_ativa:daae5b42949c0c7515ed6905775184e2,is_platform_super_admin:a7c2f24649092bd27161c0683a0eddbe"
NOMES="'exclusive_aprovar_auto', 'exclusive_confirmar_data_assinatura', 'exclusive_corrigir_data_assinatura', 'exclusive_register_document', 'exclusive_set_signed_on', 'exclusive_transition', 'exclusive_venda_ativa', 'is_platform_super_admin'"
MD5_AGORA="SELECT string_agg(p.proname || ':' || md5(pg_get_functiondef(p.oid)), ',' ORDER BY p.proname) FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ($NOMES)"
ATRIB_TR_PROD='exclusive_transition:mt_1b_definer:true:v:{"search_path=\"\""}:{mt_1b_definer=X/mt_1b_definer,authenticated=X/mt_1b_definer,service_role=X/mt_1b_definer}'
ATRIB_TR="SELECT p.proname || ':' || pg_get_userbyid(p.proowner) || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':'
  || coalesce(p.proconfig::text, '') || ':' || coalesce(p.proacl::text, '') FROM pg_proc p
  WHERE p.oid = 'public.exclusive_transition(uuid,text,text)'::regprocedure"
ATRIB_NOVAS_ESPERADO='exclusive_auto_avaliar:postgres:true:s:{"search_path=\"\""}:{postgres=X/postgres,authenticated=X/postgres} exclusive_auto_decisao:postgres:true:v:{"search_path=\"\""}:{postgres=X/postgres,mt_1b_definer=X/postgres} exclusive_auto_gravar_leitura:postgres:true:v:{"search_path=\"\""}:{postgres=X/postgres,service_role=X/postgres} exclusive_auto_modo:postgres:true:s:{"search_path=\"\""}:{postgres=X/postgres,authenticated=X/postgres} exclusive_auto_norm_nome:postgres:false:i:{"search_path=\"\""}:{postgres=X/postgres} exclusive_auto_par_md5:postgres:false:i:{"search_path=\"\""}:{postgres=X/postgres} exclusive_auto_registrar:postgres:true:v:{"search_path=\"\""}:{postgres=X/postgres,mt_1b_definer=X/postgres} exclusive_auto_registro_lista:postgres:true:s:{"search_path=\"\""}:{postgres=X/postgres,authenticated=X/postgres} exclusive_auto_set_modo:postgres:true:v:{"search_path=\"\""}:{postgres=X/postgres,authenticated=X/postgres}'
ATRIB_NOVAS="SELECT string_agg(p.proname || ':' || pg_get_userbyid(p.proowner) || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':'
  || coalesce(p.proconfig::text, '') || ':' || coalesce(p.proacl::text, ''), ' ' ORDER BY p.proname) FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'exclusive\_auto\_%'"
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
mig() {
  case "${MUTACAO:-0}" in
    1) sem_tx "$MIG" | grep -v -- '-- AUTO_REGISTRA' ;;
    3) sem_tx "$MIG" | sed "s/AND (split_part(lido, '|', 2) = '' OR split_part(lido, '|', 2) = split_part(cad, '|', 2))))/AND (split_part(lido, '|', 2) = '' OR split_part(lido, '|', 2) IN (SELECT split_part(c2, '|', 2) FROM unnest(_cad) c2))))/" ;;
    4) sem_tx "$MIG" | grep -v "THEN RAISE EXCEPTION 'Documento substituído'" ;;
    2) sem_tx "$MIG" | sed 's/^  IF _l.data_base IS NULL THEN _b := _b || .a.::text; END IF;$/  IF _l.data_base IS NULL AND (_c.form_data->>'"'"'data_assinatura'"'"') IS NULL THEN _b := _b || '"'"'a'"'"'::text; END IF;\n  IF (_c.form_data->>'"'"'data_assinatura'"'"')::date < _l.data_base - 300 THEN _b := _b || '"'"'c'"'"'::text; END IF;/' ;;
    *) sem_tx "$MIG" ;;
  esac
}
if [ "${MUTACAO:-0}" != 0 ]; then
  if diff -q <(sem_tx "$MIG") <(mig) > /dev/null; then echo "ERRO: MUTACAO=${MUTACAO} não alterou a migration"; exit 1; fi
  echo "MUTACAO=${MUTACAO}: diff aplicado à migration:"; diff <(sem_tx "$MIG") <(mig) || [ $? -eq 1 ]
fi
FP="SELECT md5(coalesce((SELECT string_agg(x, ',' ORDER BY x) FROM (
  SELECT 'fn:'||p.oid::regprocedure::text||':'||p.prosecdef::text||':'||coalesce(p.proacl::text,'')||':'||pg_get_userbyid(p.proowner)||':'||md5(p.prosrc) x
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
  UNION ALL SELECT 'tb:'||c.relname||':'||coalesce(c.relacl::text,'') FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind='r'
  UNION ALL SELECT 'pol:'||tablename||'.'||policyname FROM pg_policies WHERE schemaname='public') s),''))"
OUT=$({
  echo "BEGIN;"
  cat "$DIR/captacao_auto_medir_prod.sql"
  cat "$DIR/captacao_fim_aprovacao_base.sql"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'controle: ponto de partida = md5 de producao das 8 funcoes', ($MD5_AGORA) = '$MD5_PROD', ($MD5_AGORA);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'controle: atributos de exclusive_transition = producao', ($ATRIB_TR) = \$a\$$ATRIB_TR_PROD\$a\$, ($ATRIB_TR);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'controle: tabelas exclusive_auto_* ainda nao existem', to_regclass('public.exclusive_auto_registro') IS NULL, 'ok';"
  echo "CREATE TEMP TABLE _fp AS SELECT ($FP) AS h;"
  echo "CREATE TEMP TABLE _caps_antes AS SELECT id, status, signed_on FROM public.exclusive_captures;"
  mig
  echo "INSERT INTO _t (nome, ok, info) SELECT 'migration: atributos de exclusive_transition iguais aos de producao', ($ATRIB_TR) = \$a\$$ATRIB_TR_PROD\$a\$, ($ATRIB_TR);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'migration: 9 funcoes novas com dono, DEFINER, volatilidade, search_path e ACL esperados', ($ATRIB_NOVAS) = \$a\$$ATRIB_NOVAS_ESPERADO\$a\$, ($ATRIB_NOVAS);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'migration: 3 tabelas novas com RLS ligada, sem politica e sem grant a anon/authenticated',
    count(*) = 3 AND bool_and(c.relrowsecurity) AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename LIKE 'exclusive_auto_%')
    AND bool_and(NOT has_table_privilege('authenticated', c.oid, 'SELECT') AND NOT has_table_privilege('anon', c.oid, 'SELECT')
      AND NOT has_table_privilege('authenticated', c.oid, 'INSERT')), count(*)::text
    FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname LIKE 'exclusive\_auto\_%' AND c.relkind = 'r';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'migration: nenhuma captacao existente mudou (status/signed_on)',
    NOT EXISTS (SELECT id, status, signed_on FROM public.exclusive_captures EXCEPT SELECT * FROM _caps_antes), 'ok';"
  # T14: o corpo novo de exclusive_transition = produção + exatamente as 2 linhas marcadas (e seus comentários).
  echo "INSERT INTO _t (nome, ok, info) SELECT 'T14 exclusive_transition = corpo de producao + so as linhas AUTO_REGISTRA/AUTO_DESFEITA',
    md5(regexp_replace(pg_get_functiondef('public.exclusive_transition(uuid,text,text)'::regprocedure),
      '\n *-- t_5e4d5f24 F1:[^\n]*\n[^\n]*-- AUTO_(REGISTRA|DESFEITA)', '', 'g')) = 'd1694227e1c42eae02d4eba80eadce4c'
    AND (SELECT count(*) FROM regexp_matches(pg_get_functiondef('public.exclusive_transition(uuid,text,text)'::regprocedure), '-- AUTO_(REGISTRA|DESFEITA)', 'g')) = 2, 'ok';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'T14 exclusive_aprovar_auto, set_signed_on, confirmar/corrigir data e register_document intactos (md5 producao)',
    ($MD5_AGORA) LIKE 'exclusive_aprovar_auto:50b7daac6679a136851101d599d5af43,exclusive_confirmar_data_assinatura:4c0ad0e6c234afa455760e1c91844eef,exclusive_corrigir_data_assinatura:daffd75951d42ba7e75f354e45aa8eaf,exclusive_register_document:2b142e479000c160739463ea18a05ef2,exclusive_set_signed_on:19ea7e02bb2972ea08f8b91d68432618,exclusive_transition:%', 'ok';"
  cat "$DIR/captacao_auto_medir.sql"
  cat "$DIR/captacao_auto_medir_regressao.sql"
  sem_tx "$RB"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: md5 das 8 funcoes volta ao de producao', ($MD5_AGORA) = '$MD5_PROD', ($MD5_AGORA);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: atributos de exclusive_transition = producao', ($ATRIB_TR) = \$a\$$ATRIB_TR_PROD\$a\$, 'ok';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: tabelas e funcoes exclusive_auto_* removidas',
    to_regclass('public.exclusive_auto_registro') IS NULL AND to_regclass('public.exclusive_auto_leitura') IS NULL
    AND to_regclass('public.exclusive_auto_config') IS NULL
    AND NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'exclusive\_auto\_%'), 'ok';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: catalogo de funcoes, tabelas e politicas volta igual (fingerprint)', h = ($FP), 'ok' FROM _fp;"
  echo "SELECT CASE WHEN ok THEN 'OK   ' ELSE 'FAIL ' END || nome || ' [' || coalesce(left(info, 160), '') || ']' FROM _t ORDER BY n;"
  echo "SELECT 'RESULTADO ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM _t;"
  echo "ROLLBACK;"
} | $PSQL 2>&1) || { echo "$OUT" | tail -40; echo "ERRO: psql falhou"; exit 1; }
printf '%s\n' "$OUT" | grep -E '^(OK|FAIL) |^RESULTADO|WARNING|ERROR'
FALHAS=$(printf '%s\n' "$OUT" | awk '/^FAIL / {n++} END {print n+0}')
TOTAL=$(printf '%s\n' "$OUT" | awk '/^(OK|FAIL) / {n++} END {print n+0}')
[ "$FALHAS" = 0 ] || { echo "ERRO: $FALHAS falha(s)"; exit 1; }
[ "$TOTAL" = "$ESPERADOS" ] || { echo "ERRO: esperava $ESPERADOS testes, rodaram $TOTAL"; exit 1; }
echo "SUITE: OK ($TOTAL/$ESPERADOS; so_registrar aprova como hoje e registra / travas a-h, G1-G7 / leitura so pelo servidor / matriz / rollback = produção)"
