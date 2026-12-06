#!/usr/bin/env bash
# Suíte do PR2b (SPEC t_9394be96, cartão t_c20f3723) na HOMOLOGAÇÃO, numa transação só, DESFEITA no fim (ROLLBACK).
# Nada fica gravado. Nunca rodar em produção.
#   0) põe a homologação no estado de PRODUÇÃO de 06/12/2026 (_prod.sql + rollback + _prod_pos.sql) e confere o md5
#      de pg_get_functiondef das 3 funções alteradas (+ exclusive_captacao_vendida) contra o lido na produção;
#   1) dados fictícios (2 organizações, as MESMAS 24 fixtures do vitest) -> snapshot financeiro ANTES -> FASE=antes
#      (as de comportamento novo precisam FALHAR: "falhou antes");
#   2) migration -> FASE=depois (todas passam) -> linhas PARIDADE (SQL das fixtures) -> snapshot DEPOIS -> EXCEPT = 0;
#   3) rollback SQL -> md5 volta ao de produção, captacao_ativa some e o catálogo volta igual (fingerprint).
# Uso: PSQL="bash <dir>/hw.sh" bash supabase/tests/run-captacao-ativa.sh
#      PARIDADE_OUT=arquivo ... grava as linhas PARIDADE (resultado SQL de cada fixture) para o vitest.
#      MUTACAO=1 ... tira "não vendida" (linha REGRA_NAO_VENDIDA) da captacao_ativa: a suíte TEM de falhar.
#      MUTACAO=2 ... tira "não vencida" (linha REGRA_NAO_VENCIDA) da captacao_ativa: a suíte TEM de falhar.
# Sai com código 1 em erro do psql, asserção falsa ou número de testes diferente do esperado.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin, com ON_ERROR_STOP)}"
V=20270219120000
MIG="$RAIZ/supabase/migrations/${V}_captacao_ativa_regra_unica.sql"
RB="$RAIZ/docs/sql/rollback/${V}_captacao_ativa_regra_unica.rollback.sql"
ESPERADOS=75
FALHAS_ANTES_ESPERADAS=12
# md5(pg_get_functiondef) lido na PRODUÇÃO em 06/12/2026 (= corpos do arquivo de rollback).
MD5_PROD="exclusive_captacao_vendida:b060fb0a6ff775647b1328b96b93a955,mapa_captacoes_v2:2010e7efca5a4fa6a056e3e4a5369ced,metas_imobiliaria_estoque:11f91c5d5edc5eba81b3eb0dcbd1d034,visita_captacao_ativa:a011cd9a8c30b2dd1c05f88b1e13d5ae"
MD5_AGORA="SELECT string_agg(p.proname || ':' || md5(pg_get_functiondef(p.oid)), ',' ORDER BY p.proname) FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('exclusive_captacao_vendida', 'mapa_captacoes_v2',
  'metas_imobiliaria_estoque', 'visita_captacao_ativa')"
# Atributos de produção (dono, SECURITY DEFINER, volatilidade, search_path, ACL) das 3 funções alteradas.
ATRIB="SELECT string_agg(p.proname || ':' || pg_get_userbyid(p.proowner) || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':'
  || coalesce(p.proconfig::text, '') || ':' || coalesce(p.proacl::text, ''), ' ' ORDER BY p.proname) FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('mapa_captacoes_v2', 'metas_imobiliaria_estoque', 'visita_captacao_ativa')"
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
mig() {
  case "${MUTACAO:-0}" in
    1) sem_tx "$MIG" | grep -v -F -e '-- REGRA_NAO_VENDIDA' ;;
    2) sem_tx "$MIG" | grep -v -F -e '-- REGRA_NAO_VENCIDA' ;;
    *) sem_tx "$MIG" ;;
  esac
}
FP="SELECT md5(coalesce((SELECT string_agg(x, ',' ORDER BY x) FROM (
  SELECT 'fn:'||p.oid::regprocedure::text||':'||p.prosecdef::text||':'||coalesce(p.proacl::text,'')||':'||md5(p.prosrc) x
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
  UNION ALL SELECT 'pol:'||tablename||'.'||policyname||':'||coalesce(qual,'') FROM pg_policies WHERE schemaname='public'
  UNION ALL SELECT 'acl:'||c.relname||':'||coalesce(c.relacl::text,'') FROM pg_class c WHERE c.relnamespace='public'::regnamespace) s),''))"
SNAP="SELECT s.organization_id, to_char(v.venda_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS mes,
       count(DISTINCT c.sale_id) AS vendas, sum(s.valor_negociado) AS vgv_cheio, sum(c.vgv_proprio) AS vgv_remax,
       sum(s.valor_total_comissao) AS comissao_bruta, sum(c.comissao_propria) AS comissao_propria
  FROM public.vendas_comerciais_canonicas() c
  JOIN public.vendas_comerciais_validas() v ON v.sale_id = c.sale_id
  JOIN public.sales s ON s.id = c.sale_id
 GROUP BY 1, 2"
OUT=$({
  echo "BEGIN;"
  cat "$DIR/captacao_ativa_prod.sql"
  sem_tx "$RB" | grep -v -F 'DROP FUNCTION IF EXISTS public.captacao_ativa' | grep -v -F 'REVOKE EXECUTE ON FUNCTION public.exclusive_captacao_vendida(uuid) FROM mt_1b_definer;'
  cat "$DIR/captacao_ativa_prod_pos.sql"
  node "$DIR/captacao_ativa_fixtures_sql.mjs"
  cat "$DIR/captacao_ativa_base.sql"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'controle: ponto de partida = md5 de producao das 4 funcoes', ($MD5_AGORA) = '$MD5_PROD', ($MD5_AGORA);"
  echo "CREATE TEMP TABLE _atrib AS SELECT ($ATRIB) AS a;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'controle: captacao_ativa ainda nao existe', to_regprocedure('public.captacao_ativa(public.exclusive_captures, date)') IS NULL, 'ok';"
  echo "CREATE TEMP TABLE _fp AS SELECT ($FP) AS h;"
  echo "CREATE TEMP TABLE snap_antes AS $SNAP;"
  echo "SELECT set_config('suite.fase', 'antes', true);"
  cat "$DIR/captacao_ativa.sql"
  mig
  echo "INSERT INTO _t (nome, ok, info) SELECT 'migration: dono, DEFINER/INVOKER, STABLE, search_path e ACL das 3 funcoes iguais aos de producao', a = ($ATRIB), ($ATRIB) FROM _atrib;"
  echo "SELECT set_config('suite.fase', 'depois', true);"
  cat "$DIR/captacao_ativa.sql"
  echo "SELECT 'PARIDADE ' || f.nome || ' ' || public.captacao_ativa(c)::text FROM _fx f JOIN public.exclusive_captures c ON c.id = pg_temp.cap('A', f.nome) ORDER BY f.n;"
  echo "CREATE TEMP TABLE snap_depois AS $SNAP;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: snapshot de vendas nao vazio', count(*) > 0, count(*)::text || ' linhas org/mes' FROM snap_antes;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: antes EXCEPT depois = 0 linhas', count(*) = 0, count(*)::text FROM (SELECT * FROM snap_antes EXCEPT SELECT * FROM snap_depois) x;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: depois EXCEPT antes = 0 linhas', count(*) = 0, count(*)::text FROM (SELECT * FROM snap_depois EXCEPT SELECT * FROM snap_antes) x;"
  sem_tx "$RB"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: md5 das 4 funcoes volta ao de producao', ($MD5_AGORA) = '$MD5_PROD', ($MD5_AGORA);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: captacao_ativa apagada', to_regprocedure('public.captacao_ativa(public.exclusive_captures, date)') IS NULL, 'ok';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: atributos das 3 funcoes = producao', a = ($ATRIB), 'ok' FROM _atrib;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: catalogo volta igual (fingerprint)', h = ($FP), 'ok' FROM _fp;"
  echo "SELECT CASE WHEN ok THEN 'OK   ' ELSE 'FAIL ' END || nome || ' [' || coalesce(info, '') || ']' FROM _t ORDER BY n;"
  echo "SELECT 'RESULTADO ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM _t;"
  echo "ROLLBACK;"
} | $PSQL 2>&1) || { echo "$OUT"; echo "ERRO: psql falhou"; exit 1; }
echo "$OUT"
if [ -n "${PARIDADE_OUT:-}" ]; then
  printf '%s\n' "$OUT" | awk '/^PARIDADE / {print}' > "$PARIDADE_OUT"
fi
# Contagens com awk (sempre imprime um número): nenhum erro é mascarado, todos derrubam o runner.
FALHAS_ANTES=$(printf '%s\n' "$OUT" | awk '/^FAIL ANTES \(esperado FALHAR\)/ {n++} END {print n+0}')
OK_ANTES=$(printf '%s\n' "$OUT" | awk '/^OK   ANTES \(esperado FALHAR\)/ {n++} END {print n+0}')
FALHAS_DEPOIS=$(printf '%s\n' "$OUT" | awk '/^FAIL / && !/ANTES \(esperado FALHAR\)/ {n++} END {print n+0}')
TOTAL=$(printf '%s\n' "$OUT" | awk '/^(OK|FAIL) / {n++} END {print n+0}')
PARIDADE=$(printf '%s\n' "$OUT" | awk '/^PARIDADE / {n++} END {print n+0}')
[ "$FALHAS_ANTES" = "$FALHAS_ANTES_ESPERADAS" ] && [ "$OK_ANTES" = 0 ] \
  || { echo "ERRO: na fase antes deviam falhar $FALHAS_ANTES_ESPERADAS (falharam $FALHAS_ANTES, passaram $OK_ANTES)"; exit 1; }
[ "$FALHAS_DEPOIS" = 0 ] || { echo "ERRO: $FALHAS_DEPOIS falha(s) depois da migration"; exit 1; }
[ "$TOTAL" = "$ESPERADOS" ] || { echo "ERRO: esperava $ESPERADOS testes, rodaram $TOTAL"; exit 1; }
[ "$PARIDADE" = 24 ] || { echo "ERRO: esperava 24 linhas PARIDADE, vieram $PARIDADE"; exit 1; }
echo "SUITE: OK (falhou antes / passa depois / 5 pontos iguais / 2 organizações + RLS desligada / invariante financeira / rollback = produção)"
