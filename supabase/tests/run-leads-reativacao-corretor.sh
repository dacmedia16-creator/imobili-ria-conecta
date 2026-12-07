#!/usr/bin/env bash
# Suíte "corretor/colega não é interesse" da Reativação (t_7e41ecca) na HOMOLOGAÇÃO, numa transação só, DESFEITA (ROLLBACK):
#   1) ANTES da migration 20270228120000: reprodução -> a frase real do corretor FALHA (vira interesse);
#   2) migration -> suíte completa deve PASSAR (inclui "Vou deixar pro ano que vem" = interesse);
#   3) rollback SQL -> as 3 funções voltam ao corpo de antes (md5), o CHECK volta e a função nova some.
# Uso: PSQL="bash <dir>/hq.sh -" bash supabase/tests/run-leads-reativacao-corretor.sh
#      PRE=1 ... aplica antes, na mesma transação, a 20270227120000 (homologação atrasada).
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin)}"
MIG="${MIG:-$RAIZ/supabase/migrations/20270228120000_leads_reativacao_corretor.sql}"
RB="$RAIZ/docs/sql/rollback/20270228120000_leads_reativacao_corretor.rollback.sql"
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
FN="'public.lead_aquecer_retorno_receber(text,jsonb)', 'public.lead_aquecer_motivo_nao(text)', 'public.lead_aquecer_saida_texto(text,text,boolean,text)'"
OUT=$({
  echo "BEGIN;"
  if [ "${PRE:-0}" = "1" ]; then
    echo "DO \$p\$ BEGIN IF to_regprocedure('public.eh_so_locacao(uuid)') IS NULL THEN"
    echo "  CREATE FUNCTION public.eh_so_locacao(_uid uuid) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT false';"
    echo "END IF; END \$p\$;"
    for f in 20261213120000_leads_ia_modo_equipe 20270102120000_leads_c2s 20270103120000_leads_gestor_ve_equipe \
             20270104120000_leads_sem_responsavel_so_admin 20270105120000_crm_funil_locacao \
             20270108120000_leads_reativacao_c2s_victoria 20270114120000_leads_c2s_aviso_limpo \
             20270115120000_leads_reativo_denis 20270116120000_leads_reativacao_pagina \
             20270118120000_leads_reativo_descartar 20270227120000_leads_reativacao_interesse_so_sim; do
      sem_tx "$RAIZ/supabase/migrations/$f.sql"; done
  fi
  echo "CREATE TEMP TABLE _t (n serial, nome text, ok boolean, info text);"
  echo "CREATE TEMP TABLE _md5 AS SELECT f, md5(pg_get_functiondef(f::regprocedure)) AS h FROM unnest(ARRAY[$FN]) f;"
  echo "CREATE TEMP TABLE _ck AS SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'lead_aquecer_motivo_check';"
  echo "SET LOCAL t.run = '1';"
  cat "$DIR/leads_reativacao_corretor.sql"
  echo "UPDATE _t SET nome = 'ANTES (esperado FALHAR) ' || nome;"
  sem_tx "$MIG"
  echo "SET LOCAL t.run = '2';"
  cat "$DIR/leads_reativacao_corretor.sql"
  cat "$DIR/leads_reativacao_corretor_frases.sql"
  if [ "${PRE:-0}" = "1" ] || [ -n "${COM_FRASES_529:-}" ]; then cat "$DIR/leads_reativacao_interesse_frases.sql"; fi
  echo "INSERT INTO _t (nome, ok, info) SELECT 'anon/authenticated nao executam lead_aquecer_corretor',"
  echo "  NOT has_function_privilege('anon', 'public.lead_aquecer_corretor(text)', 'EXECUTE')"
  echo "  AND NOT has_function_privilege('authenticated', 'public.lead_aquecer_corretor(text)', 'EXECUTE'), 'ok';"
  sem_tx "$RB"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: ' || m.f || ' volta ao corpo de antes (md5)', m.h = md5(pg_get_functiondef(m.f::regprocedure)), 'ok' FROM _md5 m;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: CHECK do motivo volta igual', (SELECT d FROM _ck) = pg_get_constraintdef(oid), 'ok' FROM pg_constraint WHERE conname = 'lead_aquecer_motivo_check';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: lead_aquecer_corretor some', to_regprocedure('public.lead_aquecer_corretor(text)') IS NULL, 'ok';"
  echo "SELECT CASE WHEN ok THEN 'OK   ' ELSE 'FAIL ' END || nome || ' [' || coalesce(info, '') || ']' FROM _t ORDER BY n;"
  echo "SELECT 'RESULTADO ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM _t;"
  echo "ROLLBACK;"
} | $PSQL 2>&1) || { echo "$OUT"; exit 1; }
echo "$OUT"
for r in 'Corretor colega (frase real) = nao/corretor, fora de interesse'; do
  echo "$OUT" | grep -qF "FAIL ANTES (esperado FALHAR) $r" || { echo "ERRO: a reprodução \"$r\" deveria falhar antes da migration"; exit 1; }
done
echo "$OUT" | grep -qF 'OK   ANTES (esperado FALHAR) "Vou deixar pro ano que vem, obrigado" continua interesse' \
  || { echo "ERRO: 'ano que vem' deveria ser interesse já antes da migration"; exit 1; }
[ "$(echo "$OUT" | grep '^FAIL ' | grep -vc 'ANTES (esperado FALHAR)')" = 0 ] || { echo "ERRO: falha depois da migration"; exit 1; }
echo "SUITE: OK (falhou antes / passa depois / rollback volta igual)"
