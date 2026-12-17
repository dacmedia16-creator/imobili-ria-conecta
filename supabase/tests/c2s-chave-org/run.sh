#!/usr/bin/env bash
# t_15752e22 — C2S chave por imobiliária F4a. Roda a suíte pelo runner-sql.sh do kit da fábrica (COMO ESTÁ), num Postgres
# Supabase descartável SEM REDE, 1 GB, com o rótulo do cartão, removido ao sair.
# O banco é um clone de ESTRUTURA do public (pg_restore --schema-only do backup de 14/12/2026): nenhum dado é lido.
# Ordem: antes.sql → F1 (20270430130000) → F4a → rollback → volta.sql (fixtures) → F4a → suíte.
# Uso (na raiz do repo):  HERMES_KANBAN_TASK=t_15752e22 DUMP=<backup .dump> bash supabase/tests/c2s-chave-org/run.sh
# Com LAB=1 o banco fica de pé (para depurar) e o nome do contêiner é impresso; remova com limpar-bancos-teste.py.
set -euo pipefail
cd "$(dirname "$0")/../../.."
: "${HERMES_KANBAN_TASK:?}" "${DUMP:?caminho do backup (.dump) para o clone só de estrutura (ex.: pre634-…20261214…dump)}"
[[ $HERMES_KANBAN_TASK =~ ^t_[a-f0-9]{8}$ ]]
kit=/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes
t=supabase/tests/c2s-chave-org
f1=supabase/migrations/20270430130000_leads_c2s_acompanhar.sql
m=supabase/migrations/20270430140000_leads_c2s_chave_org.sql
m2=supabase/migrations/20270516120000_c2s_chave_super_admin_plataforma.sql
rb2=docs/sql/rollback/20270516120000_c2s_chave_super_admin_plataforma.rollback.sql
rb=docs/sql/rollback/20270430140000_leads_c2s_chave_org.rollback.sql
total=$(grep -c . "$t/catalogo.txt")
c=$(docker run --pull never -d --name "c2schave-$HERMES_KANBAN_TASK-$$" --memory 1g --label "max.cartao=$HERMES_KANBAN_TASK" \
  --network none -e POSTGRES_HOST_AUTH_METHOD=trust public.ecr.aws/supabase/postgres:17.6.1.165)
limpar() {
  [[ -n ${LAB:-} ]] && { echo "LAB: contêiner $c mantido"; return 0; }
  docker rm -fv "$c" >/dev/null || exit 1
  restantes=$(docker ps -aq --no-trunc --filter "id=$c") || exit 1
  [[ -z $restantes ]] || exit 1
}
trap limpar EXIT
for _ in {1..90}; do
  if docker exec "$c" pg_isready -h 127.0.0.1 -U postgres -q; then break; fi
  sleep 1
done
sleep 2
docker exec "$c" pg_isready -h 127.0.0.1 -U postgres -q
sa=(docker exec -i "$c" psql -U supabase_admin -d postgres -Xq -v ON_ERROR_STOP=1)
prep=scripts/demo/ensaio/00_prep_auth.sql
grep -v -E '^CREATE (CONSTRAINT )?TRIGGER' "$prep" | "${sa[@]}"
for r in postgres supabase_admin; do
  "${sa[@]}" -c "ALTER DEFAULT PRIVILEGES FOR ROLE $r IN SCHEMA public REVOKE ALL ON TABLES FROM anon,authenticated,service_role;
   ALTER DEFAULT PRIVILEGES FOR ROLE $r IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon,authenticated,service_role;"
done
pg_restore -n public --schema-only --exit-on-error -f - "$DUMP" | "${sa[@]}" -1 -f - >/dev/null
grep -E '^CREATE (CONSTRAINT )?TRIGGER' "$prep" | "${sa[@]}"
export PSQL="docker exec -i $c psql -U postgres -d postgres"
if [[ -n ${LAB:-} ]]; then echo "LAB=$c"; fi
bash "$kit/runner-sql.sh" "$t/suite.sql" "$total" "$t/catalogo.txt" "$t/antes.sql" "$f1" "$m" "$rb" "$t/volta.sql" "$m" "${M2:-$m2}"
