-- Reprodução (t_bc62f5dc) ANTES da migration 20270118120000: o dono do Reativo NÃO consegue descartar um lead que
-- respondeu com interesse. O caminho atual do "perdido" (lead_mudar_etapa) passa por lead_pega, que recusa lead ainda
-- no Reativo. Esperado: FAIL aqui. Usa os dados de leads_reativo_descartar_base.sql.
DO $$
DECLARE
  A uuid := '00000000-0000-4000-8000-000000000001';
  DONO uuid := '10000000-0000-4000-8000-000000000001';
  LR uuid := (SELECT v FROM _ids WHERE k = 'LR');
  MOT uuid; _err text; _etapa text;
BEGIN
  PERFORM public.leads_preparar_org(A);  -- garante um motivo válido: a falha é do caminho, não da falta de motivo
  SELECT id INTO MOT FROM public.lead_motivos_perda WHERE organization_id = A AND ativo ORDER BY ordem LIMIT 1;
  PERFORM set_config('app.crm_mover', 'on', true);
  PERFORM pg_temp.como(DONO);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.lead_mudar_etapa(LR, 'perdido', MOT, NULL); EXCEPTION WHEN OTHERS THEN _err := SQLSTATE || ' ' || SQLERRM; END;
  RESET ROLE;
  SELECT etapa INTO _etapa FROM public.leads WHERE id = LR;
  INSERT INTO _t (nome, ok, info) VALUES ('antes: dono descarta lead do Reativo', _etapa = 'perdido', coalesce(_err, _etapa));
  -- Volta ao estado inicial (os motivos criados aqui somem também: a suíte prova que a migration os cria).
  UPDATE public.leads SET etapa = 'novo', motivo_perda_id = NULL WHERE id = LR;
  DELETE FROM public.lead_motivos_perda m WHERE m.organization_id = A
     AND NOT EXISTS (SELECT 1 FROM public.leads l WHERE l.motivo_perda_id = m.id);
END $$;
