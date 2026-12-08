#!/usr/bin/env bash
# Testemunhas extras (20270313120000) + testemunhas digitadas sem CPF (20270314120000), t_e0053841, numa
# ÚNICA transação revertida, sobre um banco que já está no estado de produção (20270126120000 aplicada):
#   suítes antigas de testemunhas ANTES -> aplica as 2 -> suíte nova -> suítes antigas COM as 2
#   -> rollback 314 e 313 -> confere funções/permissões iguais às de antes -> suítes antigas de novo -> reaplica.
# Regressão: COM as 2, cada suíte antiga só pode falhar no que já falhava ANTES (regras de PRs posteriores
# que a suíte antiga não conhece) + as falhas ESPERADAS da Fatia 4 (CPF da digitada deixou de ser pedido).
# Depois do rollback, o resultado de cada suíte antiga tem de ser IDÊNTICO ao de antes.
# Nada fica gravado. Nunca usar com produção. Falha (exit 1) em erro SQL, assertiva falsa inesperada,
# total diferente do esperado ou se não chegar ao fim.
# Uso: PSQL="docker exec -i t22-pg psql -U supabase_admin -d postgres" bash supabase/tests/run-captacao-testemunhas-extras.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PSQL="${PSQL:?defina PSQL (banco local descartável ou homologação; nunca produção)}"
M1="$ROOT/supabase/migrations/20270313120000_captacao_testemunhas_extras.sql"
M2="$ROOT/supabase/migrations/20270314120000_captacao_testemunhas_digitadas_sem_cpf.sql"
R1="$ROOT/supabase/rollback/20270313120000_captacao_testemunhas_extras.rollback.sql"
R2="$ROOT/supabase/rollback/20270314120000_captacao_testemunhas_digitadas_sem_cpf.rollback.sql"
NOVA="$HERE/captacao_testemunhas_extras.sql"
TOTAL_NOVA=71
ANTIGAS=(captador_creci_corretor clicksign_testemunhas_auto captacao_corretor_sem_creci creci_so_zeros_sem_creci)
# Falhas ESPERADAS com a Fatia 4 (suíte|mensagem): assertivas antigas que exigiam CPF na testemunha digitada.
ESPERADAS=(
  "captador_creci_corretor|avulsa: nome sem sobrenome, CPF e e-mail inválidos recusados"
  "captacao_corretor_sem_creci|testemunha 2 sem sobrenome, CPF inválido e e-mail inválido: recusada dizendo o que falta"
)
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
  echo "\\echo [migration 313 ok]"
  strip "$M2"
  echo "\\echo [migration 314 ok]"
  suite "$NOVA" "nova"
  for s in "${ANTIGAS[@]}"; do suite "$HERE/$s.sql" "com $s"; done
  strip "$R2"
  strip "$R1"
  echo "\\echo [rollback ok]"
  echo "SELECT 'rollback: funcoes_diferentes=' || count(*) FROM (($FP) EXCEPT SELECT * FROM fp_antes) x;"
  echo "SELECT 'rollback: funcoes_faltando=' || count(*) FROM (SELECT * FROM fp_antes EXCEPT ($FP)) x;"
  echo "SELECT 'rollback: tabela=' || count(*) FROM pg_class WHERE relname = 'exclusive_capture_witnesses';"
  for s in "${ANTIGAS[@]}"; do suite "$HERE/$s.sql" "depois $s"; done
  strip "$M1"
  strip "$M2"
  echo "\\echo [reaplicada ok]"
  echo "ROLLBACK;"
} | $PSQL -X -q -At -v ON_ERROR_STOP=1 > "$OUT" 2>&1 && rc=0 || rc=$?
awk '/^\[|^(FALHA|TOTAL=|rollback)|ERROR|LINE|DETAIL|CONTEXT|psql:/' "$OUT"
[ "$rc" = 0 ] || { echo "RESULTADO: psql saiu com $rc"; exit 1; }
if awk '/ERROR|psql:/ {e=1} END {exit !e}' "$OUT"; then echo "RESULTADO: ERRO SQL"; exit 1; fi
awk '/^\[reaplicada ok\]/ {e=1} END {exit !e}' "$OUT" || { echo "RESULTADO: não chegou ao fim"; exit 1; }

bloco() { awk -v b="[$1]" '$0==b {on=1; next} /^\[/ {on=0} on' "$OUT"; }
falhas_de() { bloco "$1" | awk '/^FALHA / {sub(/^FALHA /, ""); print}' | sort; }
total_de() { bloco "$1" | awk -F'[= ]' '/^TOTAL=/ {print $2}'; }
erro=0
[ "$(total_de nova)" = "$TOTAL_NOVA" ] || { echo "ERRO: [nova] total $(total_de nova) <> $TOTAL_NOVA"; erro=1; }
[ -z "$(falhas_de nova)" ] || { echo "ERRO: [nova] tem falhas"; erro=1; }
n_esp=0
for s in "${ANTIGAS[@]}"; do
  ta="$(total_de "antes $s")"
  [ -n "$ta" ] && [ "$ta" -gt 0 ] || { echo "ERRO: [antes $s] sem total"; erro=1; ta=0; }
  [ "$(total_de "com $s")" = "$ta" ] || { echo "ERRO: [com $s] total diferente de antes"; erro=1; }
  [ "$(total_de "depois $s")" = "$ta" ] || { echo "ERRO: [depois $s] total diferente de antes"; erro=1; }
  [ "$(falhas_de "depois $s")" = "$(falhas_de "antes $s")" ] || { echo "ERRO: [depois $s] falhas diferentes de antes"; erro=1; }
  while IFS= read -r msg; do
    [ -n "$msg" ] || continue
    if falhas_de "antes $s" | grep -Fxq -- "$msg"; then continue; fi
    achou=0
    for e in "${ESPERADAS[@]}"; do [ "$e" = "$s|$msg" ] && achou=1; done
    if [ $achou = 1 ]; then n_esp=$((n_esp + 1)); else echo "INESPERADA [$s]: $msg"; erro=1; fi
  done < <(falhas_de "com $s")
  echo "[$s] total=$ta falhas antes=$(falhas_de "antes $s" | awk 'END{print NR}') com=$(falhas_de "com $s" | awk 'END{print NR}') depois=$(falhas_de "depois $s" | awk 'END{print NR}')"
done
[ "$n_esp" = "${#ESPERADAS[@]}" ] || { echo "ERRO: falhas esperadas da F4 = $n_esp (eram ${#ESPERADAS[@]})"; erro=1; }
for k in funcoes_diferentes funcoes_faltando tabela; do
  awk -v k="rollback: $k=0" '$0==k {e=1} END {exit !e}' "$OUT" || { echo "ERRO: rollback $k <> 0"; erro=1; }
done
[ "$erro" = 0 ] || { echo "RESULTADO: REPROVADO"; exit 1; }
echo "RESULTADO: APROVADO (nova=$TOTAL_NOVA/$TOTAL_NOVA; antigas sem falha nova além das ${#ESPERADAS[@]} esperadas da F4; rollback idêntico)"
