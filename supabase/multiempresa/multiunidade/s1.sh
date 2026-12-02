#!/usr/bin/env bash
# Roda suítes (caminho relativo a supabase/) na cópia e mostra resumo + 1º erro + falhas.
# SEED=1: injeta seed_legacy (sem BEGIN/COMMIT) DENTRO da transação da suíte -> o ROLLBACK da suíte descarta tudo.
T=/data/hermes-workspaces/max/imobili-ria-conecta-publish/.worktrees/t_3279eaa2/supabase
OUT=/root/.hermes/kanban/workspaces/t_3279eaa2/s/out; mkdir -p "$OUT"
C=${C:-adm-fase1}
for s in "$@"; do
  n=$(basename "$s" .sql)
  if [ "${SEED:-0}" = 1 ]; then
    { echo 'BEGIN;'; grep -v -E '^(BEGIN|COMMIT);' "$T/multiempresa/tests/seed_legacy.sql"; cat "$T/$s"; echo 'ROLLBACK;'; } \
      | timeout ${TO:-300} docker exec -i "$C" psql -X -U supabase_admin -h localhost -d postgres -v ON_ERROR_STOP=1 -f - > "$OUT/$n.log" 2>&1
  else
    timeout ${TO:-300} docker exec -i "$C" psql -X -U supabase_admin -h localhost -d postgres -v ON_ERROR_STOP=1 -f - < "$T/$s" > "$OUT/$n.log" 2>&1
  fi
  echo "== $n rc=$? $(grep -m1 -o -E 'TOTAL[=: ][^ ]*( [A-Z]+=[0-9]+)*|TODOS OS TESTES PASSARAM' "$OUT/$n.log")"
  grep -m1 -B2 'ERROR' "$OUT/$n.log" | cut -c1-250
  grep -E 'FALHA|not ok' "$OUT/$n.log" | head -${MAXF:-8} | cut -c1-200
done
