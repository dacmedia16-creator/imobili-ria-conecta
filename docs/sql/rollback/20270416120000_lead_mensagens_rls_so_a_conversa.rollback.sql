-- Rollback de 20270416120000_lead_mensagens_rls_so_a_conversa (t_508dca89).
-- Recria a política lead_mensagens_read ORIGINAL (20261025180000_leads_ia_atendimento.sql, linhas 138-139).
-- Política não guarda dado: reversão sem perda. Lock curto em lead_mensagens (DROP/CREATE POLICY).
-- Conferência depois: md5(pg_get_expr(polqual)) = md5 do texto original (ver suíte lead_mensagens_rls_rollback.sql).
BEGIN;

DROP POLICY IF EXISTS lead_mensagens_read ON public.lead_mensagens;
CREATE POLICY lead_mensagens_read ON public.lead_mensagens FOR SELECT TO authenticated
  USING (conversa_id IN (SELECT c.id FROM public.lead_conversas c));

COMMIT;
