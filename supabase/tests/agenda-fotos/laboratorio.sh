#!/usr/bin/env bash
# Da raiz da worktree. Só usa DDL público local (-s), sem dados e sem conexão externa.
set -euo pipefail
: "${HERMES_KANBAN_TASK:?}" "${DUMP:?caminho do arquivo local com o catálogo}"
[[ $HERMES_KANBAN_TASK =~ ^t_[0-9a-f]+$ && -f $DUMP ]]
kit=${KIT:-/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes}
t=supabase/tests/agenda-fotos
mig=supabase/migrations/20270501120000_agenda_fotos.sql
c=$(docker run --pull never -d --name "foto-$HERMES_KANBAN_TASK-$$" --network none --memory 1g --label "max.cartao=$HERMES_KANBAN_TASK" -e POSTGRES_HOST_AUTH_METHOD=trust public.ecr.aws/supabase/postgres:17.6.1.165)
limpar() {
  docker rm -fv "$c" >/dev/null || exit 1
  local rest
  rest=$(docker ps -aq --filter "id=$c") || exit 1
  [[ -z $rest ]] || exit 1
}
trap limpar EXIT
for i in {1..90}; do
  if docker exec "$c" pg_isready -h 127.0.0.1 -U postgres -q; then break; fi
  sleep 1
done
docker exec "$c" pg_isready -h 127.0.0.1 -U postgres -q
sa=(docker exec -i "$c" psql -U supabase_admin -d postgres -Xq -v ON_ERROR_STOP=1)
prep=scripts/demo/ensaio/00_prep_auth.sql
rg -v '^CREATE (CONSTRAINT )?TRIGGER' "$prep" | "${sa[@]}"
for r in postgres supabase_admin; do
  "${sa[@]}" -c "ALTER DEFAULT PRIVILEGES FOR ROLE $r IN SCHEMA public REVOKE ALL ON TABLES FROM anon,authenticated,service_role;
   ALTER DEFAULT PRIVILEGES FOR ROLE $r IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon,authenticated,service_role;"
done
pg_restore -n public --schema-only --exit-on-error -f - "$DUMP" | "${sa[@]}" -1 -f - >/dev/null
rg '^CREATE (CONSTRAINT )?TRIGGER' "$prep" | "${sa[@]}"
# O dump de public não inclui os grants de auth nem a herança de papéis (listas de salas).
"${sa[@]}" -c 'ALTER TABLE auth.sessions ADD COLUMN not_after timestamptz; GRANT SELECT,INSERT ON auth.sessions TO postgres;
  GRANT USAGE ON SCHEMA auth TO mt_1b_definer; GRANT authenticated TO mt_1b_definer WITH INHERIT TRUE, SET FALSE;'
export PSQL="docker exec -i $c psql -U postgres -d postgres"
bash "$kit/runner-sql.sh" "$t/relatorio.sql" 376 "$t/catalogo.txt" "$mig" "$t"/{kit,base,helpers,matriz,fronteiras,regras}.sql
# As regressões originais também são desfeitas, com a migration no modo antigo.
for par in vouchers_fotos:117 papel_fotografo:49; do
  { rg -v '^(BEGIN|COMMIT);$' "$mig"; rg '^' "supabase/tests/${par%:*}.sql"; } |
    $PSQL -qXAt -v ON_ERROR_STOP=1 -c 'BEGIN;SET client_min_messages=warning' -f - -c 'ROLLBACK' |
    awk -v n="${par#*:}" '/^ok +/{ok++} /^FALHA/{bad++} /^TOTAL=/{total++; if ($0=="TOTAL="n" FALHAS=0") certo++} END{if(ok!=n || bad || total!=1 || certo!=1) exit 1; print "Legado: "n"/"n}'
done
python3 "$t/disputas.py" "$c"
limpar
trap - EXIT
printf 'Laboratório encerrado e descartado.\n'
