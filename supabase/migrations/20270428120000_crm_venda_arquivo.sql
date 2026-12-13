-- F2 Venda (t_6557f4c6). D3. Nenhum dado, etapa, fórmula ou regra de sale_id muda.
-- crm_mover delega a perda a lead_mudar_etapa; o Descartar do Reativo usa sua própria escrita.
-- lead_pega trava a linha e confere o escopo inclusive para gestor/TL (§6); o dono ainda pega o ativo.
-- lead_contatos e lead_ia_pode_ver são DEFINER e também precisam do filtro, além da RLS.
BEGIN;
-- soma-se (AND) ao recorte atual de imobiliária, responsáveis/equipe, módulo e Reativo
CREATE POLICY venda_arquivo_gestao ON public.leads AS RESTRICTIVE FOR SELECT TO authenticated
USING (funil <> 'venda' OR arquivado_em IS NULL OR (SELECT public.leads_gestor())
       OR (SELECT public.has_role(auth.uid(), 'team_leader'::public.app_role)));

-- Alterar somente os trechos abaixo das definições conferidas em 13/12. Falha fechada
-- se houver divergência antes ou depois (inclui atributos e search_path); mantém ACL e dono.
DO $f2$
DECLARE r record; d text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.lead_pega(uuid,uuid)'::regprocedure, '07ad0b21d852d70e7427ee96a85e06df', '34716e70a462ede5011093271526b6cb',
     $antes$     OR (_l.reativacao AND$antes$,
     $depois$     OR (_l.funil = 'venda' AND _l.arquivado_em IS NOT NULL AND NOT (public.leads_gestor() OR public.has_role(auth.uid(), 'team_leader'::public.app_role)))
     OR (_l.reativacao AND$depois$),
    ('public.lead_contatos(uuid[])'::regprocedure, 'dfa6a672edb180573639bb6ed8869add', '2db23d92d5e877fb45bdc580a1990416',
     $antes$     AND ((_gestor AND$antes$,
     $depois$     AND (l.funil <> 'venda' OR l.arquivado_em IS NULL OR _gestor
          OR public.has_role(auth.uid(), 'team_leader'::public.app_role))
     AND ((_gestor AND$depois$),
    ('public.lead_ia_pode_ver(uuid)'::regprocedure, '1714979223c4e926eb75e1070f1038d5', 'a24e227c9012b55ceef837838f95844e',
     $antes$       AND l.aceito_em IS NOT NULL$antes$,
     $depois$       AND (l.funil <> 'venda' OR l.arquivado_em IS NULL
            OR public.has_role(auth.uid(), 'team_leader'::public.app_role))
       AND l.aceito_em IS NOT NULL$depois$),
    ('public.lead_mudar_etapa(uuid,text,uuid,text)'::regprocedure, '4dbca670a381bba46690702474639468', 'f61b40250e49800115c6139cb1df4ee1',
     $antes$  IF _etapa IS NULL$antes$,
     $depois$  IF _l.funil = 'venda' AND _etapa = 'perdido' THEN
    RAISE EXCEPTION 'Use Arquivar' USING ERRCODE = '22023';
  END IF;
  IF _etapa IS NULL$depois$),
    ('public.lead_arquivar(uuid,uuid,text)'::regprocedure, 'f007a20be40c46dc629036d2adec041c', 'cd3751f935bced104eef660456817955',
     $antes$  IF NOT _gestor AND$antes$,
     $depois$  IF _l.funil = 'venda' AND public.has_role(_me, 'team_leader'::public.app_role) THEN
    _gestor := true;
  END IF;
  IF NOT _gestor AND$depois$),
    ('public.lead_desarquivar(uuid)'::regprocedure, 'a74a2a0f22e7dbc92115c93865e775b1', '01d678b843233986ad93b68a7179cc2c',
     $antes$  IF NOT public.leads_gestor() THEN$antes$,
     $depois$  IF NOT public.leads_gestor() AND NOT (public.has_role(_me, 'team_leader'::public.app_role) AND EXISTS (
    SELECT 1 FROM public.leads WHERE id = _lead AND organization_id = _org AND funil = 'venda'
      AND public.leads_ve_responsavel(responsavel_id) FOR UPDATE
  )) THEN$depois$)
  ) AS alteracoes(fn, origem, destino, antes, depois) LOOP
    d := pg_get_functiondef(r.fn);
    IF md5(d) IS DISTINCT FROM r.origem THEN RAISE EXCEPTION 'Origem divergente: %', r.fn; END IF;
    EXECUTE replace(d, r.antes, r.depois);
    IF md5(pg_get_functiondef(r.fn)) IS DISTINCT FROM r.destino THEN RAISE EXCEPTION 'Destino divergente: %', r.fn; END IF;
  END LOOP;
END $f2$;
COMMIT;
