#!/usr/bin/env bash
# psql na HOMOLOGAÇÃO do ADM MAX (nunca produção). Uso: hpsql.sh [args psql...]
set -euo pipefail
CONN_DIR="$HOME/.config/max/adm-max-homolog-pg"
CONN="$(cat "$CONN_DIR/conn")"
case "$CONN" in *qvhyepwduhlgqwpgmpvh*) ;; *) echo "Recusado" >&2; exit 1 ;; esac
export PGPASSFILE="$CONN_DIR/pgpass"
for par in $CONN; do
  chave="${par%%=*}"; valor="${par#*=}"
  case "$chave" in
    host) export PGHOST="$valor" ;; port) export PGPORT="$valor" ;; dbname) export PGDATABASE="$valor" ;;
    user) export PGUSER="$valor" ;; sslmode) export PGSSLMODE="$valor" ;;
    *) echo "Recusado" >&2; exit 1 ;;
  esac
done
case "${PGUSER:-}" in *.qvhyepwduhlgqwpgmpvh) ;; *) echo "Recusado" >&2; exit 1 ;; esac
exec psql -X -v ON_ERROR_STOP=1 "$@"
