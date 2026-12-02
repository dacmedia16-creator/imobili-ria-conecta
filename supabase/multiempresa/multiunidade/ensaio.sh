#!/usr/bin/env bash
# Ensaio da Fase 1 na CÓPIA local (container adm-fase1, --network none). Nunca toca produção.
# Uso: bash ensaio.sh fp <rótulo> | up | down | atores
#  fp    -> impressão digital estrutural (fingerprint.sql do repo) + ACL/anon (acl_fp.sql) -> fp_<rótulo>.txt
#  up    -> aplica as migrations M1..M8 como postgres (mesmo dono que produção), uma transação por arquivo
#  down  -> aplica os rollbacks na ordem inversa
#  atores-> gera atores.txt (1 ator real por unidade×papel; só UUIDs) para iso_todos.sh
set -uo pipefail
W=/root/.hermes/kanban/workspaces/t_3279eaa2/s
R=/data/hermes-workspaces/max/imobili-ria-conecta-publish/.worktrees/t_3279eaa2/supabase
C=adm-fase1
PG="docker exec -i $C psql -X -U postgres -h localhost -d postgres -v ON_ERROR_STOP=1 -q"
SA="docker exec -i $C psql -X -U supabase_admin -h localhost -d postgres -At"
MIGS=$(ls "$R"/migrations/20270201120*_multiunidade_*.sql | sort)
case "${1:-}" in
  fp)
    { $SA -f - < "$R/multiempresa/fingerprint.sql"; $SA -f - < "$W/acl_fp.sql"; } > "$W/fp_$2.txt" 2>&1
    md5sum "$W/fp_$2.txt" | cut -c1-32; head -c 300 "$W/fp_$2.txt"; echo ;;
  up)
    for f in $MIGS; do
      t0=$(date +%s%N)
      $PG -f - < "$f" > "$W/up_$(basename "$f" .sql).log" 2>&1; rc=$?
      echo "UP $(basename "$f") rc=$rc ms=$(( ($(date +%s%N)-t0)/1000000 )) $(grep -m1 ERROR "$W/up_$(basename "$f" .sql).log")"
      [ $rc = 0 ] || exit 1
    done ;;
  up1)  # aplica só as migrations cujo nome contém $2 (ex.: m7)
    for f in $(echo "$MIGS" | grep -- "$2"); do
      $PG -f - < "$f" > "$W/up_$(basename "$f" .sql).log" 2>&1; rc=$?
      echo "UP $(basename "$f") rc=$rc $(grep -m1 ERROR "$W/up_$(basename "$f" .sql).log")"; [ $rc = 0 ] || exit 1
    done ;;
  down)
    for f in $(echo "$MIGS" | sort -r); do
      b=$(basename "$f" .sql); rb="$R/rollback/$b.rollback.sql"
      t0=$(date +%s%N)
      $PG -f - < "$rb" > "$W/down_$b.log" 2>&1; rc=$?
      echo "DOWN $b rc=$rc ms=$(( ($(date +%s%N)-t0)/1000000 )) $(grep -m1 ERROR "$W/down_$b.log")"
      [ $rc = 0 ] || exit 1
    done ;;
  atores)
    $SA -f - < "$W/atores.sql" | grep -E '^[0-9a-f-]{36} ' > "$W/atores.txt"; wc -l < "$W/atores.txt" ;;
  *) echo "uso: $0 fp <rotulo> | up | down | atores"; exit 2 ;;
esac
