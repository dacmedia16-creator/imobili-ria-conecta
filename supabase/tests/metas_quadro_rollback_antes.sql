-- Ensaio do rollback da migration 20270328130000 (t_9c25788e), passo 1: fotografia ANTES da migration.
-- Roda como postgres, depois do fixture e antes da migration. Não imprime nada.
-- Foto = md5 do conteúdo de TODAS as tabelas do schema public + md5 do catálogo (funções, tabelas, policies, ACL).
CREATE FUNCTION pg_temp.rb_md5_dados() RETURNS text LANGUAGE plpgsql AS $$
DECLARE t record; h text; acc text := '';
BEGIN
  FOR t IN SELECT c.oid::regclass AS rel FROM pg_class c
            WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
              AND c.relname NOT IN ('metas_quadro_ajuste', 'metas_quadro_historico')
            ORDER BY c.relname LOOP
    EXECUTE format('SELECT md5(coalesce(string_agg(x::text, ''|'' ORDER BY x::text), '''')) FROM %s x', t.rel) INTO h;
    acc := acc || t.rel::text || '=' || h || ';';
  END LOOP;
  RETURN md5(acc);
END $$;
CREATE FUNCTION pg_temp.rb_md5_catalogo() RETURNS text LANGUAGE sql AS $$
  SELECT md5(
    coalesce((SELECT string_agg(p.oid::regprocedure::text || ':' || p.prosecdef::text || ':'
                                || coalesce(p.proconfig::text, '') || ':' || coalesce(p.proacl::text, '') || ':'
                                || md5(p.prosrc), ',' ORDER BY p.oid::regprocedure::text)
                FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace), '') || '#' ||
    coalesce((SELECT string_agg(c.relname || ':' || c.relkind::text || ':' || c.relrowsecurity::text || ':'
                                || coalesce(c.relacl::text, ''), ',' ORDER BY c.relname)
                FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace), '') || '#' ||
    coalesce((SELECT string_agg(pl.tablename || ':' || pl.policyname || ':' || coalesce(pl.qual, '') || ':'
                                || coalesce(pl.with_check, ''), ',' ORDER BY pl.tablename, pl.policyname)
                FROM pg_policies pl WHERE pl.schemaname = 'public'), ''))
$$;
CREATE TEMP TABLE rb_foto(etapa text PRIMARY KEY, dados text, catalogo text, ajustes int, historicos int);
INSERT INTO rb_foto VALUES ('antes', pg_temp.rb_md5_dados(), pg_temp.rb_md5_catalogo(), NULL, NULL);
