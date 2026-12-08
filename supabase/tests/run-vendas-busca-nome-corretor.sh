#!/usr/bin/env bash
# Busca de Vendas pelo nome do corretor (migration 20270328120000, t_aef944a2). Derivado do
# fabrica/kit-testes/runner-sql.sh (mesma regra de veredito, com fases), numa ÚNICA transação desfeita:
#   base de produção (rollback) -> fase antes -> migration -> fase depois -> rollback -> fase rollback
#   -> reaplica a migration -> ROLLBACK.  Nada fica gravado.
# Na homologação faltam a coluna sales.midia_outro_detalhe (20270213120000) e os corpos atuais: o runner
# cria a coluna e instala os corpos de produção DENTRO da transação.
#
# Fail-closed (código 1) se:
#   - faltar ou estiver vazio qualquer arquivo (migration, rollback, suíte), ou PSQL citar a ref de produção:
#     confere ANTES de abrir o cliente;
#   - o psql sair != 0 (o runner força -X -q -At -v ON_ERROR_STOP=1);
#   - houver QUALQUER linha fora do protocolo, linha FALHA, registro "ok" repetido, número de registros
#     "ok" diferente de ESPERADO, linha TOTAL ausente/repetida/diferente de "TOTAL=E ok=E falhas=0",
#     ou marco de fase ausente, repetido ou fora de ordem.
# A tela mostra só registros aceitos (nome do teste, códigos e contagens). Linha rejeitada nunca é impressa,
# só contada; erro do psql mostra só SQLSTATE e número da linha. Não há cópia da saída bruta.
#
# Uso: PSQL="psql <conexão da homologação ou banco descartável>" bash supabase/tests/run-vendas-busca-nome-corretor.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
# 93 = 2 (fase antes) + 86 (fase depois: 9 usuários x 2 RPCs x 2 [neutras e oráculo] = 36, + 9 [fila = lista]
#      + 41 casos fixos) + 5 (fase rollback). Conta detalhada no PR.
ESPERADO=93
PSQL="${PSQL:?defina PSQL (banco descartável ou homologação; nunca produção)}"
MIG="$ROOT/supabase/migrations/20270328120000_vendas_busca_nome_corretor.sql"
RB="$ROOT/docs/sql/rollback/20270328120000_vendas_busca_nome_corretor.rollback.sql"
SUITE="$HERE/vendas_busca_nome_corretor.sql"
# Só para a prova do próprio runner (run-vendas-busca-nome-corretor.prova.sh): troca os arquivos de entrada.
MIG="${BVT_MIG:-$MIG}"
RB="${BVT_RB:-$RB}"
SUITE="${BVT_SUITE:-$SUITE}"

case "$PSQL" in *xvvymgurpchhlmbpjbgc*)
  echo "Recusado: PSQL aponta para produção do ADM MAX." >&2
  exit 1
  ;;
esac
for f in "$MIG" "$RB" "$SUITE"; do
  if [ ! -f "$f" ] || [ ! -s "$f" ]; then
    echo "arquivo ausente ou vazio: $(basename "$f")" >&2
    exit 1
  fi
done

# Tira BEGIN/COMMIT/ROLLBACK soltos: quem controla a transação é o runner.
strip() { grep -v -E '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK|START TRANSACTION)[[:space:]]*;[[:space:]]*$' "$1" || [ $? -eq 1 ]; }

SAIDA="$(mktemp)"
trap 'rm -f "$SAIDA"' EXIT
MARCOS=('[base producao ok]' '[antes ok]' '[migration ok]' '[depois ok]' '[rollback ok]' '[reaplicada ok]')

set +e
{
  echo "BEGIN;"
  echo "SET LOCAL lock_timeout = '20s';"
  echo "SET LOCAL client_min_messages = warning;"
  echo "ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS midia_outro_detalhe text;"
  strip "$RB"
  echo "\\echo ${MARCOS[0]}"
  echo "\\set bvt_fase antes"
  strip "$SUITE"
  echo "\\echo ${MARCOS[1]}"
  strip "$MIG"
  echo "\\echo ${MARCOS[2]}"
  echo "\\set bvt_fase depois"
  strip "$SUITE"
  echo "\\echo ${MARCOS[3]}"
  strip "$RB"
  echo "\\echo ${MARCOS[4]}"
  echo "\\set bvt_fase rollback"
  strip "$SUITE"
  strip "$MIG"
  echo "\\echo ${MARCOS[5]}"
  echo "ROLLBACK;"
} | $PSQL -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate >"$SAIDA" 2>&1
RC=$?
set -e

if [ "$RC" -ne 0 ]; then
  # Só SQLSTATE e linha do psql; nunca o texto do erro (pode conter dados).
  grep -o -E '(ERROR|ERRO): +[0-9A-Z]{5}|psql:[^:]+:[0-9]+' "$SAIDA" | head -3 || [ $? -eq 1 ]
  echo "RESULTADO: FALHOU (psql saiu com código $RC)"
  exit 1
fi

MOSTRA='^(\[[a-z ]+ ok\]|ok [A-Za-z0-9_:=/,.-]+|FALHA [A-Za-z0-9_:=/,.-]+|TOTAL=[0-9]+ ok=[0-9]+ falhas=[0-9]+)$'
# Linha vazia (resultado void de bvt.check com -At) é aceita, mas não exibida.
PROTO='^(\[[a-z ]+ ok\]|ok [A-Za-z0-9_:=/,.-]+|FALHA [A-Za-z0-9_:=/,.-]+|TOTAL=[0-9]+ ok=[0-9]+ falhas=[0-9]+|)$'
falhou=0
fora="$(grep -c -v -E "$PROTO" "$SAIDA" || [ $? -eq 1 ])"
fora="${fora:-0}"
# Exibe só linhas que casam o protocolo inteiro (as de fora viram só contagem).
grep -E "$MOSTRA" "$SAIDA" || [ $? -eq 1 ]
if [ "$fora" -ne 0 ]; then
  echo "RUNNER: $fora linha(s) fora do protocolo (conteúdo omitido)"
  falhou=1
fi

conta() { grep -c -E "$1" "$SAIDA" || [ $? -eq 1 ]; }
n_ok="$(conta '^ok [A-Za-z0-9_:=/,.-]+$')"
n_ok="${n_ok:-0}"
n_ok_unicos="$( (grep -E '^ok [A-Za-z0-9_:=/,.-]+$' "$SAIDA" || [ $? -eq 1 ]) | sort -u | wc -l)"
n_falha="$(conta '^FALHA ')"
n_falha="${n_falha:-0}"
n_total="$(conta '^TOTAL=')"
n_total="${n_total:-0}"
if [ "$n_falha" -ne 0 ]; then
  echo "RUNNER: $n_falha asserção(ões) com FALHA"
  falhou=1
fi
if [ "$n_ok" -ne "$ESPERADO" ]; then
  echo "RUNNER: registros ok=$n_ok, esperado $ESPERADO"
  falhou=1
fi
if [ "$n_ok_unicos" -ne "$n_ok" ]; then
  echo "RUNNER: $((n_ok - n_ok_unicos)) registro(s) ok repetido(s)"
  falhou=1
fi
ESPERADA="TOTAL=$ESPERADO ok=$ESPERADO falhas=0"
if [ "$n_total" -ne 1 ] || ! grep -qxF "$ESPERADA" "$SAIDA"; then
  echo "RUNNER: esperada exatamente 1 linha '$ESPERADA' (linhas TOTAL: $n_total)"
  falhou=1
fi
# Marcos: cada um exatamente 1 vez e na ordem.
ordem="$( (grep -x -F -e "${MARCOS[0]}" -e "${MARCOS[1]}" -e "${MARCOS[2]}" -e "${MARCOS[3]}" \
  -e "${MARCOS[4]}" -e "${MARCOS[5]}" "$SAIDA" || [ $? -eq 1 ]) | paste -sd'|')"
esperada_ordem="$(printf '%s\n' "${MARCOS[@]}" | paste -sd'|')"
if [ "$ordem" != "$esperada_ordem" ]; then
  echo "RUNNER: marcos de fase ausentes, repetidos ou fora de ordem"
  falhou=1
fi

if [ "$falhou" -ne 0 ]; then
  echo "RESULTADO: FALHOU"
  exit 1
fi
echo "RESULTADO: OK ($ESPERADO/$ESPERADO)"
