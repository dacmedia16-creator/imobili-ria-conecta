-- F1b · Não desfazer o banco se já há marcações. Recuar só a tela nesse caso.
BEGIN;
LOCK TABLE public.exclusive_capture_checklist IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.exclusive_capture_checklist) THEN
    RAISE EXCEPTION 'Reversão interrompida: há marcações do checklist por captação';
  END IF;
END $$;
DROP FUNCTION public.captacao_checklist_marcar(uuid, uuid, boolean);
DROP FUNCTION public.captacao_checklist(uuid);
DROP TRIGGER exclusive_capture_checklist_catalogo ON public.owner_feedback_actions;
DROP FUNCTION public.exclusive_capture_checklist_catalogo();
DROP TRIGGER exclusive_capture_checklist_trava ON public.exclusive_capture_checklist;
DROP FUNCTION public.exclusive_capture_checklist_trava();
DROP TABLE public.exclusive_capture_checklist;
COMMIT;
