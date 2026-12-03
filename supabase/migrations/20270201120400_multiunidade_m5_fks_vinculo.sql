-- ADM MAX — Multiunidade Fase 1 (M5) — t_3279eaa2 — aprovado por Denis em 02/12/2026 ("1 sim / 2 sim").
-- Gerado de definições lidas da cópia restaurada de produção (02/12/2026 14:14 UTC). Desfazer: supabase/rollback/20270201120400_multiunidade_m5_fks_vinculo.rollback.sql
BEGIN;
DO $g$ BEGIN
  IF to_regprocedure('public.mu_multiunidade_pronta()') IS NULL AND 'M5' <> 'M1' AND 'M5' <> 'M2' THEN
    RAISE EXCEPTION 'Multiunidade: aplique M1 e M2 antes de M5';
  END IF;
END $g$;

-- Pré-checagem: nenhuma linha órfã (pessoa+unidade sem vínculo) em nenhuma das 40 FKs.
DO $pre$
DECLARE r record; _n int;
BEGIN
  SELECT count(*) INTO _n FROM pg_constraint WHERE contype = 'f' AND confrelid = 'public.profiles'::regclass AND array_length(conkey, 1) = 2;
  IF _n <> 40 THEN RAISE EXCEPTION 'M5: esperado 40 FKs compostas para profiles, achado %', _n; END IF;
  FOR r IN
  SELECT 'corretor_positioning_regions_corretor_org_fk'::text AS fk, count(*) AS n FROM public.corretor_positioning_regions x WHERE x.corretor_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.corretor_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'exclusive_captures_captador_original_org_fk'::text AS fk, count(*) AS n FROM public.exclusive_captures x WHERE x.captador_original_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.captador_original_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'mt_1b_exclusive_captures_captor_id_org_fk'::text AS fk, count(*) AS n FROM public.exclusive_captures x WHERE x.captor_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.captor_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'mt_1b_exclusive_captures_created_by_org_fk'::text AS fk, count(*) AS n FROM public.exclusive_captures x WHERE x.created_by IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.created_by AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'leads_captador_org_fk'::text AS fk, count(*) AS n FROM public.leads x WHERE x.captador_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.captador_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'leads_responsavel_org_fk'::text AS fk, count(*) AS n FROM public.leads x WHERE x.responsavel_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.responsavel_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'mt_1b_metas_corretor_id_org_fk'::text AS fk, count(*) AS n FROM public.metas x WHERE x.corretor_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.corretor_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'mt_1b_notifications_user_id_org_fk'::text AS fk, count(*) AS n FROM public.notifications x WHERE x.user_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.user_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'mt_1b_occurrence_commissions_user_id_org_fk'::text AS fk, count(*) AS n FROM public.occurrence_commissions x WHERE x.user_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.user_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'mt_1b_operational_impersonation_actions_target_user_id_org_fk'::text AS fk, count(*) AS n FROM public.operational_impersonation_actions x WHERE x.target_user_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.target_user_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'mt_1b_operational_impersonation_sessions_target_user_id_org_fk'::text AS fk, count(*) AS n FROM public.operational_impersonation_sessions x WHERE x.target_user_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.target_user_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'photo_agenda_fotografo_org_fk'::text AS fk, count(*) AS n FROM public.photo_agenda x WHERE x.fotografo_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.fotografo_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'photo_penalidades_corretor_org_fk'::text AS fk, count(*) AS n FROM public.photo_penalidades x WHERE x.corretor_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.corretor_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'photo_sessions_corretor_org_fk'::text AS fk, count(*) AS n FROM public.photo_sessions x WHERE x.corretor_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.corretor_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'photo_sessions_fotografo_org_fk'::text AS fk, count(*) AS n FROM public.photo_sessions x WHERE x.fotografo_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.fotografo_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'photo_settings_fotografo_org_fk'::text AS fk, count(*) AS n FROM public.photo_settings x WHERE x.fotografo_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.fotografo_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'photo_vouchers_corretor_org_fk'::text AS fk, count(*) AS n FROM public.photo_vouchers x WHERE x.corretor_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.corretor_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'positioning_region_suggestions_suggested_by_org_fk'::text AS fk, count(*) AS n FROM public.positioning_region_suggestions x WHERE x.suggested_by IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.suggested_by AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'propostas_compra_corretor_org_fk'::text AS fk, count(*) AS n FROM public.propostas_compra x WHERE x.corretor_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.corretor_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'mt_1b_room_reservation_cancellation_penalties_user_id_org_fk'::text AS fk, count(*) AS n FROM public.room_reservation_cancellation_penalties x WHERE x.user_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.user_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'mt_1b_room_reservation_reminder_deliveries_recipient_id_org_fk'::text AS fk, count(*) AS n FROM public.room_reservation_reminder_deliveries x WHERE x.recipient_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.recipient_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'room_reservations_responsible_org_fk'::text AS fk, count(*) AS n FROM public.room_reservations x WHERE x.responsible_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.responsible_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'mt_1b_sale_comment_recipients_user_id_org_fk'::text AS fk, count(*) AS n FROM public.sale_comment_recipients x WHERE x.user_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.user_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'mt_1b_sale_commission_extras_user_id_org_fk'::text AS fk, count(*) AS n FROM public.sale_commission_extras x WHERE x.user_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.user_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'sales_coordenador_org_fk'::text AS fk, count(*) AS n FROM public.sales x WHERE x.coordenador_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.coordenador_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'sales_corretor_captador_org_fk'::text AS fk, count(*) AS n FROM public.sales x WHERE x.corretor_captador_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.corretor_captador_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'sales_corretor_org_fk'::text AS fk, count(*) AS n FROM public.sales x WHERE x.corretor_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.corretor_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'sales_corretor_vendedor_org_fk'::text AS fk, count(*) AS n FROM public.sales x WHERE x.corretor_vendedor_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.corretor_vendedor_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'sales_indicador_captador_org_fk'::text AS fk, count(*) AS n FROM public.sales x WHERE x.indicador_captador_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.indicador_captador_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'sales_indicador_vendedor_org_fk'::text AS fk, count(*) AS n FROM public.sales x WHERE x.indicador_vendedor_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.indicador_vendedor_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'sales_lider_captador_org_fk'::text AS fk, count(*) AS n FROM public.sales x WHERE x.lider_captador_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.lider_captador_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'sales_lider_vendedor_org_fk'::text AS fk, count(*) AS n FROM public.sales x WHERE x.lider_vendedor_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.lider_vendedor_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'sales_team_leader_org_fk'::text AS fk, count(*) AS n FROM public.sales x WHERE x.team_leader_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.team_leader_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'support_tickets_author_org_fk'::text AS fk, count(*) AS n FROM public.support_tickets x WHERE x.author_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.author_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'mt_1b_team_co_leaders_user_id_org_fk'::text AS fk, count(*) AS n FROM public.team_co_leaders x WHERE x.user_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.user_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'team_members_membro_org_fk'::text AS fk, count(*) AS n FROM public.team_members x WHERE x.membro_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.membro_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'mt_1b_team_membership_history_membro_id_org_fk'::text AS fk, count(*) AS n FROM public.team_membership_history x WHERE x.membro_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.membro_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'teams_lider_org_fk'::text AS fk, count(*) AS n FROM public.teams x WHERE x.lider_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.lider_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'mt_1b_user_preview_audit_target_user_id_org_fk'::text AS fk, count(*) AS n FROM public.user_preview_audit x WHERE x.target_user_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.target_user_id AND m.organization_id = x.organization_id)
  UNION ALL
  SELECT 'user_roles_profile_org_fk'::text AS fk, count(*) AS n FROM public.user_roles x WHERE x.user_id IS NOT NULL AND x.organization_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = x.user_id AND m.organization_id = x.organization_id)
  LOOP
    IF r.n > 0 THEN RAISE EXCEPTION 'M5: % linhas sem vinculo em %', r.n, r.fk; END IF;
  END LOOP;
END $pre$;
-- As 40 FKs passam a apontar para o VÍNCULO (pessoa, unidade), mantendo nome e ON DELETE. NOT VALID aqui;
-- a validação vem na migration seguinte (não segura trava longa).
ALTER TABLE public.corretor_positioning_regions DROP CONSTRAINT corretor_positioning_regions_corretor_org_fk,
  ADD CONSTRAINT corretor_positioning_regions_corretor_org_fk FOREIGN KEY (corretor_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.exclusive_captures DROP CONSTRAINT exclusive_captures_captador_original_org_fk,
  ADD CONSTRAINT exclusive_captures_captador_original_org_fk FOREIGN KEY (captador_original_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.exclusive_captures DROP CONSTRAINT mt_1b_exclusive_captures_captor_id_org_fk,
  ADD CONSTRAINT mt_1b_exclusive_captures_captor_id_org_fk FOREIGN KEY (captor_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.exclusive_captures DROP CONSTRAINT mt_1b_exclusive_captures_created_by_org_fk,
  ADD CONSTRAINT mt_1b_exclusive_captures_created_by_org_fk FOREIGN KEY (created_by, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.leads DROP CONSTRAINT leads_captador_org_fk,
  ADD CONSTRAINT leads_captador_org_fk FOREIGN KEY (captador_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) ON DELETE SET NULL (captador_id) NOT VALID;
ALTER TABLE public.leads DROP CONSTRAINT leads_responsavel_org_fk,
  ADD CONSTRAINT leads_responsavel_org_fk FOREIGN KEY (responsavel_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) ON DELETE SET NULL (responsavel_id) NOT VALID;
ALTER TABLE public.metas DROP CONSTRAINT mt_1b_metas_corretor_id_org_fk,
  ADD CONSTRAINT mt_1b_metas_corretor_id_org_fk FOREIGN KEY (corretor_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.notifications DROP CONSTRAINT mt_1b_notifications_user_id_org_fk,
  ADD CONSTRAINT mt_1b_notifications_user_id_org_fk FOREIGN KEY (user_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.occurrence_commissions DROP CONSTRAINT mt_1b_occurrence_commissions_user_id_org_fk,
  ADD CONSTRAINT mt_1b_occurrence_commissions_user_id_org_fk FOREIGN KEY (user_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.operational_impersonation_actions DROP CONSTRAINT mt_1b_operational_impersonation_actions_target_user_id_org_fk,
  ADD CONSTRAINT mt_1b_operational_impersonation_actions_target_user_id_org_fk FOREIGN KEY (target_user_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.operational_impersonation_sessions DROP CONSTRAINT mt_1b_operational_impersonation_sessions_target_user_id_org_fk,
  ADD CONSTRAINT mt_1b_operational_impersonation_sessions_target_user_id_org_fk FOREIGN KEY (target_user_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.photo_agenda DROP CONSTRAINT photo_agenda_fotografo_org_fk,
  ADD CONSTRAINT photo_agenda_fotografo_org_fk FOREIGN KEY (fotografo_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.photo_penalidades DROP CONSTRAINT photo_penalidades_corretor_org_fk,
  ADD CONSTRAINT photo_penalidades_corretor_org_fk FOREIGN KEY (corretor_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.photo_sessions DROP CONSTRAINT photo_sessions_corretor_org_fk,
  ADD CONSTRAINT photo_sessions_corretor_org_fk FOREIGN KEY (corretor_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.photo_sessions DROP CONSTRAINT photo_sessions_fotografo_org_fk,
  ADD CONSTRAINT photo_sessions_fotografo_org_fk FOREIGN KEY (fotografo_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.photo_settings DROP CONSTRAINT photo_settings_fotografo_org_fk,
  ADD CONSTRAINT photo_settings_fotografo_org_fk FOREIGN KEY (fotografo_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.photo_vouchers DROP CONSTRAINT photo_vouchers_corretor_org_fk,
  ADD CONSTRAINT photo_vouchers_corretor_org_fk FOREIGN KEY (corretor_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.positioning_region_suggestions DROP CONSTRAINT positioning_region_suggestions_suggested_by_org_fk,
  ADD CONSTRAINT positioning_region_suggestions_suggested_by_org_fk FOREIGN KEY (suggested_by, organization_id) REFERENCES public.organization_members(user_id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.propostas_compra DROP CONSTRAINT propostas_compra_corretor_org_fk,
  ADD CONSTRAINT propostas_compra_corretor_org_fk FOREIGN KEY (corretor_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) ON DELETE SET NULL (corretor_id) NOT VALID;
ALTER TABLE public.room_reservation_cancellation_penalties DROP CONSTRAINT mt_1b_room_reservation_cancellation_penalties_user_id_org_fk,
  ADD CONSTRAINT mt_1b_room_reservation_cancellation_penalties_user_id_org_fk FOREIGN KEY (user_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.room_reservation_reminder_deliveries DROP CONSTRAINT mt_1b_room_reservation_reminder_deliveries_recipient_id_org_fk,
  ADD CONSTRAINT mt_1b_room_reservation_reminder_deliveries_recipient_id_org_fk FOREIGN KEY (recipient_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.room_reservations DROP CONSTRAINT room_reservations_responsible_org_fk,
  ADD CONSTRAINT room_reservations_responsible_org_fk FOREIGN KEY (responsible_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.sale_comment_recipients DROP CONSTRAINT mt_1b_sale_comment_recipients_user_id_org_fk,
  ADD CONSTRAINT mt_1b_sale_comment_recipients_user_id_org_fk FOREIGN KEY (user_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.sale_commission_extras DROP CONSTRAINT mt_1b_sale_commission_extras_user_id_org_fk,
  ADD CONSTRAINT mt_1b_sale_commission_extras_user_id_org_fk FOREIGN KEY (user_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.sales DROP CONSTRAINT sales_coordenador_org_fk,
  ADD CONSTRAINT sales_coordenador_org_fk FOREIGN KEY (coordenador_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.sales DROP CONSTRAINT sales_corretor_captador_org_fk,
  ADD CONSTRAINT sales_corretor_captador_org_fk FOREIGN KEY (corretor_captador_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.sales DROP CONSTRAINT sales_corretor_org_fk,
  ADD CONSTRAINT sales_corretor_org_fk FOREIGN KEY (corretor_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.sales DROP CONSTRAINT sales_corretor_vendedor_org_fk,
  ADD CONSTRAINT sales_corretor_vendedor_org_fk FOREIGN KEY (corretor_vendedor_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.sales DROP CONSTRAINT sales_indicador_captador_org_fk,
  ADD CONSTRAINT sales_indicador_captador_org_fk FOREIGN KEY (indicador_captador_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.sales DROP CONSTRAINT sales_indicador_vendedor_org_fk,
  ADD CONSTRAINT sales_indicador_vendedor_org_fk FOREIGN KEY (indicador_vendedor_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.sales DROP CONSTRAINT sales_lider_captador_org_fk,
  ADD CONSTRAINT sales_lider_captador_org_fk FOREIGN KEY (lider_captador_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.sales DROP CONSTRAINT sales_lider_vendedor_org_fk,
  ADD CONSTRAINT sales_lider_vendedor_org_fk FOREIGN KEY (lider_vendedor_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.sales DROP CONSTRAINT sales_team_leader_org_fk,
  ADD CONSTRAINT sales_team_leader_org_fk FOREIGN KEY (team_leader_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.support_tickets DROP CONSTRAINT support_tickets_author_org_fk,
  ADD CONSTRAINT support_tickets_author_org_fk FOREIGN KEY (author_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.team_co_leaders DROP CONSTRAINT mt_1b_team_co_leaders_user_id_org_fk,
  ADD CONSTRAINT mt_1b_team_co_leaders_user_id_org_fk FOREIGN KEY (user_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.team_members DROP CONSTRAINT team_members_membro_org_fk,
  ADD CONSTRAINT team_members_membro_org_fk FOREIGN KEY (membro_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.team_membership_history DROP CONSTRAINT mt_1b_team_membership_history_membro_id_org_fk,
  ADD CONSTRAINT mt_1b_team_membership_history_membro_id_org_fk FOREIGN KEY (membro_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.teams DROP CONSTRAINT teams_lider_org_fk,
  ADD CONSTRAINT teams_lider_org_fk FOREIGN KEY (lider_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.user_preview_audit DROP CONSTRAINT mt_1b_user_preview_audit_target_user_id_org_fk,
  ADD CONSTRAINT mt_1b_user_preview_audit_target_user_id_org_fk FOREIGN KEY (target_user_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) NOT VALID;
ALTER TABLE public.user_roles DROP CONSTRAINT user_roles_profile_org_fk,
  ADD CONSTRAINT user_roles_profile_org_fk FOREIGN KEY (user_id, organization_id) REFERENCES public.organization_members(user_id, organization_id) ON DELETE CASCADE NOT VALID;
CREATE OR REPLACE FUNCTION public.mt_1b_set_org()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _t text; _c text; _id uuid; _org uuid; _found uuid; i integer; _p integer; _cand uuid;
  _svc boolean := public.mt_1d_is_service();
BEGIN
  -- M5 multiunidade: 1ª passada resolve pais que não são pessoa (venda, equipe...); 2ª passada resolve a pessoa
  -- na unidade do registro/contexto em que ela é membro. Quem tem 1 unidade cai sempre no caso antigo.
  FOR _p IN 0..1 LOOP
  FOR i IN 0..1 LOOP
    _t := TG_ARGV[i*2]; _c := TG_ARGV[i*2+1];
    IF _t IS NOT NULL AND _c IS NOT NULL AND _t <> '' AND _c <> '' AND ((_t = 'profiles') = (_p = 1)) THEN
      _id := NULLIF(to_jsonb(NEW)->>_c, '')::uuid;
      IF _id IS NOT NULL THEN
        EXECUTE format('SELECT organization_id FROM public.%I WHERE id = $1', _t) INTO _found USING _id;
        IF _t = 'profiles' AND _found IS NOT NULL THEN
          _cand := coalesce(_org, NEW.organization_id, public.current_org_id());
          IF _cand IS NOT NULL AND _cand <> _found AND EXISTS (SELECT 1 FROM public.organization_members m
               WHERE m.user_id = _id AND m.organization_id = _cand) THEN
            _found := _cand;
          END IF;
        END IF;
        IF _t = 'profiles' AND _id = auth.uid() AND public.mt_pc_context_org() IS NOT NULL
        THEN _found := public.mt_pc_context_org(); END IF;
        IF _found IS NULL THEN RAISE EXCEPTION 'Registro pai sem organizacao (%.%)', _t, _c USING ERRCODE='23503'; END IF;
        IF _org IS NOT NULL AND _org <> _found THEN
          RAISE EXCEPTION 'Vinculo entre agencias diferentes' USING ERRCODE='23503';
        END IF;
        _org := _found;
      END IF;
    END IF;
  END LOOP;
  END LOOP;
  IF _svc AND _org IS NOT NULL AND NEW.organization_id IS NOT NULL AND NEW.organization_id <> _org
     AND (TG_OP = 'INSERT' OR NEW.organization_id IS DISTINCT FROM OLD.organization_id) THEN
    RAISE EXCEPTION 'organization_id divergente do registro pai' USING ERRCODE='42501';
  END IF;
  IF _org IS NULL THEN
    -- Tabelas raiz sem vínculo só são criadas por serviço com organização explícita.
    _org := NEW.organization_id;
  END IF;
  IF _org IS NULL THEN RAISE EXCEPTION 'organization_id obrigatorio' USING ERRCODE='23502'; END IF;
  IF TG_OP = 'UPDATE' AND OLD.organization_id IS DISTINCT FROM _org
     AND (auth.uid() IS NOT NULL OR _svc) THEN
    RAISE EXCEPTION 'organization_id nao pode ser alterado' USING ERRCODE='42501';
  END IF;
  IF TG_OP = 'INSERT' AND auth.uid() IS NOT NULL AND _org <> public.current_org_id() THEN
    RAISE EXCEPTION 'Organizacao divergente do usuario' USING ERRCODE='42501';
  END IF;
  NEW.organization_id := _org;
  RETURN NEW;
END $function$;
CREATE OR REPLACE FUNCTION public.mt_inherit_org()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _parent_table text := TG_ARGV[0]; _fk text := TG_ARGV[1]; _key uuid; _org uuid; _cand uuid;
BEGIN
  _key := (to_jsonb(NEW) ->> _fk)::uuid;
  EXECUTE format('SELECT organization_id FROM public.%I WHERE id = $1', _parent_table) INTO _org USING _key;
  -- M5 multiunidade: a pessoa vale na unidade do registro (ou do contexto) em que é membro.
  IF _parent_table = 'profiles' AND _org IS NOT NULL THEN
    IF TG_OP = 'UPDATE' THEN _cand := OLD.organization_id; END IF;
    _cand := coalesce(_cand, NEW.organization_id, public.current_org_id());
    IF _cand IS NOT NULL AND _cand <> _org AND EXISTS (SELECT 1 FROM public.organization_members m
         WHERE m.user_id = _key AND m.organization_id = _cand) THEN
      _org := _cand;
    END IF;
  END IF;
  IF _org IS NULL THEN
    RAISE EXCEPTION 'Registro pai sem organizacao (%.%)', _parent_table, _fk USING ERRCODE = '23503';
  END IF;
  IF public.mt_1d_is_service() AND NEW.organization_id IS NOT NULL
     AND NEW.organization_id IS DISTINCT FROM _org
     AND (TG_OP = 'INSERT' OR NEW.organization_id IS DISTINCT FROM OLD.organization_id) THEN
    RAISE EXCEPTION 'organization_id divergente do registro pai' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND _org IS DISTINCT FROM OLD.organization_id
     AND (auth.uid() IS NOT NULL OR public.mt_1d_is_service()) THEN
    RAISE EXCEPTION 'organization_id nao pode ser alterado' USING ERRCODE = '42501';
  END IF;
  NEW.organization_id := _org;
  RETURN NEW;
END $function$;
CREATE OR REPLACE FUNCTION public.mt_pc_author_scope()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _author uuid := nullif(to_jsonb(NEW)->>TG_ARGV[0],'')::uuid;
BEGIN
  IF _author IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id=_author AND p.organization_id=NEW.organization_id
  ) AND NOT EXISTS ( -- M5 multiunidade: autor membro da unidade do registro
    SELECT 1 FROM public.organization_members m WHERE m.user_id=_author AND m.organization_id=NEW.organization_id
  ) AND NOT (_author=auth.uid() AND NEW.organization_id=public.mt_pc_context_org()) THEN
    RAISE EXCEPTION 'Autor de outra organizacao' USING ERRCODE='23503';
  END IF;
  RETURN NEW;
END $function$;
COMMIT;
