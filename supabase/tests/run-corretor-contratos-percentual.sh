#!/usr/bin/env bash
# Contrato do corretor v2: percentual + prazo final + avisos (migration 20270415120000, spec t_3fcef02a, t_7729fdfd).
# Chama o runner do kit da fábrica COMO ESTÁ (supabase/tests/kit-runner-sql.sh = cópia byte a byte de
# fabrica/kit-testes/runner-sql.sh v3; confira com cmp). Tudo numa ÚNICA transação desfeita, nesta ordem:
#   v1 (20270328150000, já em produção) -> ensaio com linhas da v1 (md5) -> v2 -> linhas da v2
#   -> rollback da v2 -> conferência (funções, colunas, regras e linhas iguais à v1; falha fechada)
#   -> v2 (reaplica) -> v2 (de novo: idempotente) -> suíte (85 testes).
# Total esperado: 85 (conta no cabeçalho da suíte e no catálogo). Nada fica gravado. Nunca produção.
#
# Banco descartável (sem rede) com o esquema do ADM, superusuário (D8 grava platform_org_context_sessions):
#   PSQL="docker exec -i <container> psql -U supabase_admin -d postgres" bash supabase/tests/run-corretor-contratos-percentual.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
V1="$ROOT/supabase/migrations/20270328150000_corretor_contratos.sql"
V2="$ROOT/supabase/migrations/20270415120000_corretor_contratos_percentual.sql"
RB="$ROOT/supabase/rollback/20270415120000_corretor_contratos_percentual.sql"
exec bash "$HERE/kit-runner-sql.sh" "$HERE/corretor_contratos_percentual.sql" 85 \
  "$HERE/corretor-contratos-percentual.catalogo.txt" \
  "$V1" "$HERE/corretor_contratos_pct_rollback_ensaio.sql" "$V2" "$HERE/corretor_contratos_pct_rollback_v2.sql" \
  "$RB" "$HERE/corretor_contratos_pct_rollback_conferir.sql" "$V2" "$V2"
