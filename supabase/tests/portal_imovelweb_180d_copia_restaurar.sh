#!/usr/bin/env bash
# t_dc641893 (cópia descartável; NUNCA produção): restaura o backup de produção (schema public) num contêiner
# descartável já criado pelo portal_imovelweb_180d_copia_ensaio.sh. Uso: C=<id do contêiner> TOKEN=<marcador> DUMP=<arquivo>
# Etapas, todas com falha fechada e saída SÓ de códigos/contagens (nunca texto do pg_restore/psql):
#   1. Guarda do alvo ANTES de qualquer escrita: rótulos max.cartao=t_dc641893 e max.token=$TOKEN, rede none,
#      sem volumes/binds/portas, memória 1 GB e schema public sem tabelas.
#   2. Preparação (bootstrap versionado): extensões, papel mt_1b_definer e auth.uid()/auth.role()/auth.jwt() do
#      supabase/multiempresa/clone-bootstrap.sql (sem isso a RLS falha com 42883 em auth.jwt()).
#   3. pg_restore --exit-on-error --single-transaction (sem FKs para auth.* e sem ACLs) e, depois, as ACLs do dump.
#   4. Reconciliação: linhas de portal_listing_snapshots, portal_collection_runs, profiles e organizations no DUMP (blocos COPY) = na CÓPIA.
set -euo pipefail
umask 077
: "${C:?}" "${TOKEN:?}" "${DUMP:?}"
RAIZ=$(cd "$(dirname "$0")/../.." && pwd)
W=$(mktemp -d)
trap 'rm -rf "$W"' EXIT
falha() { echo "restaurar=FALHOU etapa=$1${2:+ rc=$2}"; exit 1; }
q() { docker exec -i "$C" psql -X -qAt -h localhost -U supabase_admin -d postgres -v ON_ERROR_STOP=1 "$@"; }
# Consulta auxiliar com os DOIS canais validados antes do uso (devolução 1): rc 0, stderr vazio, stdout = 1 linha no
# padrão. Nada do que veio é ecoado em caso de falha. Uso: qv <var> <padrão ERE> <etapa> <sql>.
qv() { local _var=$1 _pad=$2 _etapa=$3 _sql=$4 _rc=0
  q -c "$_sql" > "$W/qv.out" 2> "$W/qv.err" || _rc=$?
  [ "$_rc" = 0 ] || falha "$_etapa" "$_rc"
  [ ! -s "$W/qv.err" ] || falha "${_etapa}_stderr"
  # Devolução 2: valida o stdout INTEIRO, byte a byte. Sem NUL; termina em exatamente 1 newline; nenhum outro newline
  # (um fragmento final sem newline reprova); a linha casa com o padrão; e "linha+\n" reconstrói o arquivo idêntico.
  tr -d '\000' < "$W/qv.out" | cmp -s - "$W/qv.out" || falha "${_etapa}_linhas"
  local _raw; _raw=$(cat "$W/qv.out"; printf .); _raw=${_raw%.}
  [[ $_raw == *$'\n' ]] || falha "${_etapa}_linhas"
  local _l=${_raw%$'\n'}
  [[ $_l != *$'\n'* && $_l != *$'\r'* ]] || falha "${_etapa}_linhas"
  printf '%s\n' "$_l" | cmp -s - "$W/qv.out" || falha "${_etapa}_linhas"
  printf '%s\n' "$_l" | grep -qxE "$_pad" || falha "${_etapa}_fora_do_padrao"
  printf -v "$_var" '%s' "$_l"; }

# 1. Guarda do alvo
docker inspect "$C" > "$W/insp" 2> "$W/e" || falha guarda_inspect $?
python3 -I - "$W/insp" "$TOKEN" > "$W/g" 2> "$W/e" <<'PY' || falha guarda_alvo
import json, sys
c = json.load(open(sys.argv[1]))[0]
lab = c["Config"]["Labels"] or {}
hc = c["HostConfig"]
ok = (lab.get("max.cartao") == "t_dc641893" and lab.get("max.token") == sys.argv[2]
      and hc.get("NetworkMode") == "none" and not c.get("Mounts") and not hc.get("Binds")
      and not hc.get("PortBindings") and not hc.get("Tmpfs") and hc.get("Memory") == 1024 ** 3)
sys.exit(0 if ok else 1)
PY
qv N '[0-9]+' guarda_vazio "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p')"
[ "$N" = 0 ] || falha guarda_alvo_povoado
echo "guarda_alvo=ok"

# 2. Preparação (extensões + bootstrap Auth versionado)
B=/b/$(basename "$DUMP")
docker exec "$C" mkdir -p /b > /dev/null 2> "$W/e" || falha copia_dump $?
docker cp -q "$DUMP" "$C:$B" 2> "$W/e" || falha copia_dump $?
awk '/^-- auth\.uid\(\)\/role\(\)\/jwt\(\)/{on=1} on && !/^GRANT SELECT ON auth\.users/{print}' \
  "$RAIZ/supabase/multiempresa/clone-bootstrap.sql" > "$W/auth.sql"
[ "$(grep -c '^CREATE OR REPLACE FUNCTION auth\.' "$W/auth.sql")" = 3 ] || falha bootstrap_leitura
{ echo "SET client_min_messages=warning;"
  echo "DO \$\$BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='mt_1b_definer') THEN CREATE ROLE mt_1b_definer NOLOGIN; END IF; END\$\$;"
  echo "CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;"
  echo "CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;"
  cat "$W/auth.sql"; } | q > /dev/null 2> "$W/e" || falha bootstrap $?
[ ! -s "$W/e" ] || falha bootstrap_stderr
qv J '2' bootstrap_conferir "select (to_regprocedure('auth.jwt()') is not null)::int + (to_regprocedure('auth.uid()') is not null)::int"
echo "bootstrap_auth=ok"

# 3. Restauração
docker exec "$C" pg_restore -l "$B" > "$W/toc" 2> "$W/e" || falha toc $?
docker exec "$C" pg_restore --section=post-data -f - "$B" > "$W/post.sql" 2> "$W/e" || falha toc_post $?
awk '/^ALTER TABLE ONLY public\./ {t=$4; sub(/^public\./,"",t)} /ADD CONSTRAINT .* FOREIGN KEY .*REFERENCES auth\./ {print t, $3}' \
  "$W/post.sql" | sort -u > "$W/fk_auth"
awk 'NR==FNR {x[$1" "$2]=1; next}
     / ACL / || / DEFAULT ACL / {next}
     / SCHEMA - public / {next}
     / FK CONSTRAINT public / { if (($7" "$8) in x) next }
     {print}' "$W/fk_auth" "$W/toc" > "$W/toc.use"
echo "fks_auth_excluidas=$(wc -l < "$W/fk_auth") toc_total=$(grep -c '^[0-9]' "$W/toc") toc_usado=$(grep -c '^[0-9]' "$W/toc.use")"
docker cp -q "$W/toc.use" "$C:/tmp/toc.use" 2> "$W/e" || falha toc_copia $?
RC=0
docker exec "$C" pg_restore -U supabase_admin -h localhost -d postgres --exit-on-error --single-transaction --no-owner \
  -L /tmp/toc.use "$B" > "$W/out" 2> "$W/err" || RC=$?
echo "pg_restore_rc=$RC stderr_linhas=$(wc -l < "$W/err")"
[ "$RC" = 0 ] && [ ! -s "$W/err" ] || falha pg_restore "$RC"
# ACLs de produção: a imagem dá ALL por privilégio padrão a anon/authenticated; o dump só traz os GRANT. Zera e reaplica.
q -c "REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;
      REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;
      REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;" > /dev/null 2> "$W/e" || falha acl_zerar $?
[ ! -s "$W/e" ] || falha acl_zerar_stderr
grep -E ' (ACL|DEFAULT ACL) ' "$W/toc" > "$W/acl"
docker cp -q "$W/acl" "$C:/tmp/acl.lst" 2> "$W/e" || falha acl_copia $?
RC=0
docker exec "$C" pg_restore -U supabase_admin -h localhost -d postgres --exit-on-error --single-transaction \
  -L /tmp/acl.lst "$B" > "$W/out2" 2> "$W/err2" || RC=$?
echo "acl_rc=$RC acl_entradas=$(wc -l < "$W/acl") stderr_linhas=$(wc -l < "$W/err2")"
[ "$RC" = 0 ] && [ ! -s "$W/err2" ] || falha acl "$RC"

# 4. Reconciliação dump × cópia (linhas dos blocos COPY de cada tabela)
TABS="portal_listing_snapshots portal_collection_runs profiles organizations"
ARGS=""; for t in $TABS; do ARGS="$ARGS --table=$t"; done
# shellcheck disable=SC2086
docker exec "$C" pg_restore --data-only $ARGS -f - "$B" 2> "$W/e" | awk -v T="$TABS" '
  BEGIN { split(T, a, " "); for (i in a) n[a[i]] = -1 }
  /^COPY public\.[a-z_]+ / { split($2, p, "."); tab = p[2]; if (tab in n) n[tab] = 0; else tab = ""; next }
  /^\\\.$/ { tab = ""; next }
  tab != "" { n[tab]++ }
  END { for (t in n) print t, n[t] }' | sort > "$W/dump.cnt" || falha reconciliar_dump $?
[ ! -s "$W/e" ] || falha reconciliar_dump_stderr
SQL=""; for t in $TABS; do SQL="$SQL${SQL:+ union all }select '$t', count(*) from public.$t"; done
RC=0; q -F ' ' -c "$SQL" > "$W/copia.raw" 2> "$W/e" || RC=$?
[ "$RC" = 0 ] || falha reconciliar_copia "$RC"
[ ! -s "$W/e" ] || falha reconciliar_copia_stderr
# Devolução 2: 4 linhas completas (grep -c '' conta também um fragmento final sem newline) e nada fora do padrão.
[ "$(wc -l < "$W/copia.raw")" = 4 ] && [ "$(grep -c '' "$W/copia.raw")" = 4 ] && ! grep -vqxE '[a-z_]+ [0-9]+' "$W/copia.raw" \
  && tr -d '\000\r' < "$W/copia.raw" | cmp -s - "$W/copia.raw" || falha reconciliar_copia_fora_do_padrao
sort "$W/copia.raw" > "$W/copia.cnt"
[ "$(wc -l < "$W/dump.cnt")" = 4 ] && ! grep -q ' -1$' "$W/dump.cnt" && ! grep -vqxE '[a-z_]+ [0-9]+' "$W/dump.cnt" \
  || falha reconciliar_dump_incompleto
while read -r t nd; do
  nc=$(awk -v t="$t" '$1==t {print $2}' "$W/copia.cnt")
  [[ $nc =~ ^[0-9]+$ ]] || falha reconciliar_copia_valor
  echo "reconciliar $t dump=$nd copia=$nc"
  [ "$nd" = "$nc" ] || falha reconciliar_divergente
done < "$W/dump.cnt"
echo "restaurar=ok"
