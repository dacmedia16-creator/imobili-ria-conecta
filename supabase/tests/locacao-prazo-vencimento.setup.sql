-- Preparo da suíte t_0ee44044 (banco descartável, dados fictícios). Roda ANTES da migration, pelo runner do kit.
-- Esquema mínimo + sonda de permissões: has_function_privilege de anon/authenticated em cada estado.
CREATE TABLE public.locacoes (id int, garantia text, ficha jsonb, valores jsonb, exige bool);
CREATE FUNCTION public.locacao_contrato_valores(_l public.locacoes) RETURNS jsonb LANGUAGE sql AS $$ SELECT _l.valores $$;
CREATE FUNCTION public.locacao_exige_contrato(_l public.locacoes) RETURNS boolean LANGUAGE sql AS $$ SELECT _l.exige $$;
CREATE FUNCTION public.locacao_casado(_v text) RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(_v, '') ~* 'casad' $$;
INSERT INTO public.locacoes VALUES (1, 'fiador', '{}', '{}', true), (2, 'caucao', '{}', '{}', false);
CREATE TEMP TABLE acl_estado(estado text, fn text, anon_exec bool, auth_exec bool);
CREATE TEMP TABLE rb(tem_isencao bool, cobra_inicio bool);
GRANT ALL ON acl_estado, rb TO PUBLIC;
CREATE FUNCTION pg_temp.sonda(_estado text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE _f text;
BEGIN
  FOREACH _f IN ARRAY ARRAY['public.locacao_contrato_chaves()', 'public.locacao_contrato_valor_ok(text, text)',
                            'public.locacao_contrato_faltando(public.locacoes)'] LOOP
    INSERT INTO acl_estado VALUES (_estado, _f,
      has_function_privilege('anon', _f::regprocedure, 'EXECUTE'),
      has_function_privilege('authenticated', _f::regprocedure, 'EXECUTE'));
  END LOOP;
END $$;
-- Executa um comando e devolve só o SQLSTATE (nunca a mensagem). Em public para anon/authenticated alcançarem.
CREATE FUNCTION public.kit_err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
GRANT EXECUTE ON FUNCTION public.kit_err(text) TO PUBLIC;
GRANT USAGE ON SCHEMA public TO anon, authenticated;
