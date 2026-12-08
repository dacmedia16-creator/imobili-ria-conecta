#!/usr/bin/env bash
# Ensaio com os DADOS EXISTENTES (cópia/homologação; nunca produção), t_e0053841, numa transação revertida:
# guarda o resolvedor de TODAS as captações ativas, aplica 20270324120000 + 20270325120000 e confere que
# nenhuma mudou de impressão digital (dados), pdf_ok, ok ou testemunhas 1/2, exceto as que ficaram
# completas por não exigir mais CPF da digitada (F4). Imprime só contagens (sem nome, e-mail ou telefone).
# Uso: PSQL="docker exec -i t22-pg psql -U supabase_admin -d postgres" bash supabase/tests/run-captacao-testemunhas-extras-dados.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PSQL="${PSQL:?defina PSQL (cópia descartável ou homologação; nunca produção)}"
strip() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);\s*$' "$1"; }
OUT="$(mktemp "${TMPDIR:-/tmp}/run-txd.XXXXXX")"
trap 'rm -f "$OUT"' EXIT
{
  echo "BEGIN;"
  echo "SET client_min_messages = warning;"
  echo "CREATE TEMP TABLE antes ON COMMIT DROP AS SELECT c.id, public.exclusive_testemunhas_resolver(c.id) r FROM public.exclusive_captures c WHERE c.discarded_at IS NULL;"
  strip "$ROOT/supabase/migrations/20270324120000_captacao_testemunhas_extras.sql"
  strip "$ROOT/supabase/migrations/20270325120000_captacao_testemunhas_digitadas_sem_cpf.sql"
  cat <<'SQL'
CREATE TEMP TABLE depois ON COMMIT DROP AS SELECT a.id, a.r ra, public.exclusive_testemunhas_resolver(a.id) rd FROM antes a;
SELECT 'captacoes=' || count(*) FROM depois;
SELECT 'com_pdf_ok_antes=' || count(*) FILTER (WHERE (ra->>'pdf_ok')::bool) FROM depois;
SELECT 'dados_mudou=' || count(*) FILTER (WHERE ra->>'dados' IS DISTINCT FROM rd->>'dados') FROM depois;
SELECT 'pdf_ok_mudou=' || count(*) FILTER (WHERE ra->>'pdf_ok' IS DISTINCT FROM rd->>'pdf_ok') FROM depois;
SELECT 'testemunhas_mudou=' || count(*) FILTER (WHERE ra->'corretor'->>'id' IS DISTINCT FROM rd->'corretor'->>'id'
  OR ra->'gestor'->>'id' IS DISTINCT FROM rd->'gestor'->>'id' OR ra->'corretor'->>'cpf' IS DISTINCT FROM rd->'corretor'->>'cpf'
  OR ra->'gestor'->>'cpf' IS DISTINCT FROM rd->'gestor'->>'cpf' OR ra->>'modo' IS DISTINCT FROM rd->>'modo') FROM depois;
SELECT 'ok_virou_falso=' || count(*) FILTER (WHERE (ra->>'ok')::bool AND NOT (rd->>'ok')::bool) FROM depois;
SELECT 'ok_virou_verdadeiro_so_por_cpf=' || count(*) FILTER (WHERE NOT (ra->>'ok')::bool AND (rd->>'ok')::bool
  AND ra::text LIKE '%CPF válido%') FROM depois;
SELECT 'ok_virou_verdadeiro_outro_motivo=' || count(*) FILTER (WHERE NOT (ra->>'ok')::bool AND (rd->>'ok')::bool
  AND ra::text NOT LIKE '%CPF válido%') FROM depois;
SELECT 'extras_lidos=' || count(*) FILTER (WHERE public.exclusive_testemunhas_extras_envio(id) = '[]'::jsonb) FROM depois;
SQL
  echo "ROLLBACK;"
} | $PSQL -X -q -At -v ON_ERROR_STOP=1 > "$OUT" 2>&1 && rc=0 || rc=$?
# psql/PLpgSQL podem trazer dado de captação em DETAIL/CONTEXT até num erro. Nunca imprima texto livre.
# Em erro, só a classe de saída; em sucesso, somente as oito contagens permitidas abaixo.
[ "$rc" = 0 ] || { echo "RESULTADO: erro_sql rc=$rc (sem saída do banco)"; exit 1; }
# Cada linha devolvida tem de casar INTEIRA com ^<nome permitido>=[0-9]+$, cada nome exatamente uma vez.
# Qualquer linha fora disso (ex.: contagem válida seguida de texto) -> código fixo e saída != 0, sem ecoar
# nada do que o psql devolveu. Só se imprime a contagem reconstruída (nome fixo + número).
CHAVES=(captacoes com_pdf_ok_antes dados_mudou pdf_ok_mudou testemunhas_mudou ok_virou_falso
  ok_virou_verdadeiro_so_por_cpf ok_virou_verdadeiro_outro_motivo extras_lidos)
CHAVES_RE="^($(IFS='|'; echo "${CHAVES[*]}"))=[0-9]+\$"
nlinhas_fora="$(grep -cvE "$CHAVES_RE" "$OUT" || true)"
[ "$nlinhas_fora" = 0 ] || { echo "RESULTADO: erro_formato linhas_fora_do_formato=$nlinhas_fora (sem saída do banco)"; exit 1; }
declare -A V=()
while IFS= read -r l; do
  [[ "$l" =~ ^([a-z_]+)=([0-9]+)$ ]] || { echo "RESULTADO: erro_formato (sem saída do banco)"; exit 1; }
  [ -z "${V[${BASH_REMATCH[1]}]+x}" ] || { echo "RESULTADO: erro_formato contagem_repetida (sem saída do banco)"; exit 1; }
  V[${BASH_REMATCH[1]}]=$((10#${BASH_REMATCH[2]}))
done < "$OUT"
for k in "${CHAVES[@]}"; do
  [ -n "${V[$k]+x}" ] || { echo "RESULTADO: erro_formato contagem_ausente=$k (sem saída do banco)"; exit 1; }
  echo "$k=${V[$k]}"
done
val() { echo "${V[$1]}"; }
erro=0
[ "$(val captacoes)" -gt 0 ] || { echo "ERRO: nenhuma captação"; erro=1; }
for k in dados_mudou pdf_ok_mudou testemunhas_mudou ok_virou_falso ok_virou_verdadeiro_outro_motivo; do
  [ "$(val "$k")" = 0 ] || { echo "ERRO: $k=$(val "$k")"; erro=1; }
done
[ "$(val extras_lidos)" = "$(val captacoes)" ] || { echo "ERRO: extras_envio não devolveu [] para todas"; erro=1; }
[ "$erro" = 0 ] || { echo "RESULTADO: REPROVADO"; exit 1; }
echo "RESULTADO: APROVADO"
