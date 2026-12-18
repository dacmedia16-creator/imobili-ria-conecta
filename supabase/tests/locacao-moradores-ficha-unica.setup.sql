-- Preparo da suíte t_b6bfb842 (banco descartável, dados fictícios). Roda ANTES da migration, pelo runner do kit.
-- Esquema mínimo + dublês das funções de apoio + sonda de permissões (has_function_privilege em cada estado).
CREATE TABLE public.locacoes (id uuid, organization_id uuid, garantia text, valores jsonb, ficha jsonb DEFAULT '{}');
CREATE TABLE public.locacao_moradores (locacao_id uuid, organization_id uuid, pessoas jsonb, referencia date);
GRANT SELECT ON public.locacoes, public.locacao_moradores TO PUBLIC;
CREATE FUNCTION public.locacao_contrato_valores(_l public.locacoes) RETURNS jsonb LANGUAGE sql AS $$ SELECT _l.valores $$;
CREATE FUNCTION public.locacao_exige_contrato(_l public.locacoes) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE FUNCTION public.locacao_casado(_v text) RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(_v, '') ~* 'casad' $$;
CREATE FUNCTION public.locacao_hoje_sp() RETURNS date LANGUAGE sql AS $$ SELECT DATE '2026-12-18' $$;
CREATE FUNCTION public.locacao_morador_item(_n text) RETURNS text LANGUAGE sql AS $$ SELECT 'Cópia do RG — ' || btrim(_n) $$;
CREATE FUNCTION public.locacao_morador_adulto(_n text, _ref date) RETURNS boolean LANGUAGE sql AS $$
  SELECT _n ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND _n::date <= (_ref - interval '18 years')::date $$;
CREATE FUNCTION public.locacao_pega(_id uuid) RETURNS public.locacoes LANGUAGE sql AS $$ SELECT l FROM public.locacoes l WHERE l.id = _id $$;
-- Dublê de acesso: só a imobiliária da locação (app.org) passa; as demais recebem 42501.
CREATE FUNCTION public.locacao_exige(_l public.locacoes, _s text[], _p text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF _l.organization_id IS DISTINCT FROM nullif(current_setting('app.org', true), '')::uuid THEN
  RAISE EXCEPTION 'sem acesso' USING ERRCODE = '42501'; END IF; END $$;
CREATE FUNCTION public.locacao_evento(_l public.locacoes, _a text, _t text) RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;
CREATE FUNCTION public.locacao_docs_situacao(_id uuid) RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;
-- Locações: 1 = padrão (Sim) sem moradores; 2 = com 2 moradores (menor e adulto) e prazo/vencimento; 3 = outra org.
INSERT INTO public.locacoes VALUES
 ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', 'caucao', '{}'),
 ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000a1', 'caucao',
   '{"prazo_meses":"30","dia_vencimento":"5","moradores":"Ana Ficticia — CPF 1"}');
INSERT INTO public.locacao_moradores (locacao_id, organization_id, pessoas) VALUES ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000a1',
  '[{"nome":"Ana Ficticia","nascimento":"1990-01-01"},{"nome":"Bia Ficticia","nascimento":"2016-01-01"}]');
CREATE TEMP TABLE acl_estado(estado text, fn text, anon_exec bool, auth_exec bool);
CREATE TEMP TABLE acl_mora(estado text, existe bool, anon_exec bool, auth_exec bool);
CREATE TEMP TABLE rb(coluna bool, cobra_moradores bool, itens int);
GRANT ALL ON acl_estado, acl_mora, rb TO PUBLIC;
CREATE FUNCTION pg_temp.sonda(_estado text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE _f text; _m regprocedure := to_regprocedure('public.locacao_locatario_mora_definir(uuid, boolean)');
BEGIN
  FOREACH _f IN ARRAY ARRAY['public.locacao_contrato_faltando(public.locacoes)', 'public.locacao_morador_itens(public.locacoes)'] LOOP
    INSERT INTO acl_estado VALUES (_estado, _f, has_function_privilege('anon', _f::regprocedure, 'EXECUTE'),
      has_function_privilege('authenticated', _f::regprocedure, 'EXECUTE'));
  END LOOP;
  INSERT INTO acl_mora VALUES (_estado, _m IS NOT NULL, coalesce(has_function_privilege('anon', _m, 'EXECUTE'), false),
    coalesce(has_function_privilege('authenticated', _m, 'EXECUTE'), false));
END $$;
CREATE FUNCTION public.kit_err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
GRANT EXECUTE ON FUNCTION public.kit_err(text) TO PUBLIC;
GRANT USAGE ON SCHEMA public TO anon, authenticated;
