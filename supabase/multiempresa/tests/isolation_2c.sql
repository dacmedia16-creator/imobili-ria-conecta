-- Ensaio 2c: página pública de Especialistas depois da 1b.
-- Visitante anônimo e usuário logado não executam mais as 2 RPCs antigas (t_2566b491, A4-02); o isolamento por agência
-- delas segue provado como service_role (sem usuário = agência histórica; com sub = agência do usuário). Nunca mistura.
-- Tudo em transação + ROLLBACK; nenhuma linha persiste.
\set ON_ERROR_STOP 1
BEGIN;
CREATE SCHEMA mt_2c_test;
CREATE TABLE mt_2c_test.results (n serial, label text, ok boolean);
GRANT USAGE ON SCHEMA mt_2c_test TO service_role, authenticated, anon;
GRANT ALL ON mt_2c_test.results TO service_role, authenticated, anon;
GRANT ALL ON SEQUENCE mt_2c_test.results_n_seq TO service_role, authenticated, anon;
CREATE FUNCTION mt_2c_test.check(label text, ok boolean) RETURNS void LANGUAGE sql AS $$
 INSERT INTO mt_2c_test.results(label,ok) VALUES(label,coalesce(ok,false)) $$;
CREATE FUNCTION mt_2c_test.as_user(u uuid) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 PERFORM set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true);
 PERFORM set_config('role','authenticated',true); END $$;
CREATE FUNCTION mt_2c_test.as_anon() RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 PERFORM set_config('request.jwt.claims','{"role":"anon"}',true);
 PERFORM set_config('role','anon',true); END $$;
-- t_2566b491: servidor (service_role), sem usuário ou com o sub de um usuário (contexto da imobiliária dele).
CREATE FUNCTION mt_2c_test.as_srv(u uuid) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 PERFORM set_config('request.jwt.claims',
   CASE WHEN u IS NULL THEN '{"role":"service_role"}' ELSE json_build_object('sub',u,'role','service_role')::text END,true);
 PERFORM set_config('role','service_role',true); END $$;
-- true se a consulta for negada por falta de permissão (42501).
CREATE FUNCTION mt_2c_test.nega(_sql text) RETURNS boolean LANGUAGE plpgsql AS $$ BEGIN
 EXECUTE 'SELECT count(*) FROM (' || _sql || ') s'; RETURN false;
EXCEPTION WHEN insufficient_privilege THEN RETURN true; END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA mt_2c_test TO service_role, authenticated, anon;

-- ---------- Preparação (dados sintéticos) ----------
INSERT INTO public.organizations(id,slug,nome) VALUES
 ('2c000000-0000-4000-8000-0000000000b0','mt-2c-b','Agencia B 2c');
INSERT INTO auth.users (id,email,raw_user_meta_data,raw_app_meta_data) VALUES
 ('2c000000-0000-4000-8000-0000000000a1','a2c.corretor@example.test','{"nome":"Zz2c Corretor A"}','{"organization_id":"00000000-0000-4000-8000-000000000001"}'),
 ('2c000000-0000-4000-8000-0000000000b1','b2c.corretor@example.test','{"nome":"Zz2c Corretor B"}','{"organization_id":"2c000000-0000-4000-8000-0000000000b0"}');
INSERT INTO public.positioning_regions(id, organization_id, cidade, uf, zona, nome, tipo) VALUES
 (920001,'00000000-0000-4000-8000-000000000001','Cidade2c','SP','Zona','Bairro2c A','bairro'),
 (920002,'2c000000-0000-4000-8000-0000000000b0','Cidade2c','SP','Zona','Bairro2c B','bairro');
-- M0 t_3279eaa2 (2c-mod): a vitrine pública hoje exige o módulo especialistas_publico ligado.
INSERT INTO public.organization_modules(organization_id,module,enabled) VALUES
 ('2c000000-0000-4000-8000-0000000000b0','especialistas_publico',true)
 ON CONFLICT (organization_id,module) DO UPDATE SET enabled=true;
-- M0 (t_3279eaa2): regra atual exige a região liberada para a imobiliária.
INSERT INTO public.positioning_region_orgs(region_id, organization_id, status) VALUES
 (920001,'00000000-0000-4000-8000-000000000001','ativa'),
 (920002,'2c000000-0000-4000-8000-0000000000b0','ativa');
INSERT INTO public.corretor_positioning_regions(corretor_id, region_id) VALUES
 ('2c000000-0000-4000-8000-0000000000a1',920001),
 ('2c000000-0000-4000-8000-0000000000b1',920002);

-- ---------- Estrutura ----------
SELECT mt_2c_test.check('RPCs publicas voltaram ao dono original (nao mt_1b_definer)',
 NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname IN ('list_public_specialists','list_public_positioning_regions')
   AND proowner::regrole::text = 'mt_1b_definer'));
SELECT mt_2c_test.check('mt_2c_public_org nao e SECURITY INVOKER sem search_path',
 EXISTS (SELECT 1 FROM pg_proc WHERE proname='mt_2c_public_org' AND prosecdef AND proconfig IS NOT NULL));

-- ---------- t_2566b491 (A4-02, migration 20261206120100): as 2 RPCs antigas não executam para anon nem logado ----------
SELECT mt_2c_test.as_anon();
SELECT mt_2c_test.check('anonimo: list_public_specialists nega (42501)', mt_2c_test.nega($$SELECT 1 FROM public.list_public_specialists(NULL,NULL)$$));
SELECT mt_2c_test.check('anonimo: list_public_positioning_regions nega (42501)', mt_2c_test.nega($$SELECT 1 FROM public.list_public_positioning_regions()$$));
SELECT mt_2c_test.check('anonimo: pagina atual /especialistas segue (list_public_org_specialists)', NOT mt_2c_test.nega($$SELECT 1 FROM public.list_public_org_specialists('mt-2c-b')$$));
RESET ROLE;
SELECT mt_2c_test.as_user('2c000000-0000-4000-8000-0000000000b1');
SELECT mt_2c_test.check('B logado: list_public_specialists nega (42501)', mt_2c_test.nega($$SELECT 1 FROM public.list_public_specialists(NULL,NULL)$$));
SELECT mt_2c_test.check('B logado: list_public_positioning_regions nega (42501)', mt_2c_test.nega($$SELECT 1 FROM public.list_public_positioning_regions()$$));
RESET ROLE;

-- O isolamento por imobiliária das 2 funções continua provado, agora como service_role (quem ainda executa).
-- ---------- Servidor sem usuário: agência histórica (mt_2c_public_org) ----------
SELECT mt_2c_test.as_srv(NULL);
SELECT mt_2c_test.check('srv sem usuario: ve especialista da agencia historica',
 EXISTS (SELECT 1 FROM public.list_public_specialists(NULL,NULL) WHERE id='2c000000-0000-4000-8000-0000000000a1'));
SELECT mt_2c_test.check('srv sem usuario: NAO ve especialista da agencia B',
 NOT EXISTS (SELECT 1 FROM public.list_public_specialists(NULL,NULL) WHERE id='2c000000-0000-4000-8000-0000000000b1'));
SELECT mt_2c_test.check('srv sem usuario: busca por nome nao vaza B',
 (SELECT count(*) FROM public.list_public_specialists('Zz2c',NULL)) = 1);
SELECT mt_2c_test.check('srv sem usuario: filtro por regiao de B devolve vazio',
 (SELECT count(*) FROM public.list_public_specialists(NULL,920002)) = 0);
SELECT mt_2c_test.check('srv sem usuario: regioes so da agencia historica',
 EXISTS (SELECT 1 FROM public.list_public_positioning_regions() WHERE id=920001)
 AND NOT EXISTS (SELECT 1 FROM public.list_public_positioning_regions() WHERE id=920002));
SELECT mt_2c_test.check('srv sem usuario: contagem de corretores da regiao A = 1',
 (SELECT corretores FROM public.list_public_positioning_regions() WHERE id=920001) = 1);
RESET ROLE;

-- ---------- Servidor no contexto de um usuário da agência B ----------
SELECT mt_2c_test.as_srv('2c000000-0000-4000-8000-0000000000b1');
SELECT mt_2c_test.check('srv ctx B: ve especialista de B',
 EXISTS (SELECT 1 FROM public.list_public_specialists(NULL,NULL) WHERE id='2c000000-0000-4000-8000-0000000000b1'));
SELECT mt_2c_test.check('srv ctx B: NAO ve especialista da agencia historica',
 NOT EXISTS (SELECT 1 FROM public.list_public_specialists(NULL,NULL) WHERE id='2c000000-0000-4000-8000-0000000000a1'));
SELECT mt_2c_test.check('srv ctx B: regioes so de B',
 (SELECT array_agg(id) FROM public.list_public_positioning_regions()) = ARRAY[920002::bigint]);
RESET ROLE;

-- ---------- Servidor no contexto de um usuário da agência histórica ----------
SELECT mt_2c_test.as_srv('2c000000-0000-4000-8000-0000000000a1');
SELECT mt_2c_test.check('srv ctx A: nao ve B',
 NOT EXISTS (SELECT 1 FROM public.list_public_specialists(NULL,NULL) WHERE id='2c000000-0000-4000-8000-0000000000b1'));
RESET ROLE;

-- ---------- Agência histórica suspensa: servidor sem usuário não vê ninguém (falha fechada) ----------
UPDATE public.organizations SET status='suspensa' WHERE id='00000000-0000-4000-8000-000000000001';
SELECT mt_2c_test.as_srv(NULL);
SELECT mt_2c_test.check('sem agencia publica resolvida: nada listado',
 (SELECT count(*) FROM public.list_public_specialists(NULL,NULL)) = 0
 AND (SELECT count(*) FROM public.list_public_positioning_regions()) = 0);
RESET ROLE;
SELECT set_config('request.jwt.claims','',true);

SELECT 'FALHA: ' || label FROM mt_2c_test.results WHERE NOT ok ORDER BY n;
SELECT 'TOTAL=' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM mt_2c_test.results;
ROLLBACK;
