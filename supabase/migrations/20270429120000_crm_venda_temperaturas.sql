-- Venda: decisão manual do responsável. Não atualiza atendimento nem importa dados de portal.
BEGIN;
CREATE TABLE public.crm_venda_temperaturas (
  lead_id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  temperatura text CHECK (temperatura IN ('quente','morno','frio')),
  revisao bigint NOT NULL CHECK (revisao BETWEEN 1 AND 9007199254740991),
  FOREIGN KEY (lead_id, organization_id) REFERENCES public.leads(id, organization_id) ON DELETE CASCADE
);
ALTER TABLE public.crm_venda_temperaturas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_venda_temperaturas FROM PUBLIC, anon, authenticated, service_role;

-- Apenas as views INVOKER (fora da API) têm os nomes dos predicados já resolvidos.
-- Sem USAGE no schema dos predicados; nenhum deles lista leads ou aceita identidade do cliente.
CREATE SCHEMA crm_venda_privado;
CREATE SCHEMA crm_venda_leitura;
REVOKE ALL ON SCHEMA crm_venda_privado, crm_venda_leitura FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION crm_venda_privado.sessao(_agora timestamptz, OUT pessoal boolean, OUT gestao boolean, OUT corretor boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  u uuid := auth.uid(); org uuid := public.current_org_id();
  sid uuid := nullif(auth.jwt()->>'session_id','')::uuid;
  exp numeric := (auth.jwt()->>'exp')::numeric;
  como boolean := false;
BEGIN
  pessoal := false; gestao := false; corretor := false;
  IF u IS NULL OR org IS NULL OR exp <= extract(epoch FROM _agora)
     OR public.is_active_user(u) IS NOT TRUE OR public.crm_enabled() IS NOT TRUE
     OR NOT EXISTS (SELECT FROM public.organization_members m JOIN public.profiles p ON p.id=m.user_id
                    JOIN public.organizations o ON o.id=m.organization_id
                    WHERE m.organization_id=org AND m.user_id=u AND m.ativo AND p.ativo AND o.status='ativa')
  THEN RETURN; END IF;
  IF sid IS NOT NULL THEN
    IF NOT EXISTS (SELECT FROM auth.sessions s WHERE s.id=sid AND s.user_id=u
                   AND (s.not_after IS NULL OR s.not_after>_agora)) THEN RETURN; END IF;
    SELECT true INTO como FROM public.operational_impersonation_sessions i WHERE i.auth_session_id=sid;
    IF como AND NOT EXISTS (SELECT FROM public.operational_impersonation_sessions i
        WHERE i.auth_session_id=sid AND i.target_user_id=u AND i.organization_id=org
          AND public.impersonation_sessao_vigente(i)) THEN RETURN; END IF;
  END IF;
  -- O contexto de plataforma sintetiza papéis em has_role. Não usá-lo como atendimento real.
  IF public.mt_pc_context_org() IS NOT NULL THEN RETURN; END IF;
  gestao := (public.leads_gestor() OR public.has_role(u,'team_leader')) IS TRUE;
  SELECT EXISTS (SELECT FROM public.user_roles r WHERE r.user_id=u AND r.organization_id=org AND r.role='corretor')
    INTO corretor;
  pessoal := gestao OR corretor;
  corretor := corretor AND como IS NOT TRUE AND public.lead_pode_ser_responsavel(u,org) IS TRUE;
END $$;

-- A página da Reativação excetua simulados. O quadro os preserva, mas lead_pega
-- não admite edição enquanto reservados. Não conceder a coluna de distribuição.
CREATE FUNCTION crm_venda_privado.simulado_liberado(_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM public.leads l WHERE l.id=_id AND l.organization_id=public.current_org_id()
    AND l.responsavel_id=auth.uid() AND l.simulado AND l.reativo_distribuido_em IS NOT NULL)
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA crm_venda_privado FROM PUBLIC, anon, authenticated, service_role;
CREATE VIEW crm_venda_leitura.sessao WITH (security_invoker=true,security_barrier=true) AS
  -- Mesmo instante em todas as avaliações da RLS e do corpo da leitura.
  SELECT pessoal,gestao,corretor FROM crm_venda_privado.sessao(statement_timestamp());

-- P ∪ G, sempre após RLS. Nenhum dado do cartão na view. O banco só entra no próprio P.
CREATE VIEW crm_venda_leitura.recorte WITH (security_invoker=true,security_barrier=true) AS
  SELECT l.id, l.responsavel_id=auth.uid() AS proprio,
    (s.gestao AND l.no_banco_desde IS NULL) AS painel,
    (s.corretor AND l.responsavel_id=auth.uid() AND l.no_banco_desde IS NULL
      AND l.aceito_em IS NOT NULL AND l.etapa NOT IN ('ganho','perdido')
      AND CASE WHEN l.simulado AND l.reativacao THEN crm_venda_privado.simulado_liberado(l.id) ELSE true END
    ) AS pode_classificar
  FROM public.leads l CROSS JOIN crm_venda_leitura.sessao s
  WHERE s.pessoal AND l.organization_id=(SELECT public.current_org_id()) AND l.funil='venda'
    AND l.arquivado_em IS NULL AND l.responsavel_id IS NOT NULL
    AND (l.responsavel_id=(SELECT auth.uid()) OR (s.gestao AND l.no_banco_desde IS NULL))
    AND l.id NOT IN (SELECT (x->>'id')::uuid FROM jsonb_array_elements(
      CASE WHEN public.lead_reativo_sou_dono() THEN public.lead_reativo_pagina() ELSE '[]'::jsonb END) x);
REVOKE ALL ON crm_venda_leitura.sessao, crm_venda_leitura.recorte FROM PUBLIC, anon, authenticated, service_role;
CREATE POLICY venda_visivel ON public.crm_venda_temperaturas FOR SELECT TO authenticated USING (
  organization_id=(SELECT public.current_org_id()) AND lead_id IN (SELECT id FROM crm_venda_leitura.recorte)
);

CREATE FUNCTION public.crm_venda_quadro() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' SET timezone='UTC' AS $$
DECLARE
  inicio timestamptz:=clock_timestamp(); resposta jsonb;
  log_base jsonb:=jsonb_build_object('operacao','crm_venda_quadro','id',gen_random_uuid(),'org',public.current_org_id());
BEGIN
  RAISE LOG '%', log_base || '{"resultado":"inicio","ms":0}'::jsonb;
  IF (SELECT pessoal FROM crm_venda_leitura.sessao) IS NOT TRUE THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  SELECT jsonb_build_object('hoje_sp',public.crm_hoje(),'total',count(*),
    'itens',coalesce(jsonb_agg(i ORDER BY i.created_at DESC,i.id),'[]')) INTO resposta
  FROM (
    SELECT l.id,l.nome,l.origem,l.mensagem,l.etapa,l.etapa_em,l.responsavel_id,l.atribuido_em,
      l.capture_id,l.captador_id,l.motivo_perda_id,l.motivo_perda_obs,l.created_at,l.updated_at,
      l.aceito_em,l.ultima_interacao_em,l.no_banco_desde,l.simulado,l.anuncio_codigo,l.anuncio_portal_id,
      l.portal_tipo,l.portal_temperatura,l.portal_transacao,l.funil,l.proximo_contato_em,l.proximo_contato_motivo,
      l.sale_id,l.capture_convertida_id,l.convertido_em,l.arquivado_em,l.imovel_interesse,
      t.temperatura,coalesce(t.revisao,0) AS revisao,r.pode_classificar
    FROM crm_venda_leitura.recorte r JOIN public.leads l ON l.id=r.id
    LEFT JOIN public.crm_venda_temperaturas t ON t.lead_id=l.id
    WHERE r.proprio AND l.responsavel_id=auth.uid()
  ) i;
  RAISE LOG '%', log_base || jsonb_build_object('resultado','ok','codigo','00000','ms',extract(epoch FROM clock_timestamp()-inicio)*1000);
  RETURN resposta;
EXCEPTION WHEN OTHERS THEN
  RAISE LOG '%', log_base || jsonb_build_object('resultado','erro','codigo',SQLSTATE,'ms',extract(epoch FROM clock_timestamp()-inicio)*1000);
  RAISE;
END $$;

CREATE FUNCTION public.crm_venda_quentes_por_corretor(_transacao text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  inicio timestamptz:=clock_timestamp(); resposta jsonb; hoje date;
  log_base jsonb:=jsonb_build_object('operacao','crm_venda_quentes_por_corretor','id',gen_random_uuid(),'org',public.current_org_id());
BEGIN
  RAISE LOG '%', log_base || '{"resultado":"inicio","ms":0}'::jsonb;
  IF (SELECT gestao FROM crm_venda_leitura.sessao) IS NOT TRUE THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  IF _transacao IS NULL OR _transacao NOT IN ('todos','venda') THEN
    RAISE EXCEPTION 'Transação inválida' USING ERRCODE='22023';
  END IF;
  hoje:=public.crm_hoje();
  SELECT jsonb_build_object('hoje_sp',hoje,'total_grupos',count(*),
    'grupos',coalesce(jsonb_agg(g ORDER BY g.responsavel_id),'[]')) INTO resposta
  FROM (
    SELECT l.responsavel_id,count(t.lead_id) AS quentes,
      count(t.lead_id) FILTER (WHERE l.etapa NOT IN ('ganho','perdido') AND l.proximo_contato_em<hoje) AS atrasados_quentes,
      count(t.lead_id) FILTER (WHERE l.etapa NOT IN ('ganho','perdido') AND l.proximo_contato_em IS NULL) AS sem_proximo_quentes
    FROM crm_venda_leitura.recorte r JOIN public.leads l ON l.id=r.id
    LEFT JOIN public.crm_venda_temperaturas t ON t.lead_id=l.id AND t.temperatura='quente'
    WHERE r.painel AND (_transacao='todos' OR l.portal_transacao IS DISTINCT FROM 'aluguel')
    GROUP BY l.responsavel_id
  ) g;
  RAISE LOG '%', log_base || jsonb_build_object('resultado','ok','codigo','00000','ms',extract(epoch FROM clock_timestamp()-inicio)*1000);
  RETURN resposta;
EXCEPTION WHEN OTHERS THEN
  RAISE LOG '%', log_base || jsonb_build_object('resultado','erro','codigo',SQLSTATE,'ms',extract(epoch FROM clock_timestamp()-inicio)*1000);
  RAISE;
END $$;

CREATE FUNCTION public.crm_venda_temperatura_definir(_lead uuid, _temperatura text, _revisao bigint, _atribuido_em timestamptz)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  inicio timestamptz:=clock_timestamp(); org uuid:=public.current_org_id(); u uuid:=auth.uid();
  log_base jsonb:=jsonb_build_object('operacao','crm_venda_temperatura_definir','id',gen_random_uuid(),'org',org);
  l public.leads; anterior text; versao bigint;
BEGIN
  RAISE LOG '%', log_base || '{"resultado":"inicio","ms":0}'::jsonb;
  IF _lead IS NULL OR _temperatura NOT IN ('quente','morno','frio') OR _revisao IS NULL
     OR _revisao NOT BETWEEN 0 AND 9007199254740991 OR NOT isfinite(_atribuido_em) THEN
    RAISE EXCEPTION 'Entrada inválida' USING ERRCODE='22023';
  END IF;
  -- Também drena W durante a suspensão; recusar chamadas enfileiradas antes do REVOKE.
  LOCK TABLE public.crm_venda_temperaturas IN ROW EXCLUSIVE MODE;
  IF NOT has_function_privilege('authenticated','public.crm_venda_temperatura_definir(uuid,text,bigint,timestamptz)','execute')
     OR (SELECT corretor FROM crm_venda_privado.sessao(clock_timestamp())) IS NOT TRUE THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  BEGIN
    l:=public.lead_pega(_lead,org); -- FOR UPDATE, inclusive quando ainda não há marca
  EXCEPTION WHEN no_data_found THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END;
  -- mt_ctx_org memoriza por statement. A espera pode ter invalidado até a imobiliária.
  PERFORM set_config('mt.ctx','',true);
  IF u IS NULL OR u IS DISTINCT FROM auth.uid() OR org IS DISTINCT FROM public.current_org_id()
     OR (SELECT corretor FROM crm_venda_privado.sessao(clock_timestamp())) IS NOT TRUE
     OR l.responsavel_id IS DISTINCT FROM u OR l.organization_id IS DISTINCT FROM org
     OR l.funil IS DISTINCT FROM 'venda' OR l.aceito_em IS NULL OR l.no_banco_desde IS NOT NULL
     OR l.arquivado_em IS NOT NULL OR l.etapa IS NULL OR l.etapa IN ('ganho','perdido') THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
  SELECT t.temperatura,t.revisao INTO anterior,versao FROM public.crm_venda_temperaturas t
    WHERE t.lead_id=_lead AND t.organization_id=org;
  versao:=coalesce(versao,0);
  IF l.atribuido_em IS DISTINCT FROM _atribuido_em OR versao<>_revisao THEN
    RAISE EXCEPTION 'Este lead mudou' USING ERRCODE='40001';
  END IF;
  IF anterior IS DISTINCT FROM _temperatura THEN
    versao:=versao+1;
    INSERT INTO public.crm_venda_temperaturas(lead_id,organization_id,temperatura,revisao)
      VALUES(_lead,org,_temperatura,versao)
    ON CONFLICT (lead_id) DO UPDATE SET temperatura=excluded.temperatura,revisao=excluded.revisao;
  END IF;
  RAISE LOG '%', log_base || jsonb_build_object('resultado','ok','codigo','00000','ms',extract(epoch FROM clock_timestamp()-inicio)*1000);
  RETURN jsonb_build_object('lead_id',_lead,'temperatura',_temperatura,'revisao',versao);
EXCEPTION WHEN OTHERS THEN
  RAISE LOG '%', log_base || jsonb_build_object('resultado','erro','codigo',SQLSTATE,'ms',extract(epoch FROM clock_timestamp()-inicio)*1000);
  RAISE;
END $$;

REVOKE ALL ON FUNCTION public.crm_venda_quadro(), public.crm_venda_quentes_por_corretor(text),
  public.crm_venda_temperatura_definir(uuid,text,bigint,timestamptz) FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA crm_venda_leitura TO authenticated;
GRANT EXECUTE ON FUNCTION crm_venda_privado.sessao(timestamptz), crm_venda_privado.simulado_liberado(uuid) TO authenticated;
GRANT SELECT ON crm_venda_leitura.sessao, crm_venda_leitura.recorte TO authenticated;
GRANT SELECT(lead_id,temperatura,revisao) ON public.crm_venda_temperaturas TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_venda_quadro(), public.crm_venda_quentes_por_corretor(text),
  public.crm_venda_temperatura_definir(uuid,text,bigint,timestamptz) TO authenticated;
COMMIT;
