#!/usr/bin/env bash
# t_7ee27bc3 (migration 20270415140000): roda as 3 provas com o runner do kit (fabrica/kit-testes/runner-sql.sh,
# chamado COMO ESTÁ). Banco descartável com a ESTRUTURA da produção, sem nenhuma linha de dado: pg_restore
# --section pre-data/post-data de um dump só leitura + as permissões (entradas ACL) do dump, como em produção + o
# bloco auth.* de supabase/multiempresa/clone-bootstrap.sql (auth.jwt()).
#   1) DEPOIS:   [migration] + suíte                         => TOTAL=26 ok=26 falhas=0
#   2) CONTROLE: suíte SEM a migration                       => o runner TEM de reprovar com TOTAL=26 ok=20 falhas=6,
#                e as 6 falhas são EXATAMENTE os rótulos da regra nova (a)×2, (f)×1, (g)×3
#   3) ROLLBACK: [migration, rollback] + suíte do rollback   => TOTAL=5 ok=5 falhas=0
# Uso: PSQL="docker exec -i <container> psql -U supabase_admin -h localhost -d postgres" [KIT=<dir do kit>] bash <este>
set -euo pipefail
export LC_ALL=C
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (banco descartável; nunca produção)}"
KIT=${KIT:-/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes}
R="$KIT/runner-sql.sh"
MIG="$RAIZ/supabase/migrations/20270415140000_leads_reativacao_pediu_pessoa_whats.sql"
RB="$RAIZ/docs/sql/rollback/20270415140000_leads_reativacao_pediu_pessoa_whats.rollback.sql"
S="$DIR/leads_reativacao_pediu_pessoa.sql"; CAT="$DIR/leads_reativacao_pediu_pessoa.catalogo.txt"
SRB="$DIR/leads_reativacao_pediu_pessoa_rollback.sql"; CATRB="$DIR/leads_reativacao_pediu_pessoa_rollback.catalogo.txt"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT

echo "== 1) DEPOIS (com a migration)"
bash "$R" "$S" 26 "$CAT" "$MIG"

echo "== 2) CONTROLE (sem a migration: tem de reprovar)"
rc=0; bash "$R" "$S" 26 "$CAT" > "$T/controle.out" || rc=$?
cat "$T/controle.out"
[ "$rc" -ne 0 ] || { echo "ERRO: o controle sem a migration passou; a suíte não prova a regra nova"; exit 1; }
grep -qx 'TOTAL=26 ok=20 falhas=6' "$T/controle.out" || { echo "ERRO: controle diferente de 20 ok / 6 FALHA"; exit 1; }
cat > "$T/esperado" <<'EOF'
FALHA (a) 1 aviso reativacao pendente para o responsável atual
FALHA (a) só esse aviso: nenhum passagem/pronto a mais
FALHA (f) o aviso passa ao corretor novo, pendente
FALHA (g) pediu_pessoa gravou o aviso a reservar
FALHA (g) reservar devolve 1 aviso, ao telefone do responsável, e marca enviando
FALHA (g) texto: linha 🙋 logo abaixo do título, uma vez, antes da etiqueta Reativação
EOF
{ grep '^FALHA ' "$T/controle.out" || [ $? -eq 1 ]; } | sort > "$T/vistas"
sort "$T/esperado" > "$T/esperadas"
cmp -s "$T/esperadas" "$T/vistas" || { echo "ERRO: as falhas do controle não são exatamente os 6 rótulos da regra nova"; exit 1; }
echo "CONTROLE: OK (sem a migration o runner reprova, e só nos 6 rótulos da regra nova)"

echo "== 3) ROLLBACK (migration + rollback)"
bash "$R" "$SRB" 5 "$CATRB" "$MIG" "$RB"
echo "SUITE: OK (passa depois 26/26 / falha sem a migration 20+6 / rollback 5/5)"
