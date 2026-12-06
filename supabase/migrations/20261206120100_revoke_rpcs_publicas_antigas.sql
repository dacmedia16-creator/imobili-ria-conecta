-- Lote B2 (t_2566b491, dono t_89181a4f; diagnóstico t_5164ad97 item 3; A4-02), autorizado por Denis em 06/12/2026
-- no tópico 6238. PREPARADA: NÃO aplicar em produção sem o "sim" de Denis.
-- Rollback: supabase/rollback/20261206120100_revoke_rpcs_publicas_antigas.sql (grants de produção de volta).
--
-- As 2 RPCs da versão ANTIGA da página de especialistas (antes de /especialistas/$slug) ficam sem EXECUTE para
-- PUBLIC, anon e authenticated. Decisão do MAX Principal: só REVOKE nesta rodada; o DROP vai para um cartão
-- separado depois de 7 dias sem erro em produção. service_role/postgres continuam executando.
-- Revalidado em 06/12/2026: nenhum chamador em src/ nem supabase/functions (origin/main 5899cd2b) nem nos outros
-- repositórios do workspace; só aparecem em types.ts, testes, docs, migrations e cópias antigas (worktrees velhas
-- do próprio ADM). A página pública /especialistas usa list_public_org_specialists/list_public_org_regions/
-- list_public_specialist_agencies, que continuam abertas ao anon.
BEGIN;

REVOKE EXECUTE ON FUNCTION public.list_public_specialists(text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.list_public_positioning_regions() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE _f text;
BEGIN
  FOREACH _f IN ARRAY ARRAY['public.list_public_specialists(text,bigint)', 'public.list_public_positioning_regions()'] LOOP
    IF has_function_privilege('anon', _f::regprocedure, 'EXECUTE')
       OR has_function_privilege('authenticated', _f::regprocedure, 'EXECUTE') THEN
      RAISE EXCEPTION 'B2: % ainda executável por anon/authenticated', _f;
    END IF;
    IF NOT has_function_privilege('service_role', _f::regprocedure, 'EXECUTE') THEN
      RAISE EXCEPTION 'B2: service_role perdeu EXECUTE em %', _f;
    END IF;
  END LOOP;
  -- A página pública atual continua aberta.
  FOREACH _f IN ARRAY ARRAY['public.list_public_org_specialists(text,text,bigint)', 'public.list_public_org_regions(text)',
                            'public.list_public_specialist_agencies()'] LOOP
    IF NOT has_function_privilege('anon', _f::regprocedure, 'EXECUTE') THEN
      RAISE EXCEPTION 'B2: a página /especialistas perderia % para o anon', _f;
    END IF;
  END LOOP;
END $$;

COMMIT;
