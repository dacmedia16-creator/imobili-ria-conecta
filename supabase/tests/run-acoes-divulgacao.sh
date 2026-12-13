#!/usr/bin/env bash
# Suíte "Ações de divulgação" (migration 20270425120000, t_e807de10) pelo runner-sql.sh v3 do kit, COMO ESTÁ.
# Ordem: montagem (dados fictícios) -> migration -> suíte (que roda o ROLLBACK e a REAPLICAÇÃO a partir dos
# arquivos reais, passados em base64 como variáveis psql). Tudo numa transação desfeita pelo runner.
# Uso: PSQL_BASE="docker exec -i pg-<cartão> psql -U supabase_admin -d postgres" bash supabase/tests/run-acoes-divulgacao.sh
# Total esperado: 25. Nunca usar com produção (o runner também recusa a ref de produção).
set -euo pipefail
export LC_ALL=C
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL_BASE:?defina PSQL_BASE (banco local descartável; nunca produção)}"
KIT="${KIT:-/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes/runner-sql.sh}"
MIG="$RAIZ/supabase/migrations/20270425120000_feedback_acoes_divulgacao.sql"
RB="$RAIZ/supabase/rollback/20270425120000_feedback_acoes_divulgacao.sql"
[ -f "$KIT" ] && [ -f "$MIG" ] && [ -f "$RB" ] || { echo "arquivo do kit, migration ou rollback ausente" >&2; exit 1; }
MIG64=$(base64 -w0 "$MIG")
RB64=$(base64 -w0 "$RB")
PSQL="$PSQL_BASE -v mig64=$MIG64 -v rb64=$RB64" bash "$KIT" \
  "$DIR/acoes-divulgacao.sql" 25 "$DIR/acoes-divulgacao.catalogo.txt" \
  "$DIR/acoes-divulgacao.montagem.sql" "$MIG"
