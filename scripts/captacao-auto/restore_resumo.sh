#!/usr/bin/env bash
# Única saída permitida do log potencialmente sensível do pg_restore: códigos fixos e contagens.
set -euo pipefail
[ "$#" -eq 1 ] && [ -r "$1" ] || { echo 'ERRO: log indisponível'; exit 1; }
awk '/^pg_restore: error:/ { if (index($0, "violates foreign key constraint")) fk++; else outros++ }
  END { printf "RESTORE_CODIGOS fk=%d outros=%d\n", fk+0, outros+0 }' "$1"
