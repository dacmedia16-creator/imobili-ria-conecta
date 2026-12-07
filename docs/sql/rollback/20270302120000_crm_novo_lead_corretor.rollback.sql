-- Rollback de 20270302120000_crm_novo_lead_corretor (t_b9bc4578): volta public.lead_criar ao corpo de PRODUÇÃO de 07/12/2026
-- (pg_get_functiondef; md5 3a5eb5eccd84e80ddc2fda359714e45b). SECURITY DEFINER e search_path '' mantidos; ACL preservada pelo CREATE OR REPLACE.
-- Leads já cadastrados por corretores continuam existindo, com o autor como responsável (dado legítimo).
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

COMMIT;
