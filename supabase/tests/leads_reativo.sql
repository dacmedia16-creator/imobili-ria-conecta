-- Suíte do Reativo (t_75223afe, migration 20270115120000). Roda na HOMOLOGAÇÃO, numa transação DESFEITA pelo runner.
-- Contas QA da "Agência A (fictícia)" (org 00000000-…0001 na homologação):
--   UE Admin  10000000  -> faz o papel do DONO da reativação (Denis em produção)
--   QA A Admin 7dd997f7 -> OUTRO admin da imobiliária: não pode ver nada do Reativo
--   QA A Gestor cab7391a / QA A Corretor Dois ebffaded -> também não
-- Pré-requisito: temp _t (n, nome, ok, info) e pg_temp.como(uuid) criadas pelo runner. Leads 100% fictícios.
DO $$
DECLARE
  A uuid := '00000000-0000-4000-8000-000000000001';
  DONO uuid := '10000000-0000-4000-8000-000000000001';
  ADM uuid := '7dd997f7-2021-43ea-af9c-e758b826fcfd';
  GES uuid := 'cab7391a-463f-4d97-b99b-ced6e4696796';
  C2  uuid := 'ebffaded-075c-493f-89e2-1d3d62901dc4';
  LR uuid; LS uuid; LN uuid; CV uuid; _n int; _err text; _j jsonb; _r record; _txt text; _cnt_dono int;
BEGIN
  INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (A, 'leads', true)
  ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true;
  INSERT INTO public.lead_config (organization_id) VALUES (A) ON CONFLICT (organization_id) DO NOTHING;
  UPDATE public.lead_config SET reativo_dono_id = DONO, reativo_aptos_total = 3998, c2s_aviso_whats = true,
         ia_ativa = false, aquecer_ativo = false WHERE organization_id = A;
  -- LR: respondeu com interesse (Reativo). LS: importado, sem resposta. LN: lead comum sem responsável.
  INSERT INTO public.leads (organization_id, nome, telefone, origem, externo_id, etapa, funil, sem_prazo, anuncio_codigo, imovel_interesse)
  VALUES (A, 'Teste Reativo Interesse', '15900000081', 'outro', 'c2s-reativ:teste-1-t75223afe', 'novo', 'venda', true,
          '630601382-77', 'Casa com 3 quartos · Jardim Europa/sorocaba · R$ 650000 · Compra') RETURNING id INTO LR;
  INSERT INTO public.leads (organization_id, nome, telefone, origem, externo_id, etapa, funil, sem_prazo)
  VALUES (A, 'Teste Reativo Sem Resposta', '15900000082', 'outro', 'c2s-reativ:teste-2-t75223afe', 'novo', 'venda', true) RETURNING id INTO LS;
  INSERT INTO public.leads (organization_id, nome, email, origem, etapa)
  VALUES (A, 'Teste Lead Comum', 'comum@exemplo.invalid', 'manual', 'novo') RETURNING id INTO LN;
  INSERT INTO public.lead_conversas (organization_id, lead_id, canal, estado, passo, resumo)
  VALUES (A, LR, 'teste', 'ativa', 'interesse', 'Cliente ainda procura casa de 3 quartos até R$ 700 mil na zona sul.') RETURNING id INTO CV;
  INSERT INTO public.lead_aquecer (organization_id, lead_id, conversa_id, estado, modo_real, enviado_em, respondeu_em, retomado_em)
  VALUES (A, LR, CV, 'retomado', false, now() - interval '2 days', now() - interval '1 day', now() - interval '1 day');
  INSERT INTO public.lead_aquecer (organization_id, lead_id, estado, modo_real, enviado_em, lembrete_em)
  VALUES (A, LS, 'lembrete', false, now() - interval '4 days', now() - interval '1 day');
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota)
  VALUES (A, LR, 'nota', 'resumo_reativacao', 'Resumo da reativação: perguntou se ainda procura imóvel. Resposta: "sim, casa 3 quartos".');
  INSERT INTO public.lead_mensagens (organization_id, conversa_id, autor, texto, status)
  VALUES (A, CV, 'cliente', 'sim, ainda procuro', 'recebida');

  -- 1) Leitura direta (RLS): só o dono enxerga os 2 leads da reativação; os outros, 0. Lead comum segue igual.
  FOR _r IN SELECT * FROM (VALUES ('dono', DONO, 2), ('outro admin', ADM, 0), ('gestor', GES, 0), ('corretor', C2, 0)) v(quem, uid, esp) LOOP
    PERFORM pg_temp.como(_r.uid);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO _n FROM public.leads WHERE id IN (LR, LS);
    RESET ROLE;
    INSERT INTO _t (nome, ok, info) VALUES ('RLS leads da reativacao: ' || _r.quem, _n = _r.esp, 've=' || _n || ' esperado=' || _r.esp);
  END LOOP;
  PERFORM pg_temp.como(ADM);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO _n FROM public.leads WHERE id = LN;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('outro admin continua vendo lead comum', _n = 1, 've=' || _n);

  -- 2) Tabelas ligadas: conversa, mensagens, eventos do lead do Reativo também somem para o outro admin.
  PERFORM pg_temp.como(ADM);
  SET LOCAL ROLE authenticated;
  SELECT (SELECT count(*) FROM public.lead_conversas WHERE lead_id = LR) + (SELECT count(*) FROM public.lead_mensagens WHERE conversa_id = CV)
         + (SELECT count(*) FROM public.lead_eventos WHERE lead_id = LR) INTO _n;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('outro admin nao ve conversa/mensagens/eventos do Reativo', _n = 0, 've=' || _n);
  PERFORM pg_temp.como(DONO);
  SET LOCAL ROLE authenticated;
  SELECT (SELECT count(*) FROM public.lead_conversas WHERE lead_id = LR) + (SELECT count(*) FROM public.lead_mensagens WHERE conversa_id = CV)
         + (SELECT count(*) FROM public.lead_eventos WHERE lead_id = LR) INTO _n;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('dono ve conversa/mensagens/eventos', _n = 3, 've=' || _n);

  -- 3) Escrita direta pelo outro admin: UPDATE não acha a linha.
  PERFORM pg_temp.como(ADM);
  SET LOCAL ROLE authenticated;
  BEGIN
    UPDATE public.leads SET etapa = 'perdido' WHERE id = LR;
    GET DIAGNOSTICS _n = ROW_COUNT;
  EXCEPTION WHEN OTHERS THEN _n := -1;
  END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('outro admin nao altera lead do Reativo (update direto)', _n <= 0, 'linhas=' || _n);

  -- 4) RPCs SECURITY DEFINER (passam por fora da RLS): todas recusam o outro admin.
  FOR _r IN SELECT * FROM (VALUES
      ('lead_atribuir', 'SELECT public.lead_atribuir($1, $2)'),
      ('lead_mudar_etapa', 'SELECT public.lead_mudar_etapa($1, ''em_atendimento'', NULL, NULL)'),
      ('lead_anotar', 'SELECT public.lead_anotar($1, ''nota teste'')'),
      ('lead_contatos', 'SELECT count(*) FROM public.lead_contatos(ARRAY[$1])'),
      ('lead_reativo_listar', 'SELECT public.lead_reativo_listar()'),
      ('lead_reativo_placar', 'SELECT public.lead_reativo_placar()'),
      ('lead_reativo_distribuir', 'SELECT public.lead_reativo_distribuir($1, $2)')) v(fn, q) LOOP
    PERFORM pg_temp.como(ADM);
    SET LOCAL ROLE authenticated;
    _err := NULL;
    BEGIN
      EXECUTE _r.q INTO _n USING LR, C2;
      IF _r.fn = 'lead_contatos' AND _n = 0 THEN _err := 'zero linhas'; END IF;
    EXCEPTION WHEN OTHERS THEN _err := SQLSTATE;
    END;
    RESET ROLE;
    INSERT INTO _t (nome, ok, info) VALUES ('outro admin recusado em ' || _r.fn, _err IS NOT NULL, coalesce(_err, 'PASSOU (vazou)'));
  END LOOP;
  -- conversa da IA via função de visibilidade
  PERFORM pg_temp.como(ADM);
  INSERT INTO _t (nome, ok, info) SELECT 'lead_ia_pode_ver = false para outro admin', NOT public.lead_ia_pode_ver(LR), 'ok';
  PERFORM pg_temp.como(DONO);
  INSERT INTO _t (nome, ok, info) SELECT 'lead_reativo_sou_dono: dono = true', public.lead_reativo_sou_dono(), 'ok';
  PERFORM pg_temp.como(ADM);
  INSERT INTO _t (nome, ok, info) SELECT 'lead_reativo_sou_dono: outro admin = false', NOT public.lead_reativo_sou_dono(), 'ok';

  -- 5) Dono: lista só quem respondeu com interesse (LR, não LS), com resumo; placar só números.
  PERFORM pg_temp.como(DONO);
  SET LOCAL ROLE authenticated;
  _j := public.lead_reativo_listar();
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('Reativo lista so quem respondeu com interesse, com resumo',
    jsonb_array_length(_j) = 1 AND (_j->0->>'id')::uuid = LR AND _j->0->>'resumo' LIKE 'Resumo da reativação%', left(_j::text, 120));
  SET LOCAL ROLE authenticated;
  _j := public.lead_reativo_placar();
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('placar: aptos/importados/enviados/lembrete/interesse/sem resposta',
    (_j->>'aptos_total')::int = 3998 AND (_j->>'importados')::int = 2 AND (_j->>'enviados')::int = 2 AND (_j->>'lembretes')::int = 1
    AND (_j->>'interesse')::int = 1 AND (_j->>'sem_resposta')::int = 1 AND (_j->>'faltam_falar')::int = 0 AND (_j->>'vendas')::int = 0,
    _j::text);
  INSERT INTO _t (nome, ok, info) VALUES ('placar sem nome nem telefone', _j::text !~ '(Teste Reativo|1590000008)', 'ok');

  -- 6) Distribuir: não aceita lead sem interesse; com interesse vai para Novo do corretor, aceito, aviso 'reativacao'.
  PERFORM pg_temp.como(DONO);
  SET LOCAL ROLE authenticated;
  _err := NULL;
  BEGIN PERFORM public.lead_reativo_distribuir(LS, C2); EXCEPTION WHEN OTHERS THEN _err := SQLSTATE; END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('nao distribui quem nao respondeu com interesse', _err = '22023', coalesce(_err, 'passou'));
  SET LOCAL ROLE authenticated;
  PERFORM public.lead_reativo_distribuir(LR, C2);
  RESET ROLE;
  SELECT count(*) INTO _n FROM public.leads WHERE id = LR AND responsavel_id = C2 AND etapa = 'novo' AND aceito_em IS NOT NULL
     AND sem_prazo AND reativo_distribuido_em IS NOT NULL AND reativacao;
  INSERT INTO _t (nome, ok, info) VALUES ('distribuido: Novo do corretor, aceito, sem prazo, marca de reativacao mantida', _n = 1, 'n=' || _n);
  SELECT count(*) INTO _n FROM public.lead_conversas WHERE id = CV AND estado = 'passada';
  INSERT INTO _t (nome, ok, info) VALUES ('conversa da assistente passada ao corretor', _n = 1, 'n=' || _n);
  SELECT count(*) INTO _n FROM public.lead_avisos_corretor WHERE lead_id = LR AND evento = 'reativacao' AND user_id = C2 AND status = 'pendente';
  INSERT INTO _t (nome, ok, info) VALUES ('aviso WhatsApp enfileirado (evento reativacao)', _n = 1, 'n=' || _n);
  SELECT count(*) INTO _n FROM public.notifications WHERE user_id = C2 AND titulo = 'Novo lead para você (Reativação)';
  INSERT INTO _t (nome, ok, info) VALUES ('sino do corretor', _n = 1, 'n=' || _n);
  -- Texto do aviso: modelo #448 + etiqueta "Reativação" (sem Victoria) + resumo.
  _txt := public.lead_reativo_aviso_texto(LR);
  INSERT INTO _t (nome, ok, info) VALUES ('aviso: titulo #448 + etiqueta Reativacao (sem Victoria) + resumo',
    _txt LIKE E'🏠 *Novo lead para você*%\n🔁 *Reativação*\n\n👤 *Teste Reativo Interesse*%' AND _txt LIKE E'%📝 *Resumo da conversa*\nResumo da reativação%'
    AND _txt LIKE '%📍 Reativação C2S · respondeu %' AND _txt !~* 'victoria', replace(left(_txt, 200), E'\n', ' / '));
  -- Reserva do aviso usa o texto novo.
  SELECT r.texto INTO _txt FROM public.lead_avisos_corretor_reservar(LR) r LIMIT 1;
  INSERT INTO _t (nome, ok, info) VALUES ('fila do aviso reserva o texto da reativacao', _txt LIKE E'%🔁 *Reativação*%', coalesce(left(_txt, 60), 'nada'));

  -- 7) Depois de distribuído: regra normal (corretor, gestor da equipe, outro admin veem); dono deixa de ter o Reativo dele.
  FOR _r IN SELECT * FROM (VALUES ('corretor', C2, 1), ('gestor da equipe', GES, 1), ('outro admin', ADM, 1)) v(quem, uid, esp) LOOP
    PERFORM pg_temp.como(_r.uid);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO _n FROM public.leads WHERE id = LR;
    RESET ROLE;
    INSERT INTO _t (nome, ok, info) VALUES ('apos distribuir, ve pela regra normal: ' || _r.quem, _n = _r.esp, 've=' || _n);
  END LOOP;
  PERFORM pg_temp.como(DONO);
  SET LOCAL ROLE authenticated;
  _j := public.lead_reativo_listar();
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('lead distribuido sai do Reativo', jsonb_array_length(_j) = 0, _j::text);
  -- Corretor consegue trabalhar (mudar etapa) o lead distribuído.
  PERFORM pg_temp.como(C2);
  SET LOCAL ROLE authenticated;
  _err := NULL;
  BEGIN PERFORM public.lead_mudar_etapa(LR, 'em_atendimento', NULL, NULL); EXCEPTION WHEN OTHERS THEN _err := SQLSTATE || ' ' || SQLERRM; END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('corretor muda etapa do lead distribuido', _err IS NULL, coalesce(_err, 'ok'));
  -- Distribuir de novo: recusa.
  PERFORM pg_temp.como(DONO);
  SET LOCAL ROLE authenticated;
  _err := NULL;
  BEGIN PERFORM public.lead_reativo_distribuir(LR, C2); EXCEPTION WHEN OTHERS THEN _err := SQLSTATE; END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('nao distribui duas vezes', _err = 'P0002', coalesce(_err, 'passou'));
  -- Placar acompanha o funil depois de distribuído.
  SET LOCAL ROLE authenticated;
  _j := public.lead_reativo_placar();
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('placar conta distribuido e etapa', (_j->>'distribuidos')::int = 1 AND (_j->>'no_reativo')::int = 0, _j::text);

  -- 7b) Revisão: caminhos indiretos (LS continua no Reativo).
  -- Notificação "sensível" de lead do Reativo sem responsável: só o dono recebe, nenhum outro admin/gestor.
  INSERT INTO public.lead_conversas (organization_id, lead_id, canal, estado, passo)
  VALUES (A, LS, 'teste', 'ativa', 'interesse') RETURNING id INTO CV;
  DELETE FROM public.notifications WHERE organization_id = A AND mensagem LIKE '%Teste Reativo Sem Resposta%';
  -- Chamada como um terceiro (corretor, não admin/gestor): lead_notificar não avisa quem fez a chamada.
  PERFORM pg_temp.como(C2);
  PERFORM public.lead_ia_passar(CV, 'sensivel', 'Cliente citou um assunto sensível.');
  SELECT count(*) FILTER (WHERE user_id <> DONO), count(*) FILTER (WHERE user_id = DONO) INTO _n, _cnt_dono
    FROM public.notifications WHERE organization_id = A AND mensagem LIKE '%Teste Reativo Sem Resposta%';
  INSERT INTO _t (nome, ok, info) VALUES ('aviso sensivel do Reativo: so o dono recebe', _n = 0 AND _cnt_dono = 1,
    'outros=' || _n || ' dono=' || _cnt_dono);
  -- Painel do aquecimento (gestor/admin) não conta a reativação.
  PERFORM pg_temp.como(ADM);
  SET LOCAL ROLE authenticated;
  _j := public.lead_aquecer_painel(30);
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('painel do aquecimento nao mostra numeros da reativacao',
    coalesce((_j->>'responderam')::int, 0) = 0 AND coalesce((_j->>'aguardando')::int, 0) = 0, _j::text);
  -- Banco de leads: lead do Reativo não vai ao banco, não aparece nem pode ser pego.
  PERFORM public.lead_mandar_banco(LS, 'teste', NULL);
  SELECT count(*) INTO _n FROM public.leads WHERE id = LS AND no_banco_desde IS NOT NULL;
  INSERT INTO _t (nome, ok, info) VALUES ('lead do Reativo nao vai para o banco', _n = 0, 'n=' || _n);
  UPDATE public.leads SET no_banco_desde = now() WHERE id = LS;  -- força o pior caso (dado antigo)
  PERFORM pg_temp.como(C2);
  SET LOCAL ROLE authenticated;
  _j := public.lead_banco_listar();
  _err := NULL;
  BEGIN PERFORM public.lead_pegar(LS); EXCEPTION WHEN OTHERS THEN _err := SQLSTATE; END;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('banco nao lista e nao deixa pegar lead do Reativo',
    _j::text !~ 'Teste Reativo Sem Resposta' AND _err = 'P0002', coalesce(_err, 'pegou'));
  UPDATE public.leads SET no_banco_desde = NULL WHERE id = LS;
  -- Reativação ligada exige passagem = dono.
  _err := NULL;
  BEGIN UPDATE public.lead_config SET aquecer_reativacao = true, ia_corretor_passagem_id = ADM WHERE organization_id = A;
  EXCEPTION WHEN check_violation THEN _err := 'check'; END;
  INSERT INTO _t (nome, ok, info) VALUES ('reativacao ligada exige passagem = dono', _err = 'check', coalesce(_err, 'aceitou'));

  -- 8) Sem dono configurado: ninguém vê (falha fechada), nem admin.
  UPDATE public.lead_config SET reativo_dono_id = NULL WHERE organization_id = A;
  PERFORM pg_temp.como(DONO);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO _n FROM public.leads WHERE id = LS;
  RESET ROLE;
  INSERT INTO _t (nome, ok, info) VALUES ('sem dono configurado: ninguem ve o Reativo', _n = 0, 've=' || _n);
  UPDATE public.lead_config SET reativo_dono_id = DONO WHERE organization_id = A;

  -- 9) Freio de SAIR aceita 0,60; acima disso não; freio de falha intacto.
  UPDATE public.lead_config SET aquecer_sair_taxa = 0.60, aquecer_sair_min = 20 WHERE organization_id = A;
  INSERT INTO _t (nome, ok, info) SELECT 'aquecer_sair_taxa aceita 0,60', aquecer_sair_taxa = 0.60, aquecer_sair_taxa::text
    FROM public.lead_config WHERE organization_id = A;
  _err := NULL;
  BEGIN UPDATE public.lead_config SET aquecer_sair_taxa = 0.61 WHERE organization_id = A; EXCEPTION WHEN check_violation THEN _err := 'check'; END;
  INSERT INTO _t (nome, ok, info) VALUES ('aquecer_sair_taxa recusa 0,61', _err = 'check', coalesce(_err, 'aceitou'));
  INSERT INTO _t (nome, ok, info) SELECT 'constraint do freio de falha nao mudou',
    pg_get_constraintdef(oid) !~ '0\.60', pg_get_constraintdef(oid) FROM pg_constraint
   WHERE conrelid = 'public.lead_config'::regclass AND pg_get_constraintdef(oid) ~ 'aquecer_freio_taxa' LIMIT 1;

  -- 10) t_b0e29f54: 1ª mensagem sem "por o"/"por a"; a 2ª variação diz "pelo"/"pela"; sem frase segue "por um imóvel nosso".
  SELECT count(*) INTO _n
    FROM generate_series(1, 300) g, (VALUES ('o apartamento do bairro Centro'), ('a casa do bairro Jardim Europa')) v(f)
   WHERE public.lead_aquecer_texto('primeira_reativacao', 'Ana', v.f, 'Victoria', 'Imob X', g::text) ~ ' por (o|a) ';
  INSERT INTO _t (nome, ok, info) VALUES ('1a mensagem nao diz "por o"/"por a"', _n = 0, 'com_erro=' || _n);
  SELECT count(*) INTO _n FROM generate_series(1, 300) g
   WHERE public.lead_aquecer_texto('primeira_reativacao', 'Ana', 'o apartamento do bairro Centro', 'Victoria', 'Imob X', g::text)
         LIKE '%se interessou pelo apartamento do bairro Centro. Ainda está procurando imóvel?%';
  INSERT INTO _t (nome, ok, info) VALUES ('2a variacao diz "pelo apartamento"', _n > 0, 'n=' || _n);
  SELECT count(*) INTO _n FROM generate_series(1, 300) g
   WHERE public.lead_aquecer_texto('primeira_reativacao', 'Ana', NULL, 'Victoria', 'Imob X', g::text)
         LIKE '%se interessou por um imóvel nosso.%';
  INSERT INTO _t (nome, ok, info) VALUES ('sem frase: "por um imovel nosso" igual', _n > 0, 'n=' || _n);
END $$;
