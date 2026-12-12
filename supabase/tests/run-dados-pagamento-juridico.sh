#!/usr/bin/env bash
# Suíte dados-pagamento-juridico (cartão t_419563a9, spec t_e86e5e32 §8.1). Chama o runner do kit da fábrica COMO ESTÁ
# (fabrica/kit-testes/runner-sql.sh v3). Sem lógica própria de conferência: quem decide é o runner.
# Tudo numa ÚNICA transação desfeita, nesta ordem:
#   guarda (fixtures fictícias + baseline) -> migration -> rollback -> pos_rollback (falha fechada se o fingerprint
#   de políticas/RPC diferir do baseline) -> migration (reaplica) -> suíte (47).
# Banco: cópia descartável sem rede com o esquema de produção (ver dados_pagamento_juridico_copia_ensaio.sh). Nunca produção.
#   PSQL="docker exec -i <contêiner> psql -h localhost -U supabase_admin -d postgres" bash supabase/tests/run-dados-pagamento-juridico.sh
#   MODO=antes ... controle negativo: migration/rollback trocados por arquivos vazios (definição de hoje). Os casos novos
#                  do jurídico falham e o runner sai com código 1.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
KIT=${KIT:-/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes/runner-sql.sh}
V=20270417120000
MIG="$RAIZ/supabase/migrations/${V}_juridico_dados_pagamento_completo.sql"
RB="$RAIZ/supabase/rollback/${V}_juridico_dados_pagamento_completo.sql"
if [ "${MODO:-depois}" = antes ]; then
  T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
  printf -- '-- controle negativo: migration ausente\nSELECT 1 WHERE false;\n' >"$T/sem_migration.sql"
  printf -- '-- controle negativo: rollback ausente\nSELECT 1 WHERE false;\n' >"$T/sem_rollback.sql"
  MIG="$T/sem_migration.sql"; RB="$T/sem_rollback.sql"
elif [ "${MODO:-depois}" = sem_rollback ]; then
  # controle negativo do rollback: rollback vazio => a conferência pós-rollback reprova (SQLSTATE P0001), rc=1.
  T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
  printf -- '-- controle negativo: rollback ausente\nSELECT 1 WHERE false;\n' >"$T/sem_rollback.sql"
  RB="$T/sem_rollback.sql"
fi
exec bash "$KIT" "$DIR/dados-pagamento-juridico.sql" 47 "$DIR/dados-pagamento-juridico.catalogo.txt" \
  "$DIR/dados_pagamento_juridico_guarda.sql" "$MIG" "$RB" "$DIR/dados_pagamento_juridico_pos_rollback.sql" "$MIG"
