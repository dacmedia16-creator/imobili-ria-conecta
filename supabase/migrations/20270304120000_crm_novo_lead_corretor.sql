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
-- lead_c2s_aviso_texto (t_bfdac791, rodada 3; Denis 07/12 opção A): corpo de PRODUÇÃO literal (md5
--   1aa570166d57185ef64719dbc5990817) + 1 bloco antes do rodapé: lead com o evento 'cadastrado pelo próprio corretor'
--   (só o ramo novo grava; 0 em produção hoje) sai como "Cadastro manual" (+ " · <origem>" fora de 'manual') no WhatsApp
--   de transferência (lead_atribuir com c2s_aviso_whats); nunca "C2S". Leads C2S e de reativação: texto igual ao de hoje.
-- leads_gestor(), lead_inserir, lead_atribuir, lead_avisos_corretor_reservar, leads_processar_prazos, RLS e demais RPCs
--   NÃO mudam (D-d). Rollback:
-- docs/sql/rollback/20270304120000_crm_novo_lead_corretor.rollback.sql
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

CREATE OR REPLACE FUNCTION public.lead_c2s_aviso_texto(_lead uuid, _transferido boolean)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  l public.leads; _org text; _tel text; _cab text; _cli text; _imo text; _rod text; _txt text;
  _p text; _desc text; _local text; _valor text; _neg text; _url text; _sp text[]; _n1 text; _n2 text; _tran text;
  _hist text; _origem text; _linha text; _corpo text; _msg text; _cabmsg text := E'💬 *Mensagem do cliente*\n'; _cabe int; _lais text;
BEGIN
  SELECT x.* INTO l FROM public.leads x WHERE x.id = _lead;
  IF NOT FOUND THEN RETURN NULL; END IF;

  -- Título + cliente
  _org := nullif(btrim(public.lead_ia_org_nome(l.organization_id)), '');
  _cab := '🏠 *' || CASE WHEN _transferido THEN 'Lead transferido para você' ELSE 'Novo lead para você' END || '*'
          || coalesce(' · ' || _org, '');
  _tel := public.lead_aviso_telefone_txt(l.telefone);  -- "(15) 99999-0000 · wa.me/5515999990000"
  _cli := concat_ws(E'\n',
    '👤 *' || coalesce(nullif(btrim(regexp_replace(coalesce(l.nome, ''), '[*_~`]', '', 'g')), ''), 'Cliente sem nome') || '*',
    CASE WHEN _tel IS NOT NULL THEN '📞 ' || split_part(_tel, ' · ', 1) || E'\n👉 ' || split_part(_tel, ' · ', 2)
         WHEN nullif(btrim(l.telefone), '') IS NOT NULL THEN '📞 ' || btrim(l.telefone) END,
    CASE WHEN nullif(btrim(l.telefone), '') IS NULL AND nullif(btrim(l.email), '') IS NOT NULL THEN '📧 ' || btrim(l.email) END);

  -- Imóvel: imovel_interesse = "descrição · bairro/cidade · R$ preço · negócio · url" (partes podem faltar).
  FOREACH _p IN ARRAY string_to_array(coalesce(l.imovel_interesse, ''), ' · ') LOOP
    _p := btrim(_p);
    -- Marcador vazio do C2S ("[city3]", "[neighbourhood]") não é dado.
    CONTINUE WHEN _p = '' OR _p ~ '^\[[a-z_]+[0-9]*\]$';
    IF _p ~* '^https?://' THEN _url := _p;
    ELSIF _p ~ '^R\$' THEN _valor := public.lead_c2s_valor_txt(_p);
    ELSIF public.lead_c2s_norm(_p) IN ('aluguel', 'locacao', 'compra', 'venda', 'captacao', 'indefinido', 'lancamento') THEN _neg := _p;
    ELSIF _desc IS NULL AND _local IS NULL THEN _desc := _p;
    ELSE _local := _p;
    END IF;
  END LOOP;
  -- Só "bairro/cidade" (sem descrição) caiu no lugar da descrição.
  IF _local IS NULL AND _desc ~ '^[^/|]{1,60}/[^/|]{1,60}$' AND _desc !~ '\s-\s' THEN _local := _desc; _desc := NULL; END IF;
  IF _desc IS NOT NULL THEN
    _desc := regexp_replace(_desc, '^(\[[^]]*\]\s*)+', '');
    _desc := btrim(split_part(regexp_replace(_desc, '^[-–\s]+', ''), '|', 1));
    -- "Nome do cliente - Grupo Zap" / "Nome |": é o cliente, não o imóvel.
    _n1 := public.lead_c2s_norm(regexp_replace(_desc, '\s+-\s+[^-]{2,40}$', ''));
    _n2 := public.lead_c2s_norm(l.nome);
    IF _n1 IS NOT NULL AND _n2 IS NOT NULL AND (_n2 = _n1 OR _n2 LIKE _n1 || ' %' OR _n1 LIKE _n2 || ' %') THEN _desc := NULL; END IF;
    -- Portal RE/MAX: "Residencial - Apartamento - Sorocaba - São Paulo" -> "Apartamento" + "Sorocaba/SP".
    _sp := string_to_array(_desc, ' - ');
    IF cardinality(_sp) = 4 AND public.lead_c2s_norm(_sp[1]) IN ('residencial', 'comercial', 'rural', 'industrial', 'corporativo') THEN
      _desc := btrim(_sp[2]);
      _local := coalesce(_local, btrim(_sp[3]) || coalesce('/' || public.lead_c2s_uf(_sp[4]), ''));
    ELSE
      _desc := regexp_replace(_desc, '^(Residencial|Comercial|Rural|Industrial)\s+-\s+', '', 'i');
    END IF;
    _desc := nullif(btrim(_desc), '');
    IF char_length(_desc) > 80 THEN _desc := rtrim(left(_desc, 79)) || '…'; END IF;
  END IF;
  -- "Jardim Topázio/sorocaba" -> "Jardim Topázio, Sorocaba" (a forma "Cidade/UF" do portal fica como está).
  IF _local ~ '^[^/]+/[^/]+$' AND _local !~ '/[A-Z]{2}$' THEN
    _local := btrim(split_part(_local, '/', 1)) || ', '
              || CASE WHEN split_part(_local, '/', 2) = lower(split_part(_local, '/', 2)) THEN initcap(btrim(split_part(_local, '/', 2)))
                      ELSE btrim(split_part(_local, '/', 2)) END;
  END IF;
  _tran := CASE WHEN l.portal_transacao = 'aluguel' THEN 'Aluguel' WHEN l.portal_transacao = 'venda' THEN 'Venda'
                ELSE CASE public.lead_c2s_norm(_neg) WHEN 'aluguel' THEN 'Aluguel' WHEN 'locacao' THEN 'Aluguel'
                       WHEN 'compra' THEN 'Venda' WHEN 'venda' THEN 'Venda' WHEN 'captacao' THEN 'Captação'
                       WHEN 'lancamento' THEN 'Lançamento' END END;
  _url := nullif(rtrim(regexp_replace(_url, '^https?://(www\.)?', '', 'i'), '/'), '');
  _imo := nullif(concat_ws(E'\n',
            'Ref. ' || nullif(btrim(l.anuncio_codigo), ''),
            nullif(concat_ws(' · ', _desc, nullif(btrim(_local), '')), ''),
            nullif(concat_ws(' · ', _tran, _valor), ''),
            _url), '');
  _imo := E'🏡 *Imóvel*\n' || _imo;

  -- Histórico salvo: "Origem no C2S: X" + linhas "DD/MM HH:MI Cliente: …" / "… Corretor/C2S: …". Só o cliente entra.
  _hist := CASE WHEN l.mensagem LIKE 'Imóvel: %' THEN
                  CASE WHEN strpos(l.mensagem, E'\n') > 0 THEN substr(l.mensagem, strpos(l.mensagem, E'\n') + 1) END
                ELSE l.mensagem END;
  FOR _linha IN SELECT t FROM regexp_split_to_table(coalesce(_hist, ''), E'\n') t LOOP
    IF _linha LIKE 'Origem no C2S: %' THEN
      _origem := nullif(btrim(substr(_linha, 16)), '');
    ELSIF _linha ~ '^([0-9]{2}/[0-9]{2} [0-9]{2}:[0-9]{2} )?Cliente: ' THEN
      _corpo := public.lead_c2s_msg_cliente(regexp_replace(_linha, '^([0-9]{2}/[0-9]{2} [0-9]{2}:[0-9]{2} )?Cliente: ', ''));
      IF _corpo IS NOT NULL AND (_msg IS NULL OR strpos(_msg, _corpo) = 0) THEN _msg := concat_ws(E'\n', _msg, _corpo); END IF;
    END IF;
  END LOOP;
  IF _origem ~* 'portal meu corretor' THEN _origem := 'Portal Meu Corretor'; END IF;
  -- t_bfdac791 (Denis 07/12, opção A): lead cadastrado à mão por corretor/TL (o evento abaixo só é gravado pelo ramo
  -- novo de lead_criar) nunca sai rotulado "C2S": o rodapé mostra a origem manual escolhida. C2S/reativação: igual.
  IF EXISTS (SELECT 1 FROM public.lead_eventos e WHERE e.lead_id = l.id AND e.tipo = 'atribuido'
              AND e.nota = 'cadastrado pelo próprio corretor') THEN
    _origem := 'Cadastro manual' || CASE l.origem WHEN 'formulario' THEN ' · Formulário' WHEN 'simulador' THEN ' · Simulador'
                 WHEN 'whatsapp' THEN ' · WhatsApp' WHEN 'olx' THEN ' · OLX' WHEN 'meta' THEN ' · Meta'
                 WHEN 'site' THEN ' · Site' WHEN 'outro' THEN ' · Outro' ELSE '' END;
  END IF;

  _rod := '📍 ' || coalesce(_origem, 'C2S') || ' · '
          || to_char(l.created_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM "às" HH24:MI')
          || E'\n✅ Já está em *Meus leads* no ADM.';

  -- t_c7337977: link da conversa da Laís no C2S, quando já veio na chegada (sem link, o aviso fica como antes).
  _lais := CASE WHEN l.c2s_lais_url ~ '^https://casa\.lais\.ai/history\?chatid=[0-9a-f-]{36}$'
                THEN E'🤖 *Conversa com a Laís*\n' || l.c2s_lais_url END;
  _rod := concat_ws(E'\n\n', _lais, _rod);

  -- Mensagem entre aspas quando é texto corrido (1 linha); com "*Rótulo:*" por linha fica sem aspas.
  _txt := concat_ws(E'\n\n', _cab, _cli, _imo, _rod);
  IF _msg IS NOT NULL THEN
    _cabe := 2000 - char_length(_txt) - 2 - char_length(_cabmsg) - 2;  -- 2 = "\n\n" do bloco; 2 = aspas
    IF _cabe >= 20 THEN
      IF char_length(_msg) > _cabe THEN _msg := rtrim(left(_msg, _cabe - 1)) || '…'; END IF;
      _msg := CASE WHEN strpos(_msg, E'\n') = 0 AND left(_msg, 1) <> '*' THEN '"' || _msg || '"' ELSE _msg END;
      _txt := concat_ws(E'\n\n', _cab, _cli, _imo, _cabmsg || _msg, _rod);
    END IF;
  END IF;
  RETURN _txt;
END $function$;

COMMIT;
