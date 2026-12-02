-- ADM MAX — Multiunidade Fase 1 (M8) — t_3279eaa2 — aprovado por Denis em 02/12/2026 ("1 sim / 2 sim").
-- Gerado de definições lidas da cópia restaurada de produção (02/12/2026 14:14 UTC). Desfazer: supabase/rollback/20270201120700_multiunidade_m8_auth_satelites.rollback.sql
BEGIN;
DO $g$ BEGIN
  IF to_regprocedure('public.mu_multiunidade_pronta()') IS NULL AND 'M8' <> 'M1' AND 'M8' <> 'M2' THEN
    RAISE EXCEPTION 'Multiunidade: aplique M1 e M2 antes de M8';
  END IF;
END $g$;

DO $g$ BEGIN
  IF to_regclass('public.user_org_context_sessions') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_roles_user_org_role_key')
     OR position('mu_sessao_org' IN pg_get_functiondef('public.mt_ctx_org(boolean)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'Multiunidade: M4, M6 e M7 precisam estar aplicadas antes de ligar a chave (M8)';
  END IF;
END $g$;
CREATE OR REPLACE FUNCTION public.mt_2a_apply_app_metadata_org()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _org uuid; _cur uuid;
BEGIN
  IF coalesce(current_setting('mt.pending_new_user', true), '') <> NEW.id::text THEN
    RETURN NEW; -- usuário existente: app_metadata nunca move de agência
  END IF;
  _org := nullif(NEW.raw_app_meta_data ->> 'organization_id', '')::uuid;
  -- M8 multiunidade: quem já tem mais de um vínculo, ou 2ª unidade liberada, nunca é refeito/movido.
  IF (SELECT count(*) FROM public.organization_members WHERE user_id = NEW.id) > 1
     OR EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = NEW.id AND origem = 'segunda_unidade') THEN
    RETURN NEW;
  END IF;
  SELECT organization_id INTO _cur FROM public.organization_members WHERE user_id = NEW.id;
  IF _org IS NULL OR _org IS NOT DISTINCT FROM _cur THEN
    RETURN NEW;
  END IF;
  -- Recém-criado nesta transação, ainda sem nenhum dado próprio: refaz o provisionamento.
  DELETE FROM public.user_roles WHERE user_id = NEW.id;
  DELETE FROM public.profiles WHERE id = NEW.id;
  DELETE FROM public.organization_members WHERE user_id = NEW.id;
  PERFORM public.mt_2a_provision_user(NEW.id, NEW.email, NEW.raw_user_meta_data, _org);
  RETURN NEW;
END $function$;
CREATE OR REPLACE FUNCTION public.sync_estado_desejado(p_user_ids uuid[] DEFAULT NULL::uuid[], p_org uuid DEFAULT NULL::uuid)
 RETURNS TABLE(adm_user_id uuid, org_id uuid, email text, nome text, telefone text, ativo boolean, roles text[], lider_email text, participa_sessenta boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.id,
         coalesce(om.organization_id, p.organization_id),
         lower(trim(coalesce(nullif(trim(p.email), ''), u.email::text))),
         p.nome,
         p.telefone,
         (p.ativo and coalesce(om.ativo, false)),
         coalesce((select array_agg(ur.role::text order by ur.role::text) from public.user_roles ur where ur.user_id = p.id and ur.organization_id = p.organization_id), '{}'),
         (select lower(trim(coalesce(nullif(trim(lp.email), ''), lu.email::text)))
            from public.team_members tm
            join public.teams t on t.id = tm.team_id
            join public.profiles lp on lp.id = t.lider_id
            left join auth.users lu on lu.id = lp.id
           where tm.membro_id = p.id and t.lider_id <> p.id
           limit 1),
         coalesce(om.participa_sessenta, false)
    from public.profiles p
    left join auth.users u on u.id = p.id
    left join public.organization_members om on om.user_id = p.id and om.organization_id = p.organization_id -- M8: satélites seguem a unidade de origem
   where (p_user_ids is null or p.id = any (p_user_ids))
     and (p_org is null or coalesce(om.organization_id, p.organization_id) = p_org)
$function$;
CREATE OR REPLACE FUNCTION public.email_boas_vindas_dados(p_user uuid)
 RETURNS TABLE(email text, nome text, imobiliaria text, apto boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select lower(trim(coalesce(u.email, p.email))),
         p.nome,
         o.nome,
         (coalesce(p.ativo, true) and coalesce(om.ativo, true) and coalesce(o.status, 'ativa') = 'ativa'
          and coalesce(u.email, p.email) is not null)
    from auth.users u
    join public.profiles p on p.id = u.id
    left join public.organization_members om on om.user_id = u.id and om.organization_id = p.organization_id
    left join public.organizations o on o.id = coalesce(om.organization_id, p.organization_id)
   where u.id = p_user
$function$;

-- Liga a chave da fase: a partir daqui um 2º vínculo pode existir (só pela RPC auditada, mesmo grupo).
CREATE OR REPLACE FUNCTION public.mu_multiunidade_pronta()
 RETURNS boolean LANGUAGE sql STABLE SET search_path TO ''
AS $function$ SELECT true $function$;
COMMIT;
