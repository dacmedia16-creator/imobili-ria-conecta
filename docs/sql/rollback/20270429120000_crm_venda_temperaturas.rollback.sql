-- Após retirar as telas consumidoras. Suspender sem remover dados, versões ou RLS.
BEGIN;
LOCK TABLE public.crm_venda_temperaturas IN ACCESS EXCLUSIVE MODE;
REVOKE EXECUTE ON FUNCTION public.crm_venda_quadro(), public.crm_venda_quentes_por_corretor(text),
  public.crm_venda_temperatura_definir(uuid,text,bigint,timestamptz) FROM authenticated;
REVOKE SELECT(lead_id,temperatura,revisao) ON public.crm_venda_temperaturas FROM authenticated;
REVOKE SELECT ON crm_venda_leitura.sessao, crm_venda_leitura.recorte FROM authenticated;
REVOKE EXECUTE ON FUNCTION crm_venda_privado.sessao(timestamptz), crm_venda_privado.simulado_liberado(uuid) FROM authenticated;
REVOKE USAGE ON SCHEMA crm_venda_leitura FROM authenticated;
COMMIT;
