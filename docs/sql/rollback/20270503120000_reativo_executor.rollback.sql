-- Retirada da F2a sem abrir nada. Mantém: trava da fila comum (barrado), selo, membros, reservas,
-- respostas conciliadas e histórico. Não restaura nenhuma versão do legado capaz de enviar primeiras.
-- O executor continua chamando lead_reativo_saida; com executor_pronto()=false toda primeira da
-- Reativação da Única volta "sem autorização" (zero transporte) e as demais imobiliárias seguem iguais.
-- Reaplicar a migration 20270503120000 é idempotente.
BEGIN;
CREATE OR REPLACE FUNCTION reativo_lote.executor_pronto() RETURNS boolean LANGUAGE sql SET search_path='' AS $$SELECT false$$;
REVOKE ALL ON FUNCTION reativo_lote.executor_pronto() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.lead_reativo_conciliar(uuid, text, text, timestamptz),
  public.lead_reativo_preparo_falhou(text) FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
