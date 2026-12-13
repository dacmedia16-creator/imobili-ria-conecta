#!/usr/bin/env bash
# Suíte checklist-trava (cartão t_9e3e573d, SPEC t_10b53014 §6 F1). Chama o runner do kit da fábrica COMO ESTÁ
# (fabrica/kit-testes/runner-sql.sh v3). Sem lógica própria de conferência: quem decide é o runner.
# Tudo numa ÚNICA transação desfeita, nesta ordem:
#   guarda (fixtures fictícias + papel real conferido + baseline) -> migration -> rollback -> pos_rollback (falha
#   fechada se gatilhos/políticas diferirem do baseline ou sobrar função) -> migration (reaplica) -> suíte (29).
# Banco: cópia descartável sem rede com o esquema de produção (ver checklist_trava_copia_ensaio.sh). Nunca produção.
#   PSQL="docker exec -i <contêiner> psql -h localhost -U supabase_admin -d postgres" bash supabase/tests/run-checklist-trava.sh
#   MODO=antes ........ controle negativo: migration/rollback trocados por arquivos vazios (banco de hoje). Os 11 casos
#                       que dependem da trava falham (TOTAL=29 ok=18 falhas=11) e o runner sai com código 1.
#   MODO=sem_rollback . controle negativo do rollback: rollback vazio => pos_rollback reprova (SQLSTATE P0001), rc=1.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
KIT=${KIT:-/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes/runner-sql.sh}
V=20270424120000
MIG="$RAIZ/supabase/migrations/${V}_checklist_trava_captacao_ativa.sql"
RB="$RAIZ/supabase/rollback/${V}_checklist_trava_captacao_ativa.sql"
POS="$DIR/checklist_trava_pos_rollback.sql"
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
exec bash "$KIT" "$DIR/checklist-trava.sql" 29 "$DIR/checklist-trava.catalogo.txt" \
  "$DIR/checklist_trava_guarda.sql" "$MIG" "$RB" "$POS" "$MIG"
