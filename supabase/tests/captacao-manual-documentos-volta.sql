-- Intercalar entre rollback e reaplicação no kit, no mesmo banco de teste.
RESET ROLE;
DO $$ BEGIN
  IF to_regprocedure('public.exclusive_documentos_faltantes(uuid)') IS NOT NULL
    OR (SELECT count(*) FROM definicoes d JOIN pg_proc p USING (oid)
        WHERE d.corpo=md5(pg_get_functiondef(p.oid)) AND d.atributos=to_jsonb(p)-'prosrc') <> 3
    OR NOT (SELECT caps=(SELECT jsonb_agg(c ORDER BY id) FROM public.exclusive_captures c)
               AND docs=(SELECT jsonb_agg(d ORDER BY id) FROM public.exclusive_documents d)
               AND hist=(SELECT jsonb_agg(h ORDER BY id) FROM public.exclusive_history h) FROM antes) IS TRUE
  THEN RAISE EXCEPTION 'Reversão incompleta'; END IF;
END $$;
SET LOCAL ROLE postgres;
