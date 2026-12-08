#!/usr/bin/env bash
# Prova que run-bench-vendas-busca-nome-corretor.sh FALHA DE VERDADE. Mesmo método da prova do runner funcional:
# psql FALSO (este arquivo, "--psql-falso"), sem banco; cada sabotagem isolada, controle positivo antes e depois.
# Em todo caso que deve falhar exige: código 1, nenhuma linha "ok ..." ou "bench ...", nenhum "RESULTADO: OK"
# e nenhum marcador sintético, caminho ou texto do cliente na saída.
# Uso: bash supabase/tests/run-bench-vendas-busca-nome-corretor.prova.sh   (esperado: TOTAL=42 ok=42 falhas=0)
set -euo pipefail
export LC_ALL=C

if [ "${1:-}" = "--psql-falso" ]; then
  shift
  : >"$FAKE_CHAMOU"
  printf '%s\n' "$*" >"$FAKE_ARGS"
  cat >"$FAKE_SQL"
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
  esac
  m=("[alvo autorizado ok]" "[base producao ok]" "[preparo ok]" "[migration ok]" "[medida ok]")
  case "$FAKE_MODO" in
    marco-extra) m[3]="[migration ok]
[extra ok]" ;;
    marco-ausente) m[2]="" ;;
  esac
  [ -z "${FAKE_LEGADO:-}" ] || m[0]=""  # só no controle com o runner antigo (protocolo sem guarda)
  for i in 0 1 2 3; do [ -z "${m[$i]}" ] || echo "${m[$i]}"; done
  mapfile -t C <"$FAKE_CELULAS"
  case "$FAKE_MODO" in
    celula-faltante) unset 'C[10]' ;;
    celula-repetida) C[11]="${C[10]}" ;;
    celula-desconhecida) C[12]="lista admin sem_equipe nome3_x" ;;
    sem-medicao) C=() ;;
  esac
  for c in "${C[@]}"; do echo "bench $c antes_ms=100.0 depois_ms=101.0 var=1% total=7/7"; done
  [ "$FAKE_MODO" != celula-fora-formato ] || echo "bench lista admin sem_equipe nula antes_ms=MARCADOR_SINTETICO"
  mapfile -t K < <(sed 's/:Nms$/:123.4ms/' "$FAKE_CHAVES")
  EXC='aceite_controle_sem_piora_10pct:lista:gestor:com_equipe:endereco'
  OUTRA='aceite_controle_sem_piora_10pct:fila:admin:com_equipe:codigo'
  nf=0
  for k in "${K[@]}"; do
    if [ "$FAKE_MODO" = excecao ] && [ "$k" = "$EXC" ]; then echo "FALHA $k"; nf=1; continue; fi
    if [ "$FAKE_MODO" = falha-outra ] && [ "$k" = "$OUTRA" ]; then echo "FALHA $k"; nf=1; continue; fi
    if [ "$FAKE_MODO" = ok-no-stderr ] && [ "$k" = "${K[3]}" ]; then echo "ok $k" >&2; continue; fi
    if [ "$FAKE_MODO" = chave-desconhecida ] && [ "$k" = "${K[7]}" ]; then echo "ok chave_desconhecida_sintetica"; continue; fi
    if [ "$FAKE_MODO" = ok-repetido ] && [ "$k" = "${K[6]}" ]; then echo "ok ${K[5]}"; continue; fi
    echo "ok $k"
  done
  [ "$FAKE_MODO" != stderr ] || echo "WARNING: MARCADOR_SINTETICO" >&2
  case "$FAKE_MODO" in
    total-errado) echo "TOTAL=84 ok=83 falhas=1" ;;
    total-ausente) ;;
    *) echo "TOTAL=84 ok=$((84 - nf)) falhas=$nf" ;;
  esac
  [ -z "${m[4]}" ] || echo "${m[4]}"
  exit 0
fi

HERE="$(cd "$(dirname "$0")" && pwd)"
RUNNER="$HERE/run-bench-vendas-busca-nome-corretor.sh"
EU="$HERE/$(basename "$0")"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
export FAKE_CHAMOU="$T/chamou" FAKE_ARGS="$T/args" FAKE_SQL="$T/sql" FAKE_GUARDA="$T/guarda"
export FAKE_CHAVES="$HERE/bench-vendas-busca-nome-corretor.esperado.txt"
export FAKE_CELULAS="$HERE/bench-vendas-busca-nome-corretor.celulas.txt"
: >"$T/vazio.sql"
printf 'BEGIN;\nCOMMIT;\n' >"$T/so-transacao.sql"
head -n 49 "$FAKE_CELULAS" >"$T/celulas-49.txt"
ILEGIVEL=""
for f in /sys/bus/pci/rescan; do
  if [ -f "$f" ] && [ -s "$f" ] && ! cat "$f" >/dev/null 2>&1; then ILEGIVEL="$f"; fi
done
pass=0
fail=0
registra() {
  if [ "$1" = 1 ]; then echo "ok    $2"; pass=$((pass + 1)); else echo "FALHA $2"; fail=$((fail + 1)); fi
}
caso() { # caso <0|1|e> <nome> <modo> [VAR=valor ...]   (e = passa com a exceção aceita)
  local quer="$1" nome="$2" modo="$3"
  shift 3
  rm -f "$FAKE_CHAMOU" "$FAKE_GUARDA"
  set +e
  env FAKE_MODO="$modo" PSQL="bash $EU --psql-falso" "$@" bash "$RUNNER" >"$T/out" 2>"$T/err"
  local rc=$?
  set -e
  local ok=1
  case "$quer" in
    0) [ "$rc" = 0 ] && grep -qxF "RESULTADO: OK (84/84)" "$T/out" && [ "$(grep -c '^bench ' "$T/out")" = 50 ] || ok=0 ;;
    e) [ "$rc" = 0 ] && grep -qxF "RESULTADO: OK com 1 exceção aceita (83/84 + exceção §11)" "$T/out" \
         && grep -qxF "EXCECAO_ACEITA aceite_controle_sem_piora_10pct:lista:gestor:com_equipe:endereco" "$T/out" || ok=0 ;;
    1) [ "$rc" = 1 ] || ok=0
       ! grep -q "RESULTADO: OK" "$T/out" "$T/err" || ok=0
       ! grep -q -E '^(ok|bench) ' "$T/out" "$T/err" || ok=0
       grep -q -E '^RESULTADO: FALHOU' "$T/out" || ok=0 ;;
  esac
  if grep -q -E 'MARCADOR_SINTETICO|segredo|/root/|<stdin>|chave_desconhecida|nome3_x' "$T/out" "$T/err"; then ok=0; fi
  registra "$ok" "$nome (rc=$rc)"
}
nao_chamou() { if [ ! -e "$FAKE_CHAMOU" ]; then registra 1 "$1: cliente não foi chamado"; else registra 0 "$1: cliente foi chamado"; fi; }

caso 0 "controle positivo 84/84 e 50 células" valido
registra "$(grep -q -- "-v ON_ERROR_STOP=1" "$FAKE_ARGS" && grep -q -- "-X" "$FAKE_ARGS" && echo 1 || echo 0)" "runner força -X e ON_ERROR_STOP=1"
registra "$([ -f "$FAKE_GUARDA" ] && [ "$(cat "$FAKE_GUARDA")" = guarda-antes ] && echo 1 || echo 0)" "guarda de alvo é o 1º comando, antes de qualquer DDL"
caso e "exceção §11 aceita (só a chave autorizada)" excecao

for v in BVB_MIG BVB_RB BVB_BENCH BVB_CHAVES BVB_CELULAS; do
  caso 1 "$v ausente" valido "$v=$T/nao-existe.sql"
  nao_chamou "$v ausente"
done
caso 1 "benchmark vazio" valido BVB_BENCH="$T/vazio.sql"
caso 1 "migration só com BEGIN/COMMIT (leitura filtrada vazia)" valido BVB_MIG="$T/so-transacao.sql"
nao_chamou "migration só com BEGIN/COMMIT"
if [ -n "$ILEGIVEL" ]; then
  caso 1 "rollback ilegível" valido BVB_RB="$ILEGIVEL"
  nao_chamou "rollback ilegível"
else
  registra 0 "sem arquivo ilegível disponível"; registra 0 "sem arquivo ilegível disponível (cliente)"
fi
caso 1 "lista de células com 49" valido BVB_CELULAS="$T/celulas-49.txt"

rm -f "$FAKE_CHAMOU"
set +e
env FAKE_MODO=valido PSQL="bash $EU --psql-falso xvvymgurpchhlmbpjbgc" bash "$RUNNER" >"$T/out" 2>&1
rc=$?
set -e
registra "$([ "$rc" = 1 ] && [ ! -e "$FAKE_CHAMOU" ] && ! grep -q 'RESULTADO: OK' "$T/out" && echo 1 || echo 0)" "recusa ref de produção sem chamar o cliente (rc=$rc)"
caso 1 "banco não autorizado (guarda BVT01)" alvo-recusado
caso 1 "PSQL vazio (alvo ausente)" valido PSQL=""
nao_chamou "PSQL vazio"
caso 0 "ALVO_SYSID informado é ignorado (positivo)" valido ALVO_SYSID="1111111111111111111"
registra "$(grep -qF "IS DISTINCT FROM '7678069749886157684' THEN" "$FAKE_SQL" && ! grep -q '1111111111111111111' "$FAKE_SQL" && ! grep -q 'organizations' "$FAKE_SQL" && echo 1 || echo 0)" "guarda só com o system_identifier fixo da homologação"

caso 1 "zero linhas de medição com TOTAL=84 ok=84" sem-medicao
caso 1 "célula faltante" celula-faltante
caso 1 "célula repetida" celula-repetida
caso 1 "célula desconhecida (não vaza)" celula-desconhecida
caso 1 "linha bench fora do formato (não vaza)" celula-fora-formato
caso 1 "1 ok só no stderr (TOTAL inalterado)" ok-no-stderr
caso 1 "chave desconhecida no formato permitido, TOTAL válido" chave-desconhecida
caso 1 "chave ok repetida" ok-repetido
caso 1 "FALHA fora da exceção aceita" falha-outra
caso 1 "erro com caminho (não vaza)" caminho-erro
caso 1 "stderr do cliente com código 0 (não vaza)" stderr
caso 1 "marco extra" marco-extra
caso 1 "marco ausente" marco-ausente
caso 1 "TOTAL incoerente" total-errado
caso 1 "TOTAL ausente" total-ausente
caso 0 "controle positivo de novo" valido

echo "TOTAL=$((pass + fail)) ok=$pass falhas=$fail"
[ "$fail" = 0 ] && [ "$((pass + fail))" = 42 ]
