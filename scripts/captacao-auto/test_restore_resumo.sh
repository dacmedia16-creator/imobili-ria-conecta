#!/usr/bin/env bash
# Prova negativa do resumo de erros do pg_restore, com marcador sintético que NUNCA deve sair no stdout/stderr.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp)
trap 'rm -f "$T"' EXIT
printf '%s\n' 'pg_restore: error: could not execute query: synthetic_secret_marker_9472' 'pg_restore: error: COPY: violates foreign key constraint synthetic_secret_marker_9472' > "$T"
OUT=$(bash "$DIR/restore_resumo.sh" "$T" 2>&1) || { echo "ERRO: filtro de códigos"; exit 1; }
[[ "$OUT" == 'RESTORE_CODIGOS fk=1 outros=1' ]] || { echo 'ERRO: contagens de códigos'; exit 1; }
[[ "$OUT" != *synthetic_secret_marker_9472* ]] || { echo 'ERRO: marcador escapou'; exit 1; }
echo 'SAIDA OK: falha sintética emite apenas códigos e contagens (marcador ausente)'
