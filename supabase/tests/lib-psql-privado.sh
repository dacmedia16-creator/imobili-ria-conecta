# shellcheck shell=bash
# B1 rodada 4 (t_2f8dfddf): fronteira ÚNICA dos runners da B1 com o cliente psql.
# Uso: . "$DIR/lib-psql-privado.sh" <nome-do-runner>   (depois de set -euo pipefail e de PSQL definido)
#   pq <ponto> [args extras do psql] < sql
# - stdout e stderr do cliente vão para arquivos privados (umask 077) e são APAGADOS; nada do cliente é repassado
#   enquanto não houver sucesso.
# - FALHA (rc=1) se o cliente sair != 0 OU escrever qualquer coisa no stderr (WARNING, erro, diagnóstico): emite só a
#   mensagem fixa "ERRO <runner>: cliente psql falhou no ponto '<ponto>' (saída suprimida)" no stderr.
# - Só em sucesso limpo o stdout do cliente sai — e cada runner ainda confere o formato antes de imprimir qualquer coisa.
shopt -s inherit_errexit
_PQ_RUNNER=${1:?informe o nome do runner}
pq() {
  local ponto=$1 out err rc
  shift
  out=$(umask 077 && mktemp)
  err=$(umask 077 && mktemp)
  set +e
  $PSQL "$@" > "$out" 2> "$err"
  rc=$?
  set -e
  if [ "$rc" != 0 ] || [ -s "$err" ]; then
    rm -f "$out" "$err"
    echo "ERRO $_PQ_RUNNER: cliente psql falhou no ponto '$ponto' (saída suprimida)" >&2
    return 1
  fi
  cat "$out"
  rm -f "$out" "$err"
}
