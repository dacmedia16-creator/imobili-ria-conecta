-- Rollback de 20270114120000_leads_c2s_aviso_limpo (t_18e7051f): volta o texto antigo do aviso C2S
-- (corpo idêntico ao de 20270102120000_leads_c2s.sql) e apaga os 4 helpers novos. Não mexe em lead, fila nem chave.
BEGIN;

CREATE OR REPLACE FUNCTION public.lead_c2s_aviso_texto(_lead uuid, _transferido boolean)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT left(concat_ws(E'\n',
    coalesce(public.lead_ia_org_nome(l.organization_id) || ': ', '')
      || CASE WHEN _transferido THEN 'um lead do C2S foi transferido para você.' ELSE 'novo lead do C2S para você.' END,
    'Cliente: ' || coalesce(nullif(btrim(l.nome), ''), 'sem nome'),
    'Telefone: ' || coalesce(public.lead_aviso_telefone_txt(l.telefone), 'não informado'),
    CASE WHEN l.telefone IS NULL AND l.email IS NOT NULL THEN 'E-mail: ' || l.email END,
    'Imóvel: ' || coalesce(nullif(concat_ws(' · ', 'ref. ' || nullif(btrim(l.anuncio_codigo), ''), nullif(btrim(l.imovel_interesse), '')), ''),
                           'não informado no C2S'),
    'Histórico: ' || coalesce(nullif(btrim(l.historico), ''), 'sem mensagens no C2S'),
    'O lead já está em Meus leads no ADM, sem prazo de aceite.'), 2000)
  FROM (SELECT x.*, CASE WHEN x.mensagem LIKE 'Imóvel: %' THEN
                           CASE WHEN strpos(x.mensagem, E'\n') > 0
                                THEN nullif(btrim(substr(x.mensagem, strpos(x.mensagem, E'\n') + 1)), '') END
                         ELSE x.mensagem END AS historico
          FROM public.leads x WHERE x.id = _lead) l
$function$;
REVOKE ALL ON FUNCTION public.lead_c2s_aviso_texto(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lead_c2s_aviso_texto(uuid, boolean) TO service_role;

DROP FUNCTION IF EXISTS public.lead_c2s_msg_cliente(text);
DROP FUNCTION IF EXISTS public.lead_c2s_uf(text);
DROP FUNCTION IF EXISTS public.lead_c2s_valor_txt(text);
DROP FUNCTION IF EXISTS public.lead_c2s_html_txt(text);

COMMIT;
