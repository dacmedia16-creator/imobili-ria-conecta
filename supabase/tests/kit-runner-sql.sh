#!/usr/bin/env bash
# Kit de testes da fábrica — runner SQL que FALHA DE VERDADE.
# v2 (09/12/2026, t_0d1e3876, revisão 1 do PR #550): stdout e stderr separados; relatório conferido linha a
# linha ANTES de qualquer exibição; nada rejeitado é reimpresso.
#
# Uso:
#   PSQL="docker exec -i <container> psql -U postgres -d postgres" \
#     bash runner-sql.sh <suite.sql> <TOTAL_ESPERADO> [migration.sql ...]
#
# O que faz, numa ÚNICA transação que termina em ROLLBACK (nada fica gravado):
#   BEGIN → SET client_min_messages = warning → aplica as migrations na ordem dada → roda a suíte → ROLLBACK.
# Passa (código 0) SÓ se TUDO abaixo valer:
#   1. psql terminou com código 0 (ON_ERROR_STOP) e o stderr está VAZIO (aviso/NOTICE inesperado = falha);
#   2. todo o stdout está no protocolo: linha vazia, "[migration ok] <arquivo>", "ok    <nome>",
#      "FALHA <nome>" ou "TOTAL=<n> ok=<n> falhas=<n>" (qualquer outra linha = falha, e ela NÃO é exibida);
#   3. as linhas "[migration ok]" são exatamente as migrations pedidas, na ordem;
#   4. há exatamente 1 linha TOTAL e ela bate com as linhas ok/FALHA contadas (total, ok e falhas);
#      nenhum nome de teste se repete;
#   5. TOTAL=<TOTAL_ESPERADO> ok=<TOTAL_ESPERADO> falhas=0.
# A tela mostra as linhas do protocolo só quando o relatório é válido (itens 1–4). Em erro de SQL, só o
# SQLSTATE (5 caracteres, conferido). Em relatório inválido, só contagens. Nunca o texto recusado.
#
# Regras do kit (não mude no seu cartão):
#   - set -euo pipefail; nada de `|| true`, `2>/dev/null` em psql nem `grep` que engula o código de saída.
#   - A suíte NUNCA imprime linha de tabela, nome, telefone, e-mail ou CPF (use count(*), booleanos e SQLSTATE).
#   - Recusa produção: PSQL não pode citar a ref do ADM MAX de produção.
#   - O total esperado é fixo no cartão/PR. Mudou a suíte? Mude o número e explique no PR.
#   - Prova do runner: testar-kit.sh (casos reais + cliente simulado para relatório incompleto, stderr,
#     TOTAL malformado, nome repetido e linha fora do protocolo).
set -euo pipefail
export LC_ALL=C

SUITE="${1:?uso: runner-sql.sh <suite.sql> <TOTAL_ESPERADO> [migration.sql ...]}"
ESPERADO="${2:?informe o TOTAL_ESPERADO de testes}"
shift 2
PSQL="${PSQL:?defina PSQL (banco local descartável ou homologação; nunca produção)}"

case "$ESPERADO" in '' | *[!0-9]* | 0*) echo "TOTAL_ESPERADO deve ser número > 0 sem zero à esquerda" >&2; exit 1 ;; esac
case "$PSQL" in *xvvymgurpchhlmbpjbgc*) echo "Recusado: PSQL aponta para produção do ADM MAX." >&2; exit 1 ;; esac
[ -f "$SUITE" ] || { echo "suíte não encontrada" >&2; exit 1; }
for m in "$@"; do
  [ -f "$m" ] || { echo "migration não encontrada" >&2; exit 1; }
  case "$(basename "$m")" in *[!A-Za-z0-9._-]*) echo "nome de migration fora do padrão [A-Za-z0-9._-]" >&2; exit 1 ;; esac
done

# Tira BEGIN/COMMIT/ROLLBACK soltos dos arquivos: quem controla a transação é o runner.
strip() { grep -v -E '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK|START TRANSACTION)[[:space:]]*;[[:space:]]*$' "$1" || [ $? -eq 1 ]; }

T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
: >"$T/migs"
for m in "$@"; do echo "[migration ok] $(basename "$m")" >>"$T/migs"; done

set +e
{
  echo "BEGIN;"
  echo "SET client_min_messages = warning;"
  for m in "$@"; do strip "$m"; echo "\\echo [migration ok] $(basename "$m")"; done
  strip "$SUITE"
  echo "ROLLBACK;"
} | $PSQL -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate >"$T/out" 2>"$T/err"
RC=$?
set -e

if [ "$RC" -ne 0 ]; then
  # Só o SQLSTATE, conferido com regex estrita; nunca o texto do erro.
  CODIGO="$(awk 'match($0, /(ERROR|ERRO|FATAL): +[0-9A-Z]{5}$/) { c = substr($0, RLENGTH + RSTART - 5, 5) } END { print (c == "" ? "-" : c) }' "$T/err")"
  echo "RESULTADO: FALHOU (psql saiu com código $RC; SQLSTATE $CODIGO)"
  exit 1
fi

ERR_LINHAS="$(awk 'END { print NR }' "$T/err")"
if [ -s "$T/err" ]; then
  echo "RESULTADO: FALHOU (stderr não vazio: $ERR_LINHAS linha(s) inesperada(s), conteúdo não exibido)"
  exit 1
fi

# Confere o relatório inteiro antes de exibir qualquer linha. Saída do awk: só números.
CONTAGEM="$(awk '
  /^$/ { next }
  /^\[migration ok\] [A-Za-z0-9._-]+$/ { next }
  /^(ok    |FALHA )[^[:cntrl:]]+$/ {
    nome = substr($0, 7)
    if (nome in visto) dup++
    visto[nome] = 1
    if (substr($0, 1, 2) == "ok") nok++; else nf++
    next
  }
  /^TOTAL=(0|[1-9][0-9]*) ok=(0|[1-9][0-9]*) falhas=(0|[1-9][0-9]*)$/ {
    tl++; split($0, p, /[= ]/); tn = p[2]; tok = p[4]; tf = p[6]; next
  }
  { fora++ }
  END { printf "%d %d %s %s %s %d %d %d\n", fora, tl, (tl ? tn : "-"), (tl ? tok : "-"), (tl ? tf : "-"), nok, nf, dup }
' "$T/out")"
read -r FORA TOT_LINHAS T_N T_OK T_F N_OK N_FALHA DUP <<<"$CONTAGEM"

grep -E '^\[migration ok\] ' "$T/out" >"$T/migs_vistas" || [ $? -eq 1 ]
MIGS_OK=0; cmp -s "$T/migs" "$T/migs_vistas" && MIGS_OK=1

MOTIVO=""
[ "$FORA" -eq 0 ] || MOTIVO="$MOTIVO linhas_fora_do_protocolo=$FORA"
[ "$TOT_LINHAS" -eq 1 ] || MOTIVO="$MOTIVO linhas_TOTAL=$TOT_LINHAS"
[ "$MIGS_OK" -eq 1 ] || MOTIVO="$MOTIVO migrations_confirmadas_diferentes_das_pedidas"
[ "$DUP" -eq 0 ] || MOTIVO="$MOTIVO nomes_repetidos=$DUP"
if [ "$TOT_LINHAS" -eq 1 ]; then
  [ "$T_N" -eq $((N_OK + N_FALHA)) ] || MOTIVO="$MOTIVO TOTAL_difere_das_linhas($((N_OK + N_FALHA)))"
  [ "$T_OK" -eq "$N_OK" ] || MOTIVO="$MOTIVO ok_difere_das_linhas($N_OK)"
  [ "$T_F" -eq "$N_FALHA" ] || MOTIVO="$MOTIVO falhas_difere_das_linhas($N_FALHA)"
fi
if [ -n "$MOTIVO" ]; then
  echo "RESULTADO: FALHOU (relatório inválido:$MOTIVO; linhas ok=$N_OK FALHA=$N_FALHA; conteúdo não exibido)"
  exit 1
fi

# Relatório válido: agora pode exibir as linhas do protocolo (já conferidas).
grep -E '^(\[migration ok\] |ok    |FALHA |TOTAL=)' "$T/out"
if [ "$T_N" -ne "$ESPERADO" ] || [ "$T_OK" -ne "$ESPERADO" ] || [ "$T_F" -ne 0 ]; then
  echo "RESULTADO: FALHOU (esperado TOTAL=$ESPERADO ok=$ESPERADO falhas=0; veio TOTAL=$T_N ok=$T_OK falhas=$T_F)"
  exit 1
fi
echo "RESULTADO: OK ($ESPERADO/$ESPERADO)"
