#!/usr/bin/env bash
# Roda sim_auto.sql (F1, t_5e4d5f24) num banco ISOLADO (cópia da produção num container sem rede), injetando a
# migration da F1 dentro da transação. Tudo termina em ROLLBACK; o runner exige contagens antes = depois e falha
# em erro do psql ou se o banco não for o container isolado. Saída: só contagens (sem dado de cliente).
# Uso: PSQL_SIM="docker exec -i sim-auto-pg psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1" bash scripts/captacao-auto/sim_auto.sh
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL_SIM:?defina PSQL_SIM (psql do banco isolado)}"
case "$PSQL_SIM" in *"docker exec -i sim-auto-pg "*) ;; *) echo "ERRO: só roda no container isolado sim-auto-pg"; exit 9;; esac
MIG="$RAIZ/supabase/migrations/20270311120000_captacao_auto_medir.sql"
SQL=$(awk -v mig="$MIG" '/^-- @@MIGRATION@@$/ { while ((getline l < mig) > 0) if (l !~ /^(BEGIN|COMMIT);[[:space:]]*$/) print l; next } {print}' "$DIR/sim_auto.sql")
OUT=$(printf '%s\n' "$SQL" | $PSQL_SIM 2>&1) || { printf '%s\n' "$OUT" | grep -v -E '^(NOTICE|DETAIL|HINT)' | tail -20; echo "ERRO: psql falhou"; exit 1; }
printf '%s\n' "$OUT" | grep -E '^(ANTES|AMOSTRA|DESTINO|DESTINO_POR_STATUS|CODIGO|ENVIO|INVARIANTE|DEPOIS)'
A=$(printf '%s\n' "$OUT" | sed -n 's/^ANTES \(captacoes=[0-9]* historico=[0-9]*\)$/\1/p')
D=$(printf '%s\n' "$OUT" | sed -n 's/^DEPOIS \(captacoes=[0-9]* historico=[0-9]*\) tabelas_auto=0$/\1/p')
[ -n "$A" ] && [ "$A" = "$D" ] || { echo "ERRO: contagens antes ($A) != depois ($D) ou tabelas novas ficaram"; exit 1; }
printf '%s\n' "$OUT" | grep -q '^INVARIANTE fora do envio nenhuma captacao mudou: true$' || { echo "ERRO: invariante"; exit 1; }
printf '%s\n' "$OUT" | grep -q '^INVARIANTE avaliar nao grava nada (registros so dos envios): true$' || { echo "ERRO: invariante"; exit 1; }
echo "ROLLBACK OK ($A)"
