-- Rollback de 20270302120000_crm_novo_lead_corretor (t_b9bc4578 + t_bfdac791): volta ao corpo de PRODUÇÃO de 07/12/2026
-- (pg_get_functiondef) as DUAS funções da migration:
--   public.lead_criar       md5 3a5eb5eccd84e80ddc2fda359714e45b
--   public.lead_ia_iniciar  md5 bada19eed4282c10c419d751374f1b1e
-- SECURITY DEFINER e search_path '' mantidos; ACL preservada pelo CREATE OR REPLACE.
-- Leads já cadastrados por corretores continuam existindo, com o autor como responsável e sem_prazo = true (dado
-- legítimo; não entram na IA retroativamente, porque o gatilho só age no INSERT).
BEGIN;

CREATE OR REPLACE FUNCTION public.lead_criar(_nome text, _telefone text, _email text, _origem text, _mensagem text DEFAULT NULL::text, _capture_id uuid DEFAULT NULL::uuid, _responsavel_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.lead_ctx(); _me uuid := auth.uid(); _id uuid; _prazo integer;
BEGIN
  IF NOT public.leads_gestor() THEN
    RAISE EXCEPTION 'Apenas gestor ou administrador cadastra lead' USING ERRCODE = '42501';
  END IF;
  IF _responsavel_id IS NOT NULL AND NOT public.lead_pode_ser_responsavel(_responsavel_id, _org) THEN
    RAISE EXCEPTION 'Responsavel invalido' USING ERRCODE = '22023';
  END IF;
  _id := public.lead_inserir(_org, _nome, _telefone, _email, _origem, _mensagem, _capture_id, _me, false, NULL, NULL);
  IF _responsavel_id IS NOT NULL THEN
    -- tentativas = 1: se não aceitar, vai para o rodízio (o captador não "fura a fila" depois da escolha do gestor).
    UPDATE public.leads SET responsavel_id = _responsavel_id, atribuido_em = now(), tentativas_aceite = 1 WHERE id = _id;
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota, autor_id)
    VALUES (_org, _id, 'atribuido', _responsavel_id::text, 'escolhido pelo gestor', _me);
    SELECT coalesce((SELECT prazo_aceite_min FROM public.lead_config WHERE organization_id = _org), 30) INTO _prazo;
    PERFORM public.lead_notificar(_responsavel_id, _org, 'Novo lead para você',
      'Lead "' || btrim(_nome) || '": aceite em até ' || public.lead_prazo_txt(_prazo) || ' em Meus leads.');
  ELSE
    PERFORM public.lead_distribuir(_id, NULL, 'entrada manual', _me);
  END IF;
  RETURN _id;
END $function$;

CREATE OR REPLACE FUNCTION public.lead_ia_iniciar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.lead_config; _org text; _conv uuid;
BEGIN
  BEGIN
    IF NEW.etapa IN ('ganho', 'perdido') THEN RETURN NULL; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.organization_modules
                    WHERE organization_id = NEW.organization_id AND module = 'leads' AND enabled) THEN RETURN NULL; END IF;
    SELECT * INTO _c FROM public.lead_config WHERE organization_id = NEW.organization_id;
    IF _c.organization_id IS NULL OR NOT _c.ia_ativa THEN RETURN NULL; END IF;
    SELECT public.lead_ia_org_nome(o.id) INTO _org FROM public.organizations o WHERE o.id = NEW.organization_id AND o.status = 'ativa';
    IF _org IS NULL THEN RETURN NULL; END IF;
    IF EXISTS (SELECT 1 FROM public.lead_ia_optouts WHERE organization_id = NEW.organization_id
                AND contato = ANY (public.lead_ia_contatos(NEW.telefone, NEW.email))) THEN
      INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota)
      VALUES (NEW.organization_id, NEW.id, 'ia', 'optout', 'IA não iniciada: este contato pediu para não receber mensagens.');
      RETURN NULL;
    END IF;
    INSERT INTO public.lead_conversas (organization_id, lead_id, canal)
    VALUES (NEW.organization_id, NEW.id,
            CASE WHEN NOT NEW.simulado AND _c.ia_canal = 'ziontalk'
                      AND public.lead_ia_liberado(_c, NEW) THEN 'ziontalk'
                 ELSE 'teste' END)
    ON CONFLICT (lead_id) DO NOTHING RETURNING id INTO _conv;
    IF _conv IS NULL THEN RETURN NULL; END IF;
    INSERT INTO public.lead_mensagens (organization_id, conversa_id, autor, texto, status)
    VALUES (NEW.organization_id, _conv, 'ia', public.lead_ia_primeira_msg(NEW, _c, _org),
            public.lead_ia_status_saida(_conv));
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota)
    VALUES (NEW.organization_id, NEW.id, 'ia', 'iniciada',
            CASE WHEN (SELECT canal FROM public.lead_conversas WHERE id = _conv) = 'teste' THEN 'IA preparou a 1ª mensagem (modo teste: não enviada).'
                 ELSE 'IA preparou a 1ª mensagem.' END);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'lead_ia_iniciar: lead % falhou: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END $function$;

COMMIT;
