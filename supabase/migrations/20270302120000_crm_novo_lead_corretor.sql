-- t_b9bc4578 (SPEC t_92b7bda0, regras aprovadas por Denis em 07/12): corretor e team leader cadastram lead manual.
-- Muda SÓ o corpo de public.lead_criar. Assinatura, SECURITY DEFINER, search_path '' e ACL iguais aos de produção.
-- Portão único: quem passa em leads_gestor() segue o corpo de PRODUÇÃO literal (md5 3a5eb5eccd84e80ddc2fda359714e45b).
-- Ramo novo (não-gestor com papel corretor/team_leader NA org de lead_ctx()):
--   * responsável = auth.uid(); _responsavel_id de outra pessoa -> 42501 (D-a);
--   * exige lead_pode_ser_responsavel(auth.uid(), org); demais papéis seguem com o 42501 de hoje;
--   * só as 8 origens manuais; _capture_id ignorado (captações só aparecem ao gestor);
--   * contato repetido (telefone/e-mail normalizados, qualquer lead não simulado da org) -> PT409 com frase
--     genérica, sem revelar dono, sem reatribuir nem juntar (D-c; lead_inserir não deduplica e fica intacta);
--   * nasce aceito (atribuido_em/aceito_em = now()), evento 'atribuido' "cadastrado pelo próprio corretor",
--     SEM lead_distribuir e SEM lead_notificar: ninguém é avisado (D-b).
-- leads_gestor(), lead_inserir, RLS e demais RPCs NÃO mudam (D-d). Rollback:
-- docs/sql/rollback/20270302120000_crm_novo_lead_corretor.rollback.sql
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
    -- RAMO NOVO (t_b9bc4578): corretor / team leader cadastra lead para si.
    IF NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _me AND r.organization_id = _org
                     AND r.role::text IN ('corretor', 'team_leader'))
       OR NOT public.lead_pode_ser_responsavel(_me, _org) THEN
      RAISE EXCEPTION 'Apenas gestor ou administrador cadastra lead' USING ERRCODE = '42501';
    END IF;
    IF _responsavel_id IS NOT NULL AND _responsavel_id IS DISTINCT FROM _me THEN
      RAISE EXCEPTION 'Corretor so cadastra lead para si' USING ERRCODE = '42501';
    END IF;
    IF _origem IS NULL OR _origem NOT IN ('manual', 'formulario', 'simulador', 'whatsapp', 'olx', 'meta', 'site', 'outro') THEN
      RAISE EXCEPTION 'Origem invalida' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM public.leads l
                WHERE l.organization_id = _org AND NOT l.simulado
                  AND public.lead_ia_contatos(l.telefone, l.email) && public.lead_ia_contatos(_telefone, _email)) THEN
      RAISE EXCEPTION 'Já existe um lead com esse contato. Fale com o gestor.' USING ERRCODE = 'PT409';
    END IF;
    _id := public.lead_inserir(_org, _nome, _telefone, _email, _origem, _mensagem, NULL, _me, false, NULL, NULL);
    UPDATE public.leads SET responsavel_id = _me, atribuido_em = now(), aceito_em = now(),
           tentativas_aceite = 1, updated_at = now() WHERE id = _id;
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota, autor_id)
    VALUES (_org, _id, 'atribuido', _me::text, 'cadastrado pelo próprio corretor', _me);
    RETURN _id;  -- sem lead_distribuir, sem lead_notificar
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

COMMIT;
