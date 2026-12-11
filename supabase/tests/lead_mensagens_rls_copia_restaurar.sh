#!/usr/bin/env bash
# t_508dca89 (cópia descartável; nunca produção): restaura o backup de produção (só schema public) na cópia descartável pg-t_508dca89 (sem rede).
# Falha fechada: pg_restore --exit-on-error --single-transaction. Exclui do TOC só as FKs que apontam para auth.users
# (o dump não traz o schema auth) e as ACLs (papéis inexistentes na imagem). Saída: só contagens.
set -euo pipefail
D=${DUMP:?}
C=pg-t_508dca89
W=$(mktemp -d)
trap 'rm -rf "$W"' EXIT
B=/b/$(basename "$D")
docker exec "$C" pg_restore -l "$B" > "$W/toc"
docker exec "$C" pg_restore --section=post-data -f - "$B" > "$W/post.sql"
# pares "tabela constraint" das FKs para auth.*
awk '/^ALTER TABLE ONLY public\./ {t=$4; sub(/^public\./,"",t)} /ADD CONSTRAINT .* FOREIGN KEY .*REFERENCES auth\./ {print t, $3}' \
  "$W/post.sql" | sort -u > "$W/fk_auth"
echo "fks_auth_excluidas=$(wc -l < "$W/fk_auth")"
awk 'NR==FNR {x[$1" "$2]=1; next}
     / ACL / || / DEFAULT ACL / {next}
     / SCHEMA - public / {next}
     / FK CONSTRAINT public / { if (($7" "$8) in x) next }
     {print}' "$W/fk_auth" "$W/toc" > "$W/toc.use"
echo "toc_total=$(grep -c '^[0-9]' "$W/toc") toc_usado=$(grep -c '^[0-9]' "$W/toc.use")"
docker cp -q "$W/toc.use" "$C:/tmp/toc.use"
docker exec "$C" psql -X -q -U supabase_admin -h localhost -d postgres -v ON_ERROR_STOP=1 -c \
 "DO \$\$BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='mt_1b_definer') THEN CREATE ROLE mt_1b_definer NOLOGIN; END IF; END\$\$; SET client_min_messages=warning; CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions; CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;" >/dev/null
set +e
docker exec "$C" pg_restore -U supabase_admin -h localhost -d postgres --exit-on-error --single-transaction --no-owner -L /tmp/toc.use "$B" > "$W/out" 2> "$W/err"
RC=$?
set -e
echo "pg_restore_rc=$RC stderr_linhas=$(wc -l < "$W/err")"
if [ "$RC" -ne 0 ]; then grep -oE "constraint \"[a-z_0-9]+\"" "$W/err" | head -3; exit 1; fi
# ACLs de produção: a imagem dá ALL por privilégio padrão a anon/authenticated; o dump só traz os GRANT. Zera e reaplica.
docker exec "$C" psql -X -q -U supabase_admin -h localhost -d postgres -v ON_ERROR_STOP=1 -c \
 "REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;
  REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;
  REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;" >/dev/null
grep -E ' (ACL|DEFAULT ACL) ' "$W/toc" > "$W/acl"
docker cp -q "$W/acl" "$C:/tmp/acl.lst"
docker exec "$C" pg_restore -U supabase_admin -h localhost -d postgres --exit-on-error --single-transaction -L /tmp/acl.lst "$B" > "$W/out2" 2> "$W/err2"
echo "acl_rc=$? acl_entradas=$(wc -l < "$W/acl") stderr_linhas=$(wc -l < "$W/err2")"
# Reconciliação: linhas por tabela (copia) x TOC TABLE DATA presente
docker exec "$C" psql -X -At -U supabase_admin -h localhost -d postgres -c \
 "select 'lead_conversas='||(select count(*) from public.lead_conversas)||' lead_mensagens='||(select count(*) from public.lead_mensagens)||' leads='||(select count(*) from public.leads)||' orgs='||(select count(*) from public.organizations)"
