#!/usr/bin/env bash
# Suíte do Reativo (t_75223afe) na HOMOLOGAÇÃO, numa transação só, DESFEITA no fim (ROLLBACK). Nada fica gravado.
#   1) ANTES da migration: reprodução -> "outro admin NÃO vê lead da reativação" deve FALHAR;
#   2) migration 20270115120000 -> suíte completa deve PASSAR;
#   3) rollback SQL -> policy, colunas e funções novas somem e os 6 corpos voltam iguais aos de antes (md5).
# Uso: PSQL="bash <dir>/hq.sh -" bash supabase/tests/run-leads-reativo.sh
#      PREREQ=1 ... (homologação atrasada: aplica antes, na mesma transação desfeita, as migrations de leads que faltam)
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin)}"
MIG="$RAIZ/supabase/migrations/20270115120000_leads_reativo_denis.sql"
RB="$RAIZ/docs/sql/rollback/20270115120000_leads_reativo_denis.rollback.sql"
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
FNS="'public.lead_pega(uuid,uuid)','public.lead_ia_pode_ver(uuid)','public.lead_contatos(uuid[])','public.proposta_criar(uuid,uuid)','public.lead_avisos_corretor_reservar(uuid)','public.minha_imobiliaria_resumo()','public.lead_ia_passar(uuid,text,text)','public.lead_aquecer_painel(integer)','public.lead_banco_listar()','public.lead_pegar(uuid)','public.lead_mandar_banco(uuid,text,uuid)','public.lead_aquecer_texto(text,text,text,text,text,text)'"
OUT=$({
  echo "BEGIN;"
  if [ "${PREREQ:-0}" = "1" ]; then
    echo "DO \$p\$ BEGIN IF to_regprocedure('public.eh_so_locacao(uuid)') IS NULL THEN"
    echo "  CREATE FUNCTION public.eh_so_locacao(_uid uuid) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT false';"
    echo "END IF; END \$p\$;"
    for f in 20261213120000_leads_ia_modo_equipe 20270102120000_leads_c2s 20270103120000_leads_gestor_ve_equipe \
             20270104120000_leads_sem_responsavel_so_admin 20270105120000_crm_funil_locacao \
             20270108120000_leads_reativacao_c2s_victoria 20270114120000_leads_c2s_aviso_limpo; do
      sem_tx "$RAIZ/supabase/migrations/$f.sql"; done
  fi
  echo "CREATE TEMP TABLE _t (n serial, nome text, ok boolean, info text);"
  echo "CREATE OR REPLACE FUNCTION pg_temp.como(_uid uuid) RETURNS void LANGUAGE plpgsql AS \$c\$ BEGIN"
  echo "  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);"
  echo "  PERFORM set_config('request.jwt.claim.sub', _uid::text, true); PERFORM set_config('mt.ctx', '', true); END \$c\$;"
  # Funções que existem na base (a homologação pode não ter minha_imobiliaria_resumo: aí ela fica fora da comparação).
  echo "CREATE TEMP TABLE _md5 AS SELECT f, md5(pg_get_functiondef(to_regprocedure(f))) AS h FROM unnest(ARRAY[$FNS]::text[]) f WHERE to_regprocedure(f) IS NOT NULL;"
  cat "$DIR/leads_reativo_antes.sql"
  echo "UPDATE _t SET nome = 'ANTES (esperado FALHAR) ' || nome;"
  sem_tx "$MIG"
  cat "$DIR/leads_reativo.sql"
  sem_tx "$RB"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: policy, colunas e funcoes novas somem',"
  echo "  NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'zz_reativo_so_dono')"
  echo "  AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name IN ('leads','lead_config') AND column_name IN ('reativacao','reativo_distribuido_em','reativo_dono_id','reativo_aptos_total'))"
  echo "  AND NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'lead_reativo%'), 'ok';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: funcoes alteradas voltam ao corpo de antes (md5)', count(*) >= 10 AND bool_and(m.h = md5(pg_get_functiondef(m.f::regprocedure))), count(*)::text FROM _md5 m;"
  echo "SELECT CASE WHEN ok THEN 'OK   ' ELSE 'FAIL ' END || nome || ' [' || coalesce(info, '') || ']' FROM _t ORDER BY n;"
  echo "SELECT 'RESULTADO ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM _t;"
  echo "ROLLBACK;"
} | $PSQL 2>&1) || { echo "$OUT"; exit 1; }
echo "$OUT"
echo "$OUT" | grep -q '^FAIL ANTES (esperado FALHAR) antes: outro admin NAO ve' || { echo "ERRO: a reprodução deveria falhar antes da migration"; exit 1; }
[ "$(echo "$OUT" | grep '^FAIL ' | grep -vc 'ANTES (esperado FALHAR)')" = 0 ] || { echo "ERRO: falha depois da migration"; exit 1; }
echo "SUITE: OK (falhou antes / passa depois / rollback volta igual)"
