#!/usr/bin/env bash
# Suíte portal_conector_iw_180_total (cartão t_33a17369). Chama o runner do kit da fábrica COMO ESTÁ
# (fabrica/kit-testes/runner-sql.sh v3). Tudo numa ÚNICA transação desfeita, nesta ordem:
#   base (reaproveita portal_ingest_preserva_base.sql) -> migrations REAIS do portal até a 20270415150000 -> suíte (7).
# N = 7. Banco: Postgres descartável sem rede (imagem public.ecr.aws/supabase/postgres:17.6.1.165). Nunca produção.
#   PSQL="docker exec -i <contêiner> psql -U supabase_admin -d postgres" bash supabase/tests/run-portal-conector-iw-180-total.sh
#   MODO=antes ... controle: sem a 20270415150000 (fica o portal_ingest da F1); o caso de preservação falha e o runner
#                  sai com código 1.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
KIT=${KIT:-/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes/runner-sql.sh}
M="$RAIZ/supabase/migrations"
PRESERVA="$M/20270415150000_portal_ingest_preserva_180d_total.sql"
if [ "${MODO:-depois}" = antes ]; then PRESERVA="$DIR/portal_ingest_preserva_vazio.sql"; fi
exec bash "$KIT" "$DIR/portal_conector_iw_180_total.sql" 7 "$DIR/portal_conector_iw_180_total.catalogo.txt" \
  "$DIR/portal_ingest_preserva_base.sql" \
  "$M/20261006120000_portal_metrics.sql" "$M/20261006150000_portal_relink_on_remax_id.sql" \
  "$M/20261008230000_portal_remax_id_sem_hifen.sql" "$M/20261204010000_portal_login_tickets.sql" \
  "$M/20261204060000_portal_login_failure_reason.sql" "$M/20270212120000_portal_connections.sql" \
  "$M/20270214120000_portal_login_todas_imobiliarias.sql" "$M/20270415130000_portal_imovelweb_180d_total.sql" \
  "$PRESERVA"
