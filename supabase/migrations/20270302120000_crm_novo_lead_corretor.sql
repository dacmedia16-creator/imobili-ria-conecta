-- t_b9bc4578 + t_bfdac791 (SPEC t_92b7bda0; regras de Denis 07/12, respostas 1, 3 e 4): corretor e team leader cadastram lead manual.
-- Muda SÓ o corpo de public.lead_criar e de public.lead_ia_iniciar. Assinaturas, SECURITY DEFINER, search_path '' e ACL
-- iguais aos de produção.
-- lead_criar — portão único: quem passa em leads_gestor() segue o corpo de PRODUÇÃO literal (md5 3a5eb5eccd84e80ddc2fda359714e45b).
-- Ramo novo (não-gestor com papel corretor/team_leader NA org de lead_ctx()):
--   * responsável = auth.uid(); _responsavel_id de outra pessoa -> 42501 (D-a);
--   * exige lead_pode_ser_responsavel(auth.uid(), org); demais papéis seguem com o 42501 de hoje;
--   * só as 8 origens manuais; _capture_id ignorado (captações só aparecem ao gestor);
--   * contato repetido de lead DELE (responsavel_id = auth.uid()) -> PT409 'Voce ja tem esse lead', HINT = id do lead
--     mais recente dele (resposta 3, opção A; D-h). Só aqui o id vai no erro: é lead dele, nada vaza;
--   * contato repetido de lead de outro/sem dono (qualquer lead não simulado da org) -> PT409 com frase genérica, sem
--     revelar dono, sem reatribuir nem juntar (D-c; lead_inserir não deduplica e fica intacta);
--   * sem IA (resposta 1; D-g): marca a transação com app.lead_sem_ia = 'on' só durante o lead_inserir; o gatilho
--     zz_lead_ia_iniciar (lead_ia_iniciar) sai na 1ª linha -> sem lead_conversas, lead_mensagens nem evento 'ia';
--   * sem prazo (resposta 4; D-f): sem_prazo = true -> leads_processar_prazos() não manda ao rodízio nem ao banco por
--     falta de aceite/interação; só sai do autor por transferência manual (lead_atribuir);
--   * nasce aceito (atribuido_em/aceito_em = now()), evento 'atribuido' "cadastrado pelo próprio corretor",
--     SEM lead_distribuir e SEM lead_notificar: ninguém é avisado (D-b).
-- lead_ia_iniciar: 1ª linha nova dentro do bloco (o GUC acima); o resto é o corpo de PRODUÇÃO literal
--   (md5 bada19eed4282c10c419d751374f1b1e). Nenhum outro caminho grava app.lead_sem_ia.
-- leads_gestor(), lead_inserir, lead_atribuir, leads_processar_prazos, RLS e demais RPCs NÃO mudam (D-d). Rollback:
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

CREATE OR REPLACE FUNCTION public.lead_ia_iniciar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.lead_config; _org text; _conv uuid;
BEGIN
  BEGIN
    IF coalesce(current_setting('app.lead_sem_ia', true), '') = 'on' THEN RETURN NULL; END IF;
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
