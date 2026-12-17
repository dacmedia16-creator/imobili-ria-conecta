#!/usr/bin/env bash
# Uso: rodar.sh antes|depois. Postgres 17 descartável em docker (sem rede; --rm apaga ao parar).
set -euo pipefail
cd "$(dirname "$0")/../.."
modo=${1:-depois}
if [ "$modo" = antes ]; then F=supabase/rollback/20270513120000_entrar_como_prazo_plataforma.sql; else F=supabase/migrations/20270513120000_entrar_como_prazo_plataforma.sql; fi
N=ec-prazo-$$
docker run -d --rm --network none --name "$N" -e POSTGRES_PASSWORD=x postgres:17-alpine >/dev/null
trap 'docker stop "$N" >/dev/null 2>&1 || true' EXIT
for i in $(seq 1 40); do docker exec "$N" pg_isready -U postgres >/dev/null 2>&1 && break; sleep 1; done
sleep 2
docker cp "$F" "$N:/tmp/funcoes.sql"; docker cp scripts/entrar-como-test/prazo-plataforma.sql "$N:/tmp/t.sql"
docker exec "$N" psql -X -q -U postgres -v ON_ERROR_STOP=0 -v funcoes=/tmp/funcoes.sql -f /tmp/t.sql 2>&1
