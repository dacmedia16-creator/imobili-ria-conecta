#!/usr/bin/env bash
# Contrato do corretor v2: início gravável SEM prazo em meses (migration 20270328170000, cartão t_070d6985).
# Chama o runner do kit da fábrica COMO ESTÁ (supabase/tests/kit-runner-sql.sh = cópia byte a byte de
# fabrica/kit-testes/runner-sql.sh v3; confira com cmp). Tudo numa ÚNICA transação desfeita, nesta ordem:
#   v1 (20270328150000) -> v2 (20270328160000, ambas já em produção) -> ensaio com linhas da v2 (md5)
#   -> 20270328170000 -> linhas só dela (início sem meses) -> rollback -> conferência (função, regras e linhas
#   iguais à v2; falha fechada) -> 20270328170000 (reaplica) -> de novo (idempotente) -> suíte (34 testes).
# Total esperado: 34 (conta no cabeçalho da suíte e no catálogo). Nada fica gravado. Nunca produção.
#
# Banco descartável (sem rede) com o esquema do ADM, superusuário (D8 grava platform_org_context_sessions):
#   PSQL="docker exec -i <container> psql -U supabase_admin -d postgres" bash supabase/tests/run-corretor-contratos-inicio-sem-meses.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
V1="$ROOT/supabase/migrations/20270328150000_corretor_contratos.sql"
V2="$ROOT/supabase/migrations/20270328160000_corretor_contratos_percentual.sql"
V3="$ROOT/supabase/migrations/20270328170000_corretor_contratos_inicio_sem_meses.sql"
RB="$ROOT/supabase/rollback/20270328170000_corretor_contratos_inicio_sem_meses.sql"
exec bash "$HERE/kit-runner-sql.sh" "$HERE/corretor_contratos_inicio_sem_meses.sql" 34 \
  "$HERE/corretor-contratos-inicio-sem-meses.catalogo.txt" \
  "$V1" "$V2" "$HERE/corretor_contratos_ism_rollback_ensaio.sql" "$V3" "$HERE/corretor_contratos_ism_rollback_linhas.sql" \
  "$RB" "$HERE/corretor_contratos_ism_rollback_conferir.sql" "$V3" "$V3"
