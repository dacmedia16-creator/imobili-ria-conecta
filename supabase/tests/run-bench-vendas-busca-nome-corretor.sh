#!/usr/bin/env bash
# Benchmark reproduzível (SPEC t_69cabf30 §11) da migration 20270328120000, numa ÚNICA transação desfeita:
#   guarda de alvo -> base de produção (rollback) -> prepara 725 vendas sintéticas + cópia da versão antiga
#   -> migration -> mede antiga x nova intercaladas (11 repetições + aquecimento) -> ROLLBACK.
# Mesmas regras fail-closed de lib-runner-vendas-busca.sh (alvo antes do DDL, entradas lidas antes do cliente,
# stderr separado e vazio, nada impresso antes da validação), e ainda:
#   - exatamente 50 linhas "bench", uma por célula de bench-vendas-busca-nome-corretor.celulas.txt
#     (2 RPCs x 5 perfis x 5 buscas), sem célula faltante, extra ou repetida;
#   - conjunto de chaves de asserção = bench-vendas-busca-nome-corretor.esperado.txt (84), cada uma uma vez,
#     e marcos exatos na ordem.
# 84 = 2 (preparo) + 20 (nome < 2 s: 2 RPCs x 5 perfis x 2 buscas por nome)
#      + 30 (sem piora > 10%: 2 RPCs x 5 perfis x 3 buscas de controle) + 30 (mesmo total nos controles) + 2.
# Perfis: admin sem/com Equipe, gestor sem/com Equipe, corretor.
# Exceção aceita (MAX Principal, 08/12/2026, só esta entrega): a chave
#   aceite_controle_sem_piora_10pct:lista:gestor:com_equipe:endereco
# pode vir como FALHA (≈ +11%, ≈ +11 ms). Ela é contada à parte e aparece no veredito como "OK com 1 exceção
# aceita"; qualquer outra FALHA, ou a exceção vindo com outra chave, reprova.
#
# Uso: PSQL="psql <conexão da homologação>" bash supabase/tests/run-bench-vendas-busca-nome-corretor.sh
#      Só roda na homologação (qvhyepwduhlgqwpgmpvh); qualquer outro banco é recusado antes do DDL.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
# shellcheck source=lib-runner-vendas-busca.sh
. "$HERE/lib-runner-vendas-busca.sh"

ESPERADO=84
N_CELULAS=50
EXCECAO='aceite_controle_sem_piora_10pct:lista:gestor:com_equipe:endereco'
MIG="$ROOT/supabase/migrations/20270328120000_vendas_busca_nome_corretor.sql"
RB="$ROOT/docs/sql/rollback/20270328120000_vendas_busca_nome_corretor.rollback.sql"
BENCH="$HERE/bench-vendas-busca-nome-corretor.sql"
CHAVES="$HERE/bench-vendas-busca-nome-corretor.esperado.txt"
CELULAS="$HERE/bench-vendas-busca-nome-corretor.celulas.txt"
# Só para a prova do próprio runner: troca os arquivos de entrada.
MIG="${BVB_MIG:-$MIG}"
RB="${BVB_RB:-$RB}"
BENCH="${BVB_BENCH:-$BENCH}"
CHAVES="${BVB_CHAVES:-$CHAVES}"
CELULAS="${BVB_CELULAS:-$CELULAS}"
MARCOS=('[alvo autorizado ok]' '[base producao ok]' '[preparo ok]' '[migration ok]' '[medida ok]')

bvl_alvo
bvl_entrada "$MIG" migration
bvl_entrada "$RB" rollback
bvl_entrada "$BENCH" benchmark
bvl_esperadas "$CHAVES" "de chaves" "$ESPERADO" "$BVL_CHAVE" "$BVL_TMP/esperado"
bvl_esperadas "$CELULAS" "de células" "$N_CELULAS" '^(lista|fila) [a-z]+ (com|sem)_equipe [a-z0-9_]+$' \
  "$BVL_TMP/celulas"

SQL="$BVL_TMP/entrada.sql"
{
  echo "BEGIN;"
  bvl_guarda_sql
  echo "SET LOCAL lock_timeout = '20s';"
  echo "SET LOCAL client_min_messages = warning;"
  echo "ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS midia_outro_detalhe text;"
} >"$SQL"
bvl_anexa "$RB" rollback "$SQL"
printf '%s\n' "\\echo ${MARCOS[1]}" "\\set bvb_fase prep" >>"$SQL"
bvl_anexa "$BENCH" benchmark "$SQL"
printf '%s\n' "\\echo ${MARCOS[2]}" >>"$SQL"
bvl_anexa "$MIG" migration "$SQL"
printf '%s\n' "\\echo ${MARCOS[3]}" "\\set bvb_fase medir" >>"$SQL"
bvl_anexa "$BENCH" benchmark "$SQL"
printf '%s\n' "\\echo ${MARCOS[4]}" "ROLLBACK;" >>"$SQL"

bvl_roda "$SQL"

BENCH_RE='bench (lista|fila) [a-z]+ (com|sem)_equipe [a-z0-9_]+ antes_ms=[0-9]+(\.[0-9]+)? depois_ms=[0-9]+(\.[0-9]+)? var=-?[0-9]+% total=[0-9]+/[0-9]+'
PROTO="^(\\[[a-z ]+ ok\\]|$BENCH_RE|ok [A-Za-z0-9_:=/,.-]+|FALHA [A-Za-z0-9_:=/,.-]+|TOTAL=[0-9]+ ok=[0-9]+ falhas=[0-9]+|)\$"
fora="$(grep -c -v -E "$PROTO" "$BVL_OUT" || [ $? -eq 1 ])"
[ "${fora:-0}" -eq 0 ] || bvl_diag "$fora linha(s) fora do protocolo (conteúdo omitido)"
bvl_marcos "${MARCOS[@]}"

# Células de medição: exatamente as 50 esperadas, uma linha cada.
(grep -E "^$BENCH_RE\$" "$BVL_OUT" || [ $? -eq 1 ]) | cut -d' ' -f2-5 | sort >"$BVL_TMP/cel"
n_cel="$(grep -c '' "$BVL_TMP/cel" || [ $? -eq 1 ])"
c_rep="$(uniq -d "$BVL_TMP/cel" | grep -c '' || [ $? -eq 1 ])"
c_faltam="$(comm -23 "$BVL_TMP/celulas" "$BVL_TMP/cel" | grep -c '' || [ $? -eq 1 ])"
c_extras="$(sort -u "$BVL_TMP/cel" | comm -13 "$BVL_TMP/celulas" - | grep -c '' || [ $? -eq 1 ])"
[ "${n_cel:-0}" -eq "$N_CELULAS" ] || bvl_diag "linhas de medição=${n_cel:-0}, esperado $N_CELULAS"
[ "${c_rep:-0}" -eq 0 ] || bvl_diag "${c_rep} célula(s) de medição repetida(s)"
[ "${c_faltam:-0}" -eq 0 ] || bvl_diag "${c_faltam} célula(s) de medição faltante(s)"
[ "${c_extras:-0}" -eq 0 ] || bvl_diag "${c_extras} célula(s) de medição desconhecida(s)"

# Chaves de asserção (ok + FALHA) = conjunto esperado; só a exceção aceita pode vir como FALHA.
CANON='s/:[0-9]+(\.[0-9]+)?ms$/:Nms/'
bvl_chaves ok "$CANON" "$BVL_TMP/ok"
bvl_chaves FALHA "$CANON" "$BVL_TMP/falha"
sort "$BVL_TMP/ok" "$BVL_TMP/falha" >"$BVL_TMP/todas"
n_todas="$(grep -c '' "$BVL_TMP/todas" || [ $? -eq 1 ])"
n_rep="$(uniq -d "$BVL_TMP/todas" | grep -c '' || [ $? -eq 1 ])"
n_faltam="$(comm -23 "$BVL_TMP/esperado" "$BVL_TMP/todas" | grep -c '' || [ $? -eq 1 ])"
n_extras="$(sort -u "$BVL_TMP/todas" | comm -13 "$BVL_TMP/esperado" - | grep -c '' || [ $? -eq 1 ])"
[ "${n_rep:-0}" -eq 0 ] || bvl_diag "${n_rep} chave(s) repetida(s)"
[ "${n_faltam:-0}" -eq 0 ] || bvl_diag "${n_faltam} chave(s) esperada(s) ausente(s)"
[ "${n_extras:-0}" -eq 0 ] || bvl_diag "${n_extras} chave(s) desconhecida(s)"
[ "${n_todas:-0}" -eq "$ESPERADO" ] || bvl_diag "registros=${n_todas:-0}, esperado $ESPERADO"
n_falha="$(grep -c '' "$BVL_TMP/falha" || [ $? -eq 1 ])"
n_falha_outras="$(grep -v -x -F -- "$EXCECAO" "$BVL_TMP/falha" | grep -c '' || [ $? -eq 1 ])"
n_exc=$((${n_falha:-0} - ${n_falha_outras:-0}))
[ "${n_falha_outras:-0}" -eq 0 ] || bvl_diag "${n_falha_outras} asserção(ões) com FALHA fora da exceção aceita"
n_ok="$(grep -c '' "$BVL_TMP/ok" || [ $? -eq 1 ])"
n_total="$(grep -c -E '^TOTAL=' "$BVL_OUT" || [ $? -eq 1 ])"
if [ "${n_total:-0}" -ne 1 ] || ! grep -qxF "TOTAL=$ESPERADO ok=${n_ok:-0} falhas=${n_falha:-0}" "$BVL_OUT"; then
  bvl_diag "linha TOTAL ausente, repetida ou incoerente com os registros (linhas TOTAL: ${n_total:-0})"
fi

if [ "$BVL_ERROS" -ne 0 ]; then
  bvl_mostra_falhas "$BVL_TMP/falha" "$BVL_TMP/esperado"
  bvl_falha "$BVL_ERROS verificação(ões) do runner"
fi
grep -E "^(\\[[a-z ]+ ok\\]|$BENCH_RE|ok [A-Za-z0-9_:=/,.-]+|TOTAL=[0-9]+ ok=[0-9]+ falhas=[0-9]+)\$" "$BVL_OUT"
if [ "$n_exc" -eq 1 ]; then
  echo "EXCECAO_ACEITA $EXCECAO"
  echo "RESULTADO: OK com 1 exceção aceita ($((ESPERADO - 1))/$ESPERADO + exceção §11)"
else
  echo "RESULTADO: OK ($ESPERADO/$ESPERADO)"
fi
