#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
kit=/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes
t=supabase/tests/crm-venda
m=supabase/migrations/20270429120000_crm_venda_temperaturas.sql
b=docs/sql/rollback/20270429120000_crm_venda_temperaturas
bash "$kit/runner-sql.sh" "$t/resultado.sql" 104 "$t/catalogo.txt" "$t/antes.sql" "$m" "$t/expansao.sql" \
  "$b.rollback.sql" "$t/suspenso.sql" "$b.reativar.sql" "$t/matriz.sql" "$t/regras.sql" "$t/volume.sql"
bash "$kit/runner-sql.sh" supabase/tests/crm_arquivo.sql 123 supabase/tests/crm_arquivo.catalogo.txt "$m"
