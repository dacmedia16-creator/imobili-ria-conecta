#!/usr/bin/env bash
# psql FALSO para a regressão "runner não vaza texto do banco" (t_e0053841, revisão 3).
# Simula um erro do PostgreSQL cujo texto contém um MARCADOR 100% sintético ($MARCADOR), em stdout e em
# stderr, nas linhas que o psql real usa (psql:, ERROR, DETAIL, CONTEXT, LINE, HINT e até uma linha com
# colchetes). Nunca toca em banco. Modos (FAKE_MODO):
#   falha  -> imprime o erro e sai 3 (ON_ERROR_STOP)
#   rc0    -> imprime o erro mas sai 0 (erro sem ON_ERROR_STOP)
# Respostas mínimas para os runners avançarem até o ponto de falha:
#   max.banco_descartavel -> "sim"; to_regclass/to_regprocedure -> "f".
set -u
M="${MARCADOR:?}"
ENT="$(cat)"
if printf '%s' "$ENT" | grep -q "current_setting('max.banco_descartavel'"; then echo sim; exit 0; fi
if printf '%s' "$ENT" | grep -qE '^SELECT to_reg(class|procedure)\(' && [ "$(printf '%s\n' "$ENT" | wc -l)" -le 1 ]; then
  echo f; exit 0
fi
erro() {
  echo "psql:<stdin>:12: ERROR:  duplicate key value violates unique constraint $M"
  echo "ERROR:  $M"
  echo "DETAIL:  Key (email)=($M) already exists."
  echo "CONTEXT:  PL/pgSQL function x() line 3 at SQL statement $M"
  echo "LINE 1: SELECT '$M'"
  echo "HINT:  $M"
  echo "[$M]"
  echo "TOTAL=$M ok=$M falhas=$M"
  echo "rollback: $M=0"
  echo "seq: gatilhos_reserva=$M"
  echo "FALHA $M"
}
erro
erro >&2
[ "${FAKE_MODO:-falha}" = rc0 ] && exit 0
exit 3
