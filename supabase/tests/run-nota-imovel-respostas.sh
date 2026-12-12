#!/usr/bin/env bash
# Nota do imóvel F2 (t_2274a578, migration 20270420120000): roda a suíte pelo runner do kit (COMO ESTÁ).
# Banco descartável com a ESTRUTURA da produção e nenhuma linha de dado (pg_restore --schema-only, --network none,
# --memory 1g, --label max.cartao=t_2274a578). Nunca produção: o runner recusa a ref de produção.
#   1) DEPOIS:   montagem → migration → rollback → foto → migration → suíte    => TOTAL=39 ok=39 falhas=0
#   2) CONTROLE: a mesma lista com uma migration "aberta" (gestor grava e RLS de leitura liberada para a org toda)
#                => o runner TEM de reprovar (prova que a suíte pega gestor gravando e leitura vazando).
# Uso: PSQL="docker exec -i <container> psql -U supabase_admin -d postgres" [KIT=<dir do kit>] bash <este>
set -euo pipefail
export LC_ALL=C
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (banco descartável; nunca produção)}"
KIT=${KIT:-/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes}
R="$KIT/runner-sql.sh"
V=20270420120000
MIG="$RAIZ/supabase/migrations/${V}_nota_imovel_respostas.sql"
RB="$RAIZ/docs/sql/rollback/${V}_nota_imovel_respostas.rollback.sql"
S="$DIR/nota_imovel_respostas.sql"; CAT="$DIR/nota_imovel_respostas.catalogo.txt"
MONT="$DIR/nota_imovel_respostas_montagem.sql"; FOTO="$DIR/nota_imovel_respostas_foto_rollback.sql"

echo "== 1) DEPOIS (migration, rollback, migration)"
bash "$R" "$S" 39 "$CAT" "$MONT" "$MIG" "$RB" "$FOTO" "$MIG"

echo "== 2) CONTROLE (migration aberta: gestor grava e leitura sem exclusive_can_view; tem de reprovar)"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
ABERTA="$T/${V}_nota_imovel_respostas_aberta.sql"
sed -e "s/OR coalesce(public.has_any_role(_uid, ARRAY\['admin','super_admin'\]/OR coalesce(public.has_any_role(_uid, ARRAY['admin','super_admin','gestor']/" \
    -e "s/USING (organization_id = public.current_org_id() AND public.exclusive_can_view(capture_id, auth.uid()));/USING (organization_id = public.current_org_id());/" \
    "$MIG" > "$ABERTA"
cmp -s "$MIG" "$ABERTA" && { echo "ERRO: o controle não alterou a migration"; exit 1; }
[ "$(diff "$MIG" "$ABERTA" | grep -c '^>')" = 2 ] || { echo "ERRO: o controle deveria trocar exatamente 2 linhas"; exit 1; }
rc=0; bash "$R" "$S" 39 "$CAT" "$MONT" "$ABERTA" "$RB" "$FOTO" "$ABERTA" > "$T/controle.out" || rc=$?
cat "$T/controle.out"
[ "$rc" -ne 0 ] || { echo "ERRO: o controle com a migration aberta passou; a suíte não prova a matriz"; exit 1; }
echo "CONTROLE: OK (com a migration aberta o runner reprova)"
echo "SUITE: OK (depois 39/39; controle aberto reprova)"
