#!/usr/bin/env bash
# Kit de testes da fábrica (08/12/2026, t_bd5d3571) — runner SQL que FALHA DE VERDADE.
#
# Uso:
#   PSQL="docker exec -i <container> psql -U postgres -d postgres" \
#     bash runner-sql.sh <suite.sql> <TOTAL_ESPERADO> [migration.sql ...]
#
# O que faz, numa ÚNICA transação que termina em ROLLBACK (nada fica gravado):
#   BEGIN → aplica as migrations na ordem dada → roda a suíte → ROLLBACK.
# Passa (código 0) SÓ se: psql terminou sem erro (ON_ERROR_STOP) E a suíte imprimiu exatamente
#   TOTAL=<TOTAL_ESPERADO> ok=<TOTAL_ESPERADO> falhas=0.
# Qualquer outra coisa (erro de SQL, assertiva falsa, teste a menos/a mais, linha TOTAL ausente) = código 1.
#
# Regras do kit (não mude no seu cartão):
#   - set -euo pipefail; nada de `|| true`, `2>/dev/null` em psql nem `grep` que engula o código de saída.
#   - Saída só com o nome do teste, ok/FALHA e contagens. A suíte NUNCA imprime linha de tabela,
#     nome, telefone, e-mail ou CPF (use count(*), booleanos e SQLSTATE).
#   - Recusa produção: PSQL não pode citar a ref do ADM MAX de produção.
#   - O total esperado é fixo no cartão/PR (ex.: "16 = 8 papéis × 2 ações"). Mudou a suíte? Mude o número
#     e explique no PR. Um teste que deixou de rodar vira falha, não silêncio.
set -euo pipefail

SUITE="${1:?uso: runner-sql.sh <suite.sql> <TOTAL_ESPERADO> [migration.sql ...]}"
ESPERADO="${2:?informe o TOTAL_ESPERADO de testes}"
shift 2
PSQL="${PSQL:?defina PSQL (banco local descartável ou homologação; nunca produção)}"

case "$ESPERADO" in '' | *[!0-9]*) echo "TOTAL_ESPERADO deve ser número" >&2; exit 1 ;; esac
[ "$ESPERADO" -gt 0 ] || { echo "TOTAL_ESPERADO deve ser > 0" >&2; exit 1; }
case "$PSQL" in *xvvymgurpchhlmbpjbgc*) echo "Recusado: PSQL aponta para produção do ADM MAX." >&2; exit 1 ;; esac
[ -f "$SUITE" ] || { echo "suíte não encontrada: $SUITE" >&2; exit 1; }
for m in "$@"; do [ -f "$m" ] || { echo "migration não encontrada: $m" >&2; exit 1; }; done

# Tira BEGIN/COMMIT/ROLLBACK soltos dos arquivos: quem controla a transação é o runner.
strip() { grep -v -E '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK|START TRANSACTION)[[:space:]]*;[[:space:]]*$' "$1" || [ $? -eq 1 ]; }

SAIDA="$(mktemp)"
trap 'rm -f "$SAIDA"' EXIT

set +e
{
  echo "BEGIN;"
  for m in "$@"; do strip "$m"; echo "\\echo [migration ok] $(basename "$m")"; done
  strip "$SUITE"
  echo "ROLLBACK;"
} | $PSQL -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate >"$SAIDA" 2>&1
RC=$?
set -e

# Só linhas do protocolo do kit (e o código do erro, sem dados) vão para a tela.
grep -E '^(\[migration ok\]|ok |FALHA |TOTAL=)' "$SAIDA" || true  # filtro de exibição; o veredito vem abaixo
if [ "$RC" -ne 0 ]; then
  # Mostra só SQLSTATE/linha do psql, sem o texto que pode conter dados.
  grep -o -E '(ERROR|ERRO): +[0-9A-Z]{5}|psql:[^:]+:[0-9]+' "$SAIDA" | head -3 || true
  echo "RESULTADO: FALHOU (psql saiu com código $RC — erro de SQL antes do fim da suíte)"
  exit 1
fi

TOTAL_LINHA="$(grep -E '^TOTAL=' "$SAIDA" | tail -1 || true)"
ESPERADA="TOTAL=$ESPERADO ok=$ESPERADO falhas=0"
if [ "$TOTAL_LINHA" != "$ESPERADA" ]; then
  echo "RESULTADO: FALHOU (esperado '$ESPERADA', veio '${TOTAL_LINHA:-sem linha TOTAL}')"
  exit 1
fi
echo "RESULTADO: OK ($ESPERADO/$ESPERADO)"
