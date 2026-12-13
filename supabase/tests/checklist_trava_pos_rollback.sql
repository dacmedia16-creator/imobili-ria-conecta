-- Conferência pós-rollback da suíte checklist-trava (cartão t_9e3e573d). Roda pelo runner do kit, na ordem
-- guarda -> migration -> rollback -> ESTE ARQUIVO -> migration (reaplica) -> suíte, dentro da transação DESFEITA.
-- Falha fechada (P0001) se, depois do rollback, sobrar gatilho/função da trava ou se os gatilhos/políticas da tabela
-- diferirem do baseline gravado ANTES da migration. Não imprime nada.
DO $$ BEGIN
  IF (SELECT md5(coalesce(string_agg(t.tgname || '|' || pg_get_triggerdef(t.oid), E'\n' ORDER BY t.tgname), ''))
        FROM pg_trigger t WHERE t.tgrelid = 'public.owner_feedback_action_done'::regclass AND NOT t.tgisinternal)
       IS DISTINCT FROM (SELECT gatilhos FROM base_tab)
     OR (SELECT md5(coalesce(string_agg(p.polname || '|' || p.polcmd::text || '|' || p.polpermissive || '|' || p.polroles::text || '|' ||
              coalesce(pg_get_expr(p.polqual, p.polrelid), '') || '|' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''),
              E'\n' ORDER BY p.polname), ''))
           FROM pg_policy p WHERE p.polrelid = 'public.owner_feedback_action_done'::regclass)
       IS DISTINCT FROM (SELECT politicas FROM base_tab)
     OR (SELECT md5(coalesce(string_agg(t.tgname || '|' || pg_get_triggerdef(t.oid), E'\n' ORDER BY t.tgname), ''))
           FROM pg_trigger t WHERE t.tgrelid = 'public.owner_feedback_actions'::regclass AND NOT t.tgisinternal)
       IS DISTINCT FROM (SELECT gatilhos_cat FROM base_tab)
     OR (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
           AND proname IN ('owner_feedback_checklist_travado', 'owner_feedback_done_trava', 'owner_feedback_actions_trava')) <> 0 THEN
    RAISE EXCEPTION 'rollback: estado diferente do baseline' USING ERRCODE = 'P0001';
  END IF;
END $$;
