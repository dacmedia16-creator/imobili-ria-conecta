#!/usr/bin/env bash
# Suíte das tarefas do lead no CRM (t_e2f9a8f3) na HOMOLOGAÇÃO. Uma transação só, DESFEITA no fim (ROLLBACK):
# foto do lead_opcoes antes -> migration 20270109120000 -> permissões corretor/TL/gestor/admin -> rollback SQL
# da migration (confere que tudo some e que lead_opcoes volta igual). Nada fica gravado.
# Uso: PSQL="bash <dir>/hq.sh -" bash supabase/tests/run-crm-lead-tarefas.sh
#      JA_APLICADA=1 ... (base que já tem a migration: pula a aplicação e o teste do rollback)
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin)}"
MIG="$RAIZ/supabase/migrations/20270109120000_crm_lead_tarefas.sql"
RB="$RAIZ/docs/sql/rollback/20270109120000_crm_lead_tarefas.rollback.sql"
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
OUT=$({
  echo "BEGIN;"
  if [ "${PREREQ:-0}" = "1" ]; then
    # Homologação atrasada (sem o papel Locação nem a visibilidade 20270103/04 dos leads, que já estão em produção):
    # aplica as duas regras de visibilidade na MESMA transação desfeita e cria um eh_so_locacao provisório
    # (sempre false, como em produção para quem não é só-locação). Nada disso fica gravado.
    echo "DO \$p\$ BEGIN IF to_regprocedure('public.eh_so_locacao(uuid)') IS NULL THEN"
    echo "  CREATE FUNCTION public.eh_so_locacao(_uid uuid) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT false';"
    echo "END IF; END \$p\$;"
    sem_tx "$RAIZ/supabase/migrations/20270103120000_leads_gestor_ve_equipe.sql"
    sem_tx "$RAIZ/supabase/migrations/20270104120000_leads_sem_responsavel_so_admin.sql"
  fi
  cat "$DIR/crm_lead_tarefas_antes.sql"
  [ "${JA_APLICADA:-0}" = "1" ] || sem_tx "$MIG"
  cat "$DIR/crm_lead_tarefas.sql"
  if [ "${JA_APLICADA:-0}" != "1" ]; then
    sem_tx "$RB" | grep -v 'schema_migrations'
    echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback remove tabela e RPCs novas',"
    echo "  to_regclass('public.lead_tarefas') IS NULL AND NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'lead_tarefa%'), 'ok';"
    echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback devolve lead_opcoes original (md5 da producao)',"
    echo "  md5(pg_get_functiondef('public.lead_opcoes()'::regprocedure)) = '975a125f2a7f90bcfac76aec14f34436',"
    echo "  md5(pg_get_functiondef('public.lead_opcoes()'::regprocedure));"
  fi
  echo "SELECT CASE WHEN ok THEN 'OK   ' ELSE 'FAIL ' END || nome || ' [' || coalesce(info, '') || ']' FROM _t ORDER BY n;"
  echo "SELECT 'RESULTADO ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM _t;"
  echo "ROLLBACK;"
} | $PSQL 2>&1) || { echo "$OUT"; exit 1; }
echo "$OUT"
echo "$OUT" | grep -q '^FAIL' && exit 1
echo "$OUT" | grep -q '^RESULTADO ' || exit 1
