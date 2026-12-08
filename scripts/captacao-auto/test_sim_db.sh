#!/usr/bin/env bash
# Teste NEGATIVO do preparador (sim_db.sh): uma cópia TRUNCADA tem de derrubar o preparo (código != 0) e nunca
# imprimir "PREPARO OK". A cópia truncada fica num diretório temporário com permissão 700 e é apagada no fim.
# Uso: DUMP=/caminho/copia.dump bash scripts/captacao-auto/test_sim_db.sh
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
DUMP=${DUMP:?defina DUMP}
T=$(mktemp -d)
chmod 700 "$T"
trap 'rm -rf "$T"' EXIT
TAM=$(stat -c %s "$DUMP")
head -c $((TAM / 2)) "$DUMP" > "$T/truncado.dump"
chmod 600 "$T/truncado.dump"
set +e
OUT=$(DUMP="$T/truncado.dump" bash "$DIR/sim_db.sh" 2>&1)
RC=$?
set -e
printf '%s\n' "$OUT" | grep -E '^(RESTORE|ERRO|COPIA|PREPARO)' || true
if [ "$RC" = 0 ] || printf '%s\n' "$OUT" | grep -q '^PREPARO OK'; then
  echo "FALHOU: o preparo aceitou uma cópia truncada"; exit 1
fi
echo "NEGATIVO OK: cópia truncada derrubou o preparo (rc=$RC)"
