-- Reprodução ANTES da migration 20270121120000: o corretor dono tenta arquivar o próprio lead. Deve FALHAR (não existe).
DO $$
DECLARE C2 uuid := 'ebffaded-075c-493f-89e2-1d3d62901dc4'; L1 uuid := (SELECT v FROM _ids WHERE k = 'L1');
  MOT uuid := (SELECT id FROM public.lead_motivos_perda WHERE organization_id = '00000000-0000-4000-8000-000000000001'
                 AND ativo ORDER BY ordem LIMIT 1);
  _err text;
BEGIN
  PERFORM pg_temp.como(C2);
  SET LOCAL ROLE authenticated;
  BEGIN EXECUTE 'SELECT public.lead_arquivar($1, $2, NULL)' USING L1, MOT; EXCEPTION WHEN OTHERS THEN _err := SQLSTATE || ' ' || SQLERRM; END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('antes: corretor arquiva o proprio lead com motivo', _err IS NULL, coalesce(_err, 'ok'));
END $$;
