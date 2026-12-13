-- ROLLBACK de 20270423120000_lead_criar_imovel_texto (t_4ee24958): volta public.lead_criar à assinatura de 8 argumentos
-- com o corpo LITERAL de 20270422120000_lead_criar_funil e a mesma ACL. Publique o front antigo ANTES de aplicar (o
-- front novo manda _imovel_interesse e a função de 8 recusaria). Os textos já gravados em leads.imovel_interesse ficam
-- como estão (a coluna é anterior a esta migration).
BEGIN;

DROP FUNCTION public.lead_criar(text, text, text, text, text, uuid, uuid, text, text);

CREATE FUNCTION public.lead_criar(_nome text, _telefone text, _email text, _origem text, _mensagem text DEFAULT NULL::text, _capture_id uuid DEFAULT NULL::uuid, _responsavel_id uuid DEFAULT NULL::uuid, _funil text DEFAULT 'venda'::text)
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
    -- t_d0b4389b (D5): funil depois do portão de papel.
    IF _funil IS NULL OR _funil NOT IN ('venda', 'captacao', 'locacao') THEN
      RAISE EXCEPTION 'Funil invalido' USING ERRCODE = '22023';
    END IF;
    IF _origem IS NULL OR _origem NOT IN ('manual', 'formulario', 'simulador', 'whatsapp', 'olx', 'meta', 'site', 'outro') THEN
      RAISE EXCEPTION 'Origem invalida' USING ERRCODE = '22023';
    END IF;
    -- Resposta 3 (opção A): contato de lead DELE -> abre o lead dele (id no HINT; mais recente primeiro).
    SELECT l.id INTO _id FROM public.leads l
     WHERE l.organization_id = _org AND NOT l.simulado AND l.responsavel_id = _me
       AND public.lead_ia_contatos(l.telefone, l.email) && public.lead_ia_contatos(_telefone, _email)
     ORDER BY l.created_at DESC, l.id DESC LIMIT 1;
    IF _id IS NOT NULL THEN
      RAISE EXCEPTION 'Voce ja tem esse lead' USING ERRCODE = 'PT409', HINT = _id::text;
    END IF;
    IF EXISTS (SELECT 1 FROM public.leads l
                WHERE l.organization_id = _org AND NOT l.simulado
                  AND public.lead_ia_contatos(l.telefone, l.email) && public.lead_ia_contatos(_telefone, _email)) THEN
      RAISE EXCEPTION 'Já existe um lead com esse contato. Fale com o gestor.' USING ERRCODE = 'PT409';
    END IF;
    -- Resposta 1: lead do corretor/TL não entra na IA (o gatilho zz_lead_ia_iniciar lê esta marca da transação).
    PERFORM set_config('app.lead_sem_ia', 'on', true);
    _id := public.lead_inserir(_org, _nome, _telefone, _email, _origem, _mensagem, NULL, _me, false, NULL, NULL);
    PERFORM set_config('app.lead_sem_ia', '', true);
    -- Resposta 4: sem_prazo = true -> fica fixo com o autor (sem rodízio/banco por tempo); só sai por transferência manual.
    UPDATE public.leads SET responsavel_id = _me, atribuido_em = now(), aceito_em = now(), sem_prazo = true,
           tentativas_aceite = 1, funil = _funil, updated_at = now() WHERE id = _id;
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota, autor_id)
    VALUES (_org, _id, 'atribuido', _me::text, 'cadastrado pelo próprio corretor', _me);
    RETURN _id;  -- sem lead_distribuir, sem lead_notificar
  END IF;
  -- t_d0b4389b (D5): funil depois do portão de papel (leads_gestor acima; lead_ctx já barrou quem está sem login).
  IF _funil IS NULL OR _funil NOT IN ('venda', 'captacao', 'locacao') THEN
    RAISE EXCEPTION 'Funil invalido' USING ERRCODE = '22023';
  END IF;
  IF _responsavel_id IS NOT NULL AND NOT public.lead_pode_ser_responsavel(_responsavel_id, _org) THEN
    RAISE EXCEPTION 'Responsavel invalido' USING ERRCODE = '22023';
  END IF;
  -- ADENDO 2 (Denis 12/12): sem responsável escolhido, o lead fica com quem cadastrou; se essa pessoa não pode ser
  -- responsável, erro claro e nada criado (nunca lead sem dono, nunca rodízio).
  IF _responsavel_id IS NULL AND NOT public.lead_pode_ser_responsavel(_me, _org) THEN
    RAISE EXCEPTION 'Escolha o corretor responsavel' USING ERRCODE = '22023';
  END IF;
  -- ADENDO 5: lead manual do gestor/admin também não entra na IA.
  PERFORM set_config('app.lead_sem_ia', 'on', true);
  _id := public.lead_inserir(_org, _nome, _telefone, _email, _origem, _mensagem, _capture_id, _me, false, NULL, NULL);
  PERFORM set_config('app.lead_sem_ia', '', true);
  -- D2: funil gravado antes de qualquer aviso.
  UPDATE public.leads SET funil = _funil WHERE id = _id;
  IF _responsavel_id IS NOT NULL THEN
    -- tentativas = 1: se não aceitar, vai para o rodízio (o captador não "fura a fila" depois da escolha do gestor).
    UPDATE public.leads SET responsavel_id = _responsavel_id, atribuido_em = now(), tentativas_aceite = 1 WHERE id = _id;
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota, autor_id)
    VALUES (_org, _id, 'atribuido', _responsavel_id::text, 'escolhido pelo gestor', _me);
    SELECT coalesce((SELECT prazo_aceite_min FROM public.lead_config WHERE organization_id = _org), 30) INTO _prazo;
    PERFORM public.lead_notificar(_responsavel_id, _org, 'Novo lead para você',
      'Lead "' || btrim(_nome) || '": aceite em até ' || public.lead_prazo_txt(_prazo) || ' em Meus leads.');
  ELSE
    -- ADENDO 1/3: fica com quem cadastrou, nasce aceito e sem prazo; sem lead_distribuir e sem lead_notificar.
    UPDATE public.leads SET responsavel_id = _me, atribuido_em = now(), aceito_em = now(), sem_prazo = true,
           tentativas_aceite = 1, updated_at = now() WHERE id = _id;
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota, autor_id)
    VALUES (_org, _id, 'atribuido', _me::text, 'Cadastrado manualmente — fica com quem cadastrou', _me);
  END IF;
  RETURN _id;
END $function$;

REVOKE ALL ON FUNCTION public.lead_criar(text, text, text, text, text, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lead_criar(text, text, text, text, text, uuid, uuid, text) TO authenticated, service_role;

COMMIT;
