#!/usr/bin/env bash
# Runner da 20270414120000_entrar_como_revogacao (cartão t_881460a7, F3 — decisões #3417, #3433 e #3443).
# SÓ em container Docker DESCARTÁVEL sem rede, com o esquema do ADM (ex.: imagem f1r2-pg:base). Recusa container
# com rede e o identificador da homologação antes de qualquer escrita. Falha de preparação = mensagem FIXA.
# Usa o runner do kit da fábrica v3 SEM mudança de lógica (supabase/tests/kit-runner-sql.sh, cópia idêntica).
# Cada rodada numa transação desfeita (ROLLBACK):
#   1) suíte entrar_como_revogacao.sql, TOTAL=15: montagem -> F1 -> F2 -> F2b -> ESTA -> chave OFF -> rollback
#      -> ESTA -> texto do rollback real (rb_texto, gerado aqui; o caso 14 executa o rollback NÃO destrutivo
#      com emissão em trânsito, sem e com chave OFF confirmada, e a sessão tardia DEPOIS dele);
#   2) rollback desta migration sem população, TOTAL=4: F1 -> F2 -> F2b -> fotografa -> ESTA -> chave OFF
#      -> rollback -> compara (F1/F2/F2b iguais; a recuperação continua instalada);
#   3) rollback COM população (sessão marcada não vinculada, vínculo encerrado, sessão marcada tardia viva,
#      login independente), TOTAL=4: a varredura do rollback revoga a tardia e, depois do rollback, o
#      reconciliador ainda revoga um commit atrasado.
# Controle (CONTROLE=1): a mesma suíte na base F2b (sem esta migration) TEM de reprovar.
# Uso: bash supabase/tests/run-entrar-como-revogacao.sh <container>
set -euo pipefail
export LC_ALL=C
pare() { echo "RESULTADO: FALHOU ($1)"; exit 1; }
[ "$#" -eq 1 ] || pare "uso: run-entrar-como-revogacao.sh <container descartavel>"
C="$1"
case "$C" in '' | *[!A-Za-z0-9_.-]*) pare "nome de container invalido" ;; esac
REDE="$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$C" 2>/dev/null)" || pare "container inexistente"
[ "$REDE" = "none" ] || pare "container com rede"
SID="$(docker exec -i "$C" psql -U supabase_admin -d postgres -X -q -At -c "select system_identifier from pg_control_system()" 2>/dev/null)" \
  || pare "banco inacessivel"
case "$SID" in '' | *[!0-9]*) pare "identificador do banco invalido" ;; esac
[ "$SID" != "7678069749886157684" ] || pare "identificador da homologacao"
DIR="$(cd "$(dirname "$0")" && pwd)"
RAIZ="$(cd "$DIR/../.." && pwd)"
cmp -s "$DIR/kit-runner-sql.sh" "${KIT_RUNNER:-$DIR/kit-runner-sql.sh}" || pare "kit-runner-sql.sh difere do kit"
F1="$RAIZ/supabase/migrations/20270329120000_entrar_como_politica.sql"
F2="$RAIZ/supabase/migrations/20270412120000_entrar_como_bloqueios.sql"
F2B="$RAIZ/supabase/migrations/20270413120000_entrar_como_vinculo.sql"
MIG="$RAIZ/supabase/migrations/20270414120000_entrar_como_revogacao.sql"
RB="$RAIZ/supabase/rollback/20270414120000_entrar_como_revogacao.sql"
MONT="$DIR/entrar_como_politica_montagem.sql"
ANTES="$DIR/entrar_como_vinculo_estado_antes.sql"
POP="$DIR/entrar_como_revogacao_populacao.sql"
OFF="$DIR/entrar_como_revogacao_chave_off.sql"
for f in "$F1" "$F2" "$F2B" "$MIG" "$RB" "$MONT" "$ANTES" "$POP" "$OFF" "$DIR/entrar_como_revogacao.sql" \
         "$DIR/entrar_como_revogacao.catalogo.txt" "$DIR/entrar_como_revogacao_rollback.sql" \
         "$DIR/entrar_como_revogacao_rollback.catalogo.txt"; do
  [ -f "$f" ] && [ -r "$f" ] || pare "arquivo de entrada ausente"
done
# Mesmo complemento de auth.users do runner da F2/F2b (imagem local reduzida). Só no container descartável.
docker exec -i -e PGOPTIONS=-cclient_min_messages=warning "$C" psql -U supabase_admin -d postgres -X -q -v ON_ERROR_STOP=1 -c "ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS phone text UNIQUE, ADD COLUMN IF NOT EXISTS email_change_token_new text,
  ADD COLUMN IF NOT EXISTS email_change_token_current text, ADD COLUMN IF NOT EXISTS email_change_confirm_status smallint,
  ADD COLUMN IF NOT EXISTS phone_change text, ADD COLUMN IF NOT EXISTS phone_change_token text,
  ADD COLUMN IF NOT EXISTS phone_change_sent_at timestamptz" >/dev/null 2>&1 || pare "preparacao do container"
export PSQL="docker exec -i $C psql -U supabase_admin -d postgres"

# Texto do arquivo REAL de rollback numa tabela temporária (o caso 14 o executa com intenção aberta e depois).
TMPD="$(mktemp -d)"; trap 'rm -rf "$TMPD"' EXIT
RBT="$TMPD/rb_texto.sql"
grep -q 'RBTEXTO' "$RB" && pare "rollback contem o delimitador reservado"
{ printf 'CREATE TEMP TABLE rb_texto AS SELECT $RBTEXTO$'; cat "$RB"; printf '$RBTEXTO$::text AS t;\n'; } >"$RBT" \
  || pare "preparacao do texto do rollback"

echo "== 1/3 suíte entrar_como_revogacao (15) =="
bash "$DIR/kit-runner-sql.sh" "$DIR/entrar_como_revogacao.sql" 15 "$DIR/entrar_como_revogacao.catalogo.txt" "$MONT" "$F1" "$F2" "$F2B" "$MIG" "$OFF" "$RB" "$MIG" "$RBT"
echo "== 2/3 rollback sem população: estado volta igual (4) =="
bash "$DIR/kit-runner-sql.sh" "$DIR/entrar_como_revogacao_rollback.sql" 4 "$DIR/entrar_como_revogacao_rollback.catalogo.txt" "$F1" "$F2" "$F2B" "$ANTES" "$MIG" "$OFF" "$RB"
echo "== 3/3 rollback com população: sessões marcadas revogadas (inclusive a tardia), resto intacto (4) =="
bash "$DIR/kit-runner-sql.sh" "$DIR/entrar_como_revogacao_rollback.sql" 4 "$DIR/entrar_como_revogacao_rollback.catalogo.txt" "$MONT" "$F1" "$F2" "$F2B" "$ANTES" "$MIG" "$POP" "$OFF" "$RB"
if [ "${CONTROLE:-0}" = 1 ]; then
  echo "== controle: a mesma suíte na base F2b (sem esta migration) tem de REPROVAR =="
  rc=0
  bash "$DIR/kit-runner-sql.sh" "$DIR/entrar_como_revogacao.sql" 15 "$DIR/entrar_como_revogacao.catalogo.txt" "$MONT" "$F1" "$F2" "$F2B" "$RBT" || rc=$?
  [ "$rc" -ne 0 ] || pare "controle: a suite passou sem a migration"
  echo "controle ok: rc=$rc sem a migration"
fi
echo "RESULTADO GERAL: OK (15/15 + 4/4 + 4/4)"
