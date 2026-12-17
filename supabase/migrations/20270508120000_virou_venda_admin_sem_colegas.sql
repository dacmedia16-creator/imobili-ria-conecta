-- "Virou venda": pode clicar o captador dono, o líder dele e admin/super_admin da mesma organização.
-- Colegas de equipe do captador deixam de poder (pedido/aprovação de Denis 17/12/2026, t_f780fa98).
-- Mesma assinatura, dono e permissões (CREATE OR REPLACE preserva).
CREATE OR REPLACE FUNCTION public.exclusive_pode_virar_venda(_id uuid, _actor uuid)
 RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
  RETURN coalesce((
    SELECT public.exclusive_capture_enabled()
      AND _actor IS NOT NULL AND _actor = auth.uid()
      AND public.is_active_user(_actor)
      AND public.has_any_role(_actor, ARRAY['corretor','gestor','team_leader','admin','super_admin']::public.app_role[])
      AND EXISTS (
        SELECT 1 FROM public.exclusive_captures c
        WHERE c.id = _id AND c.organization_id = public.current_org_id()
          AND c.status = 'aprovada' AND c.archived_at IS NULL AND c.discarded_at IS NULL
          AND (
            c.captor_id = _actor
            OR public.is_lead_of(_actor, c.captor_id)
            OR public.has_any_role(_actor, ARRAY['admin','super_admin']::public.app_role[])
          ))), false);
END $function$;
