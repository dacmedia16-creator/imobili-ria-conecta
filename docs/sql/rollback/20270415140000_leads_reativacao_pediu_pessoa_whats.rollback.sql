-- ROLLBACK da 20270415140000_leads_reativacao_pediu_pessoa_whats.sql (cartão t_7ee27bc3).
-- Recria lead_ia_passar(uuid,text,text) e lead_reativo_aviso_texto(uuid) EXATAMENTE como estão na produção em
-- 11/12/2026 (pg_get_functiondef copiado byte a byte; md5 debad7fa06851bd12a3deb5295383f86 e
-- 3df908dcb1b7fab28f2ffd397edb6fae), com SECURITY DEFINER, search_path '', volatilidade e permissões iguais.
-- Não apaga dado: avisos 'reativacao' já gravados pela regra nova ficam (são avisos reais ao responsável e seguem a
-- fila normal; o evento 'reativacao' já existia antes desta migration).
-- Aborta se o md5 do corpo recriado ou os atributos não forem os de antes.
BEGIN;

CREATE OR REPLACE FUNCTION public.lead_ia_passar(_conversa uuid, _motivo text, _resumo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _cv public.lead_conversas; _l public.leads; _g record; _titulo text; _msg text;
  _c public.lead_config; _de text; _cli text;
BEGIN
  SELECT * INTO _cv FROM public.lead_conversas WHERE id = _conversa FOR UPDATE;
  IF _cv.id IS NULL OR _cv.estado <> 'ativa' THEN RETURN; END IF;
  SELECT * INTO _l FROM public.leads WHERE id = _cv.lead_id;
  UPDATE public.lead_conversas
     SET estado = CASE _motivo WHEN 'optout' THEN 'optout' WHEN 'parada_manual' THEN 'parada' ELSE 'passada' END,
         motivo_fim = _motivo, resumo = left(public.lead_ia_mascarar(_resumo), 1000), passo = 'fim', encerrada_em = now(), updated_at = now()
   WHERE id = _cv.id;
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, autor_id)
  VALUES (_cv.organization_id, _cv.lead_id, 'ia', _motivo, auth.uid());
  -- t_ccaa41c0: modo "Nicole passa". Cliente que fala com corretor (qualificado, visita, pediu pessoa, sensível,
  -- conversa longa) vai AGORA para o corretor da passagem; o prazo de aceite conta daqui. Um só sino (abaixo) e,
  -- com ia_aviso_corretor_whats, 1 WhatsApp por lead (lead_avisos_corretor, único por lead+evento).
  SELECT * INTO _c FROM public.lead_config WHERE organization_id = _cv.organization_id;
  IF _c.ia_corretor_passagem_id IS NOT NULL AND _c.ia_ativa AND _l.responsavel_id IS NULL
     AND _l.etapa NOT IN ('ganho', 'perdido')
     AND _motivo IN ('qualificado', 'visita', 'pediu_pessoa', 'sensivel', 'limite')
     AND public.lead_pode_ser_responsavel(_c.ia_corretor_passagem_id, _cv.organization_id) THEN
    _de := CASE WHEN _l.no_banco_desde IS NOT NULL THEN 'banco' END;
    UPDATE public.leads SET responsavel_id = _c.ia_corretor_passagem_id, atribuido_em = now(), aceito_em = NULL,
           ultima_interacao_em = NULL, no_banco_desde = NULL, tentativas_aceite = tentativas_aceite + 1, updated_at = now()
     WHERE id = _l.id RETURNING * INTO _l;
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, de, para, nota)
    VALUES (_cv.organization_id, _l.id, 'atribuido', _de, _c.ia_corretor_passagem_id::text,
            left('passagem da ' || coalesce(nullif(btrim(_c.ia_nome), ''), 'IA') || ': ' || _motivo, 2000));
    IF _c.ia_aviso_corretor_whats AND NOT _l.simulado THEN
      _cli := split_part(btrim(coalesce(_l.nome, '')), ' ', 1);
      IF btrim(coalesce(_l.nome, '')) ~* '^lead( grupo zap)?$' OR _cli = '' OR _cli ~ '[0-9@/:]' OR char_length(_cli) > 30 THEN
        _cli := 'um cliente';
      ELSE
        _cli := 'o cliente ' || _cli;
      END IF;
      INSERT INTO public.lead_avisos_corretor (organization_id, lead_id, user_id, evento, texto)
      VALUES (_cv.organization_id, _l.id, _c.ia_corretor_passagem_id, 'passagem',
              left(coalesce(public.lead_ia_org_nome(_cv.organization_id) || ': ', '')
                   || 'a ' || coalesce(nullif(btrim(_c.ia_nome), ''), 'IA') || ' passou ' || _cli || ' para você. '
                   || 'Veja o resumo no ADM, em Meus leads (aceite em até ' || public.lead_prazo_txt(_c.prazo_aceite_min) || ').', 500))
      ON CONFLICT (lead_id, evento) DO NOTHING;
    END IF;
  -- t_99359490: o lead já foi encaminhado na 1ª resposta (ia_encaminha_cedo). Agora a IA julgou que o cliente está
  -- pronto: 2º aviso ao MESMO corretor ("Cliente pronto" + mensagens novas). Sem redistribuir nem reiniciar o prazo.
  ELSIF coalesce(_c.ia_encaminha_cedo, false) AND _c.ia_aviso_corretor_whats AND _c.ia_ativa AND NOT _l.simulado
     AND _l.responsavel_id IS NOT NULL AND _l.etapa NOT IN ('ganho', 'perdido')
     AND _motivo IN ('qualificado', 'visita', 'pediu_pessoa', 'sensivel', 'limite')
     AND EXISTS (SELECT 1 FROM public.lead_eventos e WHERE e.lead_id = _l.id AND e.tipo = 'ia' AND e.para = 'encaminhado_cedo') THEN
    INSERT INTO public.lead_avisos_corretor (organization_id, lead_id, user_id, evento, texto)
    VALUES (_cv.organization_id, _l.id, _l.responsavel_id, 'pronto',
            left(coalesce(public.lead_ia_org_nome(_cv.organization_id) || ': ', '') || 'Cliente pronto: '
                 || coalesce(nullif(btrim(public.lead_ia_mascarar(_resumo)), ''), 'veja a conversa no ADM'), 500))
    ON CONFLICT (lead_id, evento) DO NOTHING;
  END IF;
  _titulo := CASE _motivo
    WHEN 'qualificado' THEN 'IA qualificou um lead seu'
    WHEN 'visita' THEN 'Pré-agendamento de visita: confirme com o cliente'
    WHEN 'pediu_pessoa' THEN 'Cliente pediu para falar com o corretor'
    WHEN 'sensivel' THEN 'Atenção: assunto sensível em um lead'
    WHEN 'nao_lead' THEN 'Contato que não é comprador nem locatário'
    WHEN 'sem_interesse' THEN 'Lead disse que não tem interesse'
    WHEN 'optout' THEN 'Lead pediu para não receber mensagens'
    WHEN 'limite' THEN 'Conversa da IA passou para você'
    ELSE 'IA parada neste lead' END;
  _msg := 'Lead "' || _l.nome || '": ' || left(public.lead_ia_mascarar(_resumo), 300) || ' Veja a conversa em Meus leads.';
  IF _l.responsavel_id IS NOT NULL THEN
    PERFORM public.lead_notificar(_l.responsavel_id, _cv.organization_id, _titulo,
      CASE WHEN _l.aceito_em IS NOT NULL THEN _msg
           ELSE 'Lead "' || _l.nome || '": aceite o lead em Meus leads para ver o resumo e a conversa.' END);
  END IF;
  -- Sem responsável, assunto sensível ou contato que não é lead (proprietário, parceiro, fornecedor,
  -- pessoal): gestores e administradores da imobiliária também recebem. No assunto sensível, o
  -- Administrador principal (super_admin da própria imobiliária) também. DISTINCT: 1 aviso por pessoa.
  -- t_75223afe: lead no Reativo nunca avisa outros gestores/admins; só o responsável da reativação.
  IF (_l.reativacao AND _l.reativo_distribuido_em IS NULL) THEN
    IF _c.reativo_dono_id IS DISTINCT FROM _l.responsavel_id THEN
      PERFORM public.lead_notificar(_c.reativo_dono_id, _cv.organization_id, _titulo, _msg);
    END IF;
  ELSIF _l.responsavel_id IS NULL OR _motivo IN ('sensivel', 'nao_lead') THEN
    FOR _g IN SELECT DISTINCT r.user_id FROM public.user_roles r
               WHERE r.organization_id = _cv.organization_id
                 AND (r.role::text IN ('admin', 'gestor')
                      OR (_motivo = 'sensivel' AND r.role::text = 'super_admin'))
                 AND r.user_id IS DISTINCT FROM _l.responsavel_id LOOP
      PERFORM public.lead_notificar(_g.user_id, _cv.organization_id, _titulo, _msg);
    END LOOP;
  END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.lead_reativo_aviso_texto(_lead uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _t text; _r text; _l public.leads; _quando timestamptz;
BEGIN
  SELECT * INTO _l FROM public.leads WHERE id = _lead;
  _t := public.lead_c2s_aviso_texto(_lead, false);
  IF _t IS NULL OR NOT coalesce(_l.reativacao, false) THEN RETURN _t; END IF;
  -- Etiqueta logo abaixo do título (Denis 30/11: só "Reativação", sem o nome da assistente).
  _t := split_part(_t, E'\n', 1) || E'\n🔁 *Reativação*' || substr(_t, strpos(_t, E'\n'));
  SELECT a.respondeu_em INTO _quando FROM public.lead_aquecer a WHERE a.lead_id = _lead ORDER BY a.created_at DESC LIMIT 1;
  -- Rodapé: em vez da data antiga do C2S, quando o cliente respondeu à reativação.
  _t := regexp_replace(_t, E'📍 [^\n]*', '📍 Reativação C2S' || coalesce(' · respondeu ' ||
          to_char(_quando AT TIME ZONE 'America/Sao_Paulo', 'DD/MM "às" HH24:MI'), ''));
  _r := nullif(btrim(regexp_replace(coalesce(public.lead_reativo_resumo(_lead), ''), '[*_~`]', '', 'g')), '');
  IF _r IS NOT NULL THEN
    IF char_length(_r) > 600 THEN _r := rtrim(left(_r, 599)) || '…'; END IF;
    _t := replace(_t, E'\n\n📍 ', E'\n\n📝 *Resumo da conversa*\n' || _r || E'\n\n📍 ');
  END IF;
  RETURN left(_t, 2000);
END $function$;

REVOKE ALL ON FUNCTION public.lead_ia_passar(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lead_ia_passar(uuid, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.lead_reativo_aviso_texto(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lead_reativo_aviso_texto(uuid) TO service_role;

DO $c$
BEGIN
  IF md5(pg_get_functiondef('public.lead_ia_passar(uuid,text,text)'::regprocedure)) <> 'debad7fa06851bd12a3deb5295383f86'
     OR md5(pg_get_functiondef('public.lead_reativo_aviso_texto(uuid)'::regprocedure)) <> '3df908dcb1b7fab28f2ffd397edb6fae' THEN
    RAISE EXCEPTION 'rollback t_7ee27bc3: corpo recriado diferente do vigente (md5)';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_proc p
       WHERE p.oid IN ('public.lead_ia_passar(uuid,text,text)'::regprocedure, 'public.lead_reativo_aviso_texto(uuid)'::regprocedure)
         AND p.prosecdef AND p.proconfig = ARRAY['search_path=""']
         AND p.provolatile = CASE WHEN p.proname = 'lead_ia_passar' THEN 'v' ELSE 's' END) <> 2 THEN
    RAISE EXCEPTION 'rollback t_7ee27bc3: atributos diferentes dos vigentes';
  END IF;
END $c$;

COMMIT;
