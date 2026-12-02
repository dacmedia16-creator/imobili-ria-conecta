#!/usr/bin/env bash
# Cópia isolada (sem rede) com donos + ACL IGUAIS à produção.
# 1) pre-data sem ACL  2) zera ACL herdada do container  3) aplica só ACL/DEFAULT ACL do dump
# 4) dados (backup Fase 0)  5) post-data  6) publicação realtime igual à produção.
# Uso: bash up3.sh <dump-schema-acl> <dump-dados>
set -uo pipefail
W=/root/.hermes/kanban/workspaces/t_3279eaa2/s
C=adm-fase1
SCH="$1"; DAT="$2"
docker rm -f -v "$C" >/dev/null 2>&1
docker run -d --name "$C" --network none --memory 4g \
  -e POSTGRES_PASSWORD="$(head -c 24 /dev/urandom | base64 | tr -dc a-zA-Z0-9)" \
  public.ecr.aws/supabase/postgres:17.6.1.165 >/dev/null
for i in $(seq 1 90); do docker exec "$C" pg_isready -U postgres -h localhost >/dev/null 2>&1 && break; sleep 2; done
sleep 8
P="docker exec -i $C psql -X -U supabase_admin -h localhost -d postgres -q"
$P -v ON_ERROR_STOP=1 -f - < "$W/pre2.sql" > "$W/pre2.log" 2>&1; echo "pre_exit=$?"
pg_restore -l "$SCH" > "$W/toc_all.lst"
grep -v -E ' (ACL|DEFAULT ACL) ' "$W/toc_all.lst" > "$W/toc_noacl.lst"
grep -E '^;| (ACL|DEFAULT ACL) ' "$W/toc_all.lst" > "$W/toc_acl.lst"
T0=$(date +%s%N)
pg_restore --section=pre-data -L "$W/toc_noacl.lst" -f - "$SCH" | $P > "$W/restore_sch.log" 2>&1
$P -v ON_ERROR_STOP=1 -f - < "$W/acl_reset.sql" > "$W/acl_reset.log" 2>&1; echo "acl_reset_exit=$?"
pg_restore -L "$W/toc_acl.lst" -f - "$SCH" | $P > "$W/restore_acl.log" 2>&1
T1=$(date +%s%N)
pg_restore --data-only --disable-triggers -f - "$DAT" | $P > "$W/restore_dat.log" 2>&1
T2=$(date +%s%N)
pg_restore --section=post-data -L "$W/toc_noacl.lst" -f - "$SCH" | $P >> "$W/restore_sch.log" 2>&1
$P -f - < "$W/realtime.sql" > "$W/realtime.log" 2>&1
echo "schema_ms=$(( (T1-T0)/1000000 )) dados_ms=$(( (T2-T1)/1000000 ))"
echo "erros_schema=$(grep -c ERROR "$W/restore_sch.log") erros_acl=$(grep -c ERROR "$W/restore_acl.log") erros_dados=$(grep -c ERROR "$W/restore_dat.log") erros_rt=$(grep -c ERROR "$W/realtime.log")"
