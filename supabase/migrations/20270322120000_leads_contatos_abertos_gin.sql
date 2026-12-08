-- t_2dc48306 (diagnóstico t_09c7e56e): Reativação Victoria parada desde 07/12/2026 14h10 SP.
-- lead_aquecer_preparar_chips passou de 8 s (statement_timeout do authenticator → erro 57014) por causa
-- da trava "outro lead aberto com o mesmo telefone", que calculava lead_ia_contatos() sem índice.
-- Só cria um índice; nenhum dado, função, regra ou limite muda. lead_ia_contatos é IMMUTABLE.
-- Produção: aplicado em 08/12/2026 com CREATE INDEX CONCURRENTLY (fora de transação); aqui fica a forma
-- comum, idempotente (tabela pequena, ~1,3 mil linhas), para homolog/ambientes novos.
-- Medido em produção (ensaio desfeito, mesmo papel): 13,3 s → 2,0 s, mesmos 3 preparados.
-- Reversão: docs/sql/rollback/20270322120000_leads_contatos_abertos_gin.rollback.sql
CREATE INDEX IF NOT EXISTS leads_contatos_abertos_gin ON public.leads
  USING gin (public.lead_ia_contatos(telefone, NULL))
  WHERE etapa NOT IN ('ganho','perdido') AND telefone IS NOT NULL;
