#!/usr/bin/env bash
# Suíte do PR4b (SPEC t_9394be96 item 6 / seções 6, 7 e 9; cartão t_0d0024f6) na HOMOLOGAÇÃO, numa transação só,
# DESFEITA no fim (ROLLBACK). Nada fica gravado. Nunca rodar em produção.
#   0) confere que as funções de que a nova depende estão iguais às de PRODUÇÃO (md5) e que a função ainda não
#      existe; dados fictícios (2 organizações) -> snapshot financeiro ANTES -> o resumo TEM de falhar
#      (a função não existe: "falhou antes");
#   1) migration -> atributos da função (DEFINER, STABLE, search_path public, ACL sem anon, iguais ao padrão de
#      resumo_desempenho_periodo em produção) -> canonicas/validas IDÊNTICAS -> comportamento (contrato sem total
#      geral, matriz de acesso, gestor só a equipe, 2 orgs também com RLS desligada) -> snapshot DEPOIS ->
#      EXCEPT = 0 nos dois sentidos (SPEC 7.1);
#   2) rollback SQL -> função some, catálogo de funções igual ao de antes (fingerprint).
# Uso: PSQL="bash <dir>/hq.sh -" bash supabase/tests/run-visitas-resumo.sh
#      MUTACAO=1 ... tira o filtro de ORGANIZAÇÃO (linhas FILTRO_ORG*): a suíte TEM de falhar.
#      MUTACAO=2 ... tira o filtro de EQUIPE do gestor/TL (linhas FILTRO_EQUIPE*): a suíte TEM de falhar.
# Sai com código 1 em erro do psql, asserção falsa ou número de testes diferente do esperado.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin, com ON_ERROR_STOP)}"
V=20270227120000
MIG="$RAIZ/supabase/migrations/${V}_visitas_resumo_periodo.sql"
RB="$RAIZ/docs/sql/rollback/${V}_visitas_resumo_periodo.rollback.sql"
ESPERADOS=40
FALHAS_ANTES_ESPERADAS=1
# md5(pg_get_functiondef) lidos na PRODUÇÃO em 07/12/2026 (endpoint só leitura): funções chamadas pela nova e as
# duas canônicas de vendas. (has_any_role, mt_ctx_org e is_platform_super_admin ficam com o corpo da homologação:
# as de produção dependem de tabela que a homologação não tem, como no PR3a/PR3b/PR4a.)
MD5_PROD="current_org_id:fb92bd1c0e76217f828670685e927f70,is_active_user:08e58d2a0c48eabe4f8117415e628939,leads_team_or_parent:148c951ac6bb66ada35146ed4ed9d9c4,mt_1b_gate:3b5eccd47594c4ddf944dc0fc8f71f43,mt_in_ctx_org:8afb004cb80bc4cbd5b04d768a6c4433,vendas_comerciais_canonicas:4dd27dfd65cbc55ce0a243ff55ad14ce,vendas_comerciais_validas:2d7882f2ee873578b15a14b9f38a71ea"
MD5_AGORA="SELECT string_agg(p.proname || ':' || md5(pg_get_functiondef(p.oid)), ',' ORDER BY p.proname) FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('current_org_id', 'is_active_user', 'leads_team_or_parent', 'mt_1b_gate', 'mt_in_ctx_org',
                      'vendas_comerciais_canonicas', 'vendas_comerciais_validas')"
DEF_CANON="SELECT string_agg(pg_get_functiondef(p.oid), E'\\n--\\n' ORDER BY p.proname) FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('vendas_comerciais_canonicas', 'vendas_comerciais_validas')"
# Mesmos atributos de resumo_desempenho_periodo em produção (dono, STABLE, search_path public, ACL), mas DEFINER
# (a SPEC exige; visita_visitas não tem política de leitura).
ATRIB_NOVA_ESPERADO='visitas_resumo_periodo(date,date):postgres:true:s:{search_path=public}:{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres,mt_1b_definer=X/postgres}'
ATRIB_NOVA="SELECT string_agg(p.oid::regprocedure::text || ':' || pg_get_userbyid(p.proowner) || ':' || p.prosecdef::text || ':'
  || p.provolatile::text || ':' || coalesce(p.proconfig::text, '') || ':' || coalesce(p.proacl::text, ''), ' ')
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'visitas_resumo_periodo'"
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
mig() {
  case "${MUTACAO:-0}" in
    # sem o filtro de organização (fica só o resto): fichas/diário de B entram em A
    1) sem_tx "$MIG" | sed -E 's/(WHERE|AND) [a-z]\.organization_id = (_org|v\.organization_id)(\)?) -- FILTRO_ORG(_CAPTACAO)?$/\1 true\3 -- FILTRO_ORG (MUTACAO)/' ;;
    # sem o filtro de equipe: gestor/TL veem a imobiliária toda
    2) sem_tx "$MIG" | sed -E 's/AND \(_toda_org OR [a-z]\.(broker_id|user_id) = ANY \(_pessoas\)\); -- FILTRO_EQUIPE_(COMPROVADAS|DECLARADAS)$/AND true; -- FILTRO_EQUIPE (MUTACAO)/' ;;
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
  cat "$DIR/visitas_resumo_base.sql"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'controle: funcoes usadas e canonicas/validas = md5 de producao', ($MD5_AGORA) = '$MD5_PROD', ($MD5_AGORA);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'controle: funcao visitas_resumo_periodo ainda nao existe', to_regprocedure('public.visitas_resumo_periodo(date,date)') IS NULL, 'ok';"
  echo "CREATE TEMP TABLE _fp AS SELECT ($FP) AS h;"
  echo "CREATE TEMP TABLE _def_antes AS SELECT ($DEF_CANON) AS d;"
  echo "CREATE TEMP TABLE snap_antes AS $SNAP;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'ANTES (esperado FALHAR) resumo de visitas existe (admin A ve 5 fichas)', pg_temp.res('AA') = pg_temp.esp(5, 3, 2, 3, 3, 3), pg_temp.res('AA');"
  mig
  echo "INSERT INTO _t (nome, ok, info) SELECT 'migration: DEFINER, STABLE, search_path public, dono postgres, ACL do padrao (sem anon/PUBLIC)', ($ATRIB_NOVA) = \$a\$$ATRIB_NOVA_ESPERADO\$a\$, ($ATRIB_NOVA);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: pg_get_functiondef de canonicas/validas IDENTICO antes e depois', d = ($DEF_CANON), md5(d) FROM _def_antes;"
  cat "$DIR/visitas_resumo.sql"
  echo "CREATE TEMP TABLE snap_depois AS $SNAP;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: snapshot de vendas nao vazio (org x mes)', count(*) > 0, count(*)::text || ' linhas org/mes' FROM snap_antes;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: antes EXCEPT depois = 0 linhas', count(*) = 0, count(*)::text FROM (SELECT * FROM snap_antes EXCEPT SELECT * FROM snap_depois) x;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: depois EXCEPT antes = 0 linhas', count(*) = 0, count(*)::text FROM (SELECT * FROM snap_depois EXCEPT SELECT * FROM snap_antes) x;"
  sem_tx "$RB"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: funcao removida (bloco mostra erro amigavel)', to_regprocedure('public.visitas_resumo_periodo(date,date)') IS NULL, 'ok';"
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
echo "SUITE: OK (falhou antes / contrato sem total geral / matriz de acesso / gestor e TL só a equipe / 2 organizações + RLS desligada / canonicas e validas idênticas / invariante financeira / rollback)"
