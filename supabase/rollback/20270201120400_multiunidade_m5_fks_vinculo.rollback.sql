-- ADM MAX — Multiunidade Fase 1 (M5 — DESFAZER) — t_3279eaa2 — aprovado por Denis em 02/12/2026 ("1 sim / 2 sim").
-- Gerado de definições lidas da cópia restaurada de produção (02/12/2026 14:14 UTC). Desfazer: supabase/rollback/20270201120400_multiunidade_m5_fks_vinculo.rollback.sql
BEGIN;
ALTER TABLE public.corretor_positioning_regions DROP CONSTRAINT corretor_positioning_regions_corretor_org_fk,
  ADD CONSTRAINT corretor_positioning_regions_corretor_org_fk FOREIGN KEY (corretor_id, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.exclusive_captures DROP CONSTRAINT exclusive_captures_captador_original_org_fk,
  ADD CONSTRAINT exclusive_captures_captador_original_org_fk FOREIGN KEY (captador_original_id, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.exclusive_captures DROP CONSTRAINT mt_1b_exclusive_captures_captor_id_org_fk,
  ADD CONSTRAINT mt_1b_exclusive_captures_captor_id_org_fk FOREIGN KEY (captor_id, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.exclusive_captures DROP CONSTRAINT mt_1b_exclusive_captures_created_by_org_fk,
  ADD CONSTRAINT mt_1b_exclusive_captures_created_by_org_fk FOREIGN KEY (created_by, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.leads DROP CONSTRAINT leads_captador_org_fk,
  ADD CONSTRAINT leads_captador_org_fk FOREIGN KEY (captador_id, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE SET NULL (captador_id) NOT VALID;
ALTER TABLE public.leads DROP CONSTRAINT leads_responsavel_org_fk,
  ADD CONSTRAINT leads_responsavel_org_fk FOREIGN KEY (responsavel_id, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE SET NULL (responsavel_id) NOT VALID;
ALTER TABLE public.metas DROP CONSTRAINT mt_1b_metas_corretor_id_org_fk,
  ADD CONSTRAINT mt_1b_metas_corretor_id_org_fk FOREIGN KEY (corretor_id, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.notifications DROP CONSTRAINT mt_1b_notifications_user_id_org_fk,
  ADD CONSTRAINT mt_1b_notifications_user_id_org_fk FOREIGN KEY (user_id, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.occurrence_commissions DROP CONSTRAINT mt_1b_occurrence_commissions_user_id_org_fk,
  ADD CONSTRAINT mt_1b_occurrence_commissions_user_id_org_fk FOREIGN KEY (user_id, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.operational_impersonation_actions DROP CONSTRAINT mt_1b_operational_impersonation_actions_target_user_id_org_fk,
  ADD CONSTRAINT mt_1b_operational_impersonation_actions_target_user_id_org_fk FOREIGN KEY (target_user_id, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.operational_impersonation_sessions DROP CONSTRAINT mt_1b_operational_impersonation_sessions_target_user_id_org_fk,
  ADD CONSTRAINT mt_1b_operational_impersonation_sessions_target_user_id_org_fk FOREIGN KEY (target_user_id, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.photo_agenda DROP CONSTRAINT photo_agenda_fotografo_org_fk,
  ADD CONSTRAINT photo_agenda_fotografo_org_fk FOREIGN KEY (fotografo_id, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.photo_penalidades DROP CONSTRAINT photo_penalidades_corretor_org_fk,
  ADD CONSTRAINT photo_penalidades_corretor_org_fk FOREIGN KEY (corretor_id, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.photo_sessions DROP CONSTRAINT photo_sessions_corretor_org_fk,
  ADD CONSTRAINT photo_sessions_corretor_org_fk FOREIGN KEY (corretor_id, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.photo_sessions DROP CONSTRAINT photo_sessions_fotografo_org_fk,
  ADD CONSTRAINT photo_sessions_fotografo_org_fk FOREIGN KEY (fotografo_id, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.photo_settings DROP CONSTRAINT photo_settings_fotografo_org_fk,
  ADD CONSTRAINT photo_settings_fotografo_org_fk FOREIGN KEY (fotografo_id, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.photo_vouchers DROP CONSTRAINT photo_vouchers_corretor_org_fk,
  ADD CONSTRAINT photo_vouchers_corretor_org_fk FOREIGN KEY (corretor_id, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.positioning_region_suggestions DROP CONSTRAINT positioning_region_suggestions_suggested_by_org_fk,
  ADD CONSTRAINT positioning_region_suggestions_suggested_by_org_fk FOREIGN KEY (suggested_by, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.propostas_compra DROP CONSTRAINT propostas_compra_corretor_org_fk,
  ADD CONSTRAINT propostas_compra_corretor_org_fk FOREIGN KEY (corretor_id, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE SET NULL (corretor_id) NOT VALID;
ALTER TABLE public.room_reservation_cancellation_penalties DROP CONSTRAINT mt_1b_room_reservation_cancellation_penalties_user_id_org_fk,
  ADD CONSTRAINT mt_1b_room_reservation_cancellation_penalties_user_id_org_fk FOREIGN KEY (user_id, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.room_reservation_reminder_deliveries DROP CONSTRAINT mt_1b_room_reservation_reminder_deliveries_recipient_id_org_fk,
  ADD CONSTRAINT mt_1b_room_reservation_reminder_deliveries_recipient_id_org_fk FOREIGN KEY (recipient_id, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.room_reservations DROP CONSTRAINT room_reservations_responsible_org_fk,
  ADD CONSTRAINT room_reservations_responsible_org_fk FOREIGN KEY (responsible_id, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.sale_comment_recipients DROP CONSTRAINT mt_1b_sale_comment_recipients_user_id_org_fk,
  ADD CONSTRAINT mt_1b_sale_comment_recipients_user_id_org_fk FOREIGN KEY (user_id, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.sale_commission_extras DROP CONSTRAINT mt_1b_sale_commission_extras_user_id_org_fk,
  ADD CONSTRAINT mt_1b_sale_commission_extras_user_id_org_fk FOREIGN KEY (user_id, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.sales DROP CONSTRAINT sales_coordenador_org_fk,
  ADD CONSTRAINT sales_coordenador_org_fk FOREIGN KEY (coordenador_id, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.sales DROP CONSTRAINT sales_corretor_captador_org_fk,
  ADD CONSTRAINT sales_corretor_captador_org_fk FOREIGN KEY (corretor_captador_id, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.sales DROP CONSTRAINT sales_corretor_org_fk,
  ADD CONSTRAINT sales_corretor_org_fk FOREIGN KEY (corretor_id, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.sales DROP CONSTRAINT sales_corretor_vendedor_org_fk,
  ADD CONSTRAINT sales_corretor_vendedor_org_fk FOREIGN KEY (corretor_vendedor_id, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.sales DROP CONSTRAINT sales_indicador_captador_org_fk,
  ADD CONSTRAINT sales_indicador_captador_org_fk FOREIGN KEY (indicador_captador_id, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.sales DROP CONSTRAINT sales_indicador_vendedor_org_fk,
  ADD CONSTRAINT sales_indicador_vendedor_org_fk FOREIGN KEY (indicador_vendedor_id, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.sales DROP CONSTRAINT sales_lider_captador_org_fk,
  ADD CONSTRAINT sales_lider_captador_org_fk FOREIGN KEY (lider_captador_id, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.sales DROP CONSTRAINT sales_lider_vendedor_org_fk,
  ADD CONSTRAINT sales_lider_vendedor_org_fk FOREIGN KEY (lider_vendedor_id, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.sales DROP CONSTRAINT sales_team_leader_org_fk,
  ADD CONSTRAINT sales_team_leader_org_fk FOREIGN KEY (team_leader_id, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.support_tickets DROP CONSTRAINT support_tickets_author_org_fk,
  ADD CONSTRAINT support_tickets_author_org_fk FOREIGN KEY (author_id, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.team_co_leaders DROP CONSTRAINT mt_1b_team_co_leaders_user_id_org_fk,
  ADD CONSTRAINT mt_1b_team_co_leaders_user_id_org_fk FOREIGN KEY (user_id, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.team_members DROP CONSTRAINT team_members_membro_org_fk,
  ADD CONSTRAINT team_members_membro_org_fk FOREIGN KEY (membro_id, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.team_membership_history DROP CONSTRAINT mt_1b_team_membership_history_membro_id_org_fk,
  ADD CONSTRAINT mt_1b_team_membership_history_membro_id_org_fk FOREIGN KEY (membro_id, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.teams DROP CONSTRAINT teams_lider_org_fk,
  ADD CONSTRAINT teams_lider_org_fk FOREIGN KEY (lider_id, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.user_preview_audit DROP CONSTRAINT mt_1b_user_preview_audit_target_user_id_org_fk,
  ADD CONSTRAINT mt_1b_user_preview_audit_target_user_id_org_fk FOREIGN KEY (target_user_id, organization_id) REFERENCES public.profiles(id, organization_id) NOT VALID;
ALTER TABLE public.user_roles DROP CONSTRAINT user_roles_profile_org_fk,
  ADD CONSTRAINT user_roles_profile_org_fk FOREIGN KEY (user_id, organization_id) REFERENCES public.profiles(id, organization_id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.corretor_positioning_regions VALIDATE CONSTRAINT corretor_positioning_regions_corretor_org_fk;
ALTER TABLE public.exclusive_captures VALIDATE CONSTRAINT exclusive_captures_captador_original_org_fk;
ALTER TABLE public.exclusive_captures VALIDATE CONSTRAINT mt_1b_exclusive_captures_captor_id_org_fk;
ALTER TABLE public.exclusive_captures VALIDATE CONSTRAINT mt_1b_exclusive_captures_created_by_org_fk;
ALTER TABLE public.leads VALIDATE CONSTRAINT leads_captador_org_fk;
ALTER TABLE public.leads VALIDATE CONSTRAINT leads_responsavel_org_fk;
ALTER TABLE public.metas VALIDATE CONSTRAINT mt_1b_metas_corretor_id_org_fk;
ALTER TABLE public.notifications VALIDATE CONSTRAINT mt_1b_notifications_user_id_org_fk;
ALTER TABLE public.occurrence_commissions VALIDATE CONSTRAINT mt_1b_occurrence_commissions_user_id_org_fk;
ALTER TABLE public.operational_impersonation_actions VALIDATE CONSTRAINT mt_1b_operational_impersonation_actions_target_user_id_org_fk;
ALTER TABLE public.operational_impersonation_sessions VALIDATE CONSTRAINT mt_1b_operational_impersonation_sessions_target_user_id_org_fk;
ALTER TABLE public.photo_agenda VALIDATE CONSTRAINT photo_agenda_fotografo_org_fk;
ALTER TABLE public.photo_penalidades VALIDATE CONSTRAINT photo_penalidades_corretor_org_fk;
ALTER TABLE public.photo_sessions VALIDATE CONSTRAINT photo_sessions_corretor_org_fk;
ALTER TABLE public.photo_sessions VALIDATE CONSTRAINT photo_sessions_fotografo_org_fk;
ALTER TABLE public.photo_settings VALIDATE CONSTRAINT photo_settings_fotografo_org_fk;
ALTER TABLE public.photo_vouchers VALIDATE CONSTRAINT photo_vouchers_corretor_org_fk;
ALTER TABLE public.positioning_region_suggestions VALIDATE CONSTRAINT positioning_region_suggestions_suggested_by_org_fk;
ALTER TABLE public.propostas_compra VALIDATE CONSTRAINT propostas_compra_corretor_org_fk;
ALTER TABLE public.room_reservation_cancellation_penalties VALIDATE CONSTRAINT mt_1b_room_reservation_cancellation_penalties_user_id_org_fk;
ALTER TABLE public.room_reservation_reminder_deliveries VALIDATE CONSTRAINT mt_1b_room_reservation_reminder_deliveries_recipient_id_org_fk;
ALTER TABLE public.room_reservations VALIDATE CONSTRAINT room_reservations_responsible_org_fk;
ALTER TABLE public.sale_comment_recipients VALIDATE CONSTRAINT mt_1b_sale_comment_recipients_user_id_org_fk;
ALTER TABLE public.sale_commission_extras VALIDATE CONSTRAINT mt_1b_sale_commission_extras_user_id_org_fk;
ALTER TABLE public.sales VALIDATE CONSTRAINT sales_coordenador_org_fk;
ALTER TABLE public.sales VALIDATE CONSTRAINT sales_corretor_captador_org_fk;
ALTER TABLE public.sales VALIDATE CONSTRAINT sales_corretor_org_fk;
ALTER TABLE public.sales VALIDATE CONSTRAINT sales_corretor_vendedor_org_fk;
ALTER TABLE public.sales VALIDATE CONSTRAINT sales_indicador_captador_org_fk;
ALTER TABLE public.sales VALIDATE CONSTRAINT sales_indicador_vendedor_org_fk;
ALTER TABLE public.sales VALIDATE CONSTRAINT sales_lider_captador_org_fk;
ALTER TABLE public.sales VALIDATE CONSTRAINT sales_lider_vendedor_org_fk;
ALTER TABLE public.sales VALIDATE CONSTRAINT sales_team_leader_org_fk;
ALTER TABLE public.support_tickets VALIDATE CONSTRAINT support_tickets_author_org_fk;
ALTER TABLE public.team_co_leaders VALIDATE CONSTRAINT mt_1b_team_co_leaders_user_id_org_fk;
ALTER TABLE public.team_members VALIDATE CONSTRAINT team_members_membro_org_fk;
ALTER TABLE public.team_membership_history VALIDATE CONSTRAINT mt_1b_team_membership_history_membro_id_org_fk;
ALTER TABLE public.teams VALIDATE CONSTRAINT teams_lider_org_fk;
ALTER TABLE public.user_preview_audit VALIDATE CONSTRAINT mt_1b_user_preview_audit_target_user_id_org_fk;
ALTER TABLE public.user_roles VALIDATE CONSTRAINT user_roles_profile_org_fk;
CREATE OR REPLACE FUNCTION public.mt_1b_set_org()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _t text; _c text; _id uuid; _org uuid; _found uuid; i integer;
  _svc boolean := public.mt_1d_is_service();
BEGIN
  FOR i IN 0..1 LOOP
    _t := TG_ARGV[i*2]; _c := TG_ARGV[i*2+1];
    IF _t IS NOT NULL AND _c IS NOT NULL AND _t <> '' AND _c <> '' THEN
      _id := NULLIF(to_jsonb(NEW)->>_c, '')::uuid;
      IF _id IS NOT NULL THEN
        EXECUTE format('SELECT organization_id FROM public.%I WHERE id = $1', _t) INTO _found USING _id;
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
DECLARE _parent_table text := TG_ARGV[0]; _fk text := TG_ARGV[1]; _key uuid; _org uuid;
BEGIN
  _key := (to_jsonb(NEW) ->> _fk)::uuid;
  EXECUTE format('SELECT organization_id FROM public.%I WHERE id = $1', _parent_table) INTO _org USING _key;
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
  ) AND NOT (_author=auth.uid() AND NEW.organization_id=public.mt_pc_context_org()) THEN
    RAISE EXCEPTION 'Autor de outra organizacao' USING ERRCODE='23503';
  END IF;
  RETURN NEW;
END $function$;
COMMIT;
