-- ROLLBACK da migration 20270308120000_crm_contato_feito (t_32c9eb41, SPEC t_cdb7bcae).
-- CHECK antigo = o de produção lido em 07/12/2026 (15 tipos, md5 do pg_get_constraintdef
-- ee13a34e163a9c2b6eaddd0a6023420b). ABORTA se já houver histórico do novo tipo: não apaga evento sem decisão de Denis.
-- crm_proximo_contato não foi tocada pela migration (md5 fe948123163fa67476f9f231d824bad8), então não é recriada aqui.
-- Reverter só o código (PR) é seguro mesmo com a migration aplicada.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.lead_eventos WHERE tipo = 'contato_feito') THEN
    RAISE EXCEPTION 'Existem eventos contato_feito: nao apaga historico sem decisao de Denis';
  END IF;
END $$;
DROP FUNCTION IF EXISTS public.crm_contato_feito(uuid, text, text, date, text, date);
ALTER TABLE public.lead_eventos DROP CONSTRAINT lead_eventos_tipo_check;
ALTER TABLE public.lead_eventos ADD CONSTRAINT lead_eventos_tipo_check
  CHECK (tipo IN ('criado', 'etapa', 'atribuido', 'nota', 'vinculo', 'aceite', 'devolvido_banco',
                  'redistribuido', 'ligacao', 'ia', 'proximo_contato', 'convertido', 'funil',
                  'arquivado', 'desarquivado'));
DELETE FROM supabase_migrations.schema_migrations WHERE version = '20270308120000';
COMMIT;
