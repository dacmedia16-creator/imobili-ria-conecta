#!/usr/bin/env bash
# Kit de testes da fábrica — runner SQL que FALHA DE VERDADE.
# v3 (09/12/2026, t_c071e105): catálogo exato de rótulos; leitura de cada arquivo conferida ANTES do cliente;
#   publicação só de texto canônico (rótulos do catálogo); nunca caminho, stderr ou texto do cliente.
# v2 (09/12/2026, t_0d1e3876): stdout e stderr separados; relatório conferido antes de qualquer exibição.
#
# Uso (os cartões usam este arquivo COMO ESTÁ; cópia no PR só idêntica, byte a byte):
#   PSQL="docker exec -i <container> psql -U postgres -d postgres" \
#     bash runner-sql.sh <suite.sql> <TOTAL_ESPERADO> <catalogo.txt> [arquivo.sql ...]
#   - catalogo.txt: um rótulo por linha, exatamente o texto que a suíte passa em pg_temp.ok(…, '<rótulo>').
#     Linhas vazias e linhas começando com "# " são ignoradas. Tem de ter TOTAL_ESPERADO rótulos, sem repetir.
#   - arquivo.sql ...: guarda, montagem, migration, rollback etc., aplicados nessa ordem antes da suíte.
#
# Etapa 1 — PRODUTOR (sem banco): confere argumentos e catálogo; lê CADA arquivo (catálogo, lista, suíte)
#   para uma cópia temporária conferindo o código de saída de cada leitura e monta o script inteiro.
#   Qualquer leitura com erro = FALHOU sem chamar o cliente, sem caminho e sem mensagem do sistema.
# Etapa 2 — CLIENTE: roda o script pronto (BEGIN → SET client_min_messages = warning → lista → suíte →
#   ROLLBACK; nada fica gravado), com stdout e stderr em arquivos SEPARADOS.
# Etapa 3 — CONFERÊNCIA (antes de exibir qualquer linha). Passa (código 0) SÓ se TUDO valer:
#   1. psql saiu com 0 (ON_ERROR_STOP) e o stderr está VAZIO (NOTICE/aviso inesperado = falha);
#   2. todo o stdout está no protocolo: vazio, "[migration ok] <arquivo>", "ok    <rótulo>", "FALHA <rótulo>"
#      ou "TOTAL=<n> ok=<n> falhas=<n>" (qualquer outra linha = falha);
#   3. "[migration ok]" = exatamente os arquivos pedidos, na ordem;
#   4. o conjunto de rótulos é EXATAMENTE o do catálogo: nenhum desconhecido, faltando ou repetido;
#   5. há 1 linha TOTAL e ela bate com as linhas e com o catálogo (total, ok, falhas);
#   6. TOTAL=<TOTAL_ESPERADO> ok=<TOTAL_ESPERADO> falhas=0.
# Etapa 4 — PUBLICAÇÃO (só com 1–5 válidos): só texto gerado pelo runner — nomes de arquivo já conferidos e
#   os rótulos lidos do CATÁLOGO com ok/FALHA. Erro de SQL: só o SQLSTATE (5 caracteres, conferido).
#   Relatório inválido: só contagens.
#
# Regras do kit (defeito do kit se corrige no kit, num cartão da fábrica — nunca dentro do cartão de produto):
#   - set -euo pipefail; nada de `|| true`, `2>/dev/null` em psql nem `grep` que engula o código de saída.
#   - A suíte NUNCA imprime linha de tabela, nome, telefone, e-mail ou CPF (use count(*), booleanos e SQLSTATE).
#   - Recusa produção: PSQL não pode citar a ref do ADM MAX de produção.
#   - Prova do runner: testar-kit.sh (casos reais + cliente simulado + falha de leitura simulada).
set -euo pipefail
export LC_ALL=C

falhou() { echo "RESULTADO: FALHOU ($1)"; exit 1; }

[ "$#" -ge 3 ] || { echo "uso: runner-sql.sh <suite.sql> <TOTAL_ESPERADO> <catalogo.txt> [arquivo.sql ...]" >&2; exit 1; }
SUITE="$1"; ESPERADO="$2"; CATALOGO="$3"
shift 3
PSQL="${PSQL:-}"
[ -n "$PSQL" ] || { echo "defina PSQL (banco local descartável ou homologação; nunca produção)" >&2; exit 1; }

case "$ESPERADO" in '' | *[!0-9]* | 0*) echo "TOTAL_ESPERADO deve ser número > 0 sem zero à esquerda" >&2; exit 1 ;; esac
case "$PSQL" in *xvvymgurpchhlmbpjbgc*) echo "Recusado: PSQL aponta para produção do ADM MAX." >&2; exit 1 ;; esac
case "$CATALOGO" in *.txt) ;; *) echo "3º argumento deve ser o catálogo de rótulos (.txt); ver LEIAME do kit" >&2; exit 1 ;; esac
[ -f "$SUITE" ] || { echo "suíte não encontrada" >&2; exit 1; }
[ -f "$CATALOGO" ] || { echo "catálogo não encontrado" >&2; exit 1; }
for m in "$@"; do
  [ -f "$m" ] || { echo "arquivo da lista não encontrado" >&2; exit 1; }
  case "$(basename "$m")" in *[!A-Za-z0-9._-]*) echo "nome de arquivo fora do padrão [A-Za-z0-9._-]" >&2; exit 1 ;; esac
done

T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT

# ---------- Etapa 1: produtor (sem banco) ----------
# ler <origem> <destino> <descrição sem caminho>: copia conferindo o código de saída. A mensagem do sistema
# (que traria o caminho) vai para um arquivo temporário que nunca é exibido.
ler() {
  if ! cat -- "$1" >"$2" 2>"$T/ler.err"; then falhou "leitura falhou: $3; caminho e mensagem não exibidos"; fi
}
# Tira BEGIN/COMMIT/ROLLBACK soltos (quem controla a transação é o runner). grep: 0 = sobrou texto,
# 1 = não sobrou nada; qualquer outro código = falha.
limpar() {
  local rc=0
  grep -v -E '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK|START TRANSACTION)[[:space:]]*;[[:space:]]*$' "$1" >"$2" 2>"$T/ler.err" || rc=$?
  [ "$rc" -le 1 ] || falhou "leitura falhou: $3 (filtro); caminho e mensagem não exibidos"
}

ler "$CATALOGO" "$T/cat.raw" "catálogo"
# Catálogo: sem caractere de controle, sem espaço nas pontas, até 160 bytes, sem repetir, sem prefixo TOTAL=.
CAT_INFO="$(awk -v OUT="$T/cat" '
  BEGIN { printf "" > OUT }
  /^$/ || /^# / { next }
  { n++ }
  /[\001-\037\177]/ || /^ / || / $/ || length($0) > 160 || /^TOTAL=/ { ruim++; next }
  { if ($0 in v) dup++; v[$0] = 1; print > OUT }
  END { printf "%d %d %d\n", n, ruim, dup }
' "$T/cat.raw")"
read -r CAT_N CAT_RUIM CAT_DUP <<<"$CAT_INFO"
[ "$CAT_RUIM" -eq 0 ] || falhou "catálogo inválido: $CAT_RUIM rótulo(s) fora do formato"
[ "$CAT_DUP" -eq 0 ] || falhou "catálogo inválido: $CAT_DUP rótulo(s) repetido(s)"
[ "$CAT_N" -eq "$ESPERADO" ] || falhou "catálogo tem $CAT_N rótulo(s), TOTAL_ESPERADO=$ESPERADO"

: >"$T/migs"
printf 'BEGIN;\nSET client_min_messages = warning;\n' >"$T/script.sql"
i=0
for m in "$@"; do
  i=$((i + 1))
  ler "$m" "$T/in.$i" "arquivo #$i da lista"
  limpar "$T/in.$i" "$T/limpo.$i" "arquivo #$i da lista"
  cat "$T/limpo.$i" >>"$T/script.sql"
  b="$(basename "$m")"
  printf '\n\\echo [migration ok] %s\n' "$b" >>"$T/script.sql"
  echo "[migration ok] $b" >>"$T/migs"
done
ler "$SUITE" "$T/suite.in" "suíte"
limpar "$T/suite.in" "$T/suite.limpa" "suíte"
cat "$T/suite.limpa" >>"$T/script.sql"
printf '\nROLLBACK;\n' >>"$T/script.sql"

# ---------- Etapa 2: cliente (stdout e stderr separados) ----------
set +e
$PSQL -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate <"$T/script.sql" >"$T/out" 2>"$T/err"
RC=$?
set -e

# ---------- Etapa 3: conferência (nada exibido antes) ----------
if [ "$RC" -ne 0 ]; then
  CODIGO="$(awk 'match($0, /(ERROR|ERRO|FATAL): +[0-9A-Z]{5}$/) { c = substr($0, RLENGTH + RSTART - 5, 5) } END { print (c == "" ? "-" : c) }' "$T/err")"
  falhou "psql saiu com código $RC; SQLSTATE $CODIGO"
fi
if [ -s "$T/err" ]; then
  falhou "stderr não vazio: $(awk 'END { print NR }' "$T/err") linha(s) inesperada(s), conteúdo não exibido"
fi

# Saída do awk: só números. O status de cada rótulo do catálogo vai para $T/status (lido só pelo runner).
CONTAGEM="$(awk -v CAT="$T/cat" -v ST="$T/status" '
  BEGIN { while ((getline l < CAT) > 0) cat[l] = 1; close(CAT); printf "" > ST }
  /^$/ { next }
  /^\[migration ok\] [A-Za-z0-9._-]+$/ { next }
  /^(ok    |FALHA )[^[:cntrl:]]+$/ {
    nome = substr($0, 7)
    if (!(nome in cat)) { desc++; next }
    if (nome in visto) { dup++; next }
    visto[nome] = 1
    if (substr($0, 1, 2) == "ok") { nok++; print "1 " nome > ST } else { nf++; print "0 " nome > ST }
    next
  }
  /^TOTAL=(0|[1-9][0-9]*) ok=(0|[1-9][0-9]*) falhas=(0|[1-9][0-9]*)$/ {
    tl++; split($0, p, /[= ]/); tn = p[2]; tok = p[4]; tf = p[6]; next
  }
  { fora++ }
  END {
    for (k in cat) if (!(k in visto)) falta++
    printf "%d %d %s %s %s %d %d %d %d %d\n", fora, tl, (tl ? tn : "-"), (tl ? tok : "-"), (tl ? tf : "-"), nok, nf, dup, desc, falta
  }
' "$T/out")"
read -r FORA TOT_LINHAS T_N T_OK T_F N_OK N_FALHA DUP DESC FALTA <<<"$CONTAGEM"

grep -E '^\[migration ok\] ' "$T/out" >"$T/migs_vistas" || [ $? -eq 1 ]
MIGS_OK=0; cmp -s "$T/migs" "$T/migs_vistas" && MIGS_OK=1

MOTIVO=""
[ "$FORA" -eq 0 ] || MOTIVO="$MOTIVO linhas_fora_do_protocolo=$FORA"
[ "$TOT_LINHAS" -eq 1 ] || MOTIVO="$MOTIVO linhas_TOTAL=$TOT_LINHAS"
[ "$MIGS_OK" -eq 1 ] || MOTIVO="$MOTIVO arquivos_confirmados_diferentes_dos_pedidos"
[ "$DESC" -eq 0 ] || MOTIVO="$MOTIVO rotulos_fora_do_catalogo=$DESC"
[ "$FALTA" -eq 0 ] || MOTIVO="$MOTIVO rotulos_do_catalogo_ausentes=$FALTA"
[ "$DUP" -eq 0 ] || MOTIVO="$MOTIVO rotulos_repetidos=$DUP"
if [ "$TOT_LINHAS" -eq 1 ]; then
  LINHAS=$((N_OK + N_FALHA + DUP + DESC))
  [ "$T_N" -eq "$LINHAS" ] || MOTIVO="$MOTIVO TOTAL_difere_das_linhas($LINHAS)"
  [ "$T_N" -eq "$CAT_N" ] || MOTIVO="$MOTIVO TOTAL_difere_do_catalogo($CAT_N)"
  [ "$T_OK" -eq "$N_OK" ] || MOTIVO="$MOTIVO ok_difere_das_linhas($N_OK)"
  [ "$T_F" -eq "$N_FALHA" ] || MOTIVO="$MOTIVO falhas_difere_das_linhas($N_FALHA)"
fi
[ -z "$MOTIVO" ] || falhou "relatório inválido:$MOTIVO; linhas ok=$N_OK FALHA=$N_FALHA; conteúdo não exibido"

# ---------- Etapa 4: publicação só de texto canônico ----------
cat "$T/migs"
awk -v ST="$T/status" '
  BEGIN { while ((getline l < ST) > 0) s[substr(l, 3)] = substr(l, 1, 1); close(ST) }
  { print (s[$0] == "1" ? "ok    " : "FALHA ") $0 }
' "$T/cat"
echo "TOTAL=$T_N ok=$T_OK falhas=$T_F"
if [ "$T_N" -ne "$ESPERADO" ] || [ "$T_OK" -ne "$ESPERADO" ] || [ "$T_F" -ne 0 ]; then
  falhou "esperado TOTAL=$ESPERADO ok=$ESPERADO falhas=0; veio TOTAL=$T_N ok=$T_OK falhas=$T_F"
fi
echo "RESULTADO: OK ($ESPERADO/$ESPERADO)"
