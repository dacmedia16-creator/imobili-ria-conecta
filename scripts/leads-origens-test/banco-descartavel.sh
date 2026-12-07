#!/usr/bin/env bash
# Banco DESCARTÁVEL para o teste de concorrência da Cliquei Mudei (S5, t_9da5244f): container Supabase Postgres local,
# SEM REDE, com só o SCHEMA de um backup de produção (pg_restore --schema-only: nenhuma linha de cliente é restaurada).
# Marca o banco com max.banco_descartavel=sim (o concorrencia.sh recusa qualquer banco sem essa marca).
# Uso: DUMP=/caminho/backup-prod.dump bash scripts/leads-origens-test/banco-descartavel.sh
#      depois: PSQL_CONC="docker exec -i leads-conc-pg psql -U supabase_admin -d postgres" ...
# Remover no fim: docker rm -f leads-conc-pg
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${DUMP:?defina DUMP (backup de produção .dump com o PR2a aplicado)}"
C=${CONTAINER:-leads-conc-pg}
IMG=public.ecr.aws/supabase/postgres:17.6.1.165
docker rm -f "$C" >/dev/null 2>&1 || true
docker run -d --name "$C" --network none -e POSTGRES_PASSWORD=somente-local \
  -v "$(dirname "$DUMP")":/b:ro "$IMG" >/dev/null
P="docker exec -i $C psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q"
for i in $(seq 1 60); do docker exec "$C" pg_isready -U supabase_admin -d postgres >/dev/null 2>&1 && break; sleep 1; done
sleep 5
PREP="$RAIZ/scripts/demo/ensaio/00_prep_auth.sql"
grep -v -E '^CREATE (CONSTRAINT )?TRIGGER' "$PREP" | $P
docker exec "$C" pg_restore -U supabase_admin -d postgres --schema-only --no-owner --no-acl "/b/$(basename "$DUMP")" 2>&1 \
  | grep ERROR | grep -v 'already exists' || true
grep -E '^CREATE (CONSTRAINT )?TRIGGER' "$PREP" | $P
echo "ALTER DATABASE postgres SET max.banco_descartavel = 'sim';" | $P
echo "banco descartável pronto: $C (sem rede, só schema)"
