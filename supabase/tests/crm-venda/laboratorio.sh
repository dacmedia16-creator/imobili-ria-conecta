#!/usr/bin/env bash
# Nasce e morre aqui. Só DDL público via pg_restore --schema-only. Não montar nem copiar o backup.
set -euo pipefail
cd "$(dirname "$0")/../../.."
: "${HERMES_KANBAN_TASK:?}" "${DUMP:?estrutura local da base anterior a Arquivar Venda}"
[[ $HERMES_KANBAN_TASK =~ ^t_[a-f0-9]{8}$ ]]
t=supabase/tests/crm-venda
c=$(docker run --pull never -d --name "venda-$HERMES_KANBAN_TASK-$$" --memory 1g --label "max.cartao=$HERMES_KANBAN_TASK" \
  --network none -e POSTGRES_HOST_AUTH_METHOD=trust public.ecr.aws/supabase/postgres:17.6.1.165)
limpar() {
  docker rm -fv "$c" >/dev/null || exit 1
  restantes=$(docker ps -aq --no-trunc --filter "id=$c") || exit 1
  [[ -z $restantes ]] || exit 1
}
trap limpar EXIT
for i in {1..90}; do
  if docker exec "$c" pg_isready -h 127.0.0.1 -U postgres -q; then break; fi
  sleep 1
done
docker exec "$c" pg_isready -h 127.0.0.1 -U postgres -q
sa=(docker exec -i "$c" psql -U supabase_admin -d postgres -Xq -v ON_ERROR_STOP=1)
export PSQL="docker exec -i $c psql -U postgres -d postgres"
prep=scripts/demo/ensaio/00_prep_auth.sql
# ACL permissiva da imagem não pode sobreviver aos GRANTs do catálogo.
rg -v '^CREATE (CONSTRAINT )?TRIGGER' "$prep" | "${sa[@]}"
for r in postgres supabase_admin; do
  "${sa[@]}" -c "ALTER DEFAULT PRIVILEGES FOR ROLE $r IN SCHEMA public REVOKE ALL ON TABLES FROM anon,authenticated,service_role;
   ALTER DEFAULT PRIVILEGES FOR ROLE $r IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon,authenticated,service_role;"
done
pg_restore -n public --schema-only --exit-on-error -f - "$DUMP" | "${sa[@]}" -1 -f - >/dev/null
rg '^CREATE (CONSTRAINT )?TRIGGER' "$prep" | "${sa[@]}"
"${sa[@]}" -c 'ALTER TABLE auth.sessions ADD COLUMN not_after timestamptz; GRANT SELECT,INSERT ON auth.sessions TO postgres;'
$PSQL -Xq -v ON_ERROR_STOP=1 -f - <supabase/migrations/20270428120000_crm_venda_arquivo.sql
bash "$t/kit.sh"
python3 "$t/concorrencia.py" "$c"
