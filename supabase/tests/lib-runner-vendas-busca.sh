# shellcheck shell=bash
# Biblioteca fail-closed dos runners da migration 20270328120000 (t_aef944a2). Só é carregada (source) por
# run-vendas-busca-nome-corretor.sh e run-bench-vendas-busca-nome-corretor.sh. Derivada de
# fabrica/kit-testes/runner-sql.sh, com regras mais estritas:
#   1. Entradas: cada arquivo (SQL e listas de chaves esperadas) precisa existir, ter conteúdo e ser LIDO de
#      verdade antes de o cliente ser chamado. O SQL é montado num arquivo temporário e cada leitura tem o
#      código conferido (nenhum `echo` final mascara falha de leitura).
#   2. Alvo: o PSQL não pode citar a ref de produção, e o PRIMEIRO comando da transação, antes de qualquer
#      DDL, é uma guarda que aborta (SQLSTATE BVT01) se o system_identifier do banco não for o autorizado
#      (padrão: homologação qvhyepwduhlgqwpgmpvh; banco descartável: ALVO_SYSID=<system_identifier>) ou se
#      a org fictícia de QA não existir.
#   3. Saída: stdout e stderr do cliente ficam separados. Com código 0, stderr precisa estar vazio. Todas as
#      linhas do stdout precisam estar no protocolo; o conjunto de chaves (e de células, no benchmark) tem de
#      ser EXATAMENTE o esperado, sem repetição; marcos exatos e na ordem; 1 linha TOTAL coerente.
#   4. Nada do cliente é impresso antes da validação. Se falhar, a tela mostra só contagens, prefixos de
#      chave conhecidos e um SQLSTATE quando a linha de erro é exatamente "ERROR: XXXXX" (nunca caminho,
#      texto ou linha bruta). Não há cópia da saída bruta.
set -euo pipefail
export LC_ALL=C

BVL_PROD_REF='xvvymgurpchhlmbpjbgc'
BVL_ALVO_HOMOLOG='7678069749886157684' # system_identifier da homologação (qvhyepwduhlgqwpgmpvh)
BVL_ORG_QA='00000000-0000-4000-8000-000000000001' # "Agência A (fictícia)"
BVL_CHAVE='^[A-Za-z0-9_:=/,.-]+$'

BVL_TMP="$(mktemp -d)"
trap 'rm -rf "$BVL_TMP"' EXIT

bvl_falha() { # $1 = texto FIXO do runner (nunca conteúdo do cliente ou caminho)
  echo "RESULTADO: FALHOU ($1)"
  exit 1
}

# Confere o alvo declarado e devolve a guarda SQL (1º comando da transação).
bvl_alvo() {
  local psql="${PSQL:-}"
  [ -n "$psql" ] || bvl_falha "defina PSQL (homologação ou banco descartável; nunca produção)"
  case "$psql" in *"$BVL_PROD_REF"*) bvl_falha "PSQL aponta para produção do ADM MAX" ;; esac
  BVL_ALVO="${ALVO_SYSID:-$BVL_ALVO_HOMOLOG}"
  [[ "$BVL_ALVO" =~ ^[0-9]{10,20}$ ]] || bvl_falha "ALVO_SYSID inválido"
}
bvl_guarda_sql() {
  cat <<SQL
DO \$bvl_guarda\$ BEGIN
  IF (SELECT system_identifier::text FROM pg_control_system()) IS DISTINCT FROM '$BVL_ALVO'
     OR NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = '$BVL_ORG_QA') THEN
    RAISE EXCEPTION USING ERRCODE = 'BVT01', MESSAGE = 'alvo nao autorizado';
  END IF;
END \$bvl_guarda\$;
\\echo [alvo autorizado ok]
SQL
}

# bvl_entrada <arquivo> <rótulo fixo>: existe, tem conteúdo e é legível de verdade (lê o arquivo inteiro).
bvl_entrada() {
  { [ -f "$1" ] && [ -s "$1" ]; } || bvl_falha "entrada $2 ausente ou vazia"
  cat -- "$1" >/dev/null 2>"$BVL_TMP/leitura.err" || bvl_falha "entrada $2 ilegível"
}

# bvl_anexa <arquivo> <rótulo> <destino>: tira BEGIN/COMMIT/ROLLBACK soltos e anexa; qualquer falha de
# leitura (grep rc>=2) ou filtro que não deixe nada (rc=1) encerra antes do cliente.
bvl_anexa() {
  local rc=0
  grep -v -E '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK|START TRANSACTION)[[:space:]]*;[[:space:]]*$' -- "$1" \
    >>"$3" 2>"$BVL_TMP/leitura.err" || rc=$?
  [ "$rc" -eq 0 ] || bvl_falha "leitura de $2 falhou ou ficou vazia"
}

# bvl_esperadas <arquivo> <rótulo> <n> <regex da linha> <saída ordenada>: lista fixa de chaves esperadas.
bvl_esperadas() {
  bvl_entrada "$1" "$2"
  local n
  n="$(grep -c '' -- "$1")" || bvl_falha "lista $2 ilegível"
  [ "$n" -eq "$3" ] || bvl_falha "lista $2 com $n linhas, esperado $3"
  local rc=0
  grep -q -v -E "$4" -- "$1" || rc=$?
  [ "$rc" -eq 1 ] || bvl_falha "lista $2 com linha fora do formato ou ilegível"
  sort -u -- "$1" >"$5"
  [ "$(grep -c '' "$5")" -eq "$3" ] || bvl_falha "lista $2 com chave repetida"
}

# bvl_roda <arquivo SQL montado>: chama o cliente com stdout/stderr separados. Saída: $BVL_OUT, $BVL_ERR.
bvl_roda() {
  BVL_OUT="$BVL_TMP/out"
  BVL_ERR="$BVL_TMP/err"
  local rc=0
  # shellcheck disable=SC2086
  $PSQL -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate <"$1" >"$BVL_OUT" 2>"$BVL_ERR" || rc=$?
  if [ "$rc" -ne 0 ]; then
    local cod
    cod="$(sed -n -E 's/^(psql:<stdin>:[0-9]+: )?(ERROR|ERRO): +([0-9A-Z]{5})$/\3/p' "$BVL_ERR" | head -1)"
    [[ "$cod" =~ ^[0-9A-Z]{5}$ ]] || cod="sem código"
    [[ "$rc" =~ ^[0-9]+$ ]] || rc="?"
    bvl_falha "cliente saiu com código $rc; SQLSTATE $cod"
  fi
  if [ -s "$BVL_ERR" ]; then
    echo "RUNNER: o cliente escreveu $(grep -c '' "$BVL_ERR") linha(s) no canal de erro (conteúdo omitido)"
    bvl_falha "canal de erro não vazio"
  fi
}

# Diagnósticos acumulados (só textos fixos e contagens).
BVL_ERROS=0
bvl_diag() {
  echo "RUNNER: $1"
  BVL_ERROS=$((BVL_ERROS + 1))
}

# bvl_marcos <marco> ...: as linhas "[... ok]" do stdout têm de ser exatamente estas, nesta ordem.
bvl_marcos() {
  local got want
  got="$( (grep -x -E '\[[a-z ]+ ok\]' "$BVL_OUT" || [ $? -eq 1 ]) | paste -sd'|')"
  want="$(printf '%s\n' "$@" | paste -sd'|')"
  [ "$got" = "$want" ] || bvl_diag "marcos diferentes do esperado (ausente, extra, repetido ou fora de ordem)"
}

# bvl_chaves <prefixo da linha: ok|FALHA> <sed de canonização> <saída ordenada>: extrai as chaves.
bvl_chaves() {
  (grep -E "^$1 " "$BVL_OUT" || [ $? -eq 1 ]) | cut -d' ' -f2- | sed -E "$2" | sort >"$3"
}

# bvl_mostra_falhas <arquivo de chaves FALHA> <lista esperada>: imprime só prefixos conhecidos.
bvl_mostra_falhas() {
  local k p
  cut -d: -f1 "$2" | sort -u >"$BVL_TMP/prefixos"
  while IFS= read -r k; do
    p="${k%%:*}"
    if grep -qxF -- "$p" "$BVL_TMP/prefixos"; then echo "FALHA $p"; else echo "FALHA (chave desconhecida)"; fi
  done <"$1"
}
