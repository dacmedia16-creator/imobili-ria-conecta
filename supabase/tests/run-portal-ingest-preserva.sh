#!/usr/bin/env bash
# Suíte portal_ingest_preserva (cartão t_16345bf2; revisão t_a5e4ec7a item 1). Chama o runner do kit da fábrica COMO
# ESTÁ (fabrica/kit-testes/runner-sql.sh v3). Tudo numa ÚNICA transação desfeita, nesta ordem:
#   base (mínimo de que as migrations do portal dependem) -> migrations REAIS do portal até a F1 -> marca_f1 ->
#   migration 20270420120000 -> rollback -> marca_rb -> migration (reaplica) -> suíte (12). N = 12.
# Banco: Postgres descartável sem rede (imagem public.ecr.aws/supabase/postgres:17.6.1.165). Nunca produção.
#   PSQL="docker exec -i <contêiner> psql -U supabase_admin -d postgres" bash supabase/tests/run-portal-ingest-preserva.sh
#   MODO=antes ... controle negativo: migration e rollback trocados pelo arquivo vazio portal_ingest_preserva_vazio.sql
#                  (fica o portal_ingest da F1). Os casos de preservação falham e o runner sai com código 1.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
KIT=${KIT:-/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes/runner-sql.sh}
M="$RAIZ/supabase/migrations"
V=20270420120000
MIG="$M/${V}_portal_ingest_preserva_180d_total.sql"
RB="$RAIZ/supabase/rollback/${V}_portal_ingest_preserva_180d_total.sql"
if [ "${MODO:-depois}" = antes ]; then
  MIG="$DIR/portal_ingest_preserva_vazio.sql"; RB="$DIR/portal_ingest_preserva_vazio.sql"
fi
exec bash "$KIT" "$DIR/portal_ingest_preserva.sql" 12 "$DIR/portal_ingest_preserva.catalogo.txt" \
  "$DIR/portal_ingest_preserva_base.sql" \
  "$M/20261006120000_portal_metrics.sql" "$M/20261006150000_portal_relink_on_remax_id.sql" \
  "$M/20261008230000_portal_remax_id_sem_hifen.sql" "$M/20261204010000_portal_login_tickets.sql" \
  "$M/20261204060000_portal_login_failure_reason.sql" "$M/20270212120000_portal_connections.sql" \
  "$M/20270214120000_portal_login_todas_imobiliarias.sql" "$M/20270415130000_portal_imovelweb_180d_total.sql" \
  "$DIR/portal_ingest_preserva_marca_f1.sql" "$MIG" "$RB" "$DIR/portal_ingest_preserva_marca_rb.sql" "$MIG"
