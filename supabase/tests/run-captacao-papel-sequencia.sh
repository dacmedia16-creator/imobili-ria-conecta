#!/usr/bin/env bash
# B1 rodada 4 (t_2f8dfddf): ensaio da SEQUÊNCIA VIGENTE das migrations, na CÓPIA DESCARTÁVEL e dentro de BEGIN…ROLLBACK
# (nada fica). Pilha vigente (decisão MAX Principal 08/12, t_5cdc5fd5): produção já tem até 20270322120000 (#548); a B1 (#544) é a
# 20270323120000. Os PRs seguintes (#545/#546) se alinham ao blob final da B1 depois da publicação e NÃO entram aqui.
#   1) confere que a cópia está na pilha de produção: migration 15 (#543, tabela exclusive_auto_config) OBRIGATÓRIA e o
#      CHECK clicksign_whatsapp_fila_evento_check = o de produção. A 22 (#548, só o índice leads_contatos_abertos_gin)
#      é OPCIONAL (t_06f1f22a, revisão 3236): não toca a fila nem o CHECK, e a cópia local pode vir sem ela;
#   2) aplica a 23 (B1) -> CHECK = produção + 'aprovada_papel';
#   3) aplica a 23 DE NOVO (idempotente) -> CHECK igual ao do passo 2;
#   4) rollback da 23 -> CHECK volta ao conjunto de produção.
# Saída: só nomes de evento do CHECK (nenhum dado de cliente). Toda chamada ao psql passa por pq (stderr suprimido).
# Uso: PSQL=... bash supabase/tests/run-captacao-papel-sequencia.sh
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL}"
falha() { echo "ERRO sequencia: $*"; exit 1; }
. "$DIR/lib-psql-privado.sh" sequencia
MARCA=$(echo "SELECT coalesce(current_setting('max.banco_descartavel', true), '');" | pq marca) || falha "psql falhou na marca"
[ "$MARCA" = "sim" ] || falha "banco sem a marca max.banco_descartavel=sim"
B1="$RAIZ/supabase/migrations/20270323120000_captacao_assinado_papel.sql"
B1RB="$RAIZ/docs/sql/rollback/20270323120000_captacao_assinado_papel.rollback.sql"
semtx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
CK="SELECT 'CK ' || :'passo' || ' ' || (SELECT string_agg(m.v[1], ',' ORDER BY m.n) FROM pg_constraint c,
  regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') WITH ORDINALITY m(v, n)
  WHERE c.conname = 'clicksign_whatsapp_fila_evento_check' AND c.conrelid = 'public.clicksign_whatsapp_fila'::regclass);"
BRUTO=$(umask 077 && mktemp)
trap 'rm -f "$BRUTO"' EXIT
{
  echo "BEGIN;"
  echo "SET LOCAL client_min_messages = warning;"
  echo "SELECT 'M15 ' || (to_regclass('public.exclusive_auto_config') IS NOT NULL)::text;"
  echo "\\set passo producao_22"; echo "$CK"
  echo "\\o /dev/null"; semtx "$B1"
  echo "\\o"; echo "\\set passo b1_23"; echo "$CK"
  echo "\\o /dev/null"; semtx "$B1"
  echo "\\o"; echo "\\set passo b1_23_de_novo"; echo "$CK"
  echo "\\o /dev/null"; semtx "$B1RB"
  echo "\\o"; echo "\\set passo rb_23"; echo "$CK"
  echo "ROLLBACK;"
} | pq ensaio > "$BRUTO" || falha "psql falhou no ensaio (saída suprimida)"
# Rodada 6: o contrato das 5 linhas é validado no arquivo BRUTO, ANTES de qualquer normalização ($(...) descarta
# newlines finais e awk NF ignora linhas vazias). Exatamente 5 linhas, nenhuma vazia, todas terminadas em newline.
BRUTAS=$(awk 'END {print NR}' "$BRUTO")
VAZIAS=$(awk '!NF {n++} END {print n+0}' "$BRUTO")
[ "$BRUTAS" = 5 ] && [ "$VAZIAS" = 0 ] && [ "$(tail -c 1 "$BRUTO" | od -An -c | tr -d ' ')" = '\n' ] \
  || falha "esperava exatamente 5 linhas não vazias; recebeu $BRUTAS linha(s), $VAZIAS vazia(s) (texto suprimido)"
OUT=$(cat "$BRUTO")
EXTRA=$(printf '%s\n' "$OUT" | awk 'NF && !/^(CK [a-z0-9_]+ [a-z_,]+|M15 (true|false))$/ {n++} END {print n+0}')
[ "$EXTRA" = 0 ] || falha "$EXTRA linha(s) fora do formato (texto suprimido)"
# Rodada 5: exatamente 5 linhas, uma por chave (M15 + os 4 checkpoints), na ordem. Passo extra, faltando ou repetido
# => falha antes de imprimir qualquer coisa.
CHAVES=$(printf '%s\n' "$OUT" | awk 'NF {print $1 == "CK" ? $1 " " $2 : $1}' | paste -sd'|' -)
[ "$CHAVES" = "M15|CK producao_22|CK b1_23|CK b1_23_de_novo|CK rb_23" ] \
  || falha "esperava exatamente 5 linhas (M15 + 4 checkpoints); recebeu $(printf '%s\n' "$OUT" | awk 'NF {n++} END {print n+0}')"
L() { printf '%s\n' "$OUT" | awk -v k="$1 " 'index($0, k) == 1 {n++; v = substr($0, length(k) + 1)} END {if (n == 1) print v; else print "DUPLICADA_OU_AUSENTE"}'; }
PROD="enviado,finalizado,recusado,prazo_perto,aprovada_auto"
[ "$(L M15)" = "true" ] || falha "cópia sem a migration 20270315120000 (#543) aplicada"
[ "$(L "CK producao_22")" = "$PROD" ] || falha "CHECK de partida diferente da produção"
[ "$(L "CK b1_23")" = "$PROD,aprovada_papel" ] || falha "B1 não acrescentou só aprovada_papel"
[ "$(L "CK b1_23_de_novo")" = "$PROD,aprovada_papel" ] || falha "B1 reaplicada mudou o CHECK"
conj() { tr "," "\n" <<< "$1" | sort | paste -sd, -; }
[ "$(conj "$(L "CK rb_23")")" = "$(conj "$PROD")" ] || falha "rollback 23 -> 22 não voltou ao conjunto de eventos de produção"
for p in producao_22 b1_23 b1_23_de_novo rb_23; do echo "CK $p $(L "CK $p")"; done
echo "SEQUENCIA OK: produção (até 22) -> 23 (B1) aplica e é idempotente; rollback 23 -> 22 volta ao conjunto de produção"
