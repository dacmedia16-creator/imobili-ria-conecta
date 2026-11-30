-- Rollback de 20270116120000_leads_reativacao_pagina (t_a740a3a1): apaga as 2 funções de leitura novas.
-- Não mexe em lead, policy, coluna, configuração nem fila. A tela antiga (aba "Reativo") volta com o revert do PR.
BEGIN;
DROP FUNCTION IF EXISTS public.lead_reativo_pagina();
DROP FUNCTION IF EXISTS public.lead_reativo_aviso_previa(uuid);
COMMIT;
