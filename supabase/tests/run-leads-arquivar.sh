#!/usr/bin/env bash
# Suíte do "Arquivar" lead (t_8be64394) na HOMOLOGAÇÃO, numa transação só, DESFEITA no fim (ROLLBACK).
#   1) ANTES da migration 20270121120000: reprodução -> "corretor arquiva o próprio lead" deve FALHAR;
#   2) migration -> suíte completa deve PASSAR;
#   3) rollback SQL -> RPCs e colunas somem e as 3 funções voltam ao corpo de antes (md5).
# Uso: PSQL="bash <dir>/hq.sh -" bash supabase/tests/run-leads-arquivar.sh
#      PREREQ=1 ... (homologação atrasada: aplica antes, na mesma transação desfeita, as migrations de leads que faltam)
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin)}"
MIG="$RAIZ/supabase/migrations/20270121120000_leads_arquivar.sql"
RB="$RAIZ/docs/sql/rollback/20270121120000_leads_arquivar.rollback.sql"
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
FN="'public.leads_processar_prazos()'::regprocedure, 'public.lead_aquecer_elegivel(public.leads,integer)'::regprocedure,
    'public.lead_aquecer_preparar_chips(text[],timestamptz)'::regprocedure"
OUT=$({
  echo "BEGIN;"
  if [ "${PREREQ:-0}" = "1" ]; then
    echo "DO \$p\$ BEGIN IF to_regprocedure('public.eh_so_locacao(uuid)') IS NULL THEN"
    echo "  CREATE FUNCTION public.eh_so_locacao(_uid uuid) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT false';"
    echo "END IF; END \$p\$;"
    for f in 20261213120000_leads_ia_modo_equipe 20270102120000_leads_c2s 20270103120000_leads_gestor_ve_equipe \
             20270104120000_leads_sem_responsavel_so_admin 20270105120000_crm_funil_locacao \
             20270108120000_leads_reativacao_c2s_victoria 20270114120000_leads_c2s_aviso_limpo \
             20270115120000_leads_reativo_denis 20270116120000_leads_reativacao_pagina \
             20270118120000_leads_reativo_descartar; do
      sem_tx "$RAIZ/supabase/migrations/$f.sql"; done
  fi
  echo "CREATE TEMP TABLE _t (n serial, nome text, ok boolean, info text);"
  echo "CREATE TEMP TABLE _ids (k text PRIMARY KEY, v uuid);"
  echo "CREATE OR REPLACE FUNCTION pg_temp.como(_uid uuid) RETURNS void LANGUAGE plpgsql AS \$c\$ BEGIN"
  echo "  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);"
  echo "  PERFORM set_config('request.jwt.claim.sub', _uid::text, true); PERFORM set_config('mt.ctx', '', true); END \$c\$;"
  echo "CREATE TEMP TABLE _md5 AS SELECT string_agg(md5(pg_get_functiondef(f)), ',' ORDER BY f::text) AS h FROM unnest(ARRAY[$FN]) f;"
  cat "$DIR/leads_arquivar_base.sql"
  cat "$DIR/leads_arquivar_antes.sql"
  echo "UPDATE _t SET nome = 'ANTES (esperado FALHAR) ' || nome WHERE nome LIKE 'antes:%';"
  sem_tx "$MIG"
  cat "$DIR/leads_arquivar.sql"
  sem_tx "$RB"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: RPCs e colunas somem',"
  echo "  to_regprocedure('public.lead_arquivar(uuid,uuid,text)') IS NULL AND to_regprocedure('public.lead_desarquivar(uuid)') IS NULL"
  echo "  AND to_regprocedure('public.lead_arquivados_reativacao(uuid)') IS NULL"
  echo "  AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'leads' AND column_name LIKE 'arquivad%'), 'ok';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: 3 funcoes voltam ao corpo de antes (md5)', h = (SELECT string_agg(md5(pg_get_functiondef(f)), ',' ORDER BY f::text) FROM unnest(ARRAY[$FN]) f), 'ok' FROM _md5;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: relogio do arquivado zerado (nao cai no banco de uma vez)', ultima_interacao_em > now() - interval '1 minute', 'ok' FROM public.leads WHERE id = (SELECT v FROM _ids WHERE k = 'L8');"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: gatilhos somem', NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname IN ('zz_lead_arquivado_reabrir', 'zz_lead_arquivado_mexido')), 'ok';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: eventos arquivado viram anotacao', count(*) = 0, count(*)::text FROM public.lead_eventos WHERE tipo IN ('arquivado', 'desarquivado');"
  echo "SELECT CASE WHEN ok THEN 'OK   ' ELSE 'FAIL ' END || nome || ' [' || coalesce(info, '') || ']' FROM _t ORDER BY n;"
  echo "SELECT 'RESULTADO ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM _t;"
  echo "ROLLBACK;"
} | $PSQL 2>&1) || { echo "$OUT"; exit 1; }
echo "$OUT"
echo "$OUT" | grep -q '^FAIL ANTES (esperado FALHAR) antes: corretor arquiva' || { echo "ERRO: a reprodução deveria falhar antes da migration"; exit 1; }
[ "$(echo "$OUT" | grep '^FAIL ' | grep -vc 'ANTES (esperado FALHAR)')" = 0 ] || { echo "ERRO: falha depois da migration"; exit 1; }
echo "SUITE: OK (falhou antes / passa depois / rollback volta igual)"
