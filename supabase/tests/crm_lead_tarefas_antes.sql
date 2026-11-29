-- Parte 1 da suíte t_e2f9a8f3: tabelas temporárias + foto do lead_opcoes ANTES da migration (mesmas pessoas e
-- capturas por papel), para provar que a versão nova só acrescenta avatar_url. Roda antes da migration.
CREATE TEMP TABLE _t (n serial, nome text, ok boolean, info text) ON COMMIT DROP;
CREATE TEMP TABLE _l (k text, id uuid) ON COMMIT DROP;
CREATE TEMP TABLE _antes (quem text, chave text, valor text) ON COMMIT DROP;
GRANT ALL ON _t, _l, _antes TO PUBLIC;
GRANT ALL ON SEQUENCE _t_n_seq TO PUBLIC;

DO $$
DECLARE A uuid := '00000000-0000-4000-8000-000000000001'; _r record; _j jsonb;
BEGIN
  INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (A, 'leads', true)
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;
  FOR _r IN SELECT * FROM (VALUES ('admin', '7dd997f7-2021-43ea-af9c-e758b826fcfd'::uuid),
                                  ('gestor', 'cab7391a-463f-4d97-b99b-ced6e4696796'::uuid),
                                  ('TL', '5745cbff-22b6-4a28-a515-dd6706504b8b'::uuid),
                                  ('corretor', 'ebffaded-075c-493f-89e2-1d3d62901dc4'::uuid)) v(quem, uid) LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', _r.uid, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', _r.uid::text, true);
    PERFORM set_config('mt.ctx', '', true);
    SET LOCAL ROLE authenticated;
    _j := public.lead_opcoes();
    RESET ROLE;
    INSERT INTO _antes VALUES
      (_r.quem, 'ids', (SELECT string_agg(e->>'id', ',' ORDER BY e->>'id') FROM jsonb_array_elements(_j->'responsaveis') e)),
      (_r.quem, 'capturas', (_j->'capturas')::text);
  END LOOP;
  UPDATE public.organization_modules SET enabled = false WHERE organization_id = A AND module = 'leads';
END $$;
