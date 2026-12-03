#!/usr/bin/env bash
# "Equipe sem líder" (migration 20270127120000, t_182cb2f2) numa ÚNICA transação revertida:
# hash -> migration -> suíte -> rollback -> hash igual -> reaplica -> ROLLBACK. Nada fica gravado.
# Uso: PSQL="bash <hq.sh> -" bash supabase/tests/run-equipe-sem-lider.sh  (banco descartável ou homologação; nunca produção)
# Controle negativo: SEM_MIGRATION=1 roda a suíte sem a migration e TEM de dar FALHAS.
# Sai com código 1 se houver FALHA.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PSQL="${PSQL:?defina PSQL (banco local descartável ou homologação; nunca produção)}"
MIG="$ROOT/supabase/migrations/20270127120000_equipe_sem_lider.sql"
RB="$ROOT/supabase/rollback/20270127120000_equipe_sem_lider.rollback.sql"
strip() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);\s*$' "$1"; }
HASH="SELECT 'hash: ' || md5(
  (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid = 'public.enforce_team_leader_role'::regproc) ||
  (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid = 'public.painel_equipe_equipes'::regproc) ||
  (SELECT coalesce(qual, '') || coalesce(with_check, '') FROM pg_policies WHERE tablename = 'teams' AND policyname = 'teams_write') ||
  (SELECT is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'teams' AND column_name = 'lider_id') ||
  coalesce((SELECT col_description(attrelid, attnum) FROM pg_attribute
            WHERE attrelid = 'public.teams'::regclass AND attname = 'lider_id'), '-'));"
OUT="$(
{
  echo "BEGIN;"
  echo "$HASH"
  if [[ "${SEM_MIGRATION:-}" == "1" ]]; then
    echo "\\echo [CONTROLE NEGATIVO: sem a migration 20270127120000]"
  else
    strip "$MIG"
    echo "\\echo [migration ok]"
  fi
  echo "SAVEPOINT s1;"
  echo "\\echo [suite equipe_sem_lider]"
  strip "$HERE/equipe_sem_lider.sql"
  echo "RESET ROLE;"
  echo "ROLLBACK TO SAVEPOINT s1;"
  if [[ "${SEM_MIGRATION:-}" != "1" ]]; then
    # Rollback com equipe sem líder no banco tem de PARAR (não pode apagar dado nem deixar meio aplicado).
    echo "SAVEPOINT s2;"
    echo "SET LOCAL session_replication_role = replica;"
    echo "INSERT INTO public.organizations (id, slug, nome, status) VALUES ('a3000000-0000-4000-8000-0000000000b0', 'teste-esl-rb', 'ESL RB', 'ativa');"
    echo "INSERT INTO public.teams (id, nome, organization_id, lider_id) VALUES ('a3000000-0000-4000-8000-00000000eb01', 'RB', 'a3000000-0000-4000-8000-0000000000b0', NULL);"
    echo "SET LOCAL session_replication_role = origin;"
    # Só o bloco-guarda do rollback (DO $$ … END $$;): tem de dar erro "Rollback parado". O erro aborta até o s2.
    echo "\\set ON_ERROR_STOP 0"
    strip "$RB" | sed -n '/^DO \$\$/,/^END \$\$;/p'
    echo "\\set ON_ERROR_STOP 1"
    echo "ROLLBACK TO SAVEPOINT s2;"
    echo "SELECT CASE WHEN (SELECT is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='teams' AND column_name='lider_id') = 'YES' THEN 'ok lider_id segue aceitando NULL depois da guarda' ELSE 'FALHA guarda mexeu na coluna' END;"
    strip "$RB"
    echo "\\echo [rollback ok]"
    echo "$HASH"
    strip "$MIG"
    echo "\\echo [reaplicada ok]"
  fi
  echo "ROLLBACK;"
} | $PSQL -X -q -At -v ON_ERROR_STOP=1 2>&1 \
  | sed -E 's/^(psql:[^ ]* )?ERROR:  (Rollback parado: 1 equipe\(s\) sem líder\..*)$/ok rollback para com equipe sem lider: \2/' \
  | sed -E '/^CONTEXT:  PL\/pgSQL function inline_code_block/d' \
  | grep -E "^\[|^(ok|FALHA|TOTAL=|hash)|ERROR|LINE|DETAIL|CONTEXT|psql:" || true
)"
echo "$OUT"
if echo "$OUT" | grep -qE "^FALHA|ERROR|psql:"; then exit 1; fi
echo "$OUT" | grep -q "^TOTAL=" || exit 1
if [[ "${SEM_MIGRATION:-}" != "1" ]]; then
  echo "$OUT" | grep -q "^ok rollback para com equipe sem lider" || { echo "FALHA guarda do rollback nao parou"; exit 1; }
  [[ "$(echo "$OUT" | grep -c '^hash: ')" == "2" ]] || { echo "FALHA hash nao apareceu 2x"; exit 1; }
  [[ "$(echo "$OUT" | grep '^hash: ' | sort -u | wc -l)" == "1" ]] || { echo "FALHA rollback nao volta ao estado anterior"; exit 1; }
fi
