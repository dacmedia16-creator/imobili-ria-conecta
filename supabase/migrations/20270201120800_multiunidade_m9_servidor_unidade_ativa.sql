-- ADM MAX — Multiunidade Fase 2 (M9: unidade ativa no servidor) — t_40749e8f — autorizado por Denis em 02/12/2026
-- ("pode a fase 2"). Gerado de definições lidas da cópia restaurada de produção (02/12/2026 14:14 UTC) com M1–M8.
-- Prova de pertencimento passa de profiles.organization_id (só origem) para vínculo ativo (organization_members).
-- Desfazer: supabase/rollback/20270201120800_multiunidade_m9_servidor_unidade_ativa.rollback.sql
BEGIN;
DO $g$ BEGIN
  IF to_regprocedure('public.mu_multiunidade_pronta()') IS NULL THEN
    RAISE EXCEPTION 'Multiunidade: aplique M1–M8 antes de M9';
  END IF;
END $g$;
CREATE OR REPLACE FUNCTION public.cadastro_equipe_destino(_actor uuid, _org uuid, _role app_role)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  _roles public.app_role[];
  _team uuid;
begin
  if _actor is null or _org is null or _role is null then
    raise exception using errcode = '42501', message = 'cadastro_sem_agencia';
  end if;

  if not exists (
    select 1
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
    where m.user_id = _actor and m.organization_id = _org and m.ativo and o.status = 'ativa'
  ) or not exists (
    -- Multiunidade Fase 2: a pessoa precisa estar ativa; a unidade vem do vínculo ativo acima (a 2ª unidade
    -- também vale). Quem tem 1 unidade: vínculo = perfil (conferido nos dados reais), regra idêntica.
    select 1 from public.profiles p
    where p.id = _actor and p.ativo is true
  ) then
    raise exception using errcode = '42501', message = 'cadastro_sem_agencia';
  end if;

  select coalesce(array_agg(ur.role), '{}') into _roles
  from public.user_roles ur
  where ur.user_id = _actor and ur.organization_id = _org;

  -- "Administrador principal" (super_admin) cadastra qualquer papel, MENOS "Administrador
  -- principal": esse papel só a plataforma concede (t_44d957b1, 21/10/2026).
  if 'super_admin' = any(_roles) then
    if _role = 'super_admin' then
      raise exception using errcode = '42501', message = 'cadastro_principal_so_plataforma';
    end if;
    return null;
  end if;

  if 'admin' = any(_roles) then
    if _role in ('admin', 'super_admin') then
      raise exception using errcode = '42501', message = 'cadastro_admin_nao_cria_admin';
    end if;
    return null;
  end if;

  if not (_roles && array['gestor', 'team_leader']::public.app_role[]) then
    raise exception using errcode = '42501', message = 'cadastro_sem_permissao';
  end if;

  if _role <> 'corretor' then
    raise exception using errcode = '42501', message = 'cadastro_lider_so_corretor';
  end if;

  select t.id into _team
  from public.teams t
  where t.organization_id = _org and t.lider_id = _actor
  order by (t.parent_team_id is not null), t.created_at, t.id
  limit 1;

  if _team is null and not ('gestor' = any(_roles)) then
    raise exception using errcode = '42501', message = 'cadastro_lider_sem_equipe';
  end if;

  return _team;
end
$function$;

CREATE OR REPLACE FUNCTION public.carreira_plano_admin_log(_org uuid, _acao text, _payload jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  INSERT INTO public.activity_logs (autor_id, sale_id, acao, payload, organization_id)
  VALUES (CASE WHEN EXISTS (SELECT 1 FROM public.organization_members om WHERE om.user_id = auth.uid() AND om.organization_id = _org AND om.ativo)
               THEN auth.uid() END,
          NULL, _acao,
          _payload || jsonb_build_object('ator_id', auth.uid(),
            'ator_plataforma', coalesce(public.mt_pc_in_context(), false)),
          _org)
$function$;

CREATE OR REPLACE FUNCTION public.carreira_plano_reabrir(_corretor uuid, _ano integer, _motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  _me uuid := auth.uid();
  _org uuid;
  -- Tira espaços, quebras de linha e espaços invisíveis das pontas (NBSP, zero-width).
  _mot text := regexp_replace(coalesce(_motivo, ''),
                 '^[[:space:]\u00a0\u200b\u200c\u200d\ufeff]+|[[:space:]\u00a0\u200b\u200c\u200d\ufeff]+$', '', 'g');
  _papel text;
  _plat boolean;
  _p public.carreira_plano%ROWTYPE;
BEGIN
  _org := public.meu_plano_org_ok();   -- login, usuário ativo, imobiliária e módulo ligado
  IF _ano IS NULL OR _ano NOT BETWEEN 2026 AND 2100 THEN RAISE EXCEPTION 'Ano inválido' USING ERRCODE = '22023'; END IF;
  IF _corretor IS NULL THEN RAISE EXCEPTION 'Plano não encontrado' USING ERRCODE = 'P0002'; END IF;
  IF _corretor = _me THEN
    RAISE EXCEPTION 'Você não pode reabrir o seu próprio plano' USING ERRCODE = '42501';
  END IF;

  _plat := coalesce(public.is_platform_super_admin(_me), false);
  SELECT CASE WHEN bool_or(r.role = 'super_admin') THEN 'super_admin'
              WHEN bool_or(r.role = 'admin') THEN 'admin'
              WHEN bool_or(r.role = 'gestor') THEN 'gestor'
              WHEN bool_or(r.role = 'team_leader') THEN 'team_leader' END
    INTO _papel
    FROM public.user_roles r
   WHERE r.user_id = _me AND r.organization_id = _org
     AND r.role IN ('super_admin', 'admin', 'gestor', 'team_leader');
  -- Super admin da plataforma vale como broker (mesmo que também seja TL nesta imobiliária).
  IF _plat AND (_papel IS NULL OR _papel IN ('gestor', 'team_leader')) THEN _papel := 'plataforma'; END IF;
  -- t_82b66d41: gestor e TL só reabrem plano de quem é da equipe que lideram (admin: imobiliária toda).
  IF _papel IN ('gestor', 'team_leader') AND NOT EXISTS (
       SELECT 1 FROM public.team_members tm JOIN public.teams t ON t.id = tm.team_id
        WHERE tm.membro_id = _corretor AND t.organization_id = _org
          AND coalesce(public.leads_team_or_parent(t.id, _me), false)) THEN
    _papel := NULL;
  END IF;
  IF _papel IS NULL THEN
    RAISE EXCEPTION 'Só o gestor, o administrador ou o líder da equipe reabre o plano' USING ERRCODE = '42501';
  END IF;

  IF char_length(_mot) < 5 OR char_length(_mot) > 300 OR _mot !~ '[[:alnum:]]' THEN
    RAISE EXCEPTION 'Informe o motivo da reabertura (5 a 300 caracteres)' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO _p FROM public.carreira_plano
   WHERE organization_id = _org AND user_id = _corretor AND ano = _ano FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Plano não encontrado' USING ERRCODE = 'P0002'; END IF;
  IF _p.assinado_corretor_em IS NULL THEN
    RAISE EXCEPTION 'Este plano não está assinado' USING ERRCODE = '22023';
  END IF;

  -- Assinatura e meta oficial (t_bd480fee: a meta oficial conta na meta da equipe mesmo sem assinatura, então
  -- reabrir tem de tirá-la, senão fica uma "meta fantasma" contando). respostas e minhas_metas ficam como estão;
  -- a meta anterior fica no histórico abaixo.
  UPDATE public.carreira_plano
     SET assinado_corretor_em = NULL, assinado_broker_em = NULL, assinado_broker_por = NULL,
         meta_oficial = NULL, meta_oficial_em = NULL
   WHERE id = _p.id;

  -- Histórico. Super admin da plataforma sem perfil nesta imobiliária: autor nulo + ator_plataforma_id
  -- (mesmo padrão de src/lib/platform-audit.server.ts; o gatilho recusa autor de outra imobiliária).
  INSERT INTO public.activity_logs (autor_id, sale_id, acao, payload, organization_id)
  VALUES (
    CASE WHEN EXISTS (SELECT 1 FROM public.organization_members om WHERE om.user_id = _me AND om.organization_id = _org AND om.ativo)
         THEN _me END,
    NULL, 'meu_plano_reaberto',
    jsonb_build_object(
      'corretor_id', _corretor, 'ano', _ano, 'motivo', _mot, 'papel', _papel,
      'ator_id', _me, 'ator_plataforma_id', CASE WHEN _papel = 'plataforma' THEN _me END,
      'assinado_corretor_em_anterior', _p.assinado_corretor_em,
      'assinado_broker_em_anterior', _p.assinado_broker_em,
      'assinado_broker_por_anterior', _p.assinado_broker_por,
      'meta_oficial_em', _p.meta_oficial_em,
      'meta_oficial_anterior', _p.meta_oficial),
    _org);

  RETURN jsonb_build_object('status', 'reaberto',
    'assinado_corretor_em_anterior', _p.assinado_corretor_em,
    'assinado_broker_em_anterior', _p.assinado_broker_em);
END $function$;
COMMIT;
