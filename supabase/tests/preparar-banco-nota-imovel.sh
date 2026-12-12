#!/usr/bin/env bash
# Nota do imóvel F2 (t_2274a578): monta o banco DESCARTÁVEL da suíte a partir de um backup (pg_dump -Fc) do ADM MAX,
# restaurando SÓ A ESTRUTURA (nenhuma linha de dado), num contêiner próprio sem rede, 1 GB e rotulado.
# Nada vai para produção: o contêiner não tem rede e o arquivo do backup é montado somente leitura.
#
# Receita (todo erro é fatal; nada de "|| true"):
#   1) contêiner public.ecr.aws/supabase/postgres:17.6.1.165, --network none, --memory 1g, --label max.cartao=<cartão>;
#   2) completa o auth mínimo da imagem com scripts/demo/ensaio/00_prep_auth.sql (sem os gatilhos, que dependem das
#      funções de public), com ON_ERROR_STOP;
#   3) pg_restore --schema-only --exit-on-error -L <lista>, onde a lista é o índice do backup SEM a única entrada
#      "SCHEMA - public" (a imagem já cria o schema public; essa é a única duplicata). A lista retirada é conferida:
#      exatamente 1 linha removida, e é essa;
#   4) cria os gatilhos de auth.users do 00_prep_auth.sql, com ON_ERROR_STOP;
#   5) confere: nenhuma linha em nenhuma tabela de public; o número de tabelas de public é o do índice do backup;
#      exclusive_captures e exclusive_plan_done existem; exclusive_captures tem a chave única (id, organization_id).
# Imprime só contagens e a impressão digital (sha256) do backup — nunca dado.
#
# Uso: DUMP=<arquivo .dump> CARTAO=t_2274a578 bash supabase/tests/preparar-banco-nota-imovel.sh
#      depois: PSQL="docker exec -i pg-$CARTAO psql -U supabase_admin -d postgres" bash supabase/tests/run-nota-imovel-respostas.sh
# Ao terminar: python3 /data/hermes-workspaces/max-tecnologia/fabrica/limpar-bancos-teste.py --cartao <cartão>
set -euo pipefail
export LC_ALL=C
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${DUMP:?defina DUMP (backup pg_dump -Fc)}"
: "${CARTAO:?defina CARTAO (id do cartão, rótulo do contêiner)}"
case "$CARTAO" in *[!A-Za-z0-9_]*) echo "CARTAO inválido" >&2; exit 1 ;; esac
[ -f "$DUMP" ] || { echo "backup não encontrado" >&2; exit 1; }
IMG=public.ecr.aws/supabase/postgres:17.6.1.165
C="pg-$CARTAO"
PREP="$RAIZ/scripts/demo/ensaio/00_prep_auth.sql"
T=$(mktemp -d)
trap 'rm -f -- "$T"/*; rmdir -- "$T"' EXIT

if docker container inspect "$C" >/dev/null 2>&1; then
  echo "o contêiner $C já existe: remova com limpar-bancos-teste.py --cartao $CARTAO antes" >&2; exit 1
fi
echo "backup sha256=$(sha256sum "$DUMP" | cut -c1-64)"

docker run -d --name "$C" --memory 1g --network none --label "max.cartao=$CARTAO" \
  -e POSTGRES_PASSWORD=somente-local -v "$(dirname "$DUMP")":/b:ro "$IMG" >/dev/null
pronto=0
for _ in $(seq 1 90); do
  if docker exec "$C" pg_isready -U supabase_admin -d postgres >/dev/null 2>&1 \
     && docker exec "$C" psql -U supabase_admin -d postgres -XAtc 'select 1' >/dev/null 2>&1; then pronto=1; break; fi
  sleep 1
done
[ "$pronto" = 1 ] || { echo "banco não ficou pronto" >&2; exit 1; }
sleep 3   # a imagem do Supabase ainda roda os scripts de início logo depois do primeiro "pronto"
P="docker exec -i $C psql -X -q -U supabase_admin -d postgres -v ON_ERROR_STOP=1"

# 2) auth mínimo (sem gatilhos)
grep -v -E '^CREATE (CONSTRAINT )?TRIGGER' "$PREP" > "$T/prep.sql"
$P < "$T/prep.sql"

# 3) índice do backup sem a entrada duplicada "SCHEMA - public"
B="/b/$(basename "$DUMP")"
docker exec "$C" pg_restore -l "$B" > "$T/toc.lst"
grep -v -E '^[0-9]+; [0-9]+ [0-9]+ SCHEMA - public ' "$T/toc.lst" > "$T/toc.sem-public.lst"
diff "$T/toc.lst" "$T/toc.sem-public.lst" | grep '^<' > "$T/tirado.lst" || [ $? -eq 1 ]
[ "$(grep -c . "$T/tirado.lst")" = 1 ] || { echo "esperava retirar exatamente 1 entrada do índice" >&2; exit 1; }
grep -q -E '^< [0-9]+; [0-9]+ [0-9]+ SCHEMA - public pg_database_owner$' "$T/tirado.lst" \
  || { echo "a entrada retirada não é a SCHEMA public" >&2; exit 1; }
echo "índice: $(grep -c -v '^;' "$T/toc.lst") entradas; retirada só a SCHEMA public"
docker exec -i "$C" sh -c 'cat > /tmp/toc.lst' < "$T/toc.sem-public.lst"
docker exec "$C" pg_restore -U supabase_admin -d postgres --schema-only --no-owner --no-acl --exit-on-error \
  -L /tmp/toc.lst "$B" > "$T/restore.log" 2>&1 || { echo "pg_restore FALHOU (rc=$?); $(grep -c . "$T/restore.log") linha(s) de log" >&2; exit 1; }
[ ! -s "$T/restore.log" ] || { echo "pg_restore deixou $(grep -c . "$T/restore.log") linha(s) de aviso" >&2; exit 1; }
echo "pg_restore: rc=0, sem aviso"

# 4) gatilhos de auth.users
grep -E '^CREATE (CONSTRAINT )?TRIGGER' "$PREP" > "$T/gat.sql"
$P < "$T/gat.sql"

# 5) conferências (só contagens)
TAB_IDX=$(grep -c -E '^[0-9]+; [0-9]+ [0-9]+ TABLE public ' "$T/toc.lst" || [ $? -eq 1 ])
$P -At > "$T/conf.out" <<SQL
DO \$c\$
DECLARE _t record; _n bigint; _linhas bigint := 0; _tabs int := 0;
BEGIN
  FOR _t IN SELECT c.oid::regclass AS r FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p') LOOP
    EXECUTE format('SELECT count(*) FROM %s', _t.r) INTO _n; _linhas := _linhas + _n; _tabs := _tabs + 1;
  END LOOP;
  IF _linhas <> 0 THEN RAISE EXCEPTION 'banco tem % linha(s): não é só estrutura', _linhas; END IF;
  IF _tabs <> $TAB_IDX THEN RAISE EXCEPTION 'public tem % tabela(s); o índice do backup tem $TAB_IDX', _tabs; END IF;
  IF to_regclass('public.exclusive_captures') IS NULL OR to_regclass('public.exclusive_plan_done') IS NULL THEN
    RAISE EXCEPTION 'faltam tabelas da captação exclusiva'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = 'public.exclusive_captures'::regclass AND k.contype IN ('u','p')
                   AND (SELECT array_agg(a.attname::text ORDER BY a.attname) FROM unnest(k.conkey) u(n)
                          JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = u.n) = ARRAY['id','organization_id']) THEN
    RAISE EXCEPTION 'exclusive_captures sem chave única (id, organization_id)'; END IF;
END \$c\$;
SQL
echo "conferência: $TAB_IDX tabela(s) em public, 0 linhas, chave (id, organization_id) presente"
echo "PRONTO: PSQL=\"docker exec -i $C psql -U supabase_admin -d postgres\""
