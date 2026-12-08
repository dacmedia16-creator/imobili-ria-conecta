#!/usr/bin/env bash
# Prova que run-vendas-busca-nome-corretor.sh FALHA DE VERDADE (no espírito do fabrica/kit-testes/testar-kit.sh).
# Usa um psql FALSO (este arquivo, modo "--psql-falso") que lê o SQL do stdin, confere que a guarda de alvo vem
# antes de qualquer DDL e devolve uma saída montada para cada caso. Não toca banco. Cada sabotagem é isolada,
# com o controle positivo antes. Em todo caso que deve falhar exige: código != 0, nenhuma linha "ok ...",
# nenhum "RESULTADO: OK" e nenhum marcador sintético, caminho ou texto do cliente na saída do runner.
# Uso: bash supabase/tests/run-vendas-busca-nome-corretor.prova.sh   (esperado: TOTAL=48 ok=48 falhas=0)
set -euo pipefail
export LC_ALL=C

if [ "${1:-}" = "--psql-falso" ]; then
  shift
  : >"$FAKE_CHAMOU"
  printf '%s\n' "$*" >"$FAKE_ARGS"
  cat >"$FAKE_SQL"
  # A guarda tem de ser o 1º comando após o BEGIN e vir antes de qualquer DDL.
  g="$(awk '/bvl_guarda/ {print NR; exit}' "$FAKE_SQL")"
  d="$(awk '/^[[:space:]]*(ALTER|CREATE|DROP|INSERT|UPDATE|DELETE)/ {print NR; exit}' "$FAKE_SQL")"
  if [ -n "$g" ] && [ -n "$d" ] && [ "$g" -lt "$d" ] && [ "$(sed -n 1p "$FAKE_SQL")" = "BEGIN;" ] && [ "$g" -eq 2 ]; then
    echo guarda-antes >"$FAKE_GUARDA"
  else
    echo guarda-fora >"$FAKE_GUARDA"
  fi
  case "$FAKE_MODO" in
    alvo-recusado) echo "psql:<stdin>:3: ERROR:  BVT01" >&2; exit 3 ;;
    caminho-erro) echo "psql:/root/segredo/MARCADOR_SINTETICO.sql:12: ERROR:  42703" >&2; exit 3 ;;
    psql-erro) echo "psql:<stdin>:120: ERROR:  42703: MARCADOR_SINTETICO coluna x" >&2; exit 3 ;;
  esac
  m=("[alvo autorizado ok]" "[base producao ok]" "[antes ok]" "[migration ok]" "[depois ok]" "[rollback ok]" "[reaplicada ok]")
  case "$FAKE_MODO" in
    marco-ausente) m[4]="" ;;
    marco-fora-de-ordem) m[1]="[antes ok]"; m[2]="[base producao ok]" ;;
    marco-extra) m[3]="[migration ok]
[extra ok]" ;;
    marco-repetido) m[2]="[antes ok]
[antes ok]" ;;
  esac
  [ -z "${FAKE_LEGADO:-}" ] || m[0]=""  # só no controle com o runner antigo (protocolo sem guarda)
  for i in 0 1 2 3 4 5; do [ -z "${m[$i]}" ] || echo "${m[$i]}"; done
  mapfile -t K < <(sed 's/vendas_org=N$/vendas_org=18/' "$FAKE_CHAVES")
  n=${#K[@]}
  case "$FAKE_MODO" in
    ok-a-menos) unset 'K[5]'; n=$((n - 1)) ;;
    ok-a-mais) K+=("ok_extra_sintetico"); n=$((n + 1)) ;;
    ok-repetido) K[6]="${K[5]}" ;;
    chave-desconhecida) K[7]="chave_desconhecida_sintetica" ;;
  esac
  for k in "${K[@]}"; do
    # ok-no-stderr: um único registro vai para o canal de erro; o TOTAL continua 93.
    if [ "$FAKE_MODO" = ok-no-stderr ] && [ "$k" = "${K[3]}" ]; then echo "ok $k" >&2; continue; fi
    echo "ok $k"
    echo ""
  done
  case "$FAKE_MODO" in
    falha) echo "FALHA ${K[0]}" ;;
    falha-desconhecida) echo "FALHA MARCADOR_SINTETICO_99999" ;;
    fora-do-protocolo) echo "NOTICE: MARCADOR_SINTETICO Fulano 15 99999-0000" ;;
    stderr) echo "WARNING: MARCADOR_SINTETICO" >&2 ;;
    ok-com-espaco) echo "ok MARCADOR_SINTETICO com espaco" ;;
  esac
  case "$FAKE_MODO" in
    total-ausente) ;;
    total-malformado) echo "TOTAL=MARCADOR_SINTETICO" ;;
    total-repetido) echo "TOTAL=$n ok=$n falhas=0"; echo "TOTAL=$n ok=$n falhas=0" ;;
    total-errado) echo "TOTAL=93 ok=92 falhas=1" ;;
    ok-a-menos | ok-a-mais) echo "TOTAL=$n ok=$n falhas=0" ;;
    *) echo "TOTAL=93 ok=93 falhas=0" ;;
  esac
  [ -z "${m[6]}" ] || echo "${m[6]}"
  exit 0
fi

HERE="$(cd "$(dirname "$0")" && pwd)"
RUNNER="$HERE/run-vendas-busca-nome-corretor.sh"
EU="$HERE/$(basename "$0")"
CHAVES_REAIS="$HERE/vendas-busca-nome-corretor.esperado.txt"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
export FAKE_CHAMOU="$T/chamou" FAKE_ARGS="$T/args" FAKE_SQL="$T/sql" FAKE_GUARDA="$T/guarda" FAKE_CHAVES="$CHAVES_REAIS"
: >"$T/vazio.sql"
printf 'BEGIN;\nCOMMIT;\n' >"$T/so-transacao.sql"
head -n 92 "$CHAVES_REAIS" >"$T/chaves-92.txt"
{ head -n 92 "$CHAVES_REAIS"; head -n 1 "$CHAVES_REAIS"; } >"$T/chaves-repetida.txt"
{ head -n 92 "$CHAVES_REAIS"; echo "chave com espaco"; } >"$T/chaves-formato.txt"
# Arquivo regular, com tamanho, mas que nem o root consegue ler (sysfs, só escrita).
ILEGIVEL=""
for f in /sys/bus/pci/rescan /sys/kernel/uevent_helper_nao_existe; do
  if [ -f "$f" ] && [ -s "$f" ] && ! cat "$f" >/dev/null 2>&1; then ILEGIVEL="$f"; break; fi
done
pass=0
fail=0
registra() { # registra <0|1 passou> <nome>
  if [ "$1" = 1 ]; then
    echo "ok    $2"
    pass=$((pass + 1))
  else
    echo "FALHA $2"
    fail=$((fail + 1))
  fi
}
# caso <rc esperado 0|1> <nome> <modo do psql falso> [VAR=valor ...]
caso() {
  local quer="$1" nome="$2" modo="$3"
  shift 3
  rm -f "$FAKE_CHAMOU" "$FAKE_GUARDA"
  set +e
  env FAKE_MODO="$modo" PSQL="bash $EU --psql-falso" "$@" bash "$RUNNER" >"$T/out" 2>"$T/err"
  local rc=$?
  set -e
  local ok=1
  if [ "$quer" = 0 ]; then
    [ "$rc" = 0 ] && grep -qxF "RESULTADO: OK (93/93)" "$T/out" && [ "$(grep -c '^ok ' "$T/out")" = 93 ] || ok=0
  else
    [ "$rc" = 1 ] || ok=0
    ! grep -q "RESULTADO: OK" "$T/out" "$T/err" || ok=0
    ! grep -q -E '^ok ' "$T/out" "$T/err" || ok=0
    grep -q -E '^RESULTADO: FALHOU' "$T/out" || ok=0
  fi
  # Nada do cliente vaza: marcador, telefone sintético, caminho ou texto de erro.
  if grep -q -E 'MARCADOR_SINTETICO|99999|segredo|/root/|<stdin>|coluna x|chave_desconhecida|ok_extra' "$T/out" "$T/err"; then ok=0; fi
  registra "$ok" "$nome (rc=$rc)"
}
nao_chamou() { if [ ! -e "$FAKE_CHAMOU" ]; then registra 1 "$1: cliente não foi chamado"; else registra 0 "$1: cliente foi chamado"; fi; }

# Controle positivo e forma da chamada.
caso 0 "controle positivo 93/93" valido
registra "$(grep -q -- "-v ON_ERROR_STOP=1" "$FAKE_ARGS" && grep -q -- "-X" "$FAKE_ARGS" && echo 1 || echo 0)" "runner força -X e ON_ERROR_STOP=1"
registra "$([ -f "$FAKE_GUARDA" ] && [ "$(cat "$FAKE_GUARDA")" = guarda-antes ] && echo 1 || echo 0)" "guarda de alvo é o 1º comando, antes de qualquer DDL"

# Entradas: ausente, vazia, só BEGIN/COMMIT (filtro deixa nada) e ilegível -> cliente nem é chamado.
for v in BVT_MIG BVT_RB BVT_SUITE BVT_CHAVES; do
  caso 1 "$v ausente" valido "$v=$T/nao-existe.sql"
  nao_chamou "$v ausente"
done
caso 1 "migration vazia" valido BVT_MIG="$T/vazio.sql"
nao_chamou "migration vazia"
caso 1 "suíte só com BEGIN/COMMIT (leitura filtrada vazia)" valido BVT_SUITE="$T/so-transacao.sql"
nao_chamou "suíte só com BEGIN/COMMIT"
if [ -n "$ILEGIVEL" ]; then
  caso 1 "migration ilegível" valido BVT_MIG="$ILEGIVEL"
  nao_chamou "migration ilegível"
else
  registra 0 "sem arquivo ilegível disponível para a prova"
  registra 0 "sem arquivo ilegível disponível para a prova (cliente)"
fi
caso 1 "lista de chaves com 92 linhas" valido BVT_CHAVES="$T/chaves-92.txt"
caso 1 "lista de chaves com repetida" valido BVT_CHAVES="$T/chaves-repetida.txt"
caso 1 "lista de chaves fora do formato" valido BVT_CHAVES="$T/chaves-formato.txt"

# Alvo: ref de produção e ALVO_SYSID inválido recusados sem cliente; banco errado recusado pela guarda.
rm -f "$FAKE_CHAMOU"
set +e
env FAKE_MODO=valido PSQL="bash $EU --psql-falso xvvymgurpchhlmbpjbgc" bash "$RUNNER" >"$T/out" 2>&1
rc=$?
set -e
registra "$([ "$rc" = 1 ] && [ ! -e "$FAKE_CHAMOU" ] && ! grep -q 'RESULTADO: OK' "$T/out" && echo 1 || echo 0)" "recusa ref de produção sem chamar o cliente (rc=$rc)"
caso 1 "PSQL vazio (alvo ausente)" valido PSQL=""
nao_chamou "PSQL vazio"
# Não há modo descartável: uma variável de alvo (antiga ALVO_SYSID) não muda a guarda, que segue com o
# system_identifier FIXO da homologação e nenhum outro.
caso 0 "ALVO_SYSID informado é ignorado (positivo)" valido ALVO_SYSID="1111111111111111111"
registra "$(grep -qF "IS DISTINCT FROM '7678069749886157684' THEN" "$FAKE_SQL" && ! grep -q '1111111111111111111' "$FAKE_SQL" && ! grep -q 'organizations' "$FAKE_SQL" && echo 1 || echo 0)" "guarda só com o system_identifier fixo da homologação"
caso 1 "banco não autorizado (guarda BVT01)" alvo-recusado
registra "$(grep -qxF 'RESULTADO: FALHOU (cliente saiu com código 3; SQLSTATE BVT01)' "$T/out" && echo 1 || echo 0)" "guarda mostra só o SQLSTATE BVT01"

# Saída do cliente.
caso 1 "1 ok só no stderr (TOTAL inalterado)" ok-no-stderr
caso 1 "chave desconhecida no formato permitido, TOTAL válido" chave-desconhecida
caso 1 "erro com caminho (não vaza)" caminho-erro
caso 1 "marco extra" marco-extra
caso 1 "marco ausente" marco-ausente
caso 1 "marco repetido" marco-repetido
caso 1 "marco fora de ordem" marco-fora-de-ordem
caso 1 "92 ok com TOTAL=92 (registro a menos)" ok-a-menos
caso 1 "94 ok com TOTAL=94 (registro a mais)" ok-a-mais
caso 1 "registro ok repetido" ok-repetido
caso 1 "linha FALHA de chave conhecida" falha
caso 1 "linha FALHA de chave desconhecida (não vaza)" falha-desconhecida
caso 1 "linha fora do protocolo (não vaza)" fora-do-protocolo
caso 1 "stderr do cliente com código 0 (não vaza)" stderr
caso 1 "registro ok fora do formato (não vaza)" ok-com-espaco
caso 1 "TOTAL ausente" total-ausente
caso 1 "TOTAL malformado (não reimprime)" total-malformado
caso 1 "TOTAL repetido" total-repetido
caso 1 "TOTAL com falhas" total-errado
caso 1 "psql sai com erro (só SQLSTATE)" psql-erro
caso 0 "controle positivo de novo (nada ficou sujo)" valido

echo "TOTAL=$((pass + fail)) ok=$pass falhas=$fail"
[ "$fail" = 0 ] && [ "$((pass + fail))" = 48 ]
