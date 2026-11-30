#!/usr/bin/env bash
# Teste local (Postgres descartável em docker, nunca produção) do aviso C2S limpo (t_18e7051f):
#   1) função ANTIGA (corpo de 20270102120000) -> suíte deve FALHAR (reproduz o print);
#   2) migration 20270114120000 (2x, idempotente) -> suíte deve PASSAR inteira;
#   3) rollback -> corpo volta idêntico ao antigo (md5) e os helpers somem.
# Uso: bash supabase/tests/run-leads-c2s-aviso-limpo.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
NOME=pg-c2s-aviso-t18e7
docker rm -f -v "$NOME" >/dev/null 2>&1 || true
docker run -d --name "$NOME" -e POSTGRES_PASSWORD=teste postgres:16-alpine >/dev/null
trap 'docker rm -f -v "$NOME" >/dev/null 2>&1 || true' EXIT
for _ in $(seq 1 60); do docker exec "$NOME" pg_isready -U postgres >/dev/null 2>&1 && break; sleep 0.5; done
sleep 1
P() { docker exec -i "$NOME" psql -v ON_ERROR_STOP=1 -U postgres -q -At "$@"; }
# Bloco "CREATE OR REPLACE FUNCTION public.<nome>(" ... "$function$;" de um arquivo.
fn() { awk -v n="CREATE OR REPLACE FUNCTION public.$2(" 'index($0, n) == 1 { on = 1 } on { print } on && /^\$function\$;/ { exit }' "$1"; }
BASE=supabase/migrations/20270102120000_leads_c2s.sql
MIG=supabase/migrations/20270114120000_leads_c2s_aviso_limpo.sql
RB=docs/sql/rollback/20270114120000_leads_c2s_aviso_limpo.rollback.sql
SUITE=supabase/tests/leads_c2s_aviso_limpo.sql
MD5="SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.lead_c2s_aviso_texto(uuid, boolean)'::regprocedure"

P <<'SQL'
CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
CREATE TABLE public.organizations (id uuid PRIMARY KEY, nome text);
CREATE TABLE public.lead_config (organization_id uuid PRIMARY KEY, ia_org_nome text);
CREATE TABLE public.leads (id uuid PRIMARY KEY, organization_id uuid NOT NULL, nome text, telefone text, email text,
  mensagem text, anuncio_codigo text, imovel_interesse text, portal_transacao text, created_at timestamptz NOT NULL DEFAULT now());
-- Iguais à produção (pg_get_functiondef em 30/11/2026).
CREATE OR REPLACE FUNCTION public.lead_aviso_telefone_txt(_tel text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO '' AS $function$
  SELECT CASE
    WHEN d ~ '^[1-9][0-9][0-9]{8,9}$' THEN
      '(' || left(d, 2) || ') ' || substr(d, 3, char_length(d) - 6) || '-' || right(d, 4) || ' · wa.me/55' || d
    END
    FROM (SELECT regexp_replace(regexp_replace(coalesce(_tel, ''), '[^0-9]', '', 'g'), '^55(?=[0-9]{10,11}$)', '') AS d) x
$function$;
CREATE OR REPLACE FUNCTION public.lead_ia_org_nome(_org uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
  SELECT coalesce(nullif(btrim((SELECT c.ia_org_nome FROM public.lead_config c WHERE c.organization_id = _org)), ''),
                  (SELECT o.nome FROM public.organizations o WHERE o.id = _org))
$function$;
SQL
{ fn "$BASE" lead_c2s_norm; fn "$BASE" lead_c2s_aviso_texto; } | P
ANTIGO=$(P -c "$MD5")

echo "== 1) função ANTIGA (esperado: FAIL)"
ANTES=$(P <<EOF
BEGIN;
$(cat "$SUITE")
ROLLBACK;
EOF
)
echo "$ANTES"
echo "$ANTES" | grep -q '^FAIL ' || { echo "ERRO: a suíte deveria falhar na função antiga"; exit 1; }
echo "ok: a suíte falha na função antiga"

echo "== 2) migration nova (2x) (esperado: tudo PASS)"
P < "$MIG"; P < "$MIG"
SAIDA=$(P <<EOF
BEGIN;
$(cat "$SUITE")
ROLLBACK;
EOF
)
echo "$SAIDA"
echo "$SAIDA" | grep -q '^FAIL ' && { echo "ERRO: suíte falhou na função nova"; exit 1; }
echo "permissões: $(P -c "SELECT string_agg(p.proname || '=' || p.proacl::text, ' ' ORDER BY p.proname) FROM pg_proc p WHERE p.proname IN ('lead_c2s_html_txt','lead_c2s_valor_txt','lead_c2s_uf','lead_c2s_msg_cliente','lead_c2s_aviso_texto')")"
P -c "SELECT count(*) FROM pg_proc p WHERE p.proname IN ('lead_c2s_html_txt','lead_c2s_valor_txt','lead_c2s_uf','lead_c2s_msg_cliente','lead_c2s_aviso_texto') AND (p.proacl IS NULL OR p.proacl::text ~ '(^|[{,])(anon|authenticated)?=')" | grep -qx 0 \
  || { echo "ERRO: função sem REVOKE de PUBLIC/anon/authenticated"; exit 1; }

echo "== 3) rollback (esperado: corpo antigo e helpers apagados)"
P < "$RB"
[ "$(P -c "$MD5")" = "$ANTIGO" ] || { echo "ERRO: rollback não devolveu o corpo antigo"; exit 1; }
[ "$(P -c "SELECT count(*) FROM pg_proc WHERE proname IN ('lead_c2s_html_txt','lead_c2s_valor_txt','lead_c2s_uf','lead_c2s_msg_cliente')")" = 0 ] \
  || { echo "ERRO: helpers sobraram"; exit 1; }
echo "ok: rollback devolve o corpo antigo (md5 igual) e apaga os 4 helpers"
echo "RESULTADO: OK"
