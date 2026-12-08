#!/usr/bin/env bash
# Benchmark reproduzível (SPEC t_69cabf30 §11) da migration 20270328120000, numa ÚNICA transação desfeita:
#   base de produção (rollback) -> prepara 725 vendas sintéticas + cópia da versão antiga -> migration
#   -> mede antiga x nova intercaladas (11 repetições + aquecimento) -> ROLLBACK. Nada fica gravado.
# Mesma regra fail-closed do run-vendas-busca-nome-corretor.sh: confere arquivos e alvo antes do cliente,
# força ON_ERROR_STOP, aceita só linhas do protocolo (bench/ok/FALHA/TOTAL/marcos) e exige
# exatamente TOTAL=84 ok=84 falhas=0.
# 84 = 2 (preparo) + 20 (nome < 2 s: 2 RPCs x 5 perfis x 2 buscas por nome)
#      + 30 (sem piora > 10%: 2 RPCs x 5 perfis x 3 buscas de controle) + 30 (mesmo total nos controles) + 2.
# Perfis: admin sem/com Equipe, gestor sem/com Equipe, corretor.
# Uso: PSQL="psql <conexão da homologação ou banco descartável>" bash supabase/tests/run-bench-vendas-busca-nome-corretor.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
ESPERADO=84
PSQL="${PSQL:?defina PSQL (banco descartável ou homologação; nunca produção)}"
MIG="$ROOT/supabase/migrations/20270328120000_vendas_busca_nome_corretor.sql"
RB="$ROOT/docs/sql/rollback/20270328120000_vendas_busca_nome_corretor.rollback.sql"
BENCH="$HERE/bench-vendas-busca-nome-corretor.sql"
case "$PSQL" in *xvvymgurpchhlmbpjbgc*)
  echo "Recusado: PSQL aponta para produção do ADM MAX." >&2
  exit 1
  ;;
esac
for f in "$MIG" "$RB" "$BENCH"; do
  if [ ! -f "$f" ] || [ ! -s "$f" ]; then
    echo "arquivo ausente ou vazio: $(basename "$f")" >&2
    exit 1
  fi
done
strip() { grep -v -E '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK|START TRANSACTION)[[:space:]]*;[[:space:]]*$' "$1" || [ $? -eq 1 ]; }
SAIDA="$(mktemp)"
trap 'rm -f "$SAIDA"' EXIT
set +e
{
  echo "BEGIN;"
  echo "SET LOCAL lock_timeout = '20s';"
  echo "SET LOCAL client_min_messages = warning;"
  echo "ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS midia_outro_detalhe text;"
  strip "$RB"
  echo "\\echo [base producao ok]"
  echo "\\set bvb_fase prep"
  strip "$BENCH"
  echo "\\echo [preparo ok]"
  strip "$MIG"
  echo "\\echo [migration ok]"
  echo "\\set bvb_fase medir"
  strip "$BENCH"
  echo "\\echo [medida ok]"
  echo "ROLLBACK;"
} | $PSQL -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate >"$SAIDA" 2>&1
RC=$?
set -e
if [ "$RC" -ne 0 ]; then
  grep -o -E '(ERROR|ERRO): +[0-9A-Z]{5}|psql:[^:]+:[0-9]+' "$SAIDA" | head -3 || [ $? -eq 1 ]
  echo "RESULTADO: FALHOU (psql saiu com código $RC)"
  exit 1
fi
MOSTRA='^(\[[a-z ]+ ok\]|bench [a-z_]+ [a-z]+ [a-z_]+ [a-z0-9_]+ antes_ms=[0-9.]+ depois_ms=[0-9.]+ var=-?[0-9]+% total=[0-9]+/[0-9]+|ok [A-Za-z0-9_:=/,.-]+|FALHA [A-Za-z0-9_:=/,.-]+|TOTAL=[0-9]+ ok=[0-9]+ falhas=[0-9]+)$'
PROTO='^(\[[a-z ]+ ok\]|bench [a-z_]+ [a-z]+ [a-z_]+ [a-z0-9_]+ antes_ms=[0-9.]+ depois_ms=[0-9.]+ var=-?[0-9]+% total=[0-9]+/[0-9]+|ok [A-Za-z0-9_:=/,.-]+|FALHA [A-Za-z0-9_:=/,.-]+|TOTAL=[0-9]+ ok=[0-9]+ falhas=[0-9]+|)$'
falhou=0
grep -E "$MOSTRA" "$SAIDA" || [ $? -eq 1 ]
fora="$(grep -c -v -E "$PROTO" "$SAIDA" || [ $? -eq 1 ])"
if [ "${fora:-0}" -ne 0 ]; then
  echo "RUNNER: $fora linha(s) fora do protocolo (conteúdo omitido)"
  falhou=1
fi
n_ok="$(grep -c -E '^ok [A-Za-z0-9_:=/,.-]+$' "$SAIDA" || [ $? -eq 1 ])"
n_unicos="$( (grep -E '^ok ' "$SAIDA" || [ $? -eq 1 ]) | sort -u | wc -l)"
n_falha="$(grep -c -E '^FALHA ' "$SAIDA" || [ $? -eq 1 ])"
n_total="$(grep -c -E '^TOTAL=' "$SAIDA" || [ $? -eq 1 ])"
if [ "${n_falha:-0}" -ne 0 ] || [ "${n_ok:-0}" -ne "$ESPERADO" ] || [ "$n_unicos" -ne "${n_ok:-0}" ]; then
  echo "RUNNER: ok=${n_ok:-0} (únicos $n_unicos), FALHA=${n_falha:-0}, esperado ok=$ESPERADO"
  falhou=1
fi
if [ "${n_total:-0}" -ne 1 ] || ! grep -qxF "TOTAL=$ESPERADO ok=$ESPERADO falhas=0" "$SAIDA"; then
  echo "RUNNER: esperada exatamente 1 linha 'TOTAL=$ESPERADO ok=$ESPERADO falhas=0'"
  falhou=1
fi
ordem="$( (grep -x -E '\[[a-z ]+ ok\]' "$SAIDA" || [ $? -eq 1 ]) | paste -sd'|')"
if [ "$ordem" != "[base producao ok]|[preparo ok]|[migration ok]|[medida ok]" ]; then
  echo "RUNNER: marcos ausentes, repetidos ou fora de ordem"
  falhou=1
fi
if [ "$falhou" -ne 0 ]; then
  echo "RESULTADO: FALHOU"
  exit 1
fi
echo "RESULTADO: OK ($ESPERADO/$ESPERADO)"
