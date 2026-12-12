-- Conferência do rollback (cartão t_419563a9). Roda pelo runner DEPOIS de migration -> rollback, na transação desfeita.
-- Falha fechada (RAISE 'P0001', o runner mostra só o SQLSTATE) se QUALQUER política das duas tabelas ou a RPC
-- venda_dados_pagamento (definição, grants, retorno, atributos) diferir do baseline gravado pela guarda ANTES da migration.
-- Não imprime nada.
DO $$
DECLARE _dif int;
BEGIN
  SELECT count(*) INTO _dif FROM (
    (SELECT tab, nome, h FROM base_pol
     EXCEPT
     SELECT p.polrelid::regclass::text, p.polname::text,
            md5(p.polcmd::text || '|' || p.polpermissive || '|' || p.polroles::text || '|' ||
                coalesce(pg_get_expr(p.polqual, p.polrelid), '') || '|' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''))
       FROM pg_policy p
      WHERE p.polrelid IN ('public.corretor_dados_pagamento'::regclass, 'public.sale_dados_pagamento'::regclass))
    UNION ALL
    (SELECT p.polrelid::regclass::text, p.polname::text,
            md5(p.polcmd::text || '|' || p.polpermissive || '|' || p.polroles::text || '|' ||
                coalesce(pg_get_expr(p.polqual, p.polrelid), '') || '|' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''))
       FROM pg_policy p
      WHERE p.polrelid IN ('public.corretor_dados_pagamento'::regclass, 'public.sale_dados_pagamento'::regclass)
     EXCEPT
     SELECT tab, nome, h FROM base_pol)) d;
  IF _dif <> 0 THEN RAISE EXCEPTION 'rollback: políticas diferentes do baseline' USING ERRCODE = 'P0001'; END IF;
  IF NOT EXISTS (
      SELECT 1 FROM pg_proc p JOIN base_fn b ON b.f = p.oid::regprocedure::text
       WHERE p.oid = 'public.venda_dados_pagamento(uuid)'::regprocedure
         AND md5(pg_get_functiondef(p.oid)) = b.def AND coalesce(p.proacl::text, '') = b.acl
         AND pg_get_function_result(p.oid) = b.res AND p.prosecdef = b.prosecdef
         AND p.provolatile = b.provolatile AND coalesce(p.proconfig::text, '') = b.cfg) THEN
    RAISE EXCEPTION 'rollback: RPC diferente do baseline' USING ERRCODE = 'P0001';
  END IF;
END $$;
