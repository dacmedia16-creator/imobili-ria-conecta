#!/usr/bin/env bash
# Runner da F2b "Entrar como" para líderes (cartão t_aa17eb0f, migration 20270413120000).
# SÓ em container Docker DESCARTÁVEL sem rede, com o esquema do ADM (ex.: imagem f1r2-pg:base). Recusa container
# com rede e o identificador da homologação/produção antes de qualquer SQL de teste.
# Usa o runner do kit da fábrica v3 SEM mudança de lógica (supabase/tests/kit-runner-sql.sh = cópia idêntica,
# cmp, de fabrica/kit-testes/runner-sql.sh). Cada rodada numa transação desfeita (ROLLBACK):
#   1) suíte entrar_como_vinculo.sql, TOTAL=20: montagem(F1) -> F1 -> F2 -> F2b -> rollback F2b -> F2b;
#   2) rollback da F2b sem população, TOTAL=4: F1 -> F2 -> fotografa -> F2b -> rollback F2b -> compara;
#   3) rollback da F2b COM população (legado + reservas, vínculos, provas consumidas e não), TOTAL=4.
# Controle (passo 4, opcional com CONTROLE=1): a mesma suíte na base F2 (sem a F2b) TEM de reprovar.
# Uso: bash supabase/tests/run-entrar-como-vinculo.sh <container>
set -euo pipefail
C="${1:?uso: run-entrar-como-vinculo.sh <container descartável>}"
case "$C" in *[!A-Za-z0-9_.-]*) echo "nome de container inválido" >&2; exit 1 ;; esac
[ "$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$C")" = "none" ] || { echo "Recusado: container com rede." >&2; exit 1; }
SID="$(docker exec -i "$C" psql -U supabase_admin -d postgres -X -q -At -c "select system_identifier from pg_control_system()")"
[ "$SID" != "7678069749886157684" ] || { echo "Recusado: identificador da homologação." >&2; exit 1; }
DIR="$(cd "$(dirname "$0")" && pwd)"
RAIZ="$(cd "$DIR/../.." && pwd)"
cmp -s "$DIR/kit-runner-sql.sh" "${KIT_RUNNER:-$DIR/kit-runner-sql.sh}" || { echo "kit-runner-sql.sh difere do kit" >&2; exit 1; }
# A imagem local tem auth.users reduzido; completa as colunas do GoTrue que a F2 usa (o mesmo complemento da
# revisão da F2). Só no container descartável; idempotente.
docker exec -i -e PGOPTIONS=-cclient_min_messages=warning "$C" psql -U supabase_admin -d postgres -X -q -v ON_ERROR_STOP=1 -c "ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS phone text UNIQUE, ADD COLUMN IF NOT EXISTS email_change_token_new text,
  ADD COLUMN IF NOT EXISTS email_change_token_current text, ADD COLUMN IF NOT EXISTS email_change_confirm_status smallint,
  ADD COLUMN IF NOT EXISTS phone_change text, ADD COLUMN IF NOT EXISTS phone_change_token text,
  ADD COLUMN IF NOT EXISTS phone_change_sent_at timestamptz" >/dev/null
export PSQL="docker exec -i $C psql -U supabase_admin -d postgres"

F1="$RAIZ/supabase/migrations/20270329120000_entrar_como_politica.sql"
F2="$RAIZ/supabase/migrations/20270412120000_entrar_como_bloqueios.sql"
MIG="$RAIZ/supabase/migrations/20270413120000_entrar_como_vinculo.sql"
RB="$RAIZ/supabase/rollback/20270413120000_entrar_como_vinculo.sql"
MONT="$DIR/entrar_como_politica_montagem.sql"
LEG="$DIR/entrar_como_politica_legado.sql"
ANTES="$DIR/entrar_como_vinculo_estado_antes.sql"
POP="$DIR/entrar_como_vinculo_populacao.sql"
echo "== 1/3 suíte entrar_como_vinculo (20) =="
bash "$DIR/kit-runner-sql.sh" "$DIR/entrar_como_vinculo.sql" 20 "$DIR/entrar_como_vinculo.catalogo.txt" "$MONT" "$F1" "$F2" "$MIG" "$RB" "$MIG"
echo "== 2/3 rollback F2b sem população: estado volta igual (4) =="
bash "$DIR/kit-runner-sql.sh" "$DIR/entrar_como_vinculo_rollback.sql" 4 "$DIR/entrar_como_vinculo_rollback.catalogo.txt" "$F1" "$F2" "$ANTES" "$MIG" "$RB"
echo "== 3/3 rollback F2b com população: estado volta igual (4) =="
bash "$DIR/kit-runner-sql.sh" "$DIR/entrar_como_vinculo_rollback.sql" 4 "$DIR/entrar_como_vinculo_rollback.catalogo.txt" "$MONT" "$LEG" "$F1" "$F2" "$ANTES" "$MIG" "$POP" "$RB"
if [ "${CONTROLE:-0}" = 1 ]; then
  echo "== controle: a mesma suíte na base F2 (sem a F2b) tem de REPROVAR =="
  rc=0
  bash "$DIR/kit-runner-sql.sh" "$DIR/entrar_como_vinculo.sql" 20 "$DIR/entrar_como_vinculo.catalogo.txt" "$MONT" "$F1" "$F2" || rc=$?
  [ "$rc" -ne 0 ] || { echo "CONTROLE FALHOU: a suíte passou sem a F2b"; exit 1; }
  echo "controle ok: rc=$rc sem a F2b"
fi
echo "RESULTADO GERAL: OK (20/20 + 4/4 + 4/4)"
