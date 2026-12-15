-- Retirada dos controles. Sem apagar provas, seleções, reservas ou histórico, nem
-- voltar ao preparador sem teto. Reaplicar a migration para restaurar as RPCs.
BEGIN;
REVOKE ALL ON FUNCTION public.lead_reativo_lote_previa(uuid[]), public.lead_reativo_lote_iniciar(uuid),
  public.lead_reativo_lote_estado() FROM PUBLIC, authenticated, anon, service_role;
CREATE OR REPLACE FUNCTION reativo_lote.executor_pronto() RETURNS boolean LANGUAGE sql SET search_path='' AS $$SELECT false$$;
COMMIT;
