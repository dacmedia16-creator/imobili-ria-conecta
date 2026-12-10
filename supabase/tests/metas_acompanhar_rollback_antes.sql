-- Suíte metas_acompanhar.sql (t_adae31fd), passo "antes do rollback": roda como postgres DEPOIS da migration
-- 20270415120000 e ANTES do rollback. Não imprime nada.
-- Foto = md5 do catálogo do schema public SEM a função nova (funções, tabelas, policies, ACL) + md5/contagem de
-- metas_quadro_ajuste (que o rollback não pode tocar) + md5 de todas as tabelas do public.
CREATE FUNCTION pg_temp.acomp_md5_catalogo() RETURNS text LANGUAGE sql AS $$
  SELECT md5(
    coalesce((SELECT string_agg(p.oid::regprocedure::text || ':' || p.prosecdef::text || ':'
                                || coalesce(p.proconfig::text, '') || ':' || coalesce(p.proacl::text, '') || ':'
                                || md5(p.prosrc), ',' ORDER BY p.oid::regprocedure::text)
                FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
                 AND p.proname <> 'metas_acompanhar_andamento'), '') || '#' ||
    coalesce((SELECT string_agg(c.relname || ':' || c.relkind::text || ':' || c.relrowsecurity::text || ':'
                                || coalesce(c.relacl::text, ''), ',' ORDER BY c.relname)
                FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace), '') || '#' ||
    coalesce((SELECT string_agg(pl.tablename || ':' || pl.policyname || ':' || coalesce(pl.qual, '') || ':'
                                || coalesce(pl.with_check, ''), ',' ORDER BY pl.tablename, pl.policyname)
                FROM pg_policies pl WHERE pl.schemaname = 'public'), ''))
$$;
CREATE FUNCTION pg_temp.acomp_md5_dados() RETURNS text LANGUAGE plpgsql AS $$
DECLARE t record; h text; acc text := '';
BEGIN
  FOR t IN SELECT c.oid::regclass AS rel FROM pg_class c
            WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') ORDER BY c.relname LOOP
    EXECUTE format('SELECT md5(coalesce(string_agg(x::text, ''|'' ORDER BY x::text), '''')) FROM %s x', t.rel) INTO h;
    acc := acc || t.rel::text || '=' || h || ';';
  END LOOP;
  RETURN md5(acc);
END $$;
CREATE FUNCTION pg_temp.acomp_ajuste() RETURNS text LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM public.metas_quadro_ajuste)::text || '/'
      || md5(coalesce((SELECT string_agg(a::text, '|' ORDER BY a.id) FROM public.metas_quadro_ajuste a), '')) $$;
CREATE TEMP TABLE acomp_foto(etapa text PRIMARY KEY, catalogo text, dados text, ajuste text, funcao_existe bool);
INSERT INTO acomp_foto VALUES ('antes', pg_temp.acomp_md5_catalogo(), pg_temp.acomp_md5_dados(), pg_temp.acomp_ajuste(),
  to_regprocedure('public.metas_acompanhar_andamento(uuid)') IS NOT NULL);
