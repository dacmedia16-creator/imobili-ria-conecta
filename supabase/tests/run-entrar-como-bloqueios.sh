#!/usr/bin/env bash
# Runner da F2 "Entrar como" para líderes (cartão t_08e59420, migration 20270402120000). SÓ HOMOLOGAÇÃO.
# Usa o runner do kit da fábrica v3 SEM mudança de lógica (supabase/tests/kit-runner-sql.sh = cópia idêntica, cmp,
# de fabrica/kit-testes/runner-sql.sh). Três rodadas, cada uma numa transação desfeita (ROLLBACK):
#   1) suíte entrar_como_bloqueios.sql, TOTAL=25: montagem(F1) -> F1 -> F2 -> rollback F2 -> F2;
#   2) rollback da F2 sem fixtures, TOTAL=4: F1 -> fotografa -> F2 -> rollback F2 -> compara;
#   3) rollback da F2 COM população (legado + sessão de líder ativa + escritas auditadas), TOTAL=4.
# O 1º arquivo de cada rodada é a guarda da F1: aborta (ECP01) antes de qualquer DDL se o banco não for a
# homologação (system_identifier fixo). Conexão: ~/.config/max/adm-max-homolog-pg (nunca imprime senha).
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
RAIZ="$(cd "$DIR/../.." && pwd)"
CONN_DIR="${ADM_HOMOLOG_PG_DIR:-$HOME/.config/max/adm-max-homolog-pg}"
CONN="$(cat "$CONN_DIR/conn")"
case "$CONN" in *qvhyepwduhlgqwpgmpvh*) ;; *) echo "Recusado: conexão não é a homologação." >&2; exit 1 ;; esac
export PGPASSFILE="$CONN_DIR/pgpass"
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

F1="$RAIZ/supabase/migrations/20270329120000_entrar_como_politica.sql"
MIG="$RAIZ/supabase/migrations/20270402120000_entrar_como_bloqueios.sql"
RB="$RAIZ/supabase/rollback/20270402120000_entrar_como_bloqueios.sql"
GUARDA="$DIR/entrar_como_politica_guarda.sql"
MONT="$DIR/entrar_como_politica_montagem.sql"
LEG="$DIR/entrar_como_politica_legado.sql"
ANTES="$DIR/entrar_como_bloqueios_estado_antes.sql"
ATIV="$DIR/entrar_como_bloqueios_atividade.sql"
echo "== 1/3 suíte entrar_como_bloqueios (25) =="
bash "$DIR/kit-runner-sql.sh" "$DIR/entrar_como_bloqueios.sql" 25 "$DIR/entrar_como_bloqueios.catalogo.txt" "$GUARDA" "$MONT" "$F1" "$MIG" "$RB" "$MIG"
echo "== 2/3 rollback F2 sem fixtures: estado volta igual (4) =="
bash "$DIR/kit-runner-sql.sh" "$DIR/entrar_como_bloqueios_rollback.sql" 4 "$DIR/entrar_como_bloqueios_rollback.catalogo.txt" "$GUARDA" "$F1" "$ANTES" "$MIG" "$RB"
echo "== 3/3 rollback F2 com população: estado volta igual (4) =="
bash "$DIR/kit-runner-sql.sh" "$DIR/entrar_como_bloqueios_rollback.sql" 4 "$DIR/entrar_como_bloqueios_rollback.catalogo.txt" "$GUARDA" "$MONT" "$LEG" "$F1" "$ANTES" "$MIG" "$ATIV" "$RB"
echo "RESULTADO GERAL: OK (25/25 + 4/4 + 4/4)"
