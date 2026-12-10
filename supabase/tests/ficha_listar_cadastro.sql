-- Suíte da F1 "Ficha do colaborador": ficha_colaboradores_listar() devolve CPF, CRECI, ID RE/MAX, links e
-- posicionamento (migration 20270328180000, cartão t_762be97b, SPEC t_76608e99 §14 F1 / §4 / §8 / §16).
-- Roda SÓ pelo runner do kit (run-ficha-listar-cadastro.sh), numa transação desfeita, em banco descartável.
-- Montagem fictícia e helpers: ficha_listar_cadastro_montagem.sql. Fotos antes/migration/rollback: captura.sql.
-- Nada impresso além de rótulo, ok/FALHA e contagem. Os valores das fixtures são marcadores (CPF-FICTICIO-01…).
--
-- TOTAL ESPERADO = 40 = 18 + 11 + 2 + 3 + 5 + 1
--   18 positivos: (staff, admin, super_admin da A) × (cpf, creci, remax_id, links, posicionamento, telefone)
--   11 negativos: (corretor, gestor, team_leader, demais papéis sem porteiro, anônimo) × (42501, efeito
--                 ausente) + "Entrar como". "Demais papéis" = financeiro, coordenador, juridico (contratos),
--                 locacao, lancamento, fotografo: CADA um conferido no mesmo rótulo (bool_and por papel).
--                 Vistoria/gestora/quem pediu não são papel no banco (enum app_role; SPEC §8 *).
--    2 outra imobiliária: staff B e admin B não recebem a pessoa só da A (nem o CPF dela)
--    3 posicionamento: ativo na org aparece; "outra org" não aparece nas duas fronteiras (local ativo só em
--                 outra org E seleção feita só em outra unidade com catálogo ativo nas duas); inativo não aparece
--    5 regras: chaves antigas iguais; dono da plataforma fora; inativo fora; vazio = null; anon sem EXECUTE
--    1 rollback: md5(prosrc), atributos e retorno iguais aos de antes

CREATE TEMP TABLE r(ok bool, msg text);
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA

\set org_a 'a1000000-0000-4000-8000-0000000000a0'
\set staff 'a1000000-0000-4000-8000-000000000001'
\set admin 'a1000000-0000-4000-8000-000000000002'
\set sa 'a1000000-0000-4000-8000-000000000003'
\set corretor 'a1000000-0000-4000-8000-000000000004'
\set gestor 'a1000000-0000-4000-8000-000000000005'
\set tl 'a1000000-0000-4000-8000-000000000006'
\set fin 'a1000000-0000-4000-8000-000000000007'
\set alvo 'a1000000-0000-4000-8000-000000000008'
\set alvo2 'a1000000-0000-4000-8000-000000000009'
\set vazio 'a1000000-0000-4000-8000-00000000000a'
\set inativo 'a1000000-0000-4000-8000-00000000000b'
\set deslig 'a1000000-0000-4000-8000-00000000000c'
\set plat 'f1000000-0000-4000-8000-000000000001'
\set staff_b 'b1000000-0000-4000-8000-000000000001'
\set admin_b 'b1000000-0000-4000-8000-000000000002'
\set sid_imp 'd1000000-0000-4000-8000-000000000001'
\set coord 'a1000000-0000-4000-8000-00000000000d'
\set jur 'a1000000-0000-4000-8000-00000000000e'
\set loc 'a1000000-0000-4000-8000-00000000000f'
\set lanc 'a1000000-0000-4000-8000-000000000010'
\set foto 'a1000000-0000-4000-8000-000000000011'
\set duplo 'a1000000-0000-4000-8000-000000000012'

-- Retorno de cada papel (com a migration aplicada). Guardado numa tabela; nada é impresso.
CREATE TEMP TABLE resp(papel text PRIMARY KEY, res jsonb, cod text);
INSERT INTO resp
SELECT v.papel, pg_temp.chama(v.uid), pg_temp.codigo(v.uid)
  FROM (VALUES ('staff', :'staff'), ('admin', :'admin'), ('super_admin', :'sa'),
               ('corretor', :'corretor'), ('gestor', :'gestor'), ('team_leader', :'tl'),
               ('financeiro', :'fin'), ('coordenador', :'coord'), ('juridico', :'jur'), ('locacao', :'loc'),
               ('lancamento', :'lanc'), ('fotografo', :'foto'), ('anonimo', 'anon'),
               ('staff_b', :'staff_b'), ('admin_b', :'admin_b')) v(papel, uid);
INSERT INTO resp VALUES ('entrar_como', pg_temp.chama(:'admin', :'sid_imp'), pg_temp.codigo(:'admin', :'sid_imp'));

-- 1) 18 positivos: staff, admin e super_admin da A recebem os dados do ALVO -------------------------------
DO $$
DECLARE _p text; _a jsonb;
BEGIN
  FOREACH _p IN ARRAY ARRAY['staff', 'admin', 'super_admin'] LOOP
    _a := pg_temp.pessoa((SELECT res FROM resp WHERE papel = _p), 'a1000000-0000-4000-8000-000000000008');
    PERFORM pg_temp.ok(_a ->> 'cpf' = '529.982.247-25', 've cpf: ' || _p);   -- completo, como gravado
    PERFORM pg_temp.ok(_a ->> 'creci' = 'CRECI-F1-901', 've creci: ' || _p);
    PERFORM pg_temp.ok(_a ->> 'remax_id' = '630000901', 've remax_id: ' || _p);
    PERFORM pg_temp.ok(_a ->> 'pagina_pessoal_url' = 'https://exemplo.test/pagina-ficticia'
                       AND _a ->> 'instagram_url' = 'https://instagram.com/ficticio_f1', 've links: ' || _p);
    PERFORM pg_temp.ok(jsonb_typeof(_a -> 'posicionamento') = 'array'
                       AND jsonb_array_length(_a -> 'posicionamento') = 1
                       AND _a -> 'posicionamento' -> 0 ->> 'nome' = 'Bairro Ficticio Um', 've posicionamento: ' || _p);
    PERFORM pg_temp.ok(_a ->> 'telefone' = '15900000901', 've telefone: ' || _p);
  END LOOP;
END $$;

-- 2) 11 negativos: erro 42501 E nenhum dado devolvido -----------------------------------------------------
DO $$
DECLARE _p text; _grupo text[];
BEGIN
  FOREACH _p IN ARRAY ARRAY['corretor', 'gestor', 'team_leader', 'financeiro', 'anonimo'] LOOP
    -- O rótulo "financeiro" cobre todos os papéis "não vê" sem porteiro além dos já listados (6 papéis).
    _grupo := CASE WHEN _p = 'financeiro'
                   THEN ARRAY['financeiro', 'coordenador', 'juridico', 'locacao', 'lancamento', 'fotografo']
                   ELSE ARRAY[_p] END;
    -- Rótulo do catálogo preservado ("... financeiro"); o teste exige TODOS os 6 papéis do grupo.
    -- count FILTER (não bool_and): cod NULL (passou sem erro) tem de contar como FALHA.
    PERFORM pg_temp.ok((SELECT count(*) = cardinality(_grupo) AND count(*) FILTER (WHERE cod = '42501') = count(*)
                          FROM resp WHERE papel = ANY (_grupo)), 'nao ve (42501): ' || _p);
    PERFORM pg_temp.ok((SELECT count(*) = cardinality(_grupo) AND bool_and(res IS NULL)
                          FROM resp WHERE papel = ANY (_grupo)), 'nao ve (nada devolvido): ' || _p);
  END LOOP;
END $$;
-- "Entrar como": admin da A operado pelo dono da plataforma → recusa 42501 e nada devolvido.
SELECT pg_temp.ok(cod = '42501' AND res IS NULL, 'nao ve: sessao Entrar como (42501, nada devolvido)')
  FROM resp WHERE papel = 'entrar_como';

-- 3) 2 outra imobiliária: recebem a própria lista (controle: staff B, admin B e DUPLO, que tem vínculo nas
--    duas), sem nenhuma pessoa só da A e sem o CPF dela --------------------------------------------------------
SELECT pg_temp.ok(res IS NOT NULL AND cod IS NULL
                  AND (SELECT array_agg(e ->> 'user_id' ORDER BY e ->> 'user_id')
                         FROM jsonb_array_elements(res -> 'colaboradores') e)
                      = ARRAY[:'duplo', :'staff_b', :'admin_b']::text[]
                  AND pg_temp.pessoa(res, :'alvo') IS NULL
                  AND position('529.982.247-25' IN res::text) = 0,
                  'outra imobiliaria: ' || papel || ' nao recebe a pessoa da A')
  FROM resp WHERE papel IN ('staff_b', 'admin_b') ORDER BY papel;

-- 4) 3 posicionamento (visão do admin da A) -----------------------------------------------------------------
SELECT pg_temp.ok(pg_temp.pessoa(res, :'alvo') -> 'posicionamento'
                  = '[{"nome": "Bairro Ficticio Um", "tipo": "bairro", "cidade": "Cidade Ficticia", "uf": "SP",
                       "zona": "Zona Ficticia Norte"}]'::jsonb,
                  'posicionamento: local ativo na org aparece com nome, tipo, cidade e zona')
  FROM resp WHERE papel = 'admin';
-- "Outra org" nas DUAS fronteiras, testadas separadamente no mesmo rótulo (catálogo preservado):
--  (i) unidade do CATÁLOGO: R2 está no cadastro do ALVO (seleção feita na A), ativo no catálogo e 'ativa' na B,
--      mas 'recusada' na A → não aparece;
-- (ii) unidade da SELEÇÃO: DUPLO tem vínculo em A e B, escolheu R1 na A e R4 só na B; R4 está ativo no catálogo
--      e 'ativa' nas duas. Ficha da A: só R1 (1 próprio, 0 alheio). Ficha da B (controle): só R4.
SELECT pg_temp.ok((SELECT count(*) FROM public.corretor_positioning_regions
                    WHERE corretor_id = :'alvo' AND region_id = 990000002 AND organization_id = :'org_a') = 1
                  AND position('Bairro Ficticio Dois' IN a.res::text) = 0
                  AND (SELECT count(*) FROM public.corretor_positioning_regions
                        WHERE corretor_id = :'duplo' AND region_id = 990000004 AND organization_id = :'org_b') = 1
                  AND (SELECT count(*) FROM public.positioning_region_orgs
                        WHERE region_id = 990000004 AND status = 'ativa'
                          AND organization_id IN (:'org_a', :'org_b')) = 2
                  AND (SELECT array_agg(x ->> 'nome') FROM jsonb_array_elements(
                         pg_temp.pessoa(a.res, :'duplo') -> 'posicionamento') x) = ARRAY['Bairro Ficticio Um']
                  AND (SELECT array_agg(x ->> 'nome') FROM jsonb_array_elements(
                         pg_temp.pessoa(b.res, :'duplo') -> 'posicionamento') x) = ARRAY['Bairro Ficticio Quatro']
                  AND position('Bairro Ficticio Quatro' IN a.res::text) = 0,
                  'posicionamento: local ativo so em outra org nao aparece')
  FROM resp a, resp b WHERE a.papel = 'admin' AND b.papel = 'admin_b';
-- R3 está no cadastro do ALVO2 e 'ativa' na A, mas o local está inativo (positioning_regions.ativo = false).
SELECT pg_temp.ok((SELECT count(*) FROM public.corretor_positioning_regions
                    WHERE corretor_id = :'alvo2' AND region_id = 990000003) = 1
                  AND pg_temp.pessoa(res, :'alvo2') IS NOT NULL
                  AND pg_temp.pessoa(res, :'alvo2') -> 'posicionamento' = '[]'::jsonb
                  AND position('Bairro Ficticio Tres' IN res::text) = 0,
                  'posicionamento: local inativo nao aparece')
  FROM resp WHERE papel = 'admin';

-- 5) 5 regras ------------------------------------------------------------------------------------------------
-- 5a) Chaves antigas: retorno da migration sem as 6 chaves novas = retorno de antes (admin e staff), e os
--     atributos da função (search_path, volatilidade, DEFINER, ACL, dono) iguais aos de produção.
CREATE FUNCTION pg_temp.sem_novas(_res jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('obrigatoria_a_partir_de', _res -> 'obrigatoria_a_partir_de', 'colaboradores',
           coalesce((SELECT jsonb_agg(e.v - ARRAY['cpf', 'creci', 'remax_id', 'pagina_pessoal_url', 'instagram_url',
                                                  'posicionamento'] ORDER BY e.i)
                       FROM jsonb_array_elements(_res -> 'colaboradores') WITH ORDINALITY e(v, i)), '[]'::jsonb)) $$;
-- 16 = staff, admin, super_admin, corretor, gestor, team_leader, financeiro, alvo, alvo2, vazio, coordenador,
--      juridico, locacao, lancamento, fotografo, duplo (22 + 6 chaves).
SELECT pg_temp.ok(a.res_admin IS NOT NULL AND jsonb_array_length(a.res_admin -> 'colaboradores') = 16
                  AND pg_temp.sem_novas(d.res_admin) = a.res_admin
                  AND pg_temp.sem_novas(d.res_staff) = a.res_staff
                  AND (SELECT count(*) FROM jsonb_array_elements(d.res_admin -> 'colaboradores') e
                        WHERE (SELECT count(*) FROM jsonb_object_keys(e)) = 28) = 16
                  AND a.md5 = '955b630c7b524dca14277bae8e6680ba' AND d.md5 <> a.md5
                  AND d.cfg = a.cfg AND d.vol = a.vol AND d.secdef = a.secdef AND d.acl = a.acl AND d.dono = a.dono
                  AND d.cfg = '{"search_path=\"\""}' AND d.vol = 's' AND d.secdef,
                  'regra: chaves antigas e atributos iguais ao corpo anterior')
  FROM snap a, snap d WHERE a.etapa = 1 AND d.etapa = 2;
-- 5b) Dono da plataforma continua fora (é membro ativo da A, tem CPF marcador).
SELECT pg_temp.ok(bool_and(pg_temp.pessoa(res, :'plat') IS NULL AND position('390.533.447-05' IN res::text) = 0),
                  'regra: dono da plataforma continua fora')
  FROM resp WHERE papel IN ('staff', 'admin', 'super_admin');
-- 5c) Perfil inativo e membro inativo continuam fora.
SELECT pg_temp.ok(bool_and(pg_temp.pessoa(res, :'inativo') IS NULL AND pg_temp.pessoa(res, :'deslig') IS NULL
                           AND position('111.444.777-35' IN res::text) = 0
                           AND position('123.456.789-09' IN res::text) = 0),
                  'regra: usuario inativo continua fora')
  FROM resp WHERE papel IN ('staff', 'admin', 'super_admin');
-- 5d) Vazio vem null (chave presente, nunca ""): VAZIO e ALVO2 sem cadastro → as 5 chaves vêm null e o
--     posicionamento vem []. E "" não chega a existir: o banco recusa '' e '   ' nas 5 colunas (23514), com
--     gatilhos desligados (só as CHECKs), então a RPC nunca devolve "".
CREATE FUNCTION pg_temp.grava_vazio(_col text, _v text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('UPDATE public.profiles SET %I = %L WHERE id = %L', _col, _v,
                 'a1000000-0000-4000-8000-00000000000a');
  RETURN NULL;
EXCEPTION WHEN others THEN RETURN SQLSTATE;
END $$;
SET LOCAL session_replication_role = replica;
CREATE TEMP TABLE vazio_rec AS
SELECT k, v, pg_temp.grava_vazio(k, v) AS cod
  FROM unnest(ARRAY['cpf', 'creci', 'remax_id', 'pagina_pessoal_url', 'instagram_url']) k, unnest(ARRAY['', '   ']) v;
SET LOCAL session_replication_role = origin;
SELECT pg_temp.ok(bool_and(
         (SELECT bool_and(pg_temp.pessoa(res, u) ? k AND jsonb_typeof(pg_temp.pessoa(res, u) -> k) = 'null')
            FROM unnest(ARRAY['cpf', 'creci', 'remax_id', 'pagina_pessoal_url', 'instagram_url']) k,
                 unnest(ARRAY[:'vazio', :'alvo2']) u)
         AND pg_temp.pessoa(res, :'vazio') -> 'posicionamento' = '[]'::jsonb)
       AND (SELECT count(*) FILTER (WHERE cod = '23514') = 10 AND count(*) = 10 FROM vazio_rec)
       AND (SELECT cpf IS NULL AND creci IS NULL AND remax_id IS NULL AND pagina_pessoal_url IS NULL
                   AND instagram_url IS NULL FROM public.profiles WHERE id = :'vazio'),
       'regra: campo vazio vem null')
  FROM resp WHERE papel IN ('staff', 'admin', 'super_admin');
-- 5e) anon sem EXECUTE; authenticated continua com EXECUTE.
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.ficha_colaboradores_listar()', 'EXECUTE')
                  AND has_function_privilege('authenticated', 'public.ficha_colaboradores_listar()', 'EXECUTE'),
                  'regra: anon sem EXECUTE');

-- 6) 1 rollback: depois do rollback, md5, atributos e retorno voltam a ser os de antes -------------------------
SELECT pg_temp.ok(b.md5 = a.md5 AND b.md5 = '955b630c7b524dca14277bae8e6680ba'
                  AND b.cfg = a.cfg AND b.vol = a.vol AND b.secdef = a.secdef AND b.acl = a.acl AND b.dono = a.dono
                  AND b.res_admin = a.res_admin AND b.res_staff = a.res_staff
                  AND (SELECT md5 FROM snap WHERE etapa = 4) = (SELECT md5 FROM snap WHERE etapa = 2),
                  'rollback: md5(prosrc) igual ao anterior')
  FROM snap a, snap b WHERE a.etapa = 1 AND b.etapa = 3;

-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
