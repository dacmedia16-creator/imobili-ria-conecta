#!/usr/bin/env bash
# Suíte A1-06 (t_43350e16, spec t_9307a9e8): relatorio_ocorrencias_concluidas() restrito à imobiliária atual.
# Roda na HOMOLOGAÇÃO (ou Postgres local com o schema do ADM MAX), numa transação só, DESFEITA no fim (ROLLBACK).
# Nada fica gravado. Nunca rodar em produção.
#   1) fixture sintética org A × org B (dados fictícios);
#   2) ANTES da migration: o corretor da A recebe ids da B (reprodução: deve FALHAR);
#   3) migration -> asserções por papel (8 papéis + líder/co-líder + multiunidade + plataforma + falha fechada);
#   4) rollback SQL -> o corpo volta ao md5 de produção e o catálogo volta igual (fingerprint);
#   5) I1–I5: chamadas reais da imprimir_ocorrencias_concluidas(uuid[]) (corpo de produção) por papel e org.
# Uso: PSQL="bash <dir>/hw.sh" bash supabase/tests/run-a1-06-relatorio-ocorrencias-org.sh
# Na VPS do MAX: PSQL="bash /data/hermes-workspaces/max-tecnologia/t_2cffae73/hw.sh" (homologação qvhyepwduhlgqwpgmpvh;
# conexão em /root/.config/max/adm-max-homolog-pg/conn + pgpass; o hw.sh recusa qualquer outro banco).
# A homologação está atrás da produção: a1_06_prereq_espelho_producao.sql copia (na transação) as 3 peças de prod que o relatório usa.
# Sai com código 1 em qualquer erro do psql, asserção falsa ou número de testes diferente do esperado.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin, com ON_ERROR_STOP)}"
V=20261205200000
MIG="$RAIZ/supabase/migrations/${V}_a1_06_relatorio_ocorrencias_org_scope.sql"
RB="$RAIZ/docs/sql/rollback/${V}_a1_06_relatorio_ocorrencias_org_scope.rollback.sql"
# md5(pg_get_functiondef) do corpo vigente em produção em 05/12/2026 (antes da migration).
MD5_PROD_REL=54b6f83a169c230d8f9734a1d0f21fcb
MD5_PROD_IMP=fefb03e470833e47b7753c3a3b0bdf39
ESPERADOS=${ESPERADOS:-135}
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
FP="SELECT md5(coalesce((SELECT string_agg(x, ',' ORDER BY x) FROM (
  SELECT 'fn:'||p.oid::regprocedure::text||':'||p.prosecdef::text||':'||coalesce(p.proacl::text,'')||':'||
         pg_get_userbyid(p.proowner)||':'||coalesce(p.proconfig::text,'')||':'||md5(p.prosrc) x
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
      AND p.oid <> 'public.imprimir_ocorrencias_concluidas(uuid[])'::regprocedure
  UNION ALL SELECT 'pol:'||tablename||'.'||policyname||':'||coalesce(qual,'') FROM pg_policies WHERE schemaname='public'
  UNION ALL SELECT 'acl:'||c.relname||':'||coalesce(c.relacl::text,'') FROM pg_class c WHERE c.relnamespace='public'::regnamespace) s),''))"
REL="md5(pg_get_functiondef('public.relatorio_ocorrencias_concluidas()'::regprocedure))"
OUT=$({
  echo "BEGIN;"
  echo "CREATE TEMP TABLE _md5_imp AS SELECT md5(pg_get_functiondef('public.imprimir_ocorrencias_concluidas(uuid[])'::regprocedure)) AS h;"
  cat "$DIR/a1_06_prereq_espelho_producao.sql"
  echo "CREATE TEMP TABLE _fp AS SELECT ($FP) AS h;"
  cat "$DIR/a1_06_relatorio_ocorrencias_org_fixture.sql"
  echo "SELECT pg_temp.ok('base: corpo antes da migration = produção 05/12', $REL = '$MD5_PROD_REL', $REL);"
  # Hoje (corpo de produção, com herança + org_isolation): sem vazamento. Registro do estado atual.
  echo "SELECT pg_temp.ok('HOJE corretor da A nao recebe ids da B (protecao implicita da RLS)', pg_temp.ids_b(j) = 0 AND NOT (j ? 'erro'), pg_temp.ids_b(j)::text || ' ids da B') FROM (SELECT pg_temp.rel(pg_temp.fx('corretor_a')) j) x;"
  echo "SELECT pg_temp.ok('HOJE super_admin da A nao recebe ids da B', pg_temp.ids_b(j) = 0 AND NOT (j ? 'erro'), pg_temp.ids_b(j)::text || ' ids da B') FROM (SELECT pg_temp.rel(pg_temp.fx('super_admin_a')) j) x;"
  # Reprodução S1 ANTES da migration (T0): sem a org_isolation, o corpo atual entrega ids da B.
  echo "SELECT pg_temp.ok('ANTES (esperado FALHAR) S1 sem org_isolation: corretor da A nao recebe ids da B', pg_temp.ids_b(j) = 0, pg_temp.ids_b(j)::text || ' ids da B') FROM (SELECT pg_temp.s1(pg_temp.fx('corretor_a'), 'sem_org_isolation') j) x;"
  echo "SELECT pg_temp.ok('ANTES (esperado FALHAR) S1 sem org_isolation: super_admin da A nao recebe ids da B', pg_temp.ids_b(j) = 0, pg_temp.ids_b(j)::text || ' ids da B') FROM (SELECT pg_temp.s1(pg_temp.fx('super_admin_a'), 'sem_org_isolation') j) x;"
  sem_tx "$MIG"
  echo "SELECT pg_temp.ok('migration: corpo mudou', $REL <> '$MD5_PROD_REL');"
  cat "$DIR/a1_06_relatorio_ocorrencias_org.sql"
  sem_tx "$RB"
  echo "SELECT pg_temp.ok('rollback: corpo volta ao md5 de producao', $REL = '$MD5_PROD_REL', $REL);"
  echo "SELECT pg_temp.ok('rollback: imprimir = DDL de producao verbatim (md5)', md5(pg_get_functiondef('public.imprimir_ocorrencias_concluidas(uuid[])'::regprocedure)) = '$MD5_PROD_IMP');"
  echo "SELECT pg_temp.ok('rollback: catalogo volta igual (fingerprint, exceto imprimir que a homologacao tem atrasada)', h = ($FP)) FROM _fp;"
  # I1–I5 (t_10064faf): chama a imprimir_ocorrencias_concluidas(uuid[]) com o corpo de produção (o rollback acima
  # grava o DDL de produção verbatim e a linha anterior confere o md5) — gestor/TL positivos, cross-org, papéis, lote.
  cat "$DIR/a1_06_imprimir_ocorrencias_org.sql"
  echo "SELECT CASE WHEN ok THEN 'OK   ' ELSE 'FAIL ' END || nome || ' [' || coalesce(info, '') || ']' FROM _t ORDER BY n;"
  echo "SELECT 'RESULTADO ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM _t;"
  echo "ROLLBACK;"
} | $PSQL 2>&1) || { echo "$OUT"; echo "ERRO: psql falhou"; exit 1; }
echo "$OUT"
# As duas reproduções têm de FALHAR antes da migration.
for r in 'S1 sem org_isolation: corretor da A nao recebe ids da B' 'S1 sem org_isolation: super_admin da A nao recebe ids da B'; do
  printf '%s\n' "$OUT" | grep -q "^FAIL ANTES (esperado FALHAR) $r" || { echo "ERRO: a reprodução '$r' deveria falhar antes"; exit 1; }
done
# Contagens com awk (sempre imprime número): sem "|| true", erros continuam derrubando o runner.
FALHAS_DEPOIS=$(printf '%s\n' "$OUT" | awk '/^FAIL / && !/ANTES \(esperado FALHAR\)/ {n++} END {print n+0}')
[ "$FALHAS_DEPOIS" = 0 ] || { echo "ERRO: $FALHAS_DEPOIS falha(s) depois da migration"; exit 1; }
TOTAL=$(printf '%s\n' "$OUT" | awk '/^(OK|FAIL) / {n++} END {print n+0}')
[ "$TOTAL" = "$ESPERADOS" ] || { echo "ERRO: esperava $ESPERADOS testes, rodaram $TOTAL"; exit 1; }
echo "SUITE A1-06 OK: $TOTAL testes (2 reproduções S1 falharam antes, todas as asserções passam depois)"
