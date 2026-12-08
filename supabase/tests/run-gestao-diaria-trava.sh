#!/usr/bin/env bash
# Gestão Diária, trava D2 (t_3fb22707; Denis 07/12, opção 2) — migration 20270309120000.
# Roda na HOMOLOGAÇÃO (ou clone), numa ÚNICA transação DESFEITA no fim. Nunca produção. Nada fica gravado.
#   1) base: corpo de carreira_diario_validar() = md5 de PRODUÇÃO + atributos (search_path, SECURITY DEFINER,
#      volatilidade, dono, ACL) e trigger; fixture sintética org A × org B;
#   2) ANTES: reproduz a brecha (admin/super_admin puros lançam) com o corpo de produção;
#   3) migration -> atributos/ACL/trigger iguais, corpo mudou; matriz por papel (negativos, positivos, outra org,
#      anon, desfazer, corpo de produção preservado);
#   4) rollback -> md5 de produção e atributos iguais aos da base; comportamento de produção de volta. ROLLBACK.
# Uso: PSQL="bash <dir>/hw.sh" bash supabase/tests/run-gestao-diaria-trava.sh
#   (hw.sh = psql da homologação lendo SQL do stdin; recusa outro banco.)
#   MIG=<arquivo> troca a migration (usado pelo teste de mutação: test-gestao-diaria-trava-mutacao.sh).
# Sai com código 1 em erro do psql, asserção falsa, ok != TOTAL ou TOTAL diferente do esperado. Sem "|| true".
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin)}"
MIG=${MIG:-"$RAIZ/supabase/migrations/20270309120000_diario_admin_nao_lanca.sql"}
RB="$RAIZ/supabase/rollback/20270309120000_diario_admin_nao_lanca.sql"
ESPERADOS=${ESPERADOS:-47}
PROD_MD5=55d34e5d31fcc5473ff2a12f58f8b941
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
F="'public.carreira_diario_validar()'::regprocedure"
ATRIB="(SELECT p.proconfig::text || '|' || p.prosecdef::text || '|' || p.provolatile::text || '|' || pg_get_userbyid(p.proowner) || '|' || coalesce(p.proacl::text, '') || '|' || p.prorettype::regtype || '|' || l.lanname
  || '|' || (SELECT string_agg(pg_get_triggerdef(t.oid) || ':' || t.tgenabled::text, ';') FROM pg_trigger t WHERE t.tgfoid = p.oid AND NOT t.tgisinternal)
  FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang WHERE p.oid = $F)"
SAIDA=$(mktemp)
trap 'rm -f "$SAIDA"' EXIT
{
  echo "BEGIN;"
  echo "SET LOCAL lock_timeout = '20s';"
  cat "$DIR/gestao_diaria_trava_fixture.sql"
  cat "$DIR/gestao_diaria_trava.sql"
  echo "SELECT pg_temp.ok('base: corpo de carreira_diario_validar() = produção (md5 $PROD_MD5)', md5(prosrc) = '$PROD_MD5', md5(prosrc)) FROM pg_proc WHERE oid = $F;"
  echo "SELECT pg_temp.ok('base: atributos de produção (search_path vazio, SECURITY DEFINER, VOLATILE, ACL postgres+service_role, trigger BEFORE INSERT)',
    $ATRIB = '{\"search_path=\\\"\\\"\"}|true|v|postgres|{postgres=X/postgres,service_role=X/postgres}|trigger|plpgsql|CREATE TRIGGER trg_carreira_diario_validar BEFORE INSERT ON public.carreira_diario FOR EACH ROW EXECUTE FUNCTION carreira_diario_validar():O', $ATRIB);"
  echo "CREATE TEMP TABLE _atrib AS SELECT $ATRIB AS a;"
  echo "SELECT pg_temp.casos_antes();"
  sem_tx "$MIG"
  echo "SELECT pg_temp.ok('migration: corpo mudou (portão aplicado)', md5(prosrc) <> '$PROD_MD5') FROM pg_proc WHERE oid = $F;"
  echo "SELECT pg_temp.ok('migration: atributos, dono, ACL e trigger iguais aos de produção', $ATRIB = (SELECT a FROM _atrib), $ATRIB);"
  echo "SELECT pg_temp.casos_depois();"
  # schema_migrations: simula o registro que o CLI faz ao aplicar 20270309120000; o rollback tem de tirar só essa linha.
  echo "CREATE TEMP TABLE _sm AS SELECT version FROM supabase_migrations.schema_migrations WHERE version <> '20270309120000';"
  echo "INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ('20270309120000', 'diario_admin_nao_lanca') ON CONFLICT DO NOTHING;"
  sem_tx "$RB"
  echo "SELECT pg_temp.ok('rollback: versão 20270309120000 removida de schema_migrations', NOT EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = '20270309120000'));"
  echo "SELECT pg_temp.ok('rollback: demais versões de schema_migrations intactas', (SELECT count(*) FROM supabase_migrations.schema_migrations) = (SELECT count(*) FROM _sm) AND NOT EXISTS (SELECT version FROM _sm EXCEPT SELECT version FROM supabase_migrations.schema_migrations));"
  echo "SELECT pg_temp.ok('rollback: corpo = produção (md5 $PROD_MD5)', md5(prosrc) = '$PROD_MD5', md5(prosrc)) FROM pg_proc WHERE oid = $F;"
  echo "SELECT pg_temp.ok('rollback: atributos, dono, ACL e trigger = base', $ATRIB = (SELECT a FROM _atrib));"
  echo "SELECT pg_temp.casos_rollback();"
  echo "SELECT CASE WHEN ok THEN 'ok: ' ELSE 'FALHA: ' END || nome || CASE WHEN ok THEN '' ELSE ' [' || coalesce(info, '') || ']' END FROM _t ORDER BY n;"
  echo "SELECT 'TOTAL=' || count(*) FROM _t;"
  echo "ROLLBACK;"
} >"$SAIDA.sql"
# Código do psql capturado à parte (sem "|| true"): imprime a saída SEMPRE e falha se o psql falhou.
RC=0
$PSQL -q -At -v ON_ERROR_STOP=1 <"$SAIDA.sql" >"$SAIDA" 2>&1 || RC=$?
rm -f "$SAIDA.sql"
cat "$SAIDA"
[ "$RC" -eq 0 ] || { echo "ERRO: psql saiu com código $RC"; exit 1; }
if grep -q -E '^FALHA|ERROR|psql:' "$SAIDA"; then echo "ERRO: suíte falhou"; exit 1; fi
TOTAL=$(awk -F= '/^TOTAL=/{t=$2} END{print t+0}' "$SAIDA")
OK=$(awk '/^ok: /{n++} END{print n+0}' "$SAIDA")
[ "$TOTAL" -gt 0 ] || { echo "ERRO: TOTAL ausente"; exit 1; }
[ "$OK" -eq "$TOTAL" ] || { echo "ERRO: ok($OK) != TOTAL($TOTAL)"; exit 1; }
[ "$TOTAL" -eq "$ESPERADOS" ] || { echo "ERRO: TOTAL $TOTAL != esperado $ESPERADOS"; exit 1; }
echo "PASSOU TOTAL=$TOTAL"
