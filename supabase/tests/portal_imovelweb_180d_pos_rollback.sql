-- Suíte portal_imovelweb_180d (t_dc641893), regra 11: roda logo DEPOIS do rollback (com a tabela povoada nas colunas
-- novas) e ANTES de reaplicar a migration. Compara com o baseline gravado pela guarda (antes da migration):
-- portal_ingest (mesmo OID = sem DROP; md5 do corpo = produção; atributos; 1 só versão), portal_mark_failed, políticas,
-- colunas, constraints e ACL da tabela, linha antiga e os 30 dias da semana povoada. Falha FECHADA: diferença = P0001.
DO $$
DECLARE b base%ROWTYPE; _ok boolean;
BEGIN
  SELECT * INTO b FROM base;
  _ok := b.ingest_oid = 'public.portal_ingest(uuid,text,date,text,jsonb,integer,timestamptz)'::regprocedure::oid
    AND b.ingest_md5 = (SELECT md5(pg_get_functiondef(b.ingest_oid)))
    AND b.ingest_attrs = (SELECT concat_ws('|', pg_get_function_identity_arguments(p.oid), pg_get_function_result(p.oid),
          p.prosecdef, p.provolatile, coalesce(p.proconfig::text, ''), coalesce(p.proacl::text, ''),
          p.proowner::regrole::text, p.prolang, p.proisstrict, p.proparallel) FROM pg_proc p WHERE p.oid = b.ingest_oid)
    AND b.ingest_sobrecargas = (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public' AND p.proname = 'portal_ingest')
    AND b.mark_failed = (SELECT md5(pg_get_functiondef(p.oid)) || '|' || coalesce(p.proacl::text, '') || '|' ||
          coalesce(p.proconfig::text, '') FROM pg_proc p WHERE p.oid = 'public.portal_mark_failed(uuid,text,date,text)'::regprocedure)
    AND b.politicas = (SELECT md5(string_agg(c.relname || '.' || p.polname || '|' || p.polcmd::text || '|' ||
          p.polpermissive || '|' || p.polroles::text || '|' || coalesce(pg_get_expr(p.polqual, p.polrelid), '') || '|' ||
          coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''), E'\n' ORDER BY c.relname, p.polname))
          FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
         WHERE p.polrelid IN ('public.portal_listing_snapshots'::regclass, 'public.portal_collection_runs'::regclass))
    AND b.colunas = (SELECT md5(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' ||
          a.attnotnull || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), ''), ',' ORDER BY a.attnum))
          FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
         WHERE a.attrelid = 'public.portal_listing_snapshots'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
    AND b.constraints = (SELECT md5(string_agg(conname || ':' || pg_get_constraintdef(oid), ',' ORDER BY conname))
          FROM pg_constraint WHERE conrelid = 'public.portal_listing_snapshots'::regclass)
    AND b.tab_acl = (SELECT coalesce(relacl::text, '') FROM pg_class WHERE oid = 'public.portal_listing_snapshots'::regclass)
    AND b.linha_antiga = (SELECT md5(string_agg(concat_ws('|', listing_code, external_id, broker_id, window_kind,
          window_from, window_to, impressions, views, contacts, contacts_detail, error), ';' ORDER BY listing_code))
          FROM public.portal_listing_snapshots WHERE organization_id = pg_temp.id('A') AND collected_on = '2026-01-05')
    -- semana povoada: o rollback só tira as colunas novas; os 30 dias continuam.
    AND (SELECT string_agg(listing_code || ':' || views || ':' || contacts || ':' || impressions, ',' ORDER BY listing_code)
           FROM public.portal_listing_snapshots WHERE organization_id = pg_temp.id('A') AND collected_on = '2026-01-26')
        = '639990001-1:7:1:70,639990001-2:3:0:30';
  PERFORM pg_temp.ok(_ok, 'rollback devolve tabela e função ao original');
  IF NOT coalesce(_ok, false) THEN
    RAISE EXCEPTION 'rollback não devolveu o estado original' USING ERRCODE = 'P0001';
  END IF;
END $$;
