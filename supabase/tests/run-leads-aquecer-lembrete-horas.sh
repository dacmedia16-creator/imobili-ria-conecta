#!/usr/bin/env bash
# Suíte do "lembrete em horas" (t_763ba6d7) na HOMOLOGAÇÃO, numa transação só, DESFEITA no fim (ROLLBACK).
#   1) ANTES da migration 20270124120000: as checagens "2h:" devem FALHAR (hoje o lembrete espera 3 dias);
#   2) migration -> suíte completa deve PASSAR (borda das 19h, domingo, 9h, travas, limite, intervalo, frio);
#   3) rollback SQL -> funções voltam ao corpo de antes (md5) e as colunas novas somem.
# Uso: PSQL="bash <dir>/hq.sh -" bash supabase/tests/run-leads-aquecer-lembrete-horas.sh
#      PREREQ=1 ... (homologação atrasada: aplica antes, na mesma transação desfeita, as migrations de leads que faltam)
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin)}"
MIG="$RAIZ/supabase/migrations/20270124120000_leads_aquecer_lembrete_horas.sql"
RB="$RAIZ/docs/sql/rollback/20270124120000_leads_aquecer_lembrete_horas.rollback.sql"
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
FN="'public.lead_aquecer_preparar_chips(text[],timestamptz)'::regprocedure, 'public.lead_aquecer_config()'::regprocedure,
    'public.lead_aquecer_salvar(boolean,integer,integer,integer,integer,integer)'::regprocedure"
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
             20270118120000_leads_reativo_descartar 20270121120000_leads_arquivar; do
      sem_tx "$RAIZ/supabase/migrations/$f.sql"; done
  fi
  echo "CREATE TEMP TABLE _t (n serial, nome text, ok boolean, info text);"
  echo "CREATE TEMP TABLE _ids (k text PRIMARY KEY, v uuid);"
  echo "CREATE TEMP TABLE _md5 AS SELECT string_agg(md5(pg_get_functiondef(f)), ',' ORDER BY f::text) AS h FROM unnest(ARRAY[$FN]) f;"
  cat "$DIR/leads_aquecer_lembrete_horas_base.sql"
  cat "$DIR/leads_aquecer_lembrete_horas.sql"
  echo "UPDATE _t SET nome = 'ANTES ' || nome;"
  sem_tx "$MIG"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'migration: horas = 2 e frio = dias de hoje em todas as configs', bool_and(aquecer_lembrete_horas = 2 AND aquecer_frio_dias = aquecer_lembrete_dias), count(*)::text FROM public.lead_config;"
  cat "$DIR/leads_aquecer_lembrete_horas.sql"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'nenhuma 1a mensagem nova escolhida pela suite', count(*) = 0, count(*)::text FROM public.lead_aquecer_envios WHERE chip_numero = '15999990077' AND tipo = 'primeira' AND texto <> 'teste';"
  sem_tx "$RB"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: funcoes voltam ao corpo de antes (md5)', h = (SELECT string_agg(md5(pg_get_functiondef(f)), ',' ORDER BY f::text) FROM unnest(ARRAY[$FN]) f), 'ok' FROM _md5;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: colunas e salvar(7) somem', to_regprocedure('public.lead_aquecer_salvar(boolean,integer,integer,integer,integer,integer,integer)') IS NULL AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'lead_config' AND column_name IN ('aquecer_lembrete_horas', 'aquecer_frio_dias')), 'ok';"
  echo "SELECT CASE WHEN ok THEN 'OK   ' ELSE 'FAIL ' END || nome || ' [' || coalesce(info, '') || ']' FROM _t ORDER BY n;"
  echo "SELECT 'RESULTADO ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM _t;"
  echo "ROLLBACK;"
} | $PSQL 2>&1) || { echo "$OUT"; exit 1; }
echo "$OUT"
for c in "2h: 1a mensagem ha 2h01" "2h: seg 9h00 (abertura)" "2h: 3 vencidos juntos"; do
  echo "$OUT" | grep -q "^FAIL ANTES $c" || { echo "ERRO: a reprodução '$c' deveria falhar antes da migration"; exit 1; }
done
[ "$(echo "$OUT" | grep '^FAIL ' | grep -v '^FAIL ANTES 2h:' | wc -l)" = 0 ] || { echo "ERRO: falha fora do esperado"; exit 1; }
echo "SUITE: OK (falhou antes / passa depois / rollback volta igual)"
