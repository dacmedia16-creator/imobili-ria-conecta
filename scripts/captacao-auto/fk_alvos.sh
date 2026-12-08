#!/usr/bin/env bash
# Classifica as FKs do dump que NÃO existem no banco restaurado, pelo schema para onde apontam.
# Imprime "<schema_alvo> <n>" e, para alvos em public, os nomes das tabelas (estrutura, sem dados).
# Uso: bash fk_alvos.sh <container> <dump_no_container>
set -euo pipefail
C=$1; D=$2
EXIST=$(docker exec "$C" psql -U supabase_admin -d postgres -At -c \
  "select conname from pg_constraint where contype='f' and connamespace='public'::regnamespace" | sort -u)
docker exec "$C" pg_restore --section=post-data -n public -f - "$D" | tr '\n' ' ' | sed 's/;/;\n/g' \
  | sed -nE 's/.*ADD CONSTRAINT "?([A-Za-z0-9_]+)"? FOREIGN KEY .* REFERENCES ([a-z_]+)\.("?[A-Za-z0-9_]+"?).*/\1 \2 \3/p' \
  | while read -r fk sch tab; do
      grep -qxF "$fk" <<< "$EXIST" || echo "$sch $tab"
    done | sort | uniq -c
