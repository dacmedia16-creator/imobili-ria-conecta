-- SÓ no clone vazio do preparador (supabase_admin): retire os grants padrão
-- da imagem ANTES de restaurar as entradas ACL public do dump (inclui colunas).
BEGIN;
REVOKE ALL ON public.leads, public.lead_eventos FROM anon, authenticated, PUBLIC;
DO $$ DECLARE f regprocedure; BEGIN
  FOR f IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='public'::regnamespace
    AND proname IN ('lead_arquivar','lead_desarquivar','lead_mudar_etapa','crm_mover',
      'lead_pega','lead_arquivados_reativacao','lead_ia_pode_ver','lead_contatos','lead_reativo_descartar')
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO postgres',f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon, authenticated, PUBLIC',f);
  END LOOP;
END $$;
COMMIT;
