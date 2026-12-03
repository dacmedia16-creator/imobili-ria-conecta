-- Equipe sem líder: criar a equipe e definir o líder depois (t_182cb2f2).
-- Pedido e aprovação de Denis em 02/12/2026 (tópico 6238).
--   * teams.lider_id passa a aceitar NULL ("Sem líder definido"). Em produção não existe UNIQUE em lider_id
--     (só o índice comum idx_teams_lider_id); nada a manter além das FKs, que já aceitam NULL.
--   * Gatilho enforce_team_leader_role: com líder, continua exigindo papel gestor ou team_leader; NULL passa.
--   * Regra de quem pode deixar sem líder: só admin/super_admin. O gestor/TL continua tendo de se nomear líder
--     (equipe própria) ou nomear alguém (sub-equipe da equipe que ele lidera); não cria nem deixa equipe sem líder.
--     Implementado no WITH CHECK da política teams_write (USING não muda).
-- Equipe sem líder não dá acesso a ninguém: todas as regras (leads_team_or_parent, sees_team, is_lead_of,
-- vendas_visiveis_ids, painel_equipe_*) comparam lider_id = usuário, e NULL nunca é igual.
-- Não altera dados. Rollback: supabase/rollback/20270127120000_equipe_sem_lider.rollback.sql
BEGIN;

ALTER TABLE public.teams ALTER COLUMN lider_id DROP NOT NULL;
COMMENT ON COLUMN public.teams.lider_id IS
  'Líder da equipe (gestor ou team_leader). NULL = "Sem líder definido" (só admin/super_admin cria ou deixa assim; t_182cb2f2).';

CREATE OR REPLACE FUNCTION public.enforce_team_leader_role()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- t_182cb2f2: equipe sem líder (NULL) é permitida; com líder, o papel continua obrigatório.
  IF NEW.lider_id IS NOT NULL
     AND NOT public.has_any_role(NEW.lider_id, ARRAY['gestor', 'team_leader']::public.app_role[]) THEN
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
      OR (
        lider_id IS NOT NULL
        AND (
          (lider_id = (SELECT auth.uid() AS uid))
          OR ((parent_team_id IS NOT NULL) AND public.leads_team_or_parent(parent_team_id, (SELECT auth.uid() AS uid)))
        )
      )
    )
  );

-- Painel da equipe: `minha` vinha NULL para equipe sem líder (NULL = uid) e o ORDER BY minha DESC punha a equipe
-- sem líder no TOPO da lista do admin. coalesce(..., false) — o resto da função é idêntico ao de produção.
CREATE OR REPLACE FUNCTION public.painel_equipe_equipes()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH eq AS (
    SELECT t.id, t.nome, t.lider_id, p.nome AS lider_nome,
      coalesce(t.lider_id = auth.uid()
        OR EXISTS (SELECT 1 FROM public.team_co_leaders c WHERE c.team_id = t.id AND c.user_id = auth.uid()), false) AS minha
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
