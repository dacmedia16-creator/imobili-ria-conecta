#!/usr/bin/env bash
# Chama o runner-sql.sh do kit (cópia idêntica em supabase/tests/kit/, conferida com cmp no PR) com a lista da suíte
# captacao_data_errada_nunca_aprova (t_3bf69511). Sem lógica própria de conferência: quem decide é o runner v3.
# Só homologação ou banco descartável (o runner recusa a ref de produção). Tudo numa transação DESFEITA.
#   PSQL="psql <conexão>" bash supabase/tests/run-captacao-data-errada-nunca-aprova.sh
#   MODO=antes ... controle negativo: no lugar da migration/rollback entram arquivos vazios (função de hoje).
#                  Falham R1, R4–R6, R10 e R15; R2/R3 já passam na base e são regressões. O runner sai com código 1.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
V=20270328140000
MIG="$RAIZ/supabase/migrations/${V}_captacao_data_errada_nunca_aprova.sql"
RB="$RAIZ/docs/sql/rollback/${V}_captacao_data_errada_nunca_aprova.rollback.sql"
if [ "${MODO:-depois}" = antes ]; then
  T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
  printf -- '-- controle negativo: migration ausente (função de hoje)\nSELECT 1 WHERE false;\n' >"$T/sem_migration.sql"
  printf -- '-- controle negativo: rollback ausente\nSELECT 1 WHERE false;\n' >"$T/sem_rollback.sql"
  MIG="$T/sem_migration.sql"; RB="$T/sem_rollback.sql"
fi
exec bash "$DIR/kit/runner-sql.sh" "$DIR/captacao_data_errada_nunca_aprova.sql" 23 \
  "$DIR/captacao_data_errada_nunca_aprova.catalogo.txt" \
  "$DIR/captacao_data_errada_nunca_aprova_guarda.sql" \
  "$DIR/captacao_auto_medir_prod.sql" \
  "$DIR/captacao_fim_aprovacao_base.sql" \
  "$RAIZ/supabase/migrations/20270315120000_captacao_auto_medir.sql" \
  "$RAIZ/supabase/migrations/20270327120000_captacao_auto_tela.sql" \
  "$DIR/captacao_data_errada_nunca_aprova_prod.sql" \
  "$DIR/captacao_data_errada_nunca_aprova_montagem.sql" \
  "$MIG" "$RB" "$DIR/captacao_data_errada_nunca_aprova_foto_rollback.sql" "$MIG"
