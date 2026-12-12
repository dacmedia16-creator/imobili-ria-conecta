-- Montagem da suíte nota_imovel_respostas (Nota do imóvel F2, cartão t_2274a578). 1º arquivo da lista do runner.
-- Roda como superusuário, ANTES da migration, dentro da transação DESFEITA do runner-sql.sh. Dados 100% fictícios.
-- 1) Recusa banco somente leitura e banco que já tenha a tabela/função (a suíte precisa ver o catálogo de antes).
-- 2) Cria 2 imobiliárias fictícias (A e B) com captação exclusiva ligada e os papéis da matriz da SPEC §9:
--      A: AA admin · SA super_admin · GL gestor líder do captor · TL team leader líder (colíder) · GX gestor de outra
--         equipe · CA corretor captor · CX outro corretor · FA financeiro
--         GY gestor da equipe Y · CY corretor da equipe Y (dono da captação KY, de OUTRA equipe da mesma imobiliária)
--      B: BA admin
--    Captações de A: K1 e K2 aprovadas (alvo), K3 aprovada (sem resposta), KR rascunho, KA aprovada arquivada,
--    KF finalizada (arquivada com motivo), KD descartada, KY aprovada de outra equipe (prova que gestor/TL leem só
--    a própria equipe). B: KB aprovada. As aprovadas ativas têm 1 linha em exclusive_plan_done.
-- 3) Fotografa (a) contagem + md5 de exclusive_captures e exclusive_plan_done e (b) o catálogo do schema public,
--    para a suíte provar "não altera dados existentes" e "rollback devolve o catálogo".
-- Não imprime nada (só DO/CREATE; o psql roda com -q).
DO $g$
BEGIN
  IF current_setting('transaction_read_only') = 'on' THEN RAISE EXCEPTION 'guarda: banco somente leitura'; END IF;
  IF to_regclass('public.nota_imovel_respostas') IS NOT NULL
     OR to_regprocedure('public.nota_imovel_responder(uuid,smallint,smallint)') IS NOT NULL THEN
    RAISE EXCEPTION 'guarda: a migration já está aplicada neste banco';
  END IF;
  IF EXISTS (SELECT 1 FROM public.organizations WHERE slug IN ('teste-nota-imovel-a', 'teste-nota-imovel-b')) THEN
    RAISE EXCEPTION 'guarda: dados de teste já existem fora da transação';
  END IF;
END $g$;

CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('t2274a578-' || _k)::uuid $$;
GRANT EXECUTE ON FUNCTION pg_temp.id(text) TO PUBLIC;

-- Impressão digital do catálogo do schema public (tabelas, colunas, ACL, funções, policies, restrições, gatilhos).
CREATE FUNCTION pg_temp.catalogo() RETURNS text LANGUAGE sql AS $$
  SELECT md5(concat_ws(E'\n',
    (SELECT string_agg(c.relname || '|' || c.relkind::text || '|' || c.relrowsecurity || '|' || coalesce(c.relacl::text, ''),
                       ',' ORDER BY c.relname)
       FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace),
    (SELECT string_agg(c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod), ','
                       ORDER BY c.relname, a.attnum)
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
      WHERE c.relnamespace = 'public'::regnamespace AND a.attnum > 0 AND NOT a.attisdropped),
    (SELECT string_agg(p.oid::regprocedure::text || '|' || md5(p.prosrc) || '|' || p.prosecdef || '|'
                       || coalesce(p.proconfig::text, '') || '|' || coalesce(p.proacl::text, ''), ','
                       ORDER BY p.oid::regprocedure::text)
       FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace),
    (SELECT string_agg(p.polrelid::regclass::text || '|' || p.polname || '|' || p.polcmd::text || '|'
                       || coalesce(pg_get_expr(p.polqual, p.polrelid), '') || '|'
                       || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''), ','
                       ORDER BY p.polrelid::regclass::text, p.polname)
       FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid WHERE c.relnamespace = 'public'::regnamespace),
    (SELECT string_agg(k.conrelid::regclass::text || '|' || k.conname || '|' || pg_get_constraintdef(k.oid), ','
                       ORDER BY k.conrelid::regclass::text, k.conname)
       FROM pg_constraint k WHERE k.connamespace = 'public'::regnamespace),
    (SELECT string_agg(t.tgrelid::regclass::text || '|' || t.tgname, ',' ORDER BY t.tgrelid::regclass::text, t.tgname)
       FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal))) $$;
-- Contagem + md5 das tabelas existentes que a F2 não pode alterar.
CREATE FUNCTION pg_temp.dados() RETURNS text LANGUAGE sql AS $$
  SELECT (SELECT count(*) || ':' || coalesce(md5(string_agg(c::text, ',' ORDER BY c.id)), '-')
            FROM public.exclusive_captures c)
      || '/' ||
         (SELECT count(*) || ':' || coalesce(md5(string_agg(d::text, ',' ORDER BY d.id)), '-')
            FROM public.exclusive_plan_done d) $$;

SET LOCAL session_replication_role = replica;
DO $$
DECLARE A uuid := pg_temp.id('A'); B uuid := pg_temp.id('B');
BEGIN
  INSERT INTO public.organizations (id, slug, nome, status) VALUES
    (A, 'teste-nota-imovel-a', 'Imobiliaria Ficticia Nota A', 'ativa'),
    (B, 'teste-nota-imovel-b', 'Imobiliaria Ficticia Nota B', 'ativa');
  INSERT INTO auth.users (id) SELECT pg_temp.id(k) FROM unnest(ARRAY['AA','SA','GL','TL','GX','CA','CX','FA','GY','CY','BA']) k;
  INSERT INTO public.profiles (id, nome, ativo, organization_id)
  SELECT pg_temp.id(k), 'Pessoa Ficticia ' || k, true, CASE WHEN k = 'BA' THEN B ELSE A END
    FROM unnest(ARRAY['AA','SA','GL','TL','GX','CA','CX','FA','GY','CY','BA']) k;
  INSERT INTO public.organization_members (organization_id, user_id, ativo)
  SELECT CASE WHEN k = 'BA' THEN B ELSE A END, pg_temp.id(k), true
    FROM unnest(ARRAY['AA','SA','GL','TL','GX','CA','CX','FA','GY','CY','BA']) k;
  INSERT INTO public.user_roles (user_id, role, organization_id)
  SELECT pg_temp.id(x[1]), x[2]::public.app_role, CASE WHEN x[1] = 'BA' THEN B ELSE A END
    FROM (SELECT string_to_array(r, ':') x FROM unnest(ARRAY['AA:admin','SA:super_admin','GL:gestor',
      'TL:team_leader','GX:gestor','CA:corretor','CX:corretor','FA:financeiro','GY:gestor','CY:corretor','BA:admin']) r) s;
  INSERT INTO public.teams (id, lider_id, nome, organization_id) VALUES
    (pg_temp.id('TA'), pg_temp.id('GL'), 'Equipe Ficticia A', A),
    (pg_temp.id('TX'), pg_temp.id('GX'), 'Equipe Ficticia X', A),
    (pg_temp.id('TY'), pg_temp.id('GY'), 'Equipe Ficticia Y', A);
  INSERT INTO public.team_co_leaders (team_id, user_id, organization_id) VALUES (pg_temp.id('TA'), pg_temp.id('TL'), A);
  INSERT INTO public.team_members (membro_id, team_id, organization_id) VALUES
    (pg_temp.id('CA'), pg_temp.id('TA'), A), (pg_temp.id('CX'), pg_temp.id('TX'), A),
    (pg_temp.id('CY'), pg_temp.id('TY'), A);
  INSERT INTO public.organization_modules (organization_id, module, enabled)
  SELECT o, 'captacao_exclusiva', true FROM unnest(ARRAY[A, B]) o
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;

  INSERT INTO public.exclusive_captures (id, captor_id, created_by, template, status, form_data, organization_id,
      signed_on, archived_at, archived_by, discarded_at, discarded_by,
      finalizada_at, finalizada_by, finalizada_motivo)
  SELECT pg_temp.id(x[1]), pg_temp.id(x[2]), pg_temp.id(x[2]), 'campolim', x[3], '{}'::jsonb, pg_temp.id(x[4]),
         CASE WHEN x[3] = 'aprovada' THEN current_date - 40 END,
         CASE WHEN x[5] IN ('arq', 'fin') THEN now() END, CASE WHEN x[5] IN ('arq', 'fin') THEN pg_temp.id(x[2]) END,
         CASE WHEN x[5] = 'desc' THEN now() END, CASE WHEN x[5] = 'desc' THEN pg_temp.id(x[2]) END,
         CASE WHEN x[5] = 'fin' THEN now() END, CASE WHEN x[5] = 'fin' THEN pg_temp.id(x[2]) END,
         CASE WHEN x[5] = 'fin' THEN 'fim_exclusividade' END
    FROM (SELECT string_to_array(r, ':') x FROM unnest(ARRAY[
      'K1:CA:aprovada:A:-', 'K2:CA:aprovada:A:-', 'K3:CA:aprovada:A:-', 'KR:CA:rascunho:A:-',
      'KA:CA:aprovada:A:arq', 'KF:CA:aprovada:A:fin', 'KD:CA:rascunho:A:desc', 'KY:CY:aprovada:A:-',
      'KB:BA:aprovada:B:-']) r) s;
  INSERT INTO public.exclusive_plan_done (id, organization_id, capture_id, action_id, done_on, done_by, semana)
  SELECT pg_temp.id('PD-' || k), c.organization_id, c.id, pg_temp.id('ACAO'), current_date - 3, c.captor_id, 1
    FROM unnest(ARRAY['K1','K2','K3','KY','KB']) k JOIN public.exclusive_captures c ON c.id = pg_temp.id(k);
END $$;
SET LOCAL session_replication_role = origin;

CREATE TEMP TABLE _foto (k text PRIMARY KEY, v text);
GRANT ALL ON _foto TO PUBLIC;
INSERT INTO _foto VALUES ('catalogo_antes', pg_temp.catalogo()), ('dados_antes', pg_temp.dados());
