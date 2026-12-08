#!/usr/bin/env bash
# B1 rodada 3 (t_2f8dfddf): ensaio da SEQUÊNCIA real das migrations dos PRs em paralelo, na CÓPIA DESCARTÁVEL e dentro de
# BEGIN…ROLLBACK (nada fica). Ordem por versão: #545 (13, 14) -> #543 (15) -> B1 #544 (16) -> #546 (17), seguida das
# reversões em ordem inversa (17 -> 16) e da reversão da B1 com o #546 ainda aplicado (caso fora de ordem).
# Em cada passo confere o CHECK clicksign_whatsapp_fila_evento_check (só nomes de evento; nenhum dado de cliente).
# Uso: PSQL=... SEQ=<pasta com os .sql dos outros PRs> bash supabase/tests/run-captacao-papel-sequencia.sh
#   SEQ deve ter: 20270313…extras.sql, 20270314…sem_cpf.sql (#545), 20270315…auto_medir.sql (#543),
#   20270317…cancelar_corrigir.sql e o rollback dela (#546, supabase/rollback/20270317120000_captacao_cancelar_corrigir.sql).
set -euo pipefail
RAIZ=$(cd "$(dirname "$0")/../.." && pwd)
: "${PSQL:?defina PSQL}" "${SEQ:?defina SEQ}"
falha() { echo "ERRO sequencia: $*"; exit 1; }
[ "$(echo "SELECT coalesce(current_setting('max.banco_descartavel', true), '');" | $PSQL)" = "sim" ] \
  || falha "banco sem a marca max.banco_descartavel=sim"
B1="$RAIZ/supabase/migrations/20270316120000_captacao_assinado_papel.sql"
B1RB="$RAIZ/docs/sql/rollback/20270316120000_captacao_assinado_papel.rollback.sql"
semtx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
for f in 20270313120000_captacao_testemunhas_extras.sql 20270314120000_captacao_testemunhas_digitadas_sem_cpf.sql \
  20270315120000_captacao_auto_medir.sql 20270317120000_captacao_cancelar_corrigir.sql \
  20270317120000_captacao_cancelar_corrigir.rollback.sql; do
  [ -s "$SEQ/$f" ] || falha "falta $f em SEQ"
done
CK="SELECT 'CK ' || :'passo' || ' ' || (SELECT string_agg(m.v[1], ',' ORDER BY m.n) FROM pg_constraint c,
  regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') WITH ORDINALITY m(v, n)
  WHERE c.conname = 'clicksign_whatsapp_fila_evento_check' AND c.conrelid = 'public.clicksign_whatsapp_fila'::regclass);"
OUT=$({
  echo "BEGIN;"
  echo "SET LOCAL client_min_messages = warning;"
  echo "\\set passo producao"; echo "$CK"
  echo "\\o /dev/null"
  semtx "$SEQ/20270313120000_captacao_testemunhas_extras.sql"
  semtx "$SEQ/20270314120000_captacao_testemunhas_digitadas_sem_cpf.sql"
  semtx "$SEQ/20270315120000_captacao_auto_medir.sql"
  echo "\\o"; echo "\\set passo ate_15"; echo "$CK"; echo "\\o /dev/null"
  semtx "$B1"
  echo "\\o"; echo "\\set passo b1_16"; echo "$CK"; echo "\\o /dev/null"
  semtx "$SEQ/20270317120000_captacao_cancelar_corrigir.sql"
  echo "\\o"; echo "\\set passo pr546_17"; echo "$CK"
  echo "SAVEPOINT fora_de_ordem;"
  echo "\\o /dev/null"; semtx "$B1RB"
  echo "\\o"; echo "\\set passo rb_b1_com_546"; echo "$CK"
  echo "ROLLBACK TO SAVEPOINT fora_de_ordem;"
  echo "\\o /dev/null"; semtx "$SEQ/20270317120000_captacao_cancelar_corrigir.rollback.sql"
  echo "\\o"; echo "\\set passo rb_17"; echo "$CK"; echo "\\o /dev/null"
  semtx "$B1RB"
  echo "\\o"; echo "\\set passo rb_16"; echo "$CK"
  echo "ROLLBACK;"
} | $PSQL 2>&1) || falha "psql falhou (saída suprimida)"
EXTRA=$(printf '%s\n' "$OUT" | awk 'NF && !/^CK [a-z0-9_]+ [a-z_,]+$/ {n++} END {print n+0}')
[ "$EXTRA" = 0 ] || falha "$EXTRA linha(s) fora do formato (texto suprimido)"
L() { printf '%s\n' "$OUT" | awk -v k="CK $1 " 'index($0, k) == 1 {n++; v = substr($0, length(k) + 1)} END {if (n == 1) print v; else print "DUPLICADA_OU_AUSENTE"}'; }
PROD="enviado,finalizado,recusado,prazo_perto,aprovada_auto"
[ "$(L producao)" = "$PROD" ] || falha "CHECK de partida diferente da produção"
[ "$(L ate_15)" = "$PROD" ] || falha "13/14/15 mudaram o CHECK"
[ "$(L b1_16)" = "$PROD,aprovada_papel" ] || falha "B1 não acrescentou só aprovada_papel"
case ",$(L pr546_17)," in *,aprovada_papel,*) ;; *) falha "#546 apagou aprovada_papel" ;; esac
case ",$(L pr546_17)," in *,corrigir,*) ;; *) falha "#546 não acrescentou corrigir" ;; esac
case ",$(L rb_b1_com_546)," in *,aprovada_papel,*) falha "rollback B1 manteve aprovada_papel" ;; esac
case ",$(L rb_b1_com_546)," in *,corrigir,*) ;; *) falha "rollback B1 fora de ordem apagou corrigir do #546" ;; esac
case ",$(L rb_17)," in *,corrigir,*) falha "rollback #546 manteve corrigir" ;; esac
case ",$(L rb_17)," in *,aprovada_papel,*) ;; *) falha "rollback #546 apagou aprovada_papel" ;; esac
# O #546 recompõe o CHECK em ordem alfabética; para CHECK (evento IN (...)) a ordem não muda a regra: compara o CONJUNTO.
conj() { tr "," "\n" <<< "$1" | sort | paste -sd, -; }
[ "$(conj "$(L rb_16)")" = "$(conj "$PROD")" ] || falha "rollback 17 -> 16 não voltou ao conjunto de eventos de produção"
for p in producao ate_15 b1_16 pr546_17 rb_b1_com_546 rb_17 rb_16; do echo "CK $p $(L $p)"; done
echo "SEQUENCIA OK: 13->14->15->16->17 aplicam; 17->16 revertem até a produção; rollback da B1 com o #546 aplicado preserva 'corrigir'"
