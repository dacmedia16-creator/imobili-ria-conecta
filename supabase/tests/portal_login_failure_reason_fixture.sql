-- Teste ISOLADO da migration 20261204060000 (motivo da falha no ticket; PostgreSQL local sem rede, nunca em produção).
-- Uso: psql -v ON_ERROR_STOP=1 -f supabase/tests/portal_login_failure_reason_fixture.sql  (com o repo montado em /repo)
\set ON_ERROR_STOP on
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth; CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto SCHEMA extensions;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.role',true),'')$$;
CREATE TYPE public.app_role AS ENUM('admin','super_admin','corretor');
CREATE TABLE public.organizations(id uuid PRIMARY KEY,legacy_default boolean);
CREATE TABLE public.user_roles(organization_id uuid,user_id uuid,role public.app_role);
CREATE FUNCTION public.current_org_id() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('app.org',true),'')::uuid$$;
CREATE FUNCTION public.has_any_role(_user uuid,_roles public.app_role[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
 SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE organization_id=public.current_org_id() AND user_id=_user AND role=ANY(_roles))$$;
CREATE FUNCTION public.portal_module_enabled(_org uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
CREATE FUNCTION public.portal_ingest(_org uuid,_portal text,_on date,_window text,_items jsonb,_total integer,_started timestamptz)
 RETURNS jsonb LANGUAGE sql AS $$SELECT jsonb_build_object('ok',jsonb_array_length(_items),'error',0)$$;
INSERT INTO auth.users VALUES('10000000-0000-4000-8000-000000000001');
INSERT INTO public.organizations VALUES('00000000-0000-4000-8000-000000000001',true);
INSERT INTO public.user_roles VALUES('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','admin');
\i /repo/supabase/migrations/20261204010000_portal_login_tickets.sql
-- ticket antigo, criado antes da migration nova: precisa continuar intacto
INSERT INTO public.portal_login_tickets (organization_id, admin_id, portal, token_hash, status)
VALUES ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','zap',repeat('b',64),'failed');
\i /repo/supabase/migrations/20261204060000_portal_login_failure_reason.sql
GRANT USAGE ON SCHEMA public,auth TO authenticated,service_role;

CREATE FUNCTION pg_temp.expect_fail(_sql text, _label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RAISE EXCEPTION 'DEVERIA FALHAR: %', _label;
EXCEPTION WHEN others THEN IF SQLERRM LIKE 'DEVERIA FALHAR%' THEN RAISE; END IF; RAISE NOTICE 'ok (recusado): %', _label; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.expect_fail(text,text) TO authenticated, service_role;

DO $$ BEGIN
  IF (SELECT count(*) FROM pg_proc WHERE proname='portal_login_finish') <> 1 THEN RAISE EXCEPTION 'finish ambígua'; END IF;
  IF (SELECT failure_reason FROM public.portal_login_tickets WHERE token_hash=repeat('b',64)) IS NOT NULL THEN RAISE EXCEPTION 'mexeu no antigo'; END IF;
END $$;

-- admin emite e abre a janela
SET ROLE authenticated; SET request.jwt.claim.role='authenticated';
SET request.jwt.claim.sub='10000000-0000-4000-8000-000000000001'; SET app.org='00000000-0000-4000-8000-000000000001';
SELECT public.portal_login_issue('imovelweb') AS tk \gset
SELECT public.portal_login_claim(:'tk') IS NOT NULL AS c \gset
-- o app (authenticated) não chama finish, nem com motivo
SELECT pg_temp.expect_fail($$SELECT public.portal_login_finish((SELECT id FROM public.portal_login_tickets WHERE portal='imovelweb'),'failed',NULL,'cdp_bloqueado')$$, 'app chama finish com motivo');
RESET ROLE;

SET ROLE service_role; SET request.jwt.claim.role='service_role';
SELECT id AS iw FROM public.portal_login_tickets WHERE portal='imovelweb' \gset
-- motivo fora da lista e motivo junto de 'collecting' são recusados
SELECT pg_temp.expect_fail(format('SELECT public.portal_login_finish(%L,%L,NULL,%L)', :'iw', 'failed', 'cookie=abc'), 'motivo livre');
SELECT pg_temp.expect_fail(format('SELECT public.portal_login_finish(%L,%L,NULL,%L)', :'iw', 'collecting', 'cdp_bloqueado'), 'motivo sem falha');
-- chamada antiga (3 argumentos, como o serviço de hoje) continua funcionando
SELECT public.portal_login_finish(:'iw','collecting',NULL);
-- falha da leitura grava o motivo
SELECT public.portal_login_finish(:'iw','failed',NULL,'cdp_bloqueado');
RESET ROLE;
DO $$ BEGIN
  IF (SELECT status||'/'||failure_reason FROM public.portal_login_tickets WHERE portal='imovelweb') <> 'failed/cdp_bloqueado' THEN
    RAISE EXCEPTION 'motivo não gravado'; END IF;
END $$;
-- admin lê o motivo pela RLS (mesma política de leitura)
SET ROLE authenticated; SET request.jwt.claim.role='authenticated';
DO $$ BEGIN IF (SELECT failure_reason FROM public.portal_login_tickets WHERE portal='imovelweb') <> 'cdp_bloqueado' THEN RAISE EXCEPTION 'admin não lê'; END IF; END $$;
RESET ROLE;

-- rollback volta a função antiga e remove a coluna; os tickets ficam
\i /repo/supabase/rollback/20261204060000_portal_login_failure_reason.rollback.sql
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='portal_login_tickets' AND column_name='failure_reason') THEN RAISE EXCEPTION 'coluna ficou'; END IF;
  IF (SELECT pg_get_function_identity_arguments(oid) FROM pg_proc WHERE proname='portal_login_finish') <> '_id uuid, _status text, _updated integer' THEN RAISE EXCEPTION 'assinatura antiga'; END IF;
  IF (SELECT count(*) FROM public.portal_login_tickets) <> 2 THEN RAISE EXCEPTION 'rollback mexeu em tickets'; END IF;
END $$;
\echo TODOS OS CENARIOS SQL PASSARAM
