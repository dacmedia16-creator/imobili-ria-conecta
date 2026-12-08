#!/usr/bin/env bash
# Testemunhas extras (20270324120000) + testemunhas digitadas sem CPF (20270325120000), t_e0053841, numa
# ÚNICA transação revertida, sobre um banco que já está no estado de produção (20270126120000 aplicada):
#   suítes antigas de testemunhas ANTES -> aplica as 2 -> suíte nova -> suítes antigas COM as 2
#   -> rollback 325 e 324 -> confere funções/permissões iguais às de antes -> suítes antigas de novo -> reaplica.
# Regressão: COM as 2, cada suíte antiga tem de dar EXATAMENTE o mesmo resultado de ANTES (mesmo total,
# mesmo número de assertivas verdadeiras e as mesmas falhas — as que já falhavam no banco base, por
# regras de PRs posteriores que a suíte antiga não conhece). Nenhuma falha nova é tolerada (os 2 oráculos
# de CPF da digitada foram atualizados para a F4). Depois do rollback, idêntico de novo.
# Nada fica gravado. Nunca usar com produção. Falha (exit 1) em erro SQL, assertiva falsa inesperada,
# total diferente do esperado ou se não chegar ao fim.
# Uso: PSQL="docker exec -i t22-pg psql -U supabase_admin -d postgres" bash supabase/tests/run-captacao-testemunhas-extras.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PSQL="${PSQL:?defina PSQL (banco local descartável ou homologação; nunca produção)}"
M1="$ROOT/supabase/migrations/20270324120000_captacao_testemunhas_extras.sql"
M2="$ROOT/supabase/migrations/20270325120000_captacao_testemunhas_digitadas_sem_cpf.sql"
R1="$ROOT/supabase/rollback/20270324120000_captacao_testemunhas_extras.rollback.sql"
R2="$ROOT/supabase/rollback/20270325120000_captacao_testemunhas_digitadas_sem_cpf.rollback.sql"
NOVA="$HERE/captacao_testemunhas_extras.sql"
TOTAL_NOVA=91
ANTIGAS=(captador_creci_corretor clicksign_testemunhas_auto captacao_corretor_sem_creci creci_so_zeros_sem_creci)
strip() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);\s*$' "$1"; }
suite() { echo "SAVEPOINT s;"; echo "\\echo [$2]"; strip "$1"; echo "RESET ROLE;"; echo "ROLLBACK TO SAVEPOINT s;"; }
FP="SELECT p.oid::regprocedure::text f, md5(pg_get_functiondef(p.oid)) m, coalesce(p.proacl::text, '') a FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND (p.proname LIKE 'exclusive_testemunha%' OR p.proname LIKE 'exclusive_capture_witnesses%')"
OUT="$(mktemp "${TMPDIR:-/tmp}/run-tx.XXXXXX")"
trap 'rm -f "$OUT"' EXIT
{
  echo "BEGIN;"
  echo "DO \$\$ BEGIN IF to_regrole('mt_1b_definer') IS NOT NULL THEN GRANT USAGE ON SCHEMA auth TO mt_1b_definer; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO mt_1b_definer; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO mt_1b_definer; END IF; END \$\$;"
  echo "CREATE TEMP TABLE fp_antes ON COMMIT DROP AS $FP;"
  for s in "${ANTIGAS[@]}"; do suite "$HERE/$s.sql" "antes $s"; done
  strip "$M1"
  echo "\\echo [migration 324 ok]"
  strip "$M2"
  echo "\\echo [migration 325 ok]"
  suite "$NOVA" "nova"
  for s in "${ANTIGAS[@]}"; do suite "$HERE/$s.sql" "com $s"; done
  strip "$R2"
  strip "$R1"
  echo "\\echo [rollback ok]"
  echo "SELECT 'rollback: funcoes_diferentes=' || count(*) FROM (($FP) EXCEPT SELECT * FROM fp_antes) x;"
  echo "SELECT 'rollback: funcoes_faltando=' || count(*) FROM (SELECT * FROM fp_antes EXCEPT ($FP)) x;"
  echo "SELECT 'rollback: tabela=' || count(*) FROM pg_class WHERE relname = 'exclusive_capture_witnesses';"
  echo "SELECT 'rollback: gatilho=' || count(*) FROM pg_trigger WHERE tgname = 'exclusive_capture_witnesses_envelope_ck';"
  for s in "${ANTIGAS[@]}"; do suite "$HERE/$s.sql" "depois $s"; done
  strip "$M1"
  strip "$M2"
  echo "\\echo [reaplicada ok]"
  echo "ROLLBACK;"
} | $PSQL -X -q -At -v ON_ERROR_STOP=1 > "$OUT" 2>&1 && rc=0 || rc=$?
# Erro do PostgreSQL pode trazer dado pessoal (ERROR/DETAIL/CONTEXT/LINE). Nunca imprimir texto do banco:
# na falha, só o código de saída e a contagem de linhas de erro; no sucesso, só linhas de uma lista branca
# (marcadores fixos deste runner e contagens numéricas).
nerros="$(awk '/ERROR|psql:/ {n++} END {print n+0}' "$OUT")"
[ "$rc" = 0 ] || { echo "RESULTADO: erro_sql rc=$rc linhas_erro=$nerros (sem saída do banco)"; exit 1; }
[ "$nerros" = 0 ] || { echo "RESULTADO: erro_sql rc=0 linhas_erro=$nerros (sem saída do banco)"; exit 1; }
awk '/^\[reaplicada ok\]$/ {e=1} END {exit !e}' "$OUT" || { echo "RESULTADO: não chegou ao fim"; exit 1; }
SUITES_RE="$(IFS='|'; echo "${ANTIGAS[*]}")"
# Regex EXATA da linha inteira: toda linha que começa como saída deste runner ([marca], TOTAL=, rollback:)
# tem de casar inteira com um formato permitido e aparecer no máximo uma vez; senão, código fixo e saída != 0.
# Só se imprime a linha RECONSTRUÍDA (nomes fixos + números), nunca a linha lida.
MARCA_RE="^\\[((antes|com|depois) ($SUITES_RE)|nova|migration 32[45] ok|rollback ok|reaplicada ok)\\]\$"
TOTAL_RE='^TOTAL=([0-9]+) ok=([0-9]+) falhas=([0-9]+)$'
RB_RE='^rollback: (funcoes_diferentes|funcoes_faltando|tabela|gatilho)=([0-9]+)$'
declare -A VISTA=()
RECON=()
while IFS= read -r l; do
  case "$l" in '['*|TOTAL=*|rollback:*) ;; *) continue ;; esac
  if [[ "$l" =~ $MARCA_RE ]]; then r="[${BASH_REMATCH[1]}]"
  elif [[ "$l" =~ $TOTAL_RE ]]; then
    r="TOTAL=$((10#${BASH_REMATCH[1]})) ok=$((10#${BASH_REMATCH[2]})) falhas=$((10#${BASH_REMATCH[3]}))"
  elif [[ "$l" =~ $RB_RE ]]; then r="rollback: ${BASH_REMATCH[1]}=$((10#${BASH_REMATCH[2]}))"
  else echo "RESULTADO: erro_formato linha_fora_do_formato (sem saída do banco)"; exit 1; fi
  case "$r" in TOTAL=*) ;; *)
    [ -z "${VISTA[$r]+x}" ] || { echo "RESULTADO: erro_formato linha_repetida (sem saída do banco)"; exit 1; }
    VISTA[$r]=1 ;;
  esac
  RECON+=("$r")
done < "$OUT"
printf '%s\n' "${RECON[@]}"

bloco() { awk -v b="[$1]" '$0==b {on=1; next} /^\[/ {on=0} on' "$OUT"; }
falhas_de() { bloco "$1" | awk '/^FALHA / {sub(/^FALHA /, ""); print}' | sort; }
# TOTAL=N ok=K falhas=F -> campo pedido (sempre imprime algo; vazio vira "?").
campo() { bloco "$1" | awk -v k="$2" '/^TOTAL=/ {for (i=1;i<=NF;i++) {split($i,a,"="); if (a[1]==k) v=a[2]}} END {print (v=="" ? "?" : v)}'; }
# Linhas "ok   " contadas no próprio bloco (confere o TOTAL/ok impresso pela suíte).
oks_de() { bloco "$1" | awk '/^ok   / {n++} END {print n+0}'; }
erro=0
[ "$(campo nova TOTAL)" = "$TOTAL_NOVA" ] || { echo "ERRO: [nova] total $(campo nova TOTAL) <> $TOTAL_NOVA"; erro=1; }
[ "$(campo nova ok)" = "$TOTAL_NOVA" ] || { echo "ERRO: [nova] verdadeiras $(campo nova ok) <> $TOTAL_NOVA"; erro=1; }
[ "$(oks_de nova)" = "$TOTAL_NOVA" ] || { echo "ERRO: [nova] linhas ok $(oks_de nova) <> $TOTAL_NOVA"; erro=1; }
[ -z "$(falhas_de nova)" ] || { echo "ERRO: [nova] tem falhas"; erro=1; }
for s in "${ANTIGAS[@]}"; do
  ta="$(campo "antes $s" TOTAL)"; oa="$(campo "antes $s" ok)"
  case "$ta" in ''|'?'|0) echo "ERRO: [antes $s] sem total"; erro=1 ;; esac
  for f in com depois; do
    [ "$(campo "$f $s" TOTAL)" = "$ta" ] || { echo "ERRO: [$f $s] total $(campo "$f $s" TOTAL) <> $ta"; erro=1; }
    [ "$(campo "$f $s" ok)" = "$oa" ] || { echo "ERRO: [$f $s] verdadeiras $(campo "$f $s" ok) <> $oa"; erro=1; }
    [ "$(oks_de "$f $s")" = "$oa" ] || { echo "ERRO: [$f $s] linhas ok $(oks_de "$f $s") <> $oa"; erro=1; }
    [ "$(falhas_de "$f $s")" = "$(falhas_de "antes $s")" ] || {
      echo "ERRO: [$f $s] falhas diferentes de antes (diferencas=$(comm -3 <(falhas_de "antes $s") <(falhas_de "$f $s") | awk 'END{print NR}'))"
      erro=1
    }
  done
  echo "[$s] total=$ta verdadeiras=$oa falhas antes=$(falhas_de "antes $s" | awk 'END{print NR}') com=$(falhas_de "com $s" | awk 'END{print NR}') depois=$(falhas_de "depois $s" | awk 'END{print NR}')"
done
for k in funcoes_diferentes funcoes_faltando tabela gatilho; do
  awk -v k="rollback: $k=0" '$0==k {e=1} END {exit !e}' "$OUT" || { echo "ERRO: rollback $k <> 0"; erro=1; }
done
[ "$erro" = 0 ] || { echo "RESULTADO: REPROVADO"; exit 1; }
echo "RESULTADO: APROVADO (nova=$TOTAL_NOVA/$TOTAL_NOVA verdadeiras; antigas idênticas antes/com/depois; rollback idêntico)"
