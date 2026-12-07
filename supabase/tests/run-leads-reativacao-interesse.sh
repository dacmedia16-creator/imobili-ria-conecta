#!/usr/bin/env bash
# Suíte "só entra em interesse quem quer comprar" da Reativação (t_467ba5ff) na HOMOLOGAÇÃO, numa transação só,
# DESFEITA no fim (ROLLBACK):
#   1) ANTES da migration 20270227120000: reprodução -> "Boa tarde" + "Já encontrei um" e "Obrigada não mais" FALHAM;
#   2) migration -> suíte completa (frases reais + cenários) deve PASSAR;
#   3) rollback SQL -> as 3 funções voltam ao corpo de antes (md5) e as novas somem.
# Uso: PSQL="bash <dir>/hq.sh -" bash supabase/tests/run-leads-reativacao-interesse.sh
#      PREREQ=1 ... (homologação atrasada: aplica antes, na mesma transação desfeita, as migrations do Reativo que faltam)
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin)}"
MIG="$RAIZ/supabase/migrations/20270227120000_leads_reativacao_interesse_so_sim.sql"
RB="$RAIZ/docs/sql/rollback/20270227120000_leads_reativacao_interesse_so_sim.rollback.sql"
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
FN="'public.lead_aquecer_retorno_receber(text,jsonb)', 'public.lead_aquecer_resposta_tipo(text)', 'public.lead_aquecer_motivo_nao(text)'"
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
  echo "CREATE TEMP TABLE _md5 AS SELECT f, md5(pg_get_functiondef(f::regprocedure)) AS h FROM unnest(ARRAY[$FN]) f;"
  echo "SET LOCAL t.run = '1';"
  cat "$DIR/leads_reativacao_interesse.sql"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'tipo: \"Obrigada não mais\" = nao', public.lead_aquecer_resposta_tipo('Obrigada não mais') = 'nao', public.lead_aquecer_resposta_tipo('Obrigada não mais');"
  echo "UPDATE _t SET nome = 'ANTES (esperado FALHAR) ' || nome;"
  sem_tx "$MIG"
  echo "SET LOCAL t.run = '2';"
  cat "$DIR/leads_reativacao_interesse.sql"
  cat "$DIR/leads_reativacao_interesse_frases.sql"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'anon/authenticated nao executam as funcoes novas',"
  echo "  NOT has_function_privilege('anon', 'public.lead_aquecer_neutra(text)', 'EXECUTE')"
  echo "  AND NOT has_function_privilege('authenticated', 'public.lead_aquecer_desistencia(text)', 'EXECUTE')"
  echo "  AND NOT has_function_privilege('authenticated', 'public.lead_aquecer_recusa(text)', 'EXECUTE')"
  echo "  AND NOT has_function_privilege('authenticated', 'public.lead_aquecer_retorno_receber(text,jsonb)', 'EXECUTE'), 'ok';"
  sem_tx "$RB"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: ' || m.f || ' volta ao corpo de antes (md5)', m.h = md5(pg_get_functiondef(m.f::regprocedure)), 'ok' FROM _md5 m;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: funcoes novas somem',"
  echo "  to_regprocedure('public.lead_aquecer_neutra(text)') IS NULL AND to_regprocedure('public.lead_aquecer_desistencia(text)') IS NULL"
  echo "  AND to_regprocedure('public.lead_aquecer_recusa(text)') IS NULL, 'ok';"
  echo "SELECT CASE WHEN ok THEN 'OK   ' ELSE 'FAIL ' END || nome || ' [' || coalesce(info, '') || ']' FROM _t ORDER BY n;"
  echo "SELECT 'RESULTADO ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM _t;"
  echo "ROLLBACK;"
} | $PSQL 2>&1) || { echo "$OUT"; exit 1; }
echo "$OUT"
for r in 'Boa tarde + Ja encontrei um' 'Obrigada nao mais = nao' 'tipo: "Obrigada não mais" = nao'; do
  echo "$OUT" | grep -qF "FAIL ANTES (esperado FALHAR) $r" || { echo "ERRO: a reprodução \"$r\" deveria falhar antes da migration"; exit 1; }
done
[ "$(echo "$OUT" | grep '^FAIL ' | grep -vc 'ANTES (esperado FALHAR)')" = 0 ] || { echo "ERRO: falha depois da migration"; exit 1; }
echo "SUITE: OK (falhou antes / passa depois / rollback volta igual)"
