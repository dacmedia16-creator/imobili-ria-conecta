-- Só após validar novamente a matriz em laboratório. Reaplicar apenas o acesso da expansão.
BEGIN;
LOCK TABLE public.crm_venda_temperaturas IN ACCESS EXCLUSIVE MODE;
GRANT USAGE ON SCHEMA crm_venda_leitura TO authenticated;
GRANT EXECUTE ON FUNCTION crm_venda_privado.sessao(timestamptz), crm_venda_privado.simulado_liberado(uuid) TO authenticated;
GRANT SELECT ON crm_venda_leitura.sessao, crm_venda_leitura.recorte TO authenticated;
GRANT SELECT(lead_id,temperatura,revisao) ON public.crm_venda_temperaturas TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_venda_quadro(), public.crm_venda_quentes_por_corretor(text),
  public.crm_venda_temperatura_definir(uuid,text,bigint,timestamptz) TO authenticated;
COMMIT;
