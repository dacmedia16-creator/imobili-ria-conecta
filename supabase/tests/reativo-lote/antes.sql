-- Controle RED: exercício do caminho legado real, sem transporte. A Única não pode
-- reservar a primeira nem se a lista de aquecimento comum também permitir.
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.lead_aquecer_preparar_chips(ARRAY['11900000001'], '2026-12-14 12:00-03'))
    OR EXISTS (SELECT FROM public.lead_aquecer) THEN
    RAISE EXCEPTION 'primeira sem lote';
  END IF;
END $$;
