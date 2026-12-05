-- Rollback da migration 20270215120000_leads_painel_contagem (t_2cffae73).
-- Só remove a função de leitura; nenhum dado é tocado. O site volta sozinho ao cálculo antigo dos cartões
-- (sobre a lista de 500) quando a função não existe.
BEGIN;
DROP FUNCTION IF EXISTS public.leads_painel_contagem(uuid);
COMMIT;
