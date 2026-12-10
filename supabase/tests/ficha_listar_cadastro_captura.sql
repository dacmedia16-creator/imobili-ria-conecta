-- Foto da ficha_colaboradores_listar() na etapa atual (1 = antes, 2 = depois da migration, 3 = depois do
-- rollback). Guarda md5 do corpo, atributos e o retorno para admin e staff da imobiliária A fictícia.
-- Nada é impresso. Usado pelo run-ficha-listar-cadastro.sh entre as migrations.
INSERT INTO snap
SELECT (SELECT coalesce(max(etapa), 0) + 1 FROM snap), md5(p.prosrc), p.proconfig::text, p.provolatile, p.prosecdef,
       p.proacl::text, pg_get_userbyid(p.proowner),
       pg_temp.chama('a1000000-0000-4000-8000-000000000002'),
       pg_temp.chama('a1000000-0000-4000-8000-000000000001')
  FROM pg_proc p WHERE p.oid = 'public.ficha_colaboradores_listar()'::regprocedure;
