-- (h) Configuração inicial (20270220120000): roda DEPOIS dela. A homologação não tem a Eleita nem a Volute; o runner
-- cria as duas com os ids de produção e nomes FICTÍCIOS antes da migration (transação desfeita).
DO $$
DECLARE
  EL uuid := '318bb5db-8c3d-4c40-8b13-e92ec5ad8273'; VO uuid := 'b775f8ae-4269-471a-93bb-5901ea87e310'; _n int; _r text;
BEGIN
  SELECT count(*) INTO _n FROM public.lead_config WHERE organization_id IN (EL, VO);
  PERFORM pg_temp.ok('config inicial: lead_config das duas criada', _n = 2, _n::text);
  PERFORM pg_temp.ok('config inicial: distribuição = só rodízio',
    (SELECT bool_and(distribuicao = 'rodizio') FROM public.lead_config WHERE organization_id IN (EL, VO)));
  PERFORM pg_temp.ok('config inicial: tudo desligado (sem token, sem aviso, IA no padrão desligada)',
    (SELECT bool_and(grupo_olx_token_hash IS NULL AND c2s_token_hash IS NULL AND NOT portal_aviso_whats AND NOT c2s_aviso_whats
                     AND NOT ia_aviso_corretor_whats AND NOT ia_ativa AND form_token IS NULL)
       FROM public.lead_config WHERE organization_id IN (EL, VO)));
  SELECT count(*) INTO _n FROM public.lead_origens WHERE organization_id IN (EL, VO) AND token_hash IS NULL AND total = 0;
  PERFORM pg_temp.ok('config inicial: 5 origens zeradas em cada', _n = 10, _n::text);
  PERFORM pg_temp.ok('depois dela: POST no ZAP com qualquer token = token (401)', pg_temp.zap('qualquer_' || repeat('q', 40), 'D1', '15900008001') = 'token');
  PERFORM pg_temp.ok('depois dela: POST no C2S com qualquer token = token (401)', pg_temp.c2s('qualquer_' || repeat('q', 40), 'D2', '5515900008002', 'x@exemplo.test') = 'token');
  SELECT count(*) INTO _n FROM public.leads WHERE organization_id IN (EL, VO);
  PERFORM pg_temp.ok('depois dela: 0 leads nas duas', _n = 0, _n::text);
  SELECT count(*) INTO _n FROM public.lead_avisos_corretor WHERE organization_id IN (EL, VO);
  PERFORM pg_temp.ok('depois dela: 0 avisos na fila das duas', _n = 0, _n::text);
END $$;
