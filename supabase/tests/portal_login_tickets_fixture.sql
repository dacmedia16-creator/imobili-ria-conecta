-- Teste ISOLADO da migration 20261204010000 (PostgreSQL local sem rede, nunca em produção).
-- Uso: psql -v ON_ERROR_STOP=1 -f supabase/tests/portal_login_tickets_fixture.sql  (com o repo montado em /repo)
\set ON_ERROR_STOP on
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; -- igual ao Supabase
CREATE SCHEMA auth; CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto SCHEMA extensions;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.role',true),'')$$;
CREATE TYPE public.app_role AS ENUM('admin','super_admin','corretor');
CREATE TABLE public.organizations(id uuid PRIMARY KEY,legacy_default boolean);
CREATE TABLE public.user_roles(organization_id uuid,user_id uuid,role public.app_role);
CREATE TABLE public.portal_test_snapshots(org uuid,portal text,code text,views integer,contacts integer);
CREATE FUNCTION public.current_org_id() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('app.org',true),'')::uuid$$;
-- Igual à produção: SECURITY DEFINER (lê user_roles mesmo sob RLS).
CREATE FUNCTION public.has_any_role(_user uuid,_roles public.app_role[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
 SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE organization_id=public.current_org_id() AND user_id=_user AND role=ANY(_roles))$$;
CREATE FUNCTION public.portal_module_enabled(_org uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
CREATE FUNCTION public.portal_ingest(_org uuid,_portal text,_on date,_window text,_items jsonb,_total integer,_started timestamptz)
 RETURNS jsonb LANGUAGE plpgsql AS $$DECLARE _item jsonb; _ok integer:=0; BEGIN
 FOR _item IN SELECT value FROM jsonb_array_elements(_items) LOOP
 INSERT INTO public.portal_test_snapshots VALUES(_org,_portal,_item->>'code',(_item->>'views')::integer,(_item->>'contacts')::integer);
 _ok:=_ok+1; END LOOP;
 RETURN jsonb_build_object('ok',_ok,'error',0);
 END $$;
-- org 1 = piloto (Única, legacy_default); org 2 = outra imobiliária. Usuário 3 = corretor da org 1.
INSERT INTO auth.users VALUES('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002'),('10000000-0000-4000-8000-000000000003');
INSERT INTO public.organizations VALUES('00000000-0000-4000-8000-000000000001',true),('00000000-0000-4000-8000-000000000002',false);
INSERT INTO public.user_roles VALUES
 ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','admin'),
 ('00000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','admin'),
 ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003','corretor');
\i /repo/supabase/migrations/20261204010000_portal_login_tickets.sql
GRANT USAGE ON SCHEMA public,auth TO authenticated,service_role;

-- Ajudante: o comando PRECISA ser recusado.
CREATE FUNCTION pg_temp.expect_fail(_sql text, _label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RAISE EXCEPTION 'DEVERIA FALHAR: %', _label;
EXCEPTION WHEN others THEN IF SQLERRM LIKE 'DEVERIA FALHAR%' THEN RAISE; END IF; RAISE NOTICE 'ok (recusado): %', _label; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.expect_fail(text,text) TO authenticated, service_role;

-- 1) corretor da Única não emite link nem vê tickets
SET ROLE authenticated;
SET request.jwt.claim.role='authenticated';
SET app.org='00000000-0000-4000-8000-000000000001';
SET request.jwt.claim.sub='10000000-0000-4000-8000-000000000003';
SELECT pg_temp.expect_fail($$SELECT public.portal_login_issue('zap')$$, 'corretor emite link');

-- 2) admin de outra imobiliária (fora do piloto) não emite; portal desconhecido é recusado
SET app.org='00000000-0000-4000-8000-000000000002';
SET request.jwt.claim.sub='10000000-0000-4000-8000-000000000002';
SELECT pg_temp.expect_fail($$SELECT public.portal_login_issue('zap')$$, 'outra imobiliária fora do piloto');
SELECT pg_temp.expect_fail($$SELECT public.portal_login_issue('olx')$$, 'portal desconhecido');

-- 3) admin da Única emite; o link só existe como hash no banco
SET app.org='00000000-0000-4000-8000-000000000001';
SET request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
SELECT public.portal_login_issue('zap') AS token \gset
DO $$ BEGIN IF (SELECT count(*) FROM public.portal_login_tickets) <> 1 THEN RAISE EXCEPTION 'admin não vê o próprio ticket'; END IF; END $$;
SELECT (count(*) = 0) AS sem_token_claro FROM public.portal_login_tickets WHERE token_hash = :'token' \gset
\if :sem_token_claro
\else
  \echo token guardado em claro
  \quit 1
\endif

-- 4) corretor e outra imobiliária não veem o ticket nem usam o link; app não escreve direto
SET request.jwt.claim.sub='10000000-0000-4000-8000-000000000003';
DO $$ BEGIN IF (SELECT count(*) FROM public.portal_login_tickets) <> 0 THEN RAISE EXCEPTION 'RLS: corretor vê ticket'; END IF; END $$;
SELECT pg_temp.expect_fail(format('SELECT public.portal_login_claim(%L)', :'token'), 'link usado por corretor');
SET app.org='00000000-0000-4000-8000-000000000002';
SET request.jwt.claim.sub='10000000-0000-4000-8000-000000000002';
DO $$ BEGIN IF (SELECT count(*) FROM public.portal_login_tickets) <> 0 THEN RAISE EXCEPTION 'RLS: outra org vê ticket'; END IF; END $$;
SELECT pg_temp.expect_fail(format('SELECT public.portal_login_claim(%L)', :'token'), 'link usado por outra imobiliária');
SET app.org='00000000-0000-4000-8000-000000000001';
SET request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
SELECT pg_temp.expect_fail($$UPDATE public.portal_login_tickets SET status='done'$$, 'update direto pelo app');
SELECT pg_temp.expect_fail($$SELECT public.portal_login_finish(gen_random_uuid(),'collecting',NULL)$$, 'app chama finish');

-- 5) o próprio admin usa o link uma vez só
SELECT (public.portal_login_claim(:'token')->>'portal') = 'zap' AS claim_ok \gset
\if :claim_ok
\else
  \echo claim falhou
  \quit 1
\endif
SELECT pg_temp.expect_fail(format('SELECT public.portal_login_claim(%L)', :'token'), 'link reutilizado');

-- 6) leitura na hora: só o serviço grava, e grava os snapshots daquela organização
RESET ROLE;
SET ROLE service_role;
SET request.jwt.claim.role='service_role';
SELECT public.portal_login_finish(id,'collecting',NULL) FROM public.portal_login_tickets WHERE portal='zap';
SELECT public.portal_login_ingest(id,'unknown','[{"code":"abc","views":7,"contacts":2},{"code":"def","views":3,"contacts":0}]'::jsonb,2) FROM public.portal_login_tickets WHERE portal='zap';
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.portal_test_snapshots WHERE org='00000000-0000-4000-8000-000000000001')<>2 THEN RAISE EXCEPTION 'ingest'; END IF;
  IF (SELECT listings_updated FROM public.portal_login_tickets WHERE portal='zap')<>2 THEN RAISE EXCEPTION 'contagem'; END IF;
  IF (SELECT status FROM public.portal_login_tickets WHERE portal='zap')<>'done' THEN RAISE EXCEPTION 'status done'; END IF;
END $$;

-- 7) revogar durante a leitura impede a gravação; coleta vazia nunca grava
SET ROLE authenticated;
SET request.jwt.claim.role='authenticated';
SELECT public.portal_login_issue('imovelweb') AS token2 \gset
SELECT public.portal_login_claim(:'token2') IS NOT NULL AS c2 \gset
RESET ROLE; SET ROLE service_role; SET request.jwt.claim.role='service_role';
SELECT public.portal_login_finish(id,'collecting',NULL) FROM public.portal_login_tickets WHERE portal='imovelweb';
RESET ROLE; SET ROLE authenticated; SET request.jwt.claim.role='authenticated';
SELECT public.portal_login_revoke(id) AS revogou FROM public.portal_login_tickets WHERE portal='imovelweb' \gset
RESET ROLE; SET ROLE service_role; SET request.jwt.claim.role='service_role';
SELECT id AS iw_id FROM public.portal_login_tickets WHERE portal='imovelweb' \gset
SELECT id AS zap_id FROM public.portal_login_tickets WHERE portal='zap' \gset
SELECT pg_temp.expect_fail(format('SELECT public.portal_login_ingest(%L,%L,%L::jsonb,1)', :'iw_id', 'last30',
  '[{"code":"x","views":1,"contacts":1}]'), 'gravar depois de revogado');
SELECT pg_temp.expect_fail(format('SELECT public.portal_login_ingest(%L,%L,%L::jsonb,1)', :'zap_id', 'unknown', '[]'), 'coleta vazia');
RESET ROLE;
DO $$ BEGIN IF (SELECT count(*) FROM public.portal_test_snapshots WHERE portal='imovelweb')<>0 THEN RAISE EXCEPTION 'gravou após revogar'; END IF; END $$;

-- 8) link vencido não abre janela
UPDATE public.portal_login_tickets SET status='issued', expires_at=now()-interval '1 minute' WHERE portal='imovelweb';
SET ROLE authenticated; SET request.jwt.claim.role='authenticated';
SELECT pg_temp.expect_fail(format('SELECT public.portal_login_claim(%L)', :'token2'), 'link vencido');
RESET ROLE;

-- 9) rollback remove tudo sem tocar nos snapshots
\i /repo/supabase/rollback/20261204010000_portal_login_tickets.sql
DO $$ BEGIN
  IF to_regclass('public.portal_login_tickets') IS NOT NULL THEN RAISE EXCEPTION 'rollback tabela'; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'portal_login_%') THEN RAISE EXCEPTION 'rollback funções'; END IF;
  IF (SELECT count(*) FROM public.portal_test_snapshots) <> 2 THEN RAISE EXCEPTION 'rollback mexeu em snapshots'; END IF;
END $$;
\echo TODOS OS CENARIOS SQL PASSARAM
