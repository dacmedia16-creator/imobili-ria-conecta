#!/usr/bin/env bash
# Gestão Diária, painel por corretor (t_15372fcf) — migration 20270310120000 (RPC gestao_diaria_painel).
# Roda num banco de TESTE (homologação com as funções de metas, ou cópia isolada sem rede restaurada de backup), numa
# ÚNICA transação DESFEITA no fim. Nunca produção. Nada fica gravado.
#   1) base: a função não existe; assinatura (md5) de TODAS as outras funções de public guardada;
#   2) migration -> atributos/ACL; matriz por papel (admin, super_admin, TL, gestor, gestor/TL sem equipe, corretor,
#      financeiro, inativo, anon, outra org, co-líder via team_co_leaders + controle sem vínculo); contagens do mês (bordas do mês, virada de ano, fuso SP), captação,
#      venda = metas_equipe_realizado, colunas, ordem; nenhuma outra função mudou;
#   3) rollback -> função removida, registro da versão removido e só ele; outras funções iguais à base. ROLLBACK.
# Uso: PSQL="bash <dir>/psql-teste.sh" bash supabase/tests/run-gestao-diaria-painel.sh
#   MIG=<arquivo> troca a migration (usado pelo teste de mutação: test-gestao-diaria-painel-mutacao.sh).
# Sai com código 1 em erro do psql, asserção falsa, ok != TOTAL ou TOTAL diferente do esperado. Sem "|| true".
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql do banco de teste lendo SQL do stdin)}"
MIG=${MIG:-"$RAIZ/supabase/migrations/20270310120000_gestao_diaria_painel.sql"}
RB="$RAIZ/supabase/rollback/20270310120000_gestao_diaria_painel.sql"
ESPERADOS=${ESPERADOS:-68}
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
OUTRAS="(SELECT md5(string_agg(p.oid::regprocedure::text || ':' || md5(p.prosrc) || ':' || coalesce(p.proconfig::text, '') || ':' || p.prosecdef::text || ':' || coalesce(p.proacl::text, ''), ',' ORDER BY p.oid::regprocedure::text)) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname <> 'gestao_diaria_painel')"
SAIDA=$(mktemp)
trap 'rm -f "$SAIDA" "$SAIDA.sql"' EXIT
{
  echo "BEGIN;"
  echo "SET LOCAL lock_timeout = '20s';"
  cat "$DIR/gestao_diaria_painel_fixture.sql"
  cat "$DIR/gestao_diaria_painel.sql"
  echo "SELECT pg_temp.ok('base: gestao_diaria_painel ainda não existe', to_regprocedure('public.gestao_diaria_painel(date, uuid)') IS NULL);"
  echo "SELECT pg_temp.ok('base: funções de que o painel depende existem (metas_equipe_escopo, metas_equipe_realizado)', to_regprocedure('public.metas_equipe_escopo(uuid)') IS NOT NULL AND to_regprocedure('public.metas_equipe_realizado(date, date, uuid)') IS NOT NULL);"
  echo "CREATE TEMP TABLE _outras AS SELECT $OUTRAS AS h;"
  sem_tx "$MIG"
  echo "SELECT pg_temp.atributos();"
  echo "SELECT pg_temp.ok('migration: nenhuma outra função de public mudou (carreira_diario_equipe, metas_* etc.)', $OUTRAS = (SELECT h FROM _outras));"
  echo "SELECT pg_temp.casos();"
  # schema_migrations: simula o registro que o CLI faz ao aplicar 20270310120000; o rollback tem de tirar só essa linha.
  echo "CREATE TEMP TABLE _sm AS SELECT version FROM supabase_migrations.schema_migrations WHERE version <> '20270310120000';"
  echo "INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ('20270310120000', 'gestao_diaria_painel') ON CONFLICT DO NOTHING;"
  sem_tx "$RB"
  echo "SELECT pg_temp.ok('rollback: função removida', to_regprocedure('public.gestao_diaria_painel(date, uuid)') IS NULL);"
  echo "SELECT pg_temp.ok('rollback: versão 20270310120000 removida de schema_migrations', NOT EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = '20270310120000'));"
  echo "SELECT pg_temp.ok('rollback: demais versões de schema_migrations intactas', (SELECT count(*) FROM supabase_migrations.schema_migrations) = (SELECT count(*) FROM _sm) AND NOT EXISTS (SELECT version FROM _sm EXCEPT SELECT version FROM supabase_migrations.schema_migrations));"
  echo "SELECT pg_temp.ok('rollback: outras funções iguais à base', $OUTRAS = (SELECT h FROM _outras));"
  echo "SELECT pg_temp.ok('rollback: chamada depois do rollback falha (função não existe)', pg_temp.erro(pg_temp.painel('adm', pg_temp.m('m1'))) = '42883');"
  echo "SELECT CASE WHEN ok THEN 'ok: ' ELSE 'FALHA: ' END || nome || CASE WHEN ok THEN '' ELSE ' [' || coalesce(info, '') || ']' END FROM _t ORDER BY n;"
  echo "SELECT 'TOTAL=' || count(*) FROM _t;"
  echo "ROLLBACK;"
} >"$SAIDA.sql"
# Código do psql capturado à parte (sem "|| true"): imprime a saída SEMPRE e falha se o psql falhou.
RC=0
$PSQL -q -At -v ON_ERROR_STOP=1 <"$SAIDA.sql" >"$SAIDA" 2>&1 || RC=$?
cat "$SAIDA"
[ "$RC" -eq 0 ] || { echo "ERRO: psql saiu com código $RC"; exit 1; }
if grep -q -E '^FALHA|ERROR|psql:' "$SAIDA"; then echo "ERRO: suíte falhou"; exit 1; fi
TOTAL=$(awk -F= '/^TOTAL=/{t=$2} END{print t+0}' "$SAIDA")
OK=$(awk '/^ok: /{n++} END{print n+0}' "$SAIDA")
[ "$TOTAL" -gt 0 ] || { echo "ERRO: TOTAL ausente"; exit 1; }
[ "$OK" -eq "$TOTAL" ] || { echo "ERRO: ok($OK) != TOTAL($TOTAL)"; exit 1; }
[ "$TOTAL" -eq "$ESPERADOS" ] || { echo "ERRO: TOTAL $TOTAL != esperado $ESPERADOS"; exit 1; }
echo "PASSOU TOTAL=$TOTAL"
