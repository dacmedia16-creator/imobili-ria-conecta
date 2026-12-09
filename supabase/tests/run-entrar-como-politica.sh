#!/usr/bin/env bash
# Runner da F1 "Entrar como" para líderes (cartão t_0d1e3876, migration 20270329120000). SÓ HOMOLOGAÇÃO.
# Usa o runner do kit da fábrica v3 SEM mudança de lógica (supabase/tests/kit-runner-sql.sh = cópia idêntica, cmp, de
# fabrica/kit-testes/runner-sql.sh). Três rodadas, cada uma numa transação desfeita (ROLLBACK):
#   1) suíte entrar_como_politica.sql, TOTAL=52: montagem -> legado -> migration -> rollback -> migration;
#   2) rollback sem fixtures, TOTAL=4: fotografa -> migration -> rollback -> compara;
#   3) rollback COM legado (sessão de 40 min + Auth, alvo duplicado, pending, ended), TOTAL=4.
# Concorrência (duas transações sobrepostas, barreiras observáveis, TOTAL=5): run-entrar-como-concorrencia.sh,
# só em container descartável.
# O 1º arquivo de cada rodada é a guarda: aborta (ECP01) antes de qualquer DDL se o banco não for a
# homologação (system_identifier fixo). Conexão: ~/.config/max/adm-max-homolog-pg (nunca imprime senha).
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
RAIZ="$(cd "$DIR/../.." && pwd)"
CONN_DIR="${ADM_HOMOLOG_PG_DIR:-$HOME/.config/max/adm-max-homolog-pg}"
CONN="$(cat "$CONN_DIR/conn")"
case "$CONN" in *qvhyepwduhlgqwpgmpvh*) ;; *) echo "Recusado: conexão não é a homologação." >&2; exit 1 ;; esac
export PGPASSFILE="$CONN_DIR/pgpass"
# A conexão é "chave=valor" com espaços; o runner do kit expande $PSQL sem aspas. Por isso a conexão vai
# pelas variáveis padrão do libpq (PGHOST...) e PSQL fica só "psql" (sem senha em argumento).
for par in $CONN; do
  chave="${par%%=*}"; valor="${par#*=}"
  case "$chave" in
    host) export PGHOST="$valor" ;; port) export PGPORT="$valor" ;; dbname) export PGDATABASE="$valor" ;;
    user) export PGUSER="$valor" ;; sslmode) export PGSSLMODE="$valor" ;;
    *) echo "Recusado: chave de conexão inesperada." >&2; exit 1 ;;
  esac
done
case "${PGUSER:-}" in *.qvhyepwduhlgqwpgmpvh) ;; *) echo "Recusado: usuário não é da homologação." >&2; exit 1 ;; esac
export PSQL="psql"

MIG="$RAIZ/supabase/migrations/20270329120000_entrar_como_politica.sql"
RB="$RAIZ/supabase/rollback/20270329120000_entrar_como_politica.sql"
GUARDA="$DIR/entrar_como_politica_guarda.sql"

MONT="$DIR/entrar_como_politica_montagem.sql"
LEG="$DIR/entrar_como_politica_legado.sql"
ANTES="$DIR/entrar_como_politica_estado_antes.sql"
echo "== 1/3 suíte entrar_como_politica (52) =="
bash "$DIR/kit-runner-sql.sh" "$DIR/entrar_como_politica.sql" 52 "$DIR/entrar_como_politica.catalogo.txt" "$GUARDA" "$MONT" "$LEG" "$MIG" "$RB" "$MIG"
echo "== 2/3 rollback sem fixtures: estado volta igual (4) =="
bash "$DIR/kit-runner-sql.sh" "$DIR/entrar_como_politica_rollback.sql" 4 "$DIR/entrar_como_politica_rollback.catalogo.txt" "$GUARDA" "$ANTES" "$MIG" "$RB"
echo "== 3/3 rollback com legado: estado volta igual (4) =="
bash "$DIR/kit-runner-sql.sh" "$DIR/entrar_como_politica_rollback.sql" 4 "$DIR/entrar_como_politica_rollback.catalogo.txt" "$GUARDA" "$MONT" "$LEG" "$ANTES" "$MIG" "$RB"
echo "RESULTADO GERAL: OK (52/52 + 4/4 + 4/4)"
