#!/usr/bin/env bash
# Busca de Vendas pelo nome do corretor (migration 20270328120000, t_aef944a2). Derivado do
# fabrica/kit-testes/runner-sql.sh, numa ÚNICA transação desfeita:
#   guarda de alvo -> base de produção (rollback) -> fase antes -> migration -> fase depois -> rollback
#   -> fase rollback -> reaplica a migration -> ROLLBACK.  Nada fica gravado.
# Na homologação faltam a coluna sales.midia_outro_detalhe (20270213120000) e os corpos atuais: o runner
# cria a coluna e instala os corpos de produção DENTRO da transação.
#
# Regras fail-closed em lib-runner-vendas-busca.sh (código 1 e nenhuma linha "RESULTADO: OK" se):
#   - qualquer entrada (migration, rollback, suíte, lista de chaves) faltar, estiver vazia ou ilegível;
#   - o alvo não for a homologação (ref de produção no PSQL; ou, já no banco, system_identifier diferente do
#     fixo da homologação) -> a guarda é o 1º comando, antes de qualquer DDL. Não há modo descartável;
#   - o cliente sair != 0, ou escrever QUALQUER coisa no canal de erro;
#   - houver linha fora do protocolo, linha FALHA, chave ok ausente, extra, desconhecida ou repetida
#     (o conjunto tem de ser exatamente vendas-busca-nome-corretor.esperado.txt, 93 chaves), TOTAL diferente
#     de "TOTAL=93 ok=93 falhas=0" ou repetido, ou marcos diferentes dos 7 esperados na ordem.
# Nada do cliente é impresso antes da validação; em falha, só contagens e prefixos conhecidos.
#
# Uso: PSQL="psql <conexão da homologação>" bash supabase/tests/run-vendas-busca-nome-corretor.sh
#      Só roda na homologação (qvhyepwduhlgqwpgmpvh); qualquer outro banco é recusado antes do DDL.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
# shellcheck source=lib-runner-vendas-busca.sh
. "$HERE/lib-runner-vendas-busca.sh"

# 93 = 2 (fase antes) + 86 (fase depois: 9 usuários x 2 RPCs x 2 [neutras e oráculo] = 36, + 9 [fila = lista]
#      + 41 casos fixos) + 5 (fase rollback). Lista exata das chaves no arquivo .esperado.txt.
ESPERADO=93
MIG="$ROOT/supabase/migrations/20270328120000_vendas_busca_nome_corretor.sql"
RB="$ROOT/docs/sql/rollback/20270328120000_vendas_busca_nome_corretor.rollback.sql"
SUITE="$HERE/vendas_busca_nome_corretor.sql"
CHAVES="$HERE/vendas-busca-nome-corretor.esperado.txt"
# Só para a prova do próprio runner (run-vendas-busca-nome-corretor.prova.sh): troca os arquivos de entrada.
MIG="${BVT_MIG:-$MIG}"
RB="${BVT_RB:-$RB}"
SUITE="${BVT_SUITE:-$SUITE}"
CHAVES="${BVT_CHAVES:-$CHAVES}"
MARCOS=('[alvo autorizado ok]' '[base producao ok]' '[antes ok]' '[migration ok]' '[depois ok]' '[rollback ok]'
  '[reaplicada ok]')

# 1) Alvo e entradas, antes de chamar o cliente.
bvl_alvo
bvl_entrada "$MIG" migration
bvl_entrada "$RB" rollback
bvl_entrada "$SUITE" suíte
bvl_esperadas "$CHAVES" "de chaves" "$ESPERADO" "$BVL_CHAVE" "$BVL_TMP/esperado"

# 2) Monta o SQL num arquivo, conferindo cada leitura.
SQL="$BVL_TMP/entrada.sql"
{
  echo "BEGIN;"
  bvl_guarda_sql
  echo "SET LOCAL lock_timeout = '20s';"
  echo "SET LOCAL client_min_messages = warning;"
  echo "ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS midia_outro_detalhe text;"
} >"$SQL"
bvl_anexa "$RB" rollback "$SQL"
printf '%s\n' "\\echo ${MARCOS[1]}" "\\set bvt_fase antes" >>"$SQL"
bvl_anexa "$SUITE" suíte "$SQL"
printf '%s\n' "\\echo ${MARCOS[2]}" >>"$SQL"
bvl_anexa "$MIG" migration "$SQL"
printf '%s\n' "\\echo ${MARCOS[3]}" "\\set bvt_fase depois" >>"$SQL"
bvl_anexa "$SUITE" suíte "$SQL"
printf '%s\n' "\\echo ${MARCOS[4]}" >>"$SQL"
bvl_anexa "$RB" rollback "$SQL"
printf '%s\n' "\\echo ${MARCOS[5]}" "\\set bvt_fase rollback" >>"$SQL"
bvl_anexa "$SUITE" suíte "$SQL"
bvl_anexa "$MIG" migration "$SQL"
printf '%s\n' "\\echo ${MARCOS[6]}" "ROLLBACK;" >>"$SQL"

# 3) Cliente (stdout e stderr separados; stderr não vazio = falha).
bvl_roda "$SQL"

# 4) Validação (nada do cliente foi impresso até aqui).
PROTO='^(\[[a-z ]+ ok\]|ok [A-Za-z0-9_:=/,.-]+|FALHA [A-Za-z0-9_:=/,.-]+|TOTAL=[0-9]+ ok=[0-9]+ falhas=[0-9]+|)$'
fora="$(grep -c -v -E "$PROTO" "$BVL_OUT" || [ $? -eq 1 ])"
[ "${fora:-0}" -eq 0 ] || bvl_diag "$fora linha(s) fora do protocolo (conteúdo omitido)"
bvl_marcos "${MARCOS[@]}"
CANON='s/vendas_org=[0-9]+$/vendas_org=N/'
bvl_chaves ok "$CANON" "$BVL_TMP/ok"
bvl_chaves FALHA "$CANON" "$BVL_TMP/falha"
n_ok="$(grep -c '' "$BVL_TMP/ok" || [ $? -eq 1 ])"
n_falha="$(grep -c '' "$BVL_TMP/falha" || [ $? -eq 1 ])"
n_rep="$(uniq -d "$BVL_TMP/ok" | grep -c '' || [ $? -eq 1 ])"
n_faltam="$(comm -23 "$BVL_TMP/esperado" "$BVL_TMP/ok" | grep -c '' || [ $? -eq 1 ])"
n_extras="$(sort -u "$BVL_TMP/ok" | comm -13 "$BVL_TMP/esperado" - | grep -c '' || [ $? -eq 1 ])"
[ "${n_falha:-0}" -eq 0 ] || bvl_diag "${n_falha} asserção(ões) com FALHA"
[ "${n_rep:-0}" -eq 0 ] || bvl_diag "${n_rep} chave(s) ok repetida(s)"
[ "${n_faltam:-0}" -eq 0 ] || bvl_diag "${n_faltam} chave(s) esperada(s) sem ok"
[ "${n_extras:-0}" -eq 0 ] || bvl_diag "${n_extras} chave(s) ok desconhecida(s)"
[ "${n_ok:-0}" -eq "$ESPERADO" ] || bvl_diag "registros ok=${n_ok:-0}, esperado $ESPERADO"
n_total="$(grep -c -E '^TOTAL=' "$BVL_OUT" || [ $? -eq 1 ])"
if [ "${n_total:-0}" -ne 1 ] || ! grep -qxF "TOTAL=$ESPERADO ok=$ESPERADO falhas=0" "$BVL_OUT"; then
  bvl_diag "esperada exatamente 1 linha 'TOTAL=$ESPERADO ok=$ESPERADO falhas=0' (linhas TOTAL: ${n_total:-0})"
fi

if [ "$BVL_ERROS" -ne 0 ]; then
  bvl_mostra_falhas "$BVL_TMP/falha" "$BVL_TMP/esperado"
  bvl_falha "$BVL_ERROS verificação(ões) do runner"
fi
# 5) Validado: imprime os registros aceitos (só códigos e contagens) e o veredito.
grep -E '^(\[[a-z ]+ ok\]|ok [A-Za-z0-9_:=/,.-]+|TOTAL=[0-9]+ ok=[0-9]+ falhas=0)$' "$BVL_OUT"
echo "RESULTADO: OK ($ESPERADO/$ESPERADO)"
