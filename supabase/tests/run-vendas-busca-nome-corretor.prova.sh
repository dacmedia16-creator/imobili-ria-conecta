#!/usr/bin/env bash
# Prova que run-vendas-busca-nome-corretor.sh FALHA DE VERDADE (no espírito do fabrica/kit-testes/testar-kit.sh).
# Usa um psql FALSO (este mesmo arquivo, modo "--psql-falso") que lê o SQL do stdin e devolve uma saída montada
# para cada caso. Não toca banco. Cada sabotagem é isolada e tem o controle positivo ao lado.
# Também confere que o conteúdo de linhas rejeitadas (MARCADOR_SINTETICO) nunca aparece na saída do runner
# e que, com entrada ausente/vazia ou alvo de produção, o cliente nem é chamado.
# Uso: bash supabase/tests/run-vendas-busca-nome-corretor.prova.sh   (esperado: TOTAL=25 ok=25 falhas=0)
set -euo pipefail

if [ "${1:-}" = "--psql-falso" ]; then
  shift
  : >"$FAKE_CHAMOU"
  printf '%s\n' "$*" >"$FAKE_ARGS"
  cat >/dev/null # consome o SQL
  n=93
  m=("[base producao ok]" "[antes ok]" "[migration ok]" "[depois ok]" "[rollback ok]" "[reaplicada ok]")
  case "$FAKE_MODO" in
    marco-ausente) m[3]="" ;;
    marco-fora-de-ordem) m=("[antes ok]" "[base producao ok]" "[migration ok]" "[depois ok]" "[rollback ok]" "[reaplicada ok]") ;;
  esac
  for i in 0 1 2 3 4; do [ -z "${m[$i]}" ] || echo "${m[$i]}"; done
  [ "$FAKE_MODO" != marco-repetido ] || echo "[antes ok]"
  case "$FAKE_MODO" in ok-a-menos) n=92 ;; ok-a-mais) n=94 ;; esac
  for i in $(seq 1 "$n"); do
    if [ "$FAKE_MODO" = ok-repetido ] && [ "$i" = 2 ]; then echo "ok teste_1"; else echo "ok teste_$i"; fi
  done
  echo ""
  case "$FAKE_MODO" in
    falha) echo "FALHA teste_x" ;;
    fora-do-protocolo) echo "NOTICE: MARCADOR_SINTETICO Fulano 15 99999-0000" ;;
    stderr) echo "WARNING: MARCADOR_SINTETICO" >&2 ;;
    ok-com-espaco) echo "ok MARCADOR_SINTETICO com espaco" ;;
  esac
  case "$FAKE_MODO" in
    total-ausente) ;;
    total-malformado) echo "TOTAL=MARCADOR_SINTETICO" ;;
    total-repetido) echo "TOTAL=93 ok=93 falhas=0"; echo "TOTAL=93 ok=93 falhas=0" ;;
    total-errado) echo "TOTAL=93 ok=92 falhas=1" ;;
    *) echo "TOTAL=$n ok=$n falhas=0" ;;
  esac
  [ -z "${m[5]}" ] || echo "${m[5]}"
  if [ "$FAKE_MODO" = psql-erro ]; then
    echo "psql:<stdin>:120: ERROR:  42703: MARCADOR_SINTETICO coluna x" >&2
    exit 3
  fi
  exit 0
fi

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
RUNNER="$HERE/run-vendas-busca-nome-corretor.sh"
EU="$HERE/$(basename "$0")"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
export FAKE_CHAMOU="$T/chamou" FAKE_ARGS="$T/args"
: >"$T/vazio.sql"
pass=0
fail=0
# caso <rc esperado 0|1> <nome> <modo do psql falso> [VAR=valor ...]
caso() {
  local quer="$1" nome="$2" modo="$3"
  shift 3
  rm -f "$FAKE_CHAMOU"
  set +e
  env FAKE_MODO="$modo" PSQL="bash $EU --psql-falso" "$@" bash "$RUNNER" >"$T/out" 2>&1
  local rc=$?
  set -e
  local ok=1
  if [ "$quer" = 0 ]; then [ "$rc" = 0 ] && grep -qxF "RESULTADO: OK (93/93)" "$T/out" || ok=0; fi
  if [ "$quer" = 1 ]; then [ "$rc" != 0 ] && ! grep -q "RESULTADO: OK" "$T/out" || ok=0; fi
  # Nenhum conteúdo de linha rejeitada vaza para a saída do runner.
  if grep -q "MARCADOR_SINTETICO\|99999" "$T/out"; then ok=0; fi
  if [ "$ok" = 1 ]; then
    echo "ok    $nome (rc=$rc)"
    pass=$((pass + 1))
  else
    echo "FALHA $nome (rc=$rc)"
    fail=$((fail + 1))
  fi
}
nao_chamou() {
  if [ ! -e "$FAKE_CHAMOU" ]; then
    echo "ok    $1: cliente não foi chamado"
    pass=$((pass + 1))
  else
    echo "FALHA $1: cliente foi chamado"
    fail=$((fail + 1))
  fi
}

caso 0 "controle positivo 93/93" valido
if grep -q -- "-v ON_ERROR_STOP=1" "$FAKE_ARGS" && grep -q -- "-X" "$FAKE_ARGS"; then
  echo "ok    runner força -X e ON_ERROR_STOP=1"
  pass=$((pass + 1))
else
  echo "FALHA runner não forçou ON_ERROR_STOP=1"
  fail=$((fail + 1))
fi
caso 1 "migration ausente" valido BVT_MIG="$T/nao-existe.sql"
nao_chamou "migration ausente"
caso 1 "rollback ausente" valido BVT_RB="$T/nao-existe.sql"
nao_chamou "rollback ausente"
caso 1 "suíte ausente" valido BVT_SUITE="$T/nao-existe.sql"
nao_chamou "suíte ausente"
caso 1 "migration vazia" valido BVT_MIG="$T/vazio.sql"
set +e
env FAKE_MODO=valido PSQL="bash $EU --psql-falso xvvymgurpchhlmbpjbgc" bash "$RUNNER" >"$T/out" 2>&1
rc=$?
set -e
if [ "$rc" != 0 ] && [ ! -e "$FAKE_CHAMOU" ]; then
  echo "ok    recusa ref de produção sem chamar o cliente (rc=$rc)"
  pass=$((pass + 1))
else
  echo "FALHA recusa ref de produção (rc=$rc)"
  fail=$((fail + 1))
fi
caso 1 "92 ok com TOTAL=92 (registro a menos)" ok-a-menos
caso 1 "94 ok com TOTAL=94 (registro a mais)" ok-a-mais
caso 1 "registro ok repetido" ok-repetido
caso 1 "linha FALHA" falha
caso 1 "linha fora do protocolo (não vaza)" fora-do-protocolo
caso 1 "stderr do cliente (não vaza)" stderr
caso 1 "registro ok fora do formato (não vaza)" ok-com-espaco
caso 1 "TOTAL ausente" total-ausente
caso 1 "TOTAL malformado (não reimprime)" total-malformado
caso 1 "TOTAL repetido" total-repetido
caso 1 "TOTAL com falhas" total-errado
caso 1 "psql sai com erro (só SQLSTATE)" psql-erro
caso 1 "marco ausente" marco-ausente
caso 1 "marco repetido" marco-repetido
caso 1 "marco fora de ordem" marco-fora-de-ordem

echo "TOTAL=$((pass + fail)) ok=$pass falhas=$fail"
[ "$fail" = 0 ] && [ "$((pass + fail))" = 25 ]
