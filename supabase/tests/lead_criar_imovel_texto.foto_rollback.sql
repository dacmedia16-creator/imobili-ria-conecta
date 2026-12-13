-- Suíte lead_criar_imovel_texto (t_4ee24958): fotografia do catálogo logo DEPOIS do rollback ensaiado (o runner aplica
-- base -> migration -> rollback -> ESTE ARQUIVO -> migration de novo -> suíte, tudo numa transação desfeita).
INSERT INTO _foto
SELECT 'rollback', 'criar:args', string_agg(pg_get_function_identity_arguments(oid), ';') FROM pg_proc
 WHERE pronamespace = 'public'::regnamespace AND proname = 'lead_criar';
INSERT INTO _foto
SELECT 'rollback', x.k, x.v FROM pg_proc p, LATERAL (VALUES
  ('criar:md5', md5(pg_get_functiondef(p.oid))), ('criar:acl', pg_temp.acl(p.oid)),
  ('criar:cfg', p.proconfig::text), ('criar:secdef', p.prosecdef::text)) x(k, v)
 WHERE p.oid = to_regprocedure('public.lead_criar(text,text,text,text,text,uuid,uuid,text)');
INSERT INTO _foto VALUES ('rollback', 'vizinhos', pg_temp.vizinhos()), ('rollback', 'coluna', pg_temp.coluna());
