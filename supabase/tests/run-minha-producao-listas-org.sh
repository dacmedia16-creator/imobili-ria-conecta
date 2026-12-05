#!/usr/bin/env bash
# Suíte do PR2a (SPEC t_9394be96, cartão t_19dc1a2c) na HOMOLOGAÇÃO, numa transação só, DESFEITA no fim (ROLLBACK).
# Nada fica gravado. Nunca rodar em produção.
#   0) põe a homologação no estado de PRODUÇÃO de 05/12/2026 (arquivo _prod.sql + rollback = corpos de produção) e
#      confere o md5 de pg_get_functiondef das 6 funções contra o lido na produção;
#   1) dados fictícios (2 organizações) -> snapshot financeiro ANTES -> asserções FASE=antes (as de comportamento
#      novo precisam FALHAR: "falhou antes");
#   2) migration -> asserções FASE=depois (todas passam) -> snapshot DEPOIS -> EXCEPT nos dois sentidos = 0 linhas;
#   3) rollback SQL -> md5 volta ao de produção e o catálogo volta igual (fingerprint).
# Uso: PSQL="bash <dir>/hw.sh" bash supabase/tests/run-minha-producao-listas-org.sh
#      MUTACAO=1 ... tira o filtro novo de organização das 4 listas (prova de mutação: a suíte TEM de falhar).
#      MUTACAO=2 ... tira o limite SPEC 9.1 (linhas AUTZ_9_1) do ranking/detalhe da Minha produção (TEM de falhar).
# Sai com código 1 em erro do psql, asserção falsa ou número de testes diferente do esperado.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin, com ON_ERROR_STOP)}"
V=20270216120000
MIG="$RAIZ/supabase/migrations/${V}_minha_producao_todos_papeis_listas_org.sql"
RB="$RAIZ/docs/sql/rollback/${V}_minha_producao_todos_papeis_listas_org.rollback.sql"
ESPERADOS=76
FALHAS_ANTES_ESPERADAS=6
# md5(pg_get_functiondef) lido na PRODUÇÃO em 05/12/2026 (= corpos do arquivo de rollback).
MD5_PROD="desempenho_detalhe_corretor_proprio_periodo:08583c673d54942d98a423e6eee9d5a7,desempenho_ranking_corretor_proprio_periodo:cef8fcc5d3f7060cdde41b8b262fc365,list_active_corretores:0556b5f35818c198fbf484e9c9768355,list_active_gestores:6bdf4d04602d92b24586632e13ec073c,list_active_team_leaders:ee0955de06394ae445f470875069cdec,list_active_users:3667330d2c3ec75e32e341eb6d312412"
MD5_AGORA="SELECT string_agg(p.proname || ':' || md5(pg_get_functiondef(p.oid)), ',' ORDER BY p.proname) FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('desempenho_detalhe_corretor_proprio_periodo',
  'desempenho_ranking_corretor_proprio_periodo', 'list_active_corretores', 'list_active_gestores',
  'list_active_team_leaders', 'list_active_users')"
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
mig() {
  case "${MUTACAO:-0}" in
    1) sem_tx "$MIG" | grep -v -x -F '    AND p.organization_id = public.current_org_id()' ;;
    2) sem_tx "$MIG" | grep -v -F -e '-- AUTZ_9_1' ;;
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
  cat "$DIR/minha_producao_listas_org_prod.sql"
  sem_tx "$RB"
  cat "$DIR/minha_producao_listas_org_base.sql"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'controle: ponto de partida = md5 de producao das 6 funcoes', ($MD5_AGORA) = '$MD5_PROD', 'ok';"
  echo "CREATE TEMP TABLE _fp AS SELECT ($FP) AS h;"
  echo "CREATE TEMP TABLE snap_antes AS $SNAP;"
  echo "SELECT set_config('suite.fase', 'antes', true);"
  cat "$DIR/minha_producao_listas_org.sql"
  mig
  echo "SELECT set_config('suite.fase', 'depois', true);"
  cat "$DIR/minha_producao_listas_org.sql"
  echo "CREATE TEMP TABLE snap_depois AS $SNAP;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: snapshot de vendas nao vazio', count(*) > 0, count(*)::text || ' linhas org/mes' FROM snap_antes;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: antes EXCEPT depois = 0 linhas', count(*) = 0, count(*)::text FROM (SELECT * FROM snap_antes EXCEPT SELECT * FROM snap_depois) x;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: depois EXCEPT antes = 0 linhas', count(*) = 0, count(*)::text FROM (SELECT * FROM snap_depois EXCEPT SELECT * FROM snap_antes) x;"
  sem_tx "$RB"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: md5 das 6 funcoes volta ao de producao', ($MD5_AGORA) = '$MD5_PROD', 'ok';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: catalogo volta igual (fingerprint)', h = ($FP), 'ok' FROM _fp;"
  echo "SELECT CASE WHEN ok THEN 'OK   ' ELSE 'FAIL ' END || nome || ' [' || coalesce(info, '') || ']' FROM _t ORDER BY n;"
  echo "SELECT 'RESULTADO ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM _t;"
  echo "ROLLBACK;"
} | $PSQL 2>&1) || { echo "$OUT"; echo "ERRO: psql falhou"; exit 1; }
echo "$OUT"
# Contagens com awk (sempre imprime um número): nenhum erro é mascarado, todos derrubam o runner.
FALHAS_ANTES=$(printf '%s\n' "$OUT" | awk '/^FAIL ANTES \(esperado FALHAR\)/ {n++} END {print n+0}')
OK_ANTES=$(printf '%s\n' "$OUT" | awk '/^OK   ANTES \(esperado FALHAR\)/ {n++} END {print n+0}')
FALHAS_DEPOIS=$(printf '%s\n' "$OUT" | awk '/^FAIL / && !/ANTES \(esperado FALHAR\)/ {n++} END {print n+0}')
TOTAL=$(printf '%s\n' "$OUT" | awk '/^(OK|FAIL) / {n++} END {print n+0}')
[ "$FALHAS_ANTES" = "$FALHAS_ANTES_ESPERADAS" ] && [ "$OK_ANTES" = 0 ] \
  || { echo "ERRO: na fase antes deviam falhar $FALHAS_ANTES_ESPERADAS (falharam $FALHAS_ANTES, passaram $OK_ANTES)"; exit 1; }
[ "$FALHAS_DEPOIS" = 0 ] || { echo "ERRO: $FALHAS_DEPOIS falha(s) depois da migration"; exit 1; }
[ "$TOTAL" = "$ESPERADOS" ] || { echo "ERRO: esperava $ESPERADOS testes, rodaram $TOTAL"; exit 1; }
echo "SUITE: OK (falhou antes / passa depois / invariante financeira / 2 organizações + RLS desligada / rollback = produção)"
