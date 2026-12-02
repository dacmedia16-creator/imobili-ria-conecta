#!/usr/bin/env bash
# Captador COM CRECI assina como Corretor (migration 20270126120000, t_9e449a79) numa ÚNICA transação
# revertida: aplica 20261029220000 + 20261104130000 + 20261104140000 + a nova -> suíte nova -> suítes
# antigas que continuam valendo (sem CRECI, CRECI só zeros/proprietário) -> rollback -> suítes antigas
# de novo (estado da 140000 íntegro) -> reaplica. Nada fica gravado. Nunca usar com produção.
# Uso: PSQL="docker exec -i pg-c663 psql -U supabase_admin -d postgres" bash supabase/tests/run-captador-creci-corretor.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PSQL="${PSQL:?defina PSQL (banco local descartável ou homologação; nunca produção)}"
M1="$ROOT/supabase/migrations/20261029220000_captacao_testemunhas_automaticas.sql"
M2="$ROOT/supabase/migrations/20261104130000_captacao_corretor_sem_creci.sql"
M3="$ROOT/supabase/migrations/20261104140000_creci_so_zeros_sem_creci.sql"
MIG="$ROOT/supabase/migrations/20270126120000_captador_creci_corretor.sql"
RB="$ROOT/supabase/rollback/20270126120000_captador_creci_corretor.rollback.sql"
strip() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);\s*$' "$1"; }
suite() { echo "SAVEPOINT s;"; echo "\\echo [$2]"; strip "$1"; echo "RESET ROLE;"; echo "ROLLBACK TO SAVEPOINT s;"; }
{
  echo "BEGIN;"
  echo "DO \$\$ BEGIN IF to_regrole('mt_1b_definer') IS NOT NULL THEN GRANT USAGE ON SCHEMA auth TO mt_1b_definer; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO mt_1b_definer; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO mt_1b_definer; END IF; END \$\$;"
  strip "$M1"
  strip "$M2"
  strip "$M3"
  echo "\\echo [base 140000 ok]"
  echo "CREATE TEMP TABLE fp_antes ON COMMIT DROP AS SELECT p.oid::regprocedure::text f, md5(pg_get_functiondef(p.oid)) m, p.proacl::text a FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname LIKE 'exclusive_testemunha%';"
  strip "$MIG"
  echo "\\echo [migration ok]"
  suite "$HERE/captador_creci_corretor.sql" "suite nova (captador com CRECI = Corretor)"
  suite "$HERE/captacao_corretor_sem_creci.sql" "suite captador sem CRECI 130000 (com a nova)"
  suite "$HERE/creci_so_zeros_sem_creci.sql" "suite CRECI so zeros / proprietario 140000 (com a nova)"
  strip "$RB"
  echo "\\echo [rollback ok]"
  echo "SELECT 'rollback: funcoes_diferentes=' || count(*) FROM (SELECT f, m, a FROM fp_antes EXCEPT SELECT p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid)), p.proacl::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname LIKE 'exclusive_testemunha%') x;"
  echo "SELECT 'rollback: funcoes_sobrando=' || count(*) FROM pg_proc WHERE proname = 'exclusive_testemunha_2_usuario_escolher';"
  echo "SELECT 'rollback: coluna_nova=' || count(*) FROM information_schema.columns WHERE table_name='exclusive_captures' AND column_name='testemunha_2_usuario_id';"
  suite "$HERE/clicksign_testemunhas_auto.sql" "suite testemunhas automaticas (depois do rollback)"
  suite "$HERE/captacao_corretor_sem_creci.sql" "suite captador sem CRECI 130000 (depois do rollback)"
  suite "$HERE/creci_so_zeros_sem_creci.sql" "suite CRECI so zeros 140000 (depois do rollback)"
  strip "$MIG"
  echo "\\echo [reaplicada ok]"
  echo "ROLLBACK;"
} | $PSQL -X -q -At -v ON_ERROR_STOP=1 2>&1 | grep -E "^\[|^(ok|FALHA|TOTAL=|rollback)|ERROR|LINE|DETAIL|CONTEXT|psql:" > "${TMPDIR:-/tmp}/run-ccc.$$" || true
OUT="${TMPDIR:-/tmp}/run-ccc.$$"
cat "$OUT"
# Falhas ESPERADAS nas suítes antigas rodando COM a nova: são exatamente as regras que Denis mudou em
# 02/12 (captador com CRECI deixa de ser testemunha 1; testemunha 2 pode ser avulsa). Depois do rollback
# elas voltam a passar. Qualquer outra falha (ou ERROR) reprova.
ESPERADAS=(
  "com CRECI: testemunha 1 = corretor, 2 = gestor da equipe, sem bloco contrato, mesma impressão digital de antes"
  "captador com CRECI: testemunha digitada não se aplica"
  "CRECI real: modo padrão, testemunhas automáticas e a mesma impressão digital de antes"
  "testemunha automática (gestor) que é proprietária: bloqueia com aviso"
  "caso normal volta a ficar completo"
)
inesperadas=0
while IFS= read -r l; do
  msg="${l#FALHA }"
  achou=0
  for e in "${ESPERADAS[@]}"; do [ "$msg" = "$e" ] && achou=1; done
  [ $achou = 1 ] || { echo "INESPERADA: $msg"; inesperadas=$((inesperadas + 1)); }
done < <(grep '^FALHA ' "$OUT")
esp=$(grep -c '^FALHA ' "$OUT" || true)
grep -q -E 'ERROR|psql:' "$OUT" && { echo "RESULTADO: ERRO SQL"; rm -f "$OUT"; exit 1; }
grep -q '^\[reaplicada ok\]' "$OUT" || { echo "RESULTADO: não chegou ao fim"; rm -f "$OUT"; exit 1; }
rm -f "$OUT"
echo "RESULTADO: falhas=$esp (esperadas=${#ESPERADAS[@]}, inesperadas=$inesperadas)"
[ "$inesperadas" = 0 ] && [ "$esp" = "${#ESPERADAS[@]}" ]
