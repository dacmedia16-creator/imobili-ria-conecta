-- Base da suíte portal_ingest_preserva (cartão t_16345bf2). Roda ANTES das migrations reais do portal, pelo runner do
-- kit, dentro da transação DESFEITA. Só cria o mínimo de que as migrations do portal dependem (as tabelas e funções
-- gerais do ADM MAX não existem na imagem limpa) e os helpers da suíte. Dados 100% fictícios. Não imprime nada.
CREATE TYPE public.app_role AS ENUM ('admin', 'super_admin', 'gestor', 'team_leader', 'corretor');
CREATE TABLE public.organizations (id uuid PRIMARY KEY, legacy_default boolean NOT NULL DEFAULT false);
CREATE TABLE public.profiles (id uuid PRIMARY KEY, organization_id uuid REFERENCES public.organizations(id), remax_id text);
CREATE FUNCTION public.current_org_id() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.org', true), '')::uuid $$;
CREATE FUNCTION public.has_any_role(_user uuid, _roles public.app_role[]) RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT false $$;
CREATE FUNCTION public.is_lead_of(_leader uuid, _member uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.portal_module_enabled(_org uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;

CREATE TEMP TABLE r(ok bool, msg text);
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
-- Executa e devolve só o SQLSTATE (NULL = passou). Nunca a mensagem.
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE _k WHEN 'A' THEN '00000000-0000-4000-8000-0000000000a1' WHEN 'B' THEN '00000000-0000-4000-8000-0000000000b2'
    WHEN 'adm' THEN '10000000-0000-4000-8000-0000000000a1' END::uuid $$;
INSERT INTO public.organizations VALUES (pg_temp.id('A'), true), (pg_temp.id('B'), false);
INSERT INTO auth.users (id) VALUES (pg_temp.id('adm'));
CREATE FUNCTION public.owner_feedback_enabled() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
