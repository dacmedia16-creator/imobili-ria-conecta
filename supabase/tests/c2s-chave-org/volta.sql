-- t_15752e22: roda DEPOIS do rollback e ANTES de reaplicar a migration (ensaio aplica → reverte → aplica).
INSERT INTO ensaio SELECT 'rollback: painel de volta ao corpo da F1 (md5)',
  md5(pg_get_functiondef('public.lead_origens_painel()'::regprocedure)) = '6cbb36f7e43145641bdd969fdb6df1cd';
INSERT INTO ensaio SELECT 'rollback: funções novas removidas',
  NOT EXISTS (SELECT FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN
     ('lead_c2s_chave_gravar', 'lead_c2s_chave_remover', 'lead_c2s_chave_status', 'lead_c2s_chave_obter', 'lead_c2s_chave_da_org',
      'lead_c2s_token_definir', 'lead_c2s_assinatura_registrar', 'lead_c2s_chave_autorizar', 'lead_c2s_ator_admin'));
INSERT INTO ensaio SELECT 'rollback: parte 1 não apaga colunas nem auditoria',
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'lead_config'
      AND column_name IN ('c2s_api_secret_id', 'c2s_api_set_at', 'c2s_api_set_por', 'c2s_chave_servidor', 'c2s_api_invalida',
                          'c2s_assinaturas', 'c2s_assinado_em')) = 7
  AND to_regclass('public.lead_c2s_chave_log') IS NOT NULL
  AND (SELECT c2s_chave_servidor FROM public.lead_config WHERE organization_id = md5('c2schave:u')::uuid);
