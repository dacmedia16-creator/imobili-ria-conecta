-- Rollback de 20270220120000_leads_origens_eleita_volute (t_badc5082). Rodar ANTES do rollback de
-- 20270219120000_leads_origens_painel. Para se alguma das duas já tiver lead ou origem ligada (aí não é mais
-- "configuração inicial": desligue pelo painel e decida com Denis).
BEGIN;

DO $c$
BEGIN
  IF EXISTS (SELECT 1 FROM public.leads
              WHERE organization_id IN ('318bb5db-8c3d-4c40-8b13-e92ec5ad8273', 'b775f8ae-4269-471a-93bb-5901ea87e310')) THEN
    RAISE EXCEPTION 'Eleita/Volute já têm leads: não apague a configuração por rollback';
  END IF;
  IF EXISTS (SELECT 1 FROM public.lead_config
              WHERE organization_id IN ('318bb5db-8c3d-4c40-8b13-e92ec5ad8273', 'b775f8ae-4269-471a-93bb-5901ea87e310')
                AND (grupo_olx_token_hash IS NOT NULL OR c2s_token_hash IS NOT NULL)) THEN
    RAISE EXCEPTION 'Eleita/Volute com origem ligada: desligue pelo painel antes do rollback';
  END IF;
END $c$;

DELETE FROM public.lead_origens
 WHERE organization_id IN ('318bb5db-8c3d-4c40-8b13-e92ec5ad8273', 'b775f8ae-4269-471a-93bb-5901ea87e310');
DELETE FROM public.lead_config
 WHERE organization_id IN ('318bb5db-8c3d-4c40-8b13-e92ec5ad8273', 'b775f8ae-4269-471a-93bb-5901ea87e310');

COMMIT;
