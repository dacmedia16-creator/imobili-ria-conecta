-- Rollback de 20270127120000_equipe_sem_lider.sql (t_182cb2f2): volta exatamente ao estado anterior
-- (corpo do gatilho e política teams_write copiados de produção em 02/12/2026).
-- ATENÇÃO: só volta o NOT NULL se nenhuma equipe estiver sem líder. Se houver, para com erro claro e não muda
-- nada: defina o líder dessas equipes (ou exclua-as) pela tela Equipes e rode de novo.
BEGIN;

DO $$
DECLARE _n integer;
BEGIN
  SELECT count(*) INTO _n FROM public.teams WHERE lider_id IS NULL;
  IF _n > 0 THEN
    RAISE EXCEPTION 'Rollback parado: % equipe(s) sem líder. Defina o líder delas antes de voltar o NOT NULL.', _n;
  END IF;
END $$;

ALTER TABLE public.teams ALTER COLUMN lider_id SET NOT NULL;
COMMENT ON COLUMN public.teams.lider_id IS NULL;

CREATE OR REPLACE FUNCTION public.enforce_team_leader_role()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.has_any_role(NEW.lider_id, ARRAY['gestor', 'team_leader']::public.app_role[]) THEN
    RAISE EXCEPTION 'O líder de uma equipe precisa ter o papel gestor ou team leader.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END; $function$;

ALTER POLICY teams_write ON public.teams
  USING (
    (SELECT public.is_active_user((SELECT auth.uid() AS uid)) AS is_active_user)
    AND (
      (SELECT public.has_any_role((SELECT auth.uid() AS uid), ARRAY['admin'::public.app_role, 'super_admin'::public.app_role]) AS has_any_role)
      OR public.leads_team_or_parent(id, (SELECT auth.uid() AS uid))
    )
  )
  WITH CHECK (
    (SELECT public.is_active_user((SELECT auth.uid() AS uid)) AS is_active_user)
    AND (
      (SELECT public.has_any_role((SELECT auth.uid() AS uid), ARRAY['admin'::public.app_role, 'super_admin'::public.app_role]) AS has_any_role)
      OR (lider_id = (SELECT auth.uid() AS uid))
      OR ((parent_team_id IS NOT NULL) AND public.leads_team_or_parent(parent_team_id, (SELECT auth.uid() AS uid)))
    )
  );

CREATE OR REPLACE FUNCTION public.painel_equipe_equipes()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH eq AS (
    SELECT t.id, t.nome, t.lider_id, p.nome AS lider_nome,
      (t.lider_id = auth.uid()
        OR EXISTS (SELECT 1 FROM public.team_co_leaders c WHERE c.team_id = t.id AND c.user_id = auth.uid())) AS minha
    FROM public.teams t
    LEFT JOIN public.profiles p ON p.id = t.lider_id
    WHERE t.organization_id = public.current_org_id()
      AND public.painel_equipe_permitido(t.id)
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'nome', nome, 'lider_id', lider_id, 'lider_nome', lider_nome, 'minha', minha
  ) ORDER BY minha DESC, nome), '[]'::jsonb)
  FROM eq
$function$;

COMMIT;
