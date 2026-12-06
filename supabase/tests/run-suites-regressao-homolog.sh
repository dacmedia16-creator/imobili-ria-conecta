#!/usr/bin/env bash
# Rodada das suítes SQL de regressão (multiempresa + vendas + locação + fotos), t_c3a8a5ea.
# Cada suíte roda numa transação PRÓPRIA e DESFEITA (BEGIN ... ROLLBACK) na homologação ou num banco descartável;
# nunca produção. Molde do run-b2-regressao.sh: BEGIN -> [pré-requisitos] -> espelho de produção das funções do B2
# -> suíte -> ROLLBACK. As isolation_multiunidade* recebem antes as imobiliárias sintéticas + migrations M1–M11.
# Sai com código 1 se alguma suíte abortar, tiver falha ou não imprimir o total, ou se o total geral de casos
# for diferente de ESPERADO. Padrão 1807 = 1853 da rodada-base de 24 suítes (t_8ef3aa3d) - 47 da Academia (outro
# repo, fora daqui) + 1: na base, a cópia adaptada do excluir_cancelar_venda registrava UM caso de FALHA no lugar dos
# DOIS casos de auditoria (histórico + activity_logs) quando o cancelamento dava erro; com o cancelamento pela RPC
# atual os dois casos voltam a ser contados (341 -> 342). Nenhum caso foi apagado ou juntado.
# Uso: PSQL="bash <dir>/hw.sh" [OUT_DIR=<dir>] [ESPERADO=n] bash supabase/tests/run-suites-regressao-homolog.sh
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação ou banco descartável lendo SQL do stdin; nunca produção)}"
OUT_DIR=${OUT_DIR:-$(mktemp -d)}
ESPERADO=${ESPERADO:-1807}
mkdir -p "$OUT_DIR"
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1" | grep -v -E '^.set ON_ERROR_STOP'; }
MU_PRE=("$DIR/multiunidade_pre_orgs_sinteticas.sql")
for f in "$RAIZ"/supabase/migrations/2027020*_multiunidade_*.sql; do MU_PRE+=("$f"); done
SUITES=()
for f in "$RAIZ"/supabase/multiempresa/tests/isolation_*.sql; do SUITES+=("$f"); done
SUITES+=("$DIR/vouchers_fotos.sql" "$DIR/papel_locacao.sql" "$DIR/excluir_cancelar_venda.sql")

roda() { # $1 = suíte
  {
    echo "BEGIN;"
    echo "SET LOCAL lock_timeout = '60s';"
    case "$(basename "$1")" in
      isolation_multiunidade*) for p in "${MU_PRE[@]}"; do sem_tx "$p"; done ;;
    esac
    cat "$DIR/b2_oraculos_espelho_producao.sql"
    echo "RESET ROLE;"
    sem_tx "$1"
    echo "ROLLBACK;"
  } | $PSQL -X -q -At -v ON_ERROR_STOP=1 2>&1
}

# Total de casos de um log: aceita os formatos de cada suíte. Imprime "casos falhas" ou nada.
total() {
  awk '
    { sub(/^NOTICE: +/, "") }
    match($0, /^TOTAL=[0-9]+ OK=[0-9]+ FALHAS=[0-9]+/) { split(substr($0, 7), a, /[ =]/); c = a[1]; f = a[5]; achou = 1 }
    match($0, /^TOTAL=[0-9]+\/[0-9]+/) { split(substr($0, 7), a, "/"); c = a[2]; f = a[2] - a[1]; achou = 1 }
    match($0, /^TOTAL=[0-9]+ FALHAS=[0-9]+$/) { split(substr($0, 7), a, /[ =]/); c = a[1]; f = a[3]; achou = 1 }
    END { if (achou) print c, f }' "$1"
}

RC=0; GERAL=0; GERAL_F=0
for s in "${SUITES[@]}"; do
  n=$(basename "$s" .sql)
  e=0
  for tent in 1 2 3; do
    e=0; roda "$s" > "$OUT_DIR/$n.log" || e=$?
    # Sessão concorrente na homologação: repete (o caso em si não muda).
    if grep -a -q -E 'lock timeout|deadlock detected' "$OUT_DIR/$n.log"; then sleep 20; continue; fi
    break
  done
  t=$(total "$OUT_DIR/$n.log")
  if [ -z "$t" ]; then
    echo "== $n: SEM TOTAL (abortou) exit=$e"; grep -a -E 'ERROR|psql:' "$OUT_DIR/$n.log" | head -3 | sed 's/^/   /'
    RC=1; continue
  fi
  read -r c f <<< "$t"
  GERAL=$((GERAL + c)); GERAL_F=$((GERAL_F + f))
  echo "== $n: casos=$c falhas=$f exit=$e"
  if [ "$f" != 0 ]; then RC=1; grep -a -E '^[0-9]+\|FALHOU\||^(FALHA|FAIL)' "$OUT_DIR/$n.log" | head -20 | sed 's/^/   /'; fi
  # Suítes que terminam com RAISE quando há falha saem com exit 3; sem falha, qualquer exit != 0 é erro.
  if [ "$f" = 0 ] && [ "$e" != 0 ]; then RC=1; grep -a -E 'ERROR|psql:' "$OUT_DIR/$n.log" | head -3 | sed 's/^/   /'; fi
done
echo "TOTAL GERAL casos=$GERAL falhas=$GERAL_F (esperado $ESPERADO casos) logs=$OUT_DIR"
if [ "$GERAL" != "$ESPERADO" ]; then echo "contagem de casos diferente da esperada"; RC=1; fi
exit $RC
