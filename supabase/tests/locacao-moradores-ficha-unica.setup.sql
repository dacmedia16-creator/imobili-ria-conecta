-- Preparo da suíte t_b6bfb842 (banco descartável, dados fictícios). Roda ANTES da migration, pelo runner do kit.
-- Esquema mínimo + dublês das funções de apoio + sonda de permissões (has_function_privilege em cada estado).
CREATE TABLE public.locacoes (id uuid, organization_id uuid, garantia text, valores jsonb, ficha jsonb DEFAULT '{}');
CREATE TABLE public.locacao_moradores (locacao_id uuid, organization_id uuid, pessoas jsonb, referencia date, atualizado_por uuid, atualizado_em timestamptz);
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
-- Apoio de locacao_moradores_salvar (t_623eeb59): tabelas e dublês simples; o que importa é o corpo da função de produção.
CREATE UNIQUE INDEX ON public.locacao_moradores (locacao_id);
CREATE TABLE public.locacao_documentos (locacao_id uuid, item text, removido_em timestamptz);
CREATE TABLE public.locacao_contrato_dados (locacao_id uuid UNIQUE, organization_id uuid, valores jsonb NOT NULL DEFAULT '{}',
  origem jsonb NOT NULL DEFAULT '{}', atualizado_em timestamptz, atualizado_por uuid);
CREATE FUNCTION public.locacao_cpf_ok(_c text) RETURNS boolean LANGUAGE sql AS $$ SELECT length(regexp_replace(_c, '[^0-9]', '', 'g')) = 11 $$;
CREATE FUNCTION public.locacao_cpf_mascara(_c text) RETURNS text LANGUAGE sql AS $$ SELECT _c $$;
CREATE FUNCTION public.locacao_moradores_texto(_p jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(x->>'nome', E'\n'), '') FROM jsonb_array_elements(_p) x $$;
-- Ciclo da ficha (20270430120000_locacao_ciclo): atual() e sucessora() COPIADAS de produção; tabelas mínimas.
CREATE SCHEMA loc_ciclo;
CREATE TABLE loc_ciclo.ficha (org uuid, loc uuid PRIMARY KEY, ciclo int NOT NULL DEFAULT 0, revisao uuid NOT NULL, arquivada timestamptz);
CREATE TABLE loc_ciclo.portas (org uuid, acoes boolean);
CREATE FUNCTION loc_ciclo.atual(l public.locacoes) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
declare v text:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-locacao-revisao'; f loc_ciclo.ficha;
begin
 select * into strict f from loc_ciclo.ficha where loc=l.id;
 if (f.ciclo>0 or v is not null or exists(select from loc_ciclo.portas where org=f.org and acoes))
  and v is distinct from f.revisao::text then raise insufficient_privilege using message='Atualize a ficha antes de continuar.'; end if;
end$$;
CREATE FUNCTION loc_ciclo.sucessora(l public.locacoes) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
declare v uuid;
begin
 if nullif(current_setting('request.headers',true),'')::jsonb->>'x-locacao-revisao' is null then return '{}'; end if;
 select revisao into strict v from loc_ciclo.ficha where org=l.organization_id and loc=l.id;
 return jsonb_build_object('revisao_ficha',v);
end$$;
-- Ciclo: locação 1 = ciclo 0 (aberta); locação 2 = ciclo 1 (já teve encerramento/sucessora: exige cabeçalho com a revisão).
INSERT INTO loc_ciclo.ficha (org, loc, ciclo, revisao) VALUES
 ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001', 0, '00000000-0000-4000-8000-0000000000c1'),
 ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000002', 1, '00000000-0000-4000-8000-0000000000c2');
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
CREATE TEMP TABLE md5_estado(estado text, fn text, md5 text);
CREATE TEMP TABLE ciclo_estado(estado text, sem_cabecalho text, cabecalho_vencido text, cabecalho_certo text);
CREATE TEMP TABLE res(j jsonb);
GRANT ALL ON md5_estado, ciclo_estado, res TO PUBLIC;
GRANT ALL ON acl_estado, acl_mora, rb TO PUBLIC;
CREATE FUNCTION pg_temp.sonda(_estado text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE _a text; _b text; _c text; _f text; _m regprocedure := to_regprocedure('public.locacao_locatario_mora_definir(uuid, boolean)');
BEGIN
  FOREACH _f IN ARRAY ARRAY['public.locacao_contrato_faltando(public.locacoes)', 'public.locacao_morador_itens(public.locacoes)'] LOOP
    INSERT INTO acl_estado VALUES (_estado, _f, has_function_privilege('anon', _f::regprocedure, 'EXECUTE'),
      has_function_privilege('authenticated', _f::regprocedure, 'EXECUTE'));
  END LOOP;
  INSERT INTO acl_mora VALUES (_estado, _m IS NOT NULL, coalesce(has_function_privilege('anon', _m, 'EXECUTE'), false),
    coalesce(has_function_privilege('authenticated', _m, 'EXECUTE'), false));
  -- t_623eeb59: md5 das 3 funções redefinidas (pg_get_functiondef) e comportamento do ciclo em cada estado.
  INSERT INTO md5_estado SELECT _estado, p.proname, md5(pg_get_functiondef(p.oid)) FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('locacao_moradores_salvar', 'locacao_contrato_faltando', 'locacao_morador_itens');
  PERFORM set_config('app.org', '00000000-0000-4000-8000-0000000000a1', false);
  PERFORM set_config('request.headers', '', false);
  _a := public.kit_err('SELECT public.locacao_moradores_salvar(''00000000-0000-4000-8000-000000000002'', ''[]'')');
  PERFORM set_config('request.headers', '{"x-locacao-revisao":"00000000-0000-4000-8000-0000000000ff"}', false);
  _b := public.kit_err('SELECT public.locacao_moradores_salvar(''00000000-0000-4000-8000-000000000001'', ''[]'')');
  PERFORM set_config('request.headers', '{"x-locacao-revisao":"00000000-0000-4000-8000-0000000000c2"}', false);
  _c := public.kit_err('SELECT public.locacao_moradores_salvar(''00000000-0000-4000-8000-000000000002'', ''[{"id":"x"}]'')');
  PERFORM set_config('request.headers', '', false);
  INSERT INTO ciclo_estado VALUES (_estado, _a, _b, _c);
END $$;
CREATE FUNCTION public.kit_err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
GRANT EXECUTE ON FUNCTION public.kit_err(text) TO PUBLIC;
GRANT USAGE ON SCHEMA public TO anon, authenticated;
