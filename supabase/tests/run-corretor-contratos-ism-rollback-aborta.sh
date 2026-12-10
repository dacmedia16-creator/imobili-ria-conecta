#!/usr/bin/env bash
# Contrato do corretor v2 (t_070d6985, 3ª devolução do PR #576): o rollback da 20270328170000 ABORTA (P0001) e não
# altera nada quando há data de início sem prazo em meses, com e sem percentual (10 testes).
# Chama o runner do kit COMO ESTÁ (supabase/tests/kit-runner-sql.sh). O arquivo de rollback entra como TEXTO
# (tabela temporária rba_sql, montada aqui sem alterar o arquivo) e a suíte o executa capturando o erro.
# Tudo numa única transação desfeita: v1 -> v2 -> foto da v2 -> 20270328170000 -> texto do rollback -> suíte.
# Nunca produção. Banco descartável (sem rede), superusuário:
#   PSQL="docker exec -i <container> psql -U supabase_admin -d postgres" bash supabase/tests/run-corretor-contratos-ism-rollback-aborta.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
V1="$ROOT/supabase/migrations/20270328150000_corretor_contratos.sql"
V2="$ROOT/supabase/migrations/20270328160000_corretor_contratos_percentual.sql"
V3="$ROOT/supabase/migrations/20270328170000_corretor_contratos_inicio_sem_meses.sql"
RB="$ROOT/supabase/rollback/20270328170000_corretor_contratos_inicio_sem_meses.sql"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
if grep -q 'rba_txt' "$RB"; then echo "rollback contém o delimitador do ensaio" >&2; exit 1; fi
{
  printf 'CREATE TEMP TABLE rba_sql AS SELECT $rba_txt$'
  cat "$RB"
  printf '$rba_txt$::text AS q;\n'
} > "$T/rollback_como_texto.sql"
bash "$HERE/kit-runner-sql.sh" "$HERE/corretor_contratos_ism_rollback_aborta.sql" 10 \
  "$HERE/corretor-contratos-ism-rollback-aborta.catalogo.txt" \
  "$V1" "$V2" "$HERE/corretor_contratos_ism_rollback_aborta_foto_v2.sql" "$V3" "$T/rollback_como_texto.sql"
