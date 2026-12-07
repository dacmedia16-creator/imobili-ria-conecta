#!/usr/bin/env bash
# Suíte do PR4a (SPEC t_9394be96 item 7 / seções 5, 7 e 9; cartão t_abacb0b6) na HOMOLOGAÇÃO, numa transação só,
# DESFEITA no fim (ROLLBACK). Nada fica gravado. Nunca rodar em produção.
#   0) põe a homologação no estado de PRODUÇÃO das funções de que a suíte depende (venda_distrato_prod.sql) e confere
#      md5 de vendas_comerciais_canonicas/validas e dashboard_movimentacao_periodo contra o lido na produção;
#   1) dados fictícios (2 organizações) -> snapshot financeiro e Movimentação ANTES -> o rótulo TEM de falhar
#      (a função não existe: "falhou antes");
#   2) migration -> atributos da função nova -> pg_get_functiondef de canonicas/validas IDÊNTICO -> comportamento
#      (rótulos, matriz de acesso, 2 orgs também com RLS desligada, Movimentação) -> snapshot DEPOIS -> EXCEPT = 0
#      nos dois sentidos (SPEC 7.1);
#   3) rollback SQL -> função some, catálogo de funções igual ao de antes, canonicas/validas intactas.
# Uso: PSQL="bash <dir>/hq.sh -" bash supabase/tests/run-venda-distrato.sh
#      MUTACAO=1 ... ignora a ORDEM dos eventos (linha ORDEM_EVENTOS): a suíte TEM de falhar.
#      MUTACAO=2 ... tira o filtro de ORGANIZAÇÃO (linha FILTRO_ORG): a suíte TEM de falhar.
# Sai com código 1 em erro do psql, asserção falsa ou número de testes diferente do esperado.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin, com ON_ERROR_STOP)}"
V=20270226140000
MIG="$RAIZ/supabase/migrations/${V}_venda_tipo_encerramento.sql"
RB="$RAIZ/docs/sql/rollback/${V}_venda_tipo_encerramento.rollback.sql"
ESPERADOS=30
FALHAS_ANTES_ESPERADAS=1
# md5(pg_get_functiondef) lidos na PRODUÇÃO em 06/12/2026 (endpoint só leitura).
MD5_PROD="dashboard_movimentacao_periodo:b9a06e0eeff9ca5c3f8b34ea3fd9bc8d,vendas_comerciais_canonicas:4dd27dfd65cbc55ce0a243ff55ad14ce,vendas_comerciais_validas:2d7882f2ee873578b15a14b9f38a71ea"
MD5_AGORA="SELECT string_agg(p.proname || ':' || md5(pg_get_functiondef(p.oid)), ',' ORDER BY p.proname) FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('vendas_comerciais_canonicas', 'vendas_comerciais_validas', 'dashboard_movimentacao_periodo')"
# Definição COMPLETA (texto, não só md5) das duas funções canônicas: tem de ser idêntica antes e depois.
DEF_CANON="SELECT string_agg(pg_get_functiondef(p.oid), E'\\n--\\n' ORDER BY p.proname) FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('vendas_comerciais_canonicas', 'vendas_comerciais_validas')"
ATRIB_NOVA_ESPERADO='venda_tipo_encerramento(uuid):postgres:false:s:{"search_path=\"\""}:{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'
ATRIB_NOVA="SELECT string_agg(p.oid::regprocedure::text || ':' || pg_get_userbyid(p.proowner) || ':' || p.prosecdef::text || ':'
  || p.provolatile::text || ':' || coalesce(p.proconfig::text, '') || ':' || coalesce(p.proacl::text, ''), ' ')
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'venda_tipo_encerramento'"
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
mig() {
  case "${MUTACAO:-0}" in
    # ignora a ordem: qualquer assinatura no histórico vira distrato, mesmo registrada depois do cancelamento
    1) sem_tx "$MIG" | sed -E 's/^( +)AND h\.created_at < c\.cancelada_em -- ORDEM_EVENTOS$/\1AND true -- ORDEM_EVENTOS (MUTACAO)/' ;;
    # sem o filtro de organização da venda (fica só a RLS)
    2) sem_tx "$MIG" | sed -E 's/^( +)AND s\.organization_id = public\.current_org_id\(\) -- FILTRO_ORG$/\1AND true -- FILTRO_ORG (MUTACAO)/' \
         | sed -E 's/^( +)AND h\.organization_id = s\.organization_id$/\1AND true/' ;;
    *) sem_tx "$MIG" ;;
  esac
}
# A mutação precisa de fato mudar o SQL (senão a "prova" não prova nada).
if [ "${MUTACAO:-0}" != 0 ]; then
  if diff -q <(sem_tx "$MIG") <(mig) > /dev/null; then echo "ERRO: MUTACAO=${MUTACAO} não alterou a migration"; exit 1; fi
  echo "MUTACAO=${MUTACAO}: diff aplicado à migration:"; diff <(sem_tx "$MIG") <(mig) || [ $? -eq 1 ]
fi
# Catálogo de funções do schema public (o rollback tem de devolver igual).
FP="SELECT md5(coalesce((SELECT string_agg('fn:'||p.oid::regprocedure::text||':'||p.prosecdef::text||':'
  ||coalesce(p.proacl::text,'')||':'||pg_get_userbyid(p.proowner)||':'||md5(p.prosrc), ',' ORDER BY p.oid::regprocedure::text)
  FROM pg_proc p WHERE p.pronamespace='public'::regnamespace),''))"
SNAP="SELECT s.organization_id, to_char(v.venda_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS mes,
       count(DISTINCT c.sale_id) AS vendas, sum(s.valor_negociado) AS vgv_cheio, sum(c.vgv_proprio) AS vgv_remax,
       sum(s.valor_total_comissao) AS comissao_bruta, sum(c.comissao_propria) AS comissao_propria
  FROM public.vendas_comerciais_canonicas() c
  JOIN public.vendas_comerciais_validas() v ON v.sale_id = c.sale_id
  JOIN public.sales s ON s.id = c.sale_id
 GROUP BY 1, 2"
OUT=$({
  echo "BEGIN;"
  cat "$DIR/venda_distrato_prod.sql"
  cat "$DIR/venda_distrato_base.sql"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'controle: ponto de partida = md5 de producao (canonicas, validas, movimentacao)', ($MD5_AGORA) = '$MD5_PROD', ($MD5_AGORA);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'controle: funcao venda_tipo_encerramento ainda nao existe', to_regprocedure('public.venda_tipo_encerramento(uuid)') IS NULL, 'ok';"
  echo "CREATE TEMP TABLE _fp AS SELECT ($FP) AS h;"
  echo "CREATE TEMP TABLE _def_antes AS SELECT ($DEF_CANON) AS d;"
  echo "CREATE TEMP TABLE snap_antes AS $SNAP;"
  # Movimentação ANTES, como o admin da A (mesma janela da suíte).
  echo "DO \$\$ BEGIN PERFORM pg_temp.como(pg_temp.id('AA')); SET LOCAL ROLE authenticated;
    CREATE TEMP TABLE _mov_antes AS SELECT (public.dashboard_movimentacao_periodo(now() - interval '40 days', now() + interval '1 day')
      ->> 'encerradas_quantidade')::int AS encerradas;
    RESET ROLE; PERFORM pg_temp.como(NULL); END \$\$;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'ANTES (esperado FALHAR) rotulo do distrato existe (admin A ve VD = distrato)', pg_temp.rot('AA', 'VD') = 'distrato', pg_temp.rot('AA', 'VD');"
  mig
  echo "INSERT INTO _t (nome, ok, info) SELECT 'migration: venda_tipo_encerramento INVOKER, STABLE, search_path vazio, sem anon/PUBLIC', ($ATRIB_NOVA) = \$a\$$ATRIB_NOVA_ESPERADO\$a\$, ($ATRIB_NOVA);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: pg_get_functiondef de canonicas/validas IDENTICO antes e depois', d = ($DEF_CANON), md5(d) FROM _def_antes;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: md5 de canonicas, validas e movimentacao = producao depois da migration', ($MD5_AGORA) = '$MD5_PROD', ($MD5_AGORA);"
  cat "$DIR/venda_distrato.sql"
  echo "CREATE TEMP TABLE snap_depois AS $SNAP;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: snapshot de vendas nao vazio e inclui a org A', count(*) > 0 AND bool_or(organization_id = pg_temp.id('A')), count(*)::text || ' linhas org/mes' FROM snap_antes;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: antes EXCEPT depois = 0 linhas', count(*) = 0, count(*)::text FROM (SELECT * FROM snap_antes EXCEPT SELECT * FROM snap_depois) x;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: depois EXCEPT antes = 0 linhas', count(*) = 0, count(*)::text FROM (SELECT * FROM snap_depois EXCEPT SELECT * FROM snap_antes) x;"
  sem_tx "$RB"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: funcao removida (front volta a Cancelada)', to_regprocedure('public.venda_tipo_encerramento(uuid)') IS NULL, 'ok';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: catalogo de funcoes volta igual (fingerprint)', h = ($FP), 'ok' FROM _fp;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: canonicas/validas continuam identicas', d = ($DEF_CANON), 'ok' FROM _def_antes;"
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
echo "SUITE: OK (falhou antes / rótulos / matriz de acesso / 2 organizações + RLS desligada / movimentação com a mesma soma / canonicas e validas idênticas / invariante financeira / rollback)"
