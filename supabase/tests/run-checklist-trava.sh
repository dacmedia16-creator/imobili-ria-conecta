#!/usr/bin/env bash
# Suíte checklist-trava (cartão t_9e3e573d, SPEC t_10b53014 §6 F1). Chama o runner do kit da fábrica COMO ESTÁ
# (fabrica/kit-testes/runner-sql.sh v3). Sem lógica própria de conferência: quem decide é o runner.
# Tudo numa ÚNICA transação desfeita, nesta ordem:
#   guarda (fixtures fictícias + papel real conferido + baseline) -> migration -> rollback -> pos_rollback (falha
#   fechada se gatilhos/políticas diferirem do baseline ou sobrar função) -> migration (reaplica) -> suíte (29).
# Banco: cópia descartável sem rede com o esquema de produção (ver checklist_trava_copia_ensaio.sh). Nunca produção.
#   PSQL="docker exec -i <contêiner> psql -h localhost -U supabase_admin -d postgres" bash supabase/tests/run-checklist-trava.sh
#   MODO=antes ........ sem migration/rollback: 12 falhas, inclusive o INSERT contra a imobiliária A (rc 1).
#   MODO=migration_v1 . antes da correção da cascata: 2 falhas (rc 1).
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
elif [ "${MODO:-depois}" = migration_v1 ]; then
  # Regressão da devolução 1: a migration do HEAD 4dc5a173 (sem o gatilho do catálogo). Os subcasos de cascata do
  # catálogo (admin/service_role apagar) falham; cada tentativa é desfeita para preservar os outros casos.
  T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
  git -C "$RAIZ" show "4dc5a1736edf55584ad59188a508734b52bb7285:supabase/migrations/${V}_checklist_trava_captacao_ativa.sql" >"$T/migration_v1.sql"
  MIG="$T/migration_v1.sql"
elif [ "${MODO:-depois}" = sem_rollback ]; then
  T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
  printf -- '-- controle negativo: rollback ausente\nSELECT 1 WHERE false;\n' >"$T/sem_rollback.sql"
  RB="$T/sem_rollback.sql"
fi
bash "$KIT" "$DIR/checklist-trava.sql" 29 "$DIR/checklist-trava.catalogo.txt" \
  "$DIR/checklist_trava_guarda.sql" "$MIG" "$RB" "$POS" "$MIG"
