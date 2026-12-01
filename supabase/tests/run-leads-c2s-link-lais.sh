#!/usr/bin/env bash
# Teste local (Postgres descartável em docker, nunca produção) do link da Laís no aviso C2S (t_c7337977):
#   1) funções ATUAIS (recebimento do PR #458 20270119120000_leads_c2s_sem_corretor + aviso de 20270114120000)
#      -> suíte deve FALHAR;
#   2) migration 20270120120000 (2x, idempotente) -> suíte deve PASSAR inteira (inclui a regra do #458: corretor sem
#      cadastro não importa);
#   3) suíte antiga do aviso limpo (leads_c2s_aviso_limpo.sql) continua toda PASS (sem link nada muda);
#   4) rollback -> corpos voltam idênticos (md5), helper e coluna somem.
# Uso: bash supabase/tests/run-leads-c2s-link-lais.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
NOME=pg-c2s-lais-tc733
docker rm -f -v "$NOME" >/dev/null 2>&1 || true
docker run -d --name "$NOME" -e POSTGRES_PASSWORD=teste postgres:16-alpine >/dev/null
trap 'docker rm -f -v "$NOME" >/dev/null 2>&1 || true' EXIT
for _ in $(seq 1 60); do docker exec "$NOME" pg_isready -U postgres >/dev/null 2>&1 && break; sleep 0.5; done
sleep 1
P() { docker exec -i "$NOME" psql -v ON_ERROR_STOP=1 -U postgres -q -At "$@"; }
fn() { awk -v n="CREATE OR REPLACE FUNCTION public.$2(" 'index($0, n) == 1 { on = 1 } on { print } on && /\$function\$;$/ { exit }' "$1"; }
C2S=supabase/migrations/20270102120000_leads_c2s.sql
FUNIL=supabase/migrations/20270105120000_crm_funil_locacao.sql
LIMPO=supabase/migrations/20270114120000_leads_c2s_aviso_limpo.sql
SEM=supabase/migrations/20270119120000_leads_c2s_sem_corretor.sql
MIG=supabase/migrations/20270120120000_leads_c2s_link_lais.sql
RB=docs/sql/rollback/20270120120000_leads_c2s_link_lais.rollback.sql
SUITE=supabase/tests/leads_c2s_link_lais.sql
SUITE_LIMPO=supabase/tests/leads_c2s_aviso_limpo.sql
MD5="SELECT string_agg(md5(prosrc), ',' ORDER BY proname) FROM pg_proc WHERE proname IN ('lead_c2s_receber', 'lead_c2s_aviso_texto')"

P <<'SQL'
CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto SCHEMA extensions;
CREATE TABLE public.organizations (id uuid PRIMARY KEY, nome text, status text DEFAULT 'ativa');
CREATE TABLE public.organization_modules (organization_id uuid, module text, enabled boolean);
CREATE TABLE public.lead_config (organization_id uuid PRIMARY KEY, ia_org_nome text, c2s_token_hash text, c2s_desde timestamptz,
  c2s_busca_api boolean DEFAULT false, c2s_aviso_whats boolean DEFAULT false, ia_corretor_passagem_id uuid);
CREATE TABLE public.exclusive_captures (id uuid PRIMARY KEY, organization_id uuid, captor_id uuid, discarded_at timestamptz, archived_at timestamptz);
CREATE TABLE public.leads (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, nome text, telefone text, email text,
  origem text, mensagem text, capture_id uuid, captador_id uuid, created_by uuid, simulado boolean DEFAULT false,
  consentimento_em timestamptz, consentimento_texto text, externo_id text, anuncio_codigo text, imovel_interesse text,
  sem_prazo boolean, portal_transacao text, funil text, responsavel_id uuid, atribuido_em timestamptz, aceito_em timestamptz,
  tentativas_aceite int, updated_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, origem, externo_id));
CREATE TABLE public.lead_eventos (id bigserial, organization_id uuid, lead_id uuid, tipo text, de text, para text, nota text, autor_id uuid);
CREATE TABLE public.lead_avisos_corretor (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, lead_id uuid, user_id uuid,
  evento text, texto text, status text DEFAULT 'pendente', UNIQUE (lead_id, evento));
-- Dependências fora do escopo: stubs (corretor do C2S sempre casa por e-mail com c1, menos o e-mail
-- sem-cadastro@example.com, que não tem cadastro no ADM; notificação não faz nada).
CREATE FUNCTION public.lead_c2s_responsavel(_org uuid, _email text, _nome text, OUT responsavel uuid, OUT casou text)
  LANGUAGE sql AS $$ SELECT CASE WHEN _email = 'sem-cadastro@example.com' THEN NULL ELSE '00000000-0000-0000-0000-0000000000c1'::uuid END,
                            CASE WHEN _email = 'sem-cadastro@example.com' THEN NULL ELSE 'email' END $$;
CREATE FUNCTION public.lead_pode_ser_responsavel(_user uuid, _org uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT _user IS NOT NULL $$;
CREATE FUNCTION public.lead_notificar(_u uuid, _o uuid, _t text, _c text) RETURNS void LANGUAGE sql AS $$ SELECT $$;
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
{ fn "$C2S" lead_inserir; fn "$C2S" lead_c2s_norm; fn "$C2S" lead_c2s_ts; } | P
# Funções helper do aviso limpo + aviso atual, e o recebimento atual.
sed -n '/^-- 1) HTML/,/^REVOKE ALL/p' "$LIMPO" | sed '$d' | P
sed -n '/^CREATE OR REPLACE FUNCTION public.lead_transacao_c2s/,/^\$\$;/p;/^CREATE OR REPLACE FUNCTION public.lead_funil_da_transacao/,/^\$\$;/p' "$FUNIL" | P
P < "$SEM"   # recebimento atual = o do PR #458 (publica antes deste)
ANTIGO=$(P -c "$MD5")

roda() { P <<EOF
BEGIN;
$(cat "$1")
ROLLBACK;
EOF
}

echo "== 1) funções ATUAIS (esperado: FAIL nos casos do link)"
ANTES=$(roda "$SUITE")
echo "$ANTES"
echo "$ANTES" | grep -q '^FAIL ' || { echo "ERRO: a suíte deveria falhar nas funções atuais"; exit 1; }
echo "ok: a suíte falha nas funções atuais"

echo "== 2) migration nova (2x) (esperado: tudo PASS)"
P < "$MIG"; P < "$MIG"
SAIDA=$(roda "$SUITE")
echo "$SAIDA"
echo "$SAIDA" | grep -q '^FAIL ' && { echo "ERRO: suíte falhou na migration nova"; exit 1; }
P -c "SELECT count(*) FROM pg_proc p WHERE p.proname IN ('lead_c2s_lais_url','lead_c2s_aviso_texto') AND (p.proacl IS NULL OR p.proacl::text ~ '(^|[{,])(anon|authenticated)?=')" | grep -qx 0 \
  || { echo "ERRO: função sem REVOKE de PUBLIC/anon/authenticated"; exit 1; }
echo "permissões ok (só service_role)"

echo "== 3) suíte do aviso limpo (t_18e7051f) com a migration nova (esperado: tudo PASS)"
LIMPO_OUT=$(roda "$SUITE_LIMPO")
echo "$LIMPO_OUT" | tail -1
echo "$LIMPO_OUT" | grep -q '^FAIL ' && { echo "$LIMPO_OUT"; echo "ERRO: aviso sem link mudou"; exit 1; }

echo "== 4) rollback (esperado: corpos antigos, helper e coluna apagados)"
P < "$RB"
[ "$(P -c "$MD5")" = "$ANTIGO" ] || { echo "ERRO: rollback não devolveu os corpos antigos"; exit 1; }
[ "$(P -c "SELECT count(*) FROM pg_proc WHERE proname = 'lead_c2s_lais_url'")" = 0 ] || { echo "ERRO: helper sobrou"; exit 1; }
[ "$(P -c "SELECT count(*) FROM information_schema.columns WHERE table_name = 'leads' AND column_name = 'c2s_lais_url'")" = 0 ] \
  || { echo "ERRO: coluna sobrou"; exit 1; }
echo "ok: rollback devolve os corpos antigos (md5 igual) e apaga helper e coluna"
echo "RESULTADO: OK"
