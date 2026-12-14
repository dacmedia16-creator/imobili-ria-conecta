-- Só na cópia descartável, ANTES da migration. Não simular autorização nem recriar a F1.
DO $$ BEGIN
  IF to_regclass('public.exclusive_capture_checklist') IS NOT NULL OR
     (SELECT count(*) FROM pg_trigger WHERE tgenabled='O' AND
       (tgrelid, tgname) IN (('public.owner_feedback_actions'::regclass,'owner_feedback_actions_trava'),
         ('public.owner_feedback_action_done'::regclass,'owner_feedback_done_trava'))) <> 2 THEN
    RAISE EXCEPTION 'base diferente da F1';
  END IF;
END $$;
CREATE FUNCTION pg_temp.legado() RETURNS text LANGUAGE sql AS $$
  SELECT count(*) || ':' || md5(string_agg(to_jsonb(d)::text, ';' ORDER BY id))
  FROM public.owner_feedback_action_done d $$;
CREATE FUNCTION pg_temp.regras() RETURNS text LANGUAGE sql AS $$
  SELECT md5(string_agg(def, ';' ORDER BY def)) FROM (
    SELECT pg_get_constraintdef(oid) def FROM pg_constraint
     WHERE conrelid='public.exclusive_captures'::regclass AND contype='c'
    UNION ALL SELECT pg_get_functiondef(oid) FROM pg_proc WHERE pronamespace='public'::regnamespace
     AND proname IN ('exclusive_transition','owner_feedback_done_trava','owner_feedback_actions_trava',
                     'owner_feedback_checklist_travado')
    UNION ALL SELECT pg_get_triggerdef(oid) FROM pg_trigger
     WHERE tgname IN ('owner_feedback_done_trava','owner_feedback_actions_trava')
  ) t $$;
CREATE TEMP TABLE antes AS SELECT pg_temp.legado() legado, pg_temp.regras() regras;
