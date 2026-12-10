#!/usr/bin/env bash
# Ficha do colaborador F1: ficha_colaboradores_listar() devolve CPF, CRECI, ID RE/MAX, links e posicionamento
# (migration 20270418120000, cartão t_762be97b, SPEC t_76608e99 §14 F1).
# Chama o runner do kit da fábrica COMO ESTÁ (supabase/tests/kit-runner-sql.sh = cópia byte a byte de
# fabrica/kit-testes/runner-sql.sh v3; confira com cmp). Tudo numa ÚNICA transação desfeita, nesta ordem:
#   montagem fictícia -> foto 1 (corpo de produção) -> migration -> foto 2 -> rollback -> foto 3
#   -> migration (reaplica) -> foto 4 -> suíte (40 testes).
# Total esperado: 40 = 18 + 11 + 2 + 3 + 5 + 1 (conta no cabeçalho da suíte e no catálogo).
# Nada fica gravado. Nunca produção (o runner recusa a ref de produção).
#
# Banco descartável (sem rede) com o esquema do ADM, superusuário (a montagem usa session_replication_role):
#   docker run -d --name pg-ficha --network none -e POSTGRES_PASSWORD=local f1r2-pg:base
#   PSQL="docker exec -i pg-ficha psql -U supabase_admin -d postgres" bash supabase/tests/run-ficha-listar-cadastro.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
MIG="$ROOT/supabase/migrations/20270418120000_ficha_listar_cadastro.sql"
RB="$ROOT/docs/sql/rollback/20270418120000_ficha_listar_cadastro.rollback.sql"
FOTO="$HERE/ficha_listar_cadastro_captura.sql"
exec bash "$HERE/kit-runner-sql.sh" "$HERE/ficha_listar_cadastro.sql" 40 \
  "$HERE/ficha-listar-cadastro.catalogo.txt" \
  "$HERE/ficha_listar_cadastro_montagem.sql" "$FOTO" "$MIG" "$FOTO" "$RB" "$FOTO" "$MIG" "$FOTO"
