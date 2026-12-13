-- Rollback de 20270424120000_checklist_trava_captacao_ativa.sql (cartão t_9e3e573d, SPEC t_10b53014 D-4).
-- Remove só o que a migration criou (2 gatilhos e as 3 funções novas). Nenhum dado é alterado: as marcações do
-- checklist continuam como estão e voltam a poder ser marcadas/desmarcadas pelas regras de antes (RLS inalterada).
BEGIN;

DROP TRIGGER IF EXISTS owner_feedback_actions_trava ON public.owner_feedback_actions;
DROP FUNCTION IF EXISTS public.owner_feedback_actions_trava();
DROP TRIGGER IF EXISTS owner_feedback_done_trava ON public.owner_feedback_action_done;
DROP FUNCTION IF EXISTS public.owner_feedback_done_trava();
DROP FUNCTION IF EXISTS public.owner_feedback_checklist_travado(uuid, text);

COMMIT;
