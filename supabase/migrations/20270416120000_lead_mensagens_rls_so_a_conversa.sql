-- t_508dca89 (spec t_8ba2517e, F1) — Mensagens do lead lentas para TL e gestor (57014).
-- Mudança de DESEMPENHO, não de permissão: a política lead_mensagens_read deixa de usar IN (subconsulta solta, que
-- chamava lead_ia_pode_ver em TODAS as conversas visíveis) e passa a usar EXISTS correlacionado com a linha lida.
-- A subconsulta continua passando pela RLS de lead_conversas (fonte única da regra): org_isolation, zz_mt_modulo_leads,
-- zz_locacao_fora, zz_fotografo_fora e lead_conversas_read. Nada mais muda (funções, GRANTs, RESTRICTIVE, telas).
-- Reversão: docs/sql/rollback/20270416120000_lead_mensagens_rls_so_a_conversa.rollback.sql
BEGIN;

-- Portão: só troca a política se a base for a conhecida (texto original e políticas de lead_conversas presentes).
DO $$
DECLARE _q text;
BEGIN
  SELECT pg_get_expr(p.polqual, p.polrelid) INTO _q
    FROM pg_policy p WHERE p.polrelid = 'public.lead_mensagens'::regclass AND p.polname = 'lead_mensagens_read';
  IF _q IS DISTINCT FROM E'(conversa_id IN ( SELECT c.id\n   FROM lead_conversas c))' THEN
    RAISE EXCEPTION 'lead_mensagens_read diferente da original; migration abortada' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT count(*) FROM pg_policy p WHERE p.polrelid = 'public.lead_conversas'::regclass
        AND p.polname IN ('org_isolation', 'zz_mt_modulo_leads', 'lead_conversas_read')) <> 3 THEN
    RAISE EXCEPTION 'políticas de lead_conversas ausentes; migration abortada' USING ERRCODE = 'P0001';
  END IF;
END $$;

DROP POLICY IF EXISTS lead_mensagens_read ON public.lead_mensagens;
CREATE POLICY lead_mensagens_read ON public.lead_mensagens FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.lead_conversas c WHERE c.id = lead_mensagens.conversa_id));

COMMENT ON POLICY lead_mensagens_read ON public.lead_mensagens IS
  't_508dca89: mensagens seguem a conversa (EXISTS correlacionado; a RLS de lead_conversas decide quem vê).';

COMMIT;
