-- Rollback de 20270508120000_virou_venda_admin_sem_colegas (t_f780fa98): volta à regra da 20261008190000.
CREATE OR REPLACE FUNCTION public.exclusive_pode_virar_venda(_id uuid, _actor uuid)
 RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
  RETURN coalesce((
    SELECT public.exclusive_capture_enabled()
      AND _actor IS NOT NULL AND _actor = auth.uid()
      AND public.is_active_user(_actor)
      AND public.has_any_role(_actor, ARRAY['corretor','gestor','team_leader']::public.app_role[])
      AND EXISTS (
        SELECT 1 FROM public.exclusive_captures c
        WHERE c.id = _id AND c.organization_id = public.current_org_id()
          AND c.status = 'aprovada' AND c.archived_at IS NULL AND c.discarded_at IS NULL
          AND (
            c.captor_id = _actor
            OR public.is_lead_of(_actor, c.captor_id)
            OR EXISTS (SELECT 1 FROM public.team_members a
                       JOIN public.team_members b ON b.team_id = a.team_id
                       WHERE a.membro_id = _actor AND b.membro_id = c.captor_id
                         AND a.organization_id = c.organization_id)
            OR EXISTS (SELECT 1 FROM public.teams t
                       JOIN public.team_members a ON a.team_id = t.id
                       WHERE t.lider_id = c.captor_id AND a.membro_id = _actor
                         AND t.organization_id = c.organization_id)
          ))), false);
END $function$;
