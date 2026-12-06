#!/usr/bin/env bash
# Regressão do Lote B2 (t_2566b491): roda cada suíte SQL indicada DUAS vezes na homologação, cada vez numa transação
# DESFEITA (ROLLBACK): (1) sem as migrations B2, (2) com 20261206120000 + 20261206120100 aplicadas na transação.
# Antes, em ambas, aplica o espelho de produção (b2_oraculos_espelho_producao.sql). Compara as linhas de resultado
# (ok/FALHA/OK/FAIL/TOTAL) e mostra as diferenças. Nunca produção; nada fica gravado.
# Uso: PSQL="bash <dir>/hw.sh" bash supabase/tests/run-b2-regressao.sh arquivo1.sql [arquivo2.sql ...]
set -uo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin)}"
OUT_DIR=${OUT_DIR:-$(mktemp -d)}
mkdir -p "$OUT_DIR"
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1" | grep -v -E '^.set ON_ERROR_STOP'; }
roda() { # $1 = suite, $2 = com|sem
  {
    echo "BEGIN;"
    echo "SET LOCAL lock_timeout = '20s';"
    cat "$DIR/b2_oraculos_espelho_producao.sql"
    if [ "$2" = com ]; then
      sem_tx "$RAIZ/supabase/migrations/20261206120000_oraculos_admin_por_org.sql"
      echo "DROP TABLE _b2_antes;"
      sem_tx "$RAIZ/supabase/migrations/20261206120100_revoke_rpcs_publicas_antigas.sql"
    fi
    echo "RESET ROLE;"
    sem_tx "$1"
    echo "ROLLBACK;"
  } | $PSQL -X -q -At -v ON_ERROR_STOP=1 2>&1
}
RC=0
for s in "$@"; do
  n=$(basename "$s" .sql)
  roda "$s" sem > "$OUT_DIR/$n.sem.log"; e1=$?
  roda "$s" com > "$OUT_DIR/$n.com.log"; e2=$?
  f() { grep -a -E '^(ok|OK|FALHA|FAIL|TOTAL|RESULTADO|ERROR|psql:)' "$1" | sed -E 's/\[[^]]*\]$//' | sort; }
  t1=$(grep -a -c -E '^(ok|OK|FALHA|FAIL)' "$OUT_DIR/$n.sem.log"); t2=$(grep -a -c -E '^(ok|OK|FALHA|FAIL)' "$OUT_DIR/$n.com.log")
  fl1=$(grep -a -c -E '^(FALHA|FAIL)|ERROR' "$OUT_DIR/$n.sem.log"); fl2=$(grep -a -c -E '^(FALHA|FAIL)|ERROR' "$OUT_DIR/$n.com.log")
  echo "== $n: sem B2 exit=$e1 casos=$t1 falhas=$fl1 | com B2 exit=$e2 casos=$t2 falhas=$fl2"
  d=$(diff <(f "$OUT_DIR/$n.sem.log") <(f "$OUT_DIR/$n.com.log"))
  if [ -n "$d" ]; then echo "$d" | head -40 | sed 's/^/   /'; fi
  if [ "$e2" != 0 ] || [ "$fl2" != 0 ]; then RC=1; grep -a -E '^(FALHA|FAIL)|ERROR|psql:' "$OUT_DIR/$n.com.log" | head -10 | sed 's/^/   com: /'; fi
done
echo "[logs em $OUT_DIR]"
exit $RC
