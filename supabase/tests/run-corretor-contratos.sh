#!/usr/bin/env bash
# Contrato do corretor (migration 20270408120000, F1 da spec t_c22fe848, cartão t_61daf1dc).
# Chama o runner do kit da fábrica COMO ESTÁ (supabase/tests/kit-runner-sql.sh = cópia byte a byte de
# fabrica/kit-testes/runner-sql.sh v3; confira com cmp). Tudo numa ÚNICA transação desfeita, nesta ordem:
#   migration -> ensaio (1 contrato fictício + controle) -> rollback -> conferência do rollback (falha fechada)
#   -> migration (reaplica) -> migration (de novo: idempotente) -> suíte (115 testes).
# Total esperado: 115 (conta no cabeçalho da suíte e no catálogo). Nada fica gravado. Nunca produção.
#
# Banco descartável (sem rede) com o esquema do ADM; ex.:
#   PSQL="docker exec -i pg-t61daf1dc psql -U supabase_admin -d postgres" bash supabase/tests/run-corretor-contratos.sh
# Use o superusuário (supabase_admin): os casos D8 gravam a sessão "Entrar como" em platform_org_context_sessions,
# tabela que só o dono escreve. Tudo dentro da transação desfeita do runner.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
MIG="$ROOT/supabase/migrations/20270408120000_corretor_contratos.sql"
RB="$ROOT/supabase/rollback/20270408120000_corretor_contratos.sql"
exec bash "$HERE/kit-runner-sql.sh" "$HERE/corretor_contratos.sql" 115 "$HERE/corretor-contratos.catalogo.txt" \
  "$MIG" "$HERE/corretor_contratos_rollback_ensaio.sql" "$RB" "$HERE/corretor_contratos_rollback_conferir.sql" \
  "$MIG" "$MIG"
