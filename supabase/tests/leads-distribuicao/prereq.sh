#!/usr/bin/env bash
# Imprime (stdout) o SQL que leva a homologação ao estado de PRODUÇÃO das funções de leads (06/12/2026): as migrations
# de leads que a homologação ainda não tem, PR1 (#521) e PR2a (#522), sem BEGIN/COMMIT (o runner abre a transação).
set -euo pipefail
RAIZ=$(cd "$(dirname "$0")/../../.." && pwd)
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
echo "DO \$p\$ BEGIN IF to_regprocedure('public.eh_so_locacao(uuid)') IS NULL THEN"
echo "  CREATE FUNCTION public.eh_so_locacao(_uid uuid) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT false';"
echo "END IF; END \$p\$;"
for f in 20261213120000_leads_ia_modo_equipe 20270102120000_leads_c2s 20270103120000_leads_gestor_ve_equipe \
         20270104120000_leads_sem_responsavel_so_admin 20270105120000_crm_funil_locacao \
         20270108120000_leads_reativacao_c2s_victoria 20270114120000_leads_c2s_aviso_limpo \
         20270115120000_leads_reativo_denis 20270116120000_leads_reativacao_pagina \
         20270118120000_leads_reativo_descartar 20270119120000_leads_c2s_sem_corretor \
         20270120120000_leads_c2s_link_lais 20270121120000_leads_arquivar \
         20270219120000_leads_origens_painel 20270223120000_leads_chavesnamao; do
  sem_tx "$RAIZ/supabase/migrations/$f.sql"
done
