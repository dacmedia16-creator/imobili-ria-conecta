-- Reprodução (t_75223afe) ANTES da migration 20270115120000: um admin da imobiliária que NÃO é o responsável da
-- reativação enxerga os leads importados da reativação (externo_id 'c2s-reativ:%'). Esperado: FAIL aqui.
-- Pré-requisito: temp _t (n, nome, ok, info) e função pg_temp.como criadas pelo runner. Dados 100% fictícios.
DO $$
DECLARE
  A uuid := '00000000-0000-4000-8000-000000000001';
  ADM uuid := '7dd997f7-2021-43ea-af9c-e758b826fcfd';  -- QA A Admin (outro admin da imobiliária)
  L uuid; _n int;
BEGIN
  INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (A, 'leads', true)
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;
  INSERT INTO public.leads (organization_id, nome, telefone, origem, externo_id, etapa, funil, sem_prazo)
  VALUES (A, 'Teste Reativo Antes', '15900000091', 'outro', 'c2s-reativ:teste-antes-t75223afe', 'novo', 'venda', true)
  RETURNING id INTO L;
  PERFORM pg_temp.como(ADM);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO _n FROM public.leads WHERE id = L;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('antes: outro admin NAO ve lead da reativacao', _n = 0, 've=' || _n);
  DELETE FROM public.leads WHERE id = L;
END $$;
