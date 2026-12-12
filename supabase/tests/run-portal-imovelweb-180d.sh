#!/usr/bin/env bash
# Suíte portal_imovelweb_180d (cartão t_dc641893, spec t_0bc8ce51 §12 F1). Chama o runner do kit da fábrica COMO ESTÁ
# (fabrica/kit-testes/runner-sql.sh v3). Sem lógica própria de conferência: quem decide é o runner.
# Tudo numa ÚNICA transação desfeita, nesta ordem:
#   guarda (fixtures fictícias + linha antiga + baseline) -> migration -> povoar (colunas novas preenchidas) ->
#   rollback -> pos_rollback (regra 11; falha fechada P0001 se tabela/função não voltarem ao baseline) ->
#   migration (reaplica) -> suíte (30). N = 31.
# Banco: cópia descartável sem rede com o esquema de produção (ver portal_imovelweb_180d_copia_ensaio.sh). Nunca produção.
#   PSQL="docker exec -i <contêiner> psql -h localhost -U supabase_admin -d postgres" bash supabase/tests/run-portal-imovelweb-180d.sh
#   MODO=antes ... controle negativo: migration/rollback trocados por arquivos vazios (definição de hoje). Os casos
#                  das colunas novas falham e o runner sai com código 1.
#   MODO=sem_rollback ... controle do rollback: rollback vazio => pos_rollback reprova (SQLSTATE P0001), rc=1.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
KIT=${KIT:-/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes/runner-sql.sh}
V=20270415130000
MIG="$RAIZ/supabase/migrations/${V}_portal_imovelweb_180d_total.sql"
RB="$RAIZ/supabase/rollback/${V}_portal_imovelweb_180d_total.sql"
if [ "${MODO:-depois}" = antes ]; then
  T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
  printf -- '-- controle negativo: migration ausente\nSELECT 1 WHERE false;\n' >"$T/sem_migration.sql"
  printf -- '-- controle negativo: rollback ausente\nSELECT 1 WHERE false;\n' >"$T/sem_rollback.sql"
  MIG="$T/sem_migration.sql"; RB="$T/sem_rollback.sql"
elif [ "${MODO:-depois}" = sem_rollback ]; then
  T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
  printf -- '-- controle negativo: rollback ausente\nSELECT 1 WHERE false;\n' >"$T/sem_rollback.sql"
  RB="$T/sem_rollback.sql"
fi
exec bash "$KIT" "$DIR/portal_imovelweb_180d.sql" 31 "$DIR/portal_imovelweb_180d.catalogo.txt" \
  "$DIR/portal_imovelweb_180d_guarda.sql" "$MIG" "$DIR/portal_imovelweb_180d_povoar.sql" "$RB" \
  "$DIR/portal_imovelweb_180d_pos_rollback.sql" "$MIG"
