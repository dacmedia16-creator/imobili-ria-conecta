-- Suíte do cartão t_ca0a10a7 (G1, migration 20270419120000): na Reativação, só entra em "Responderam com interesse"
-- (lead_aquecer.estado = 'retomado') quem tem sinal claro; recusa/adiamento = "não"; dúvida pergunta 1 vez.
-- Roda SEMPRE pelo runner do kit (fabrica/kit-testes/runner-sql.sh), numa transação DESFEITA. Dados 100% fictícios;
-- as falas são as 45 sequências reais ANONIMIZADAS de supabase/tests/fixtures/leads_reativacao_interesse_real.json
-- (só falas do cliente; o vitest confere que o bloco abaixo é idêntico à fixture).
-- Cada caso: lead fictício da Reativação em modo teste (modo_real=false, aquecer_ativo=false: nada é enviado), cada fala
-- passa por public.lead_aquecer_retorno_receber (caminho real do Worker) e o estado final é conferido.
-- Total = 68 (ver leads_reativacao_interesse_real.catalogo.txt) = 45 casos + 4 acesso + 19 extras.
-- Sem a migration (controle), falham exatamente os rótulos listados em run-leads-reativacao-interesse-real.sh.

CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO PUBLIC;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA
CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('tca0a10a7-' || _k)::uuid $$;
CREATE FUNCTION pg_temp.tel(_k int) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT '1598' || lpad(_k::text, 7, '0') $$;
CREATE FUNCTION pg_temp.tok(_org text) RETURNS text LANGUAGE sql IMMUTABLE AS
  $$ SELECT 'tokG1Ficticio' || _org || '_0123456789abcdefghijklmnopqrstu' $$;
-- Uma fala do cliente pelo caminho real (service_role = Worker). Devolve o 'r' da resposta ou o SQLSTATE do erro.
CREATE FUNCTION pg_temp.fala(_org text, _k int, _msgid text, _texto text, _papel text DEFAULT 'service_role')
RETURNS text LANGUAGE plpgsql AS $$
DECLARE _j jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('role', _papel)::text, true);
  EXECUTE format('SET LOCAL ROLE %I', _papel);
  _j := public.lead_aquecer_retorno_receber(pg_temp.tok(_org),
          jsonb_build_object('id', 'g1-' || _msgid, 'telefone', '55' || pg_temp.tel(_k), 'texto', _texto));
  RESET ROLE;
  RETURN _j->>'r';
EXCEPTION WHEN others THEN
  RESET ROLE;
  RETURN SQLSTATE;
END $$;
-- Estado final do lead k (função volátil: foto nova a cada chamada).
CREATE FUNCTION pg_temp.fim(_k int) RETURNS TABLE(estado text, motivo text, reperguntas bigint, responsavel uuid)
LANGUAGE sql AS $$
  SELECT a.estado, a.motivo,
         (SELECT count(*) FROM public.lead_eventos e WHERE e.lead_id = a.lead_id AND e.tipo = 'ia' AND e.para = 'aquecer_repergunta'),
         l.responsavel_id
    FROM public.lead_aquecer a JOIN public.leads l ON l.id = a.lead_id WHERE l.id = pg_temp.id('lead-' || _k)
$$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO PUBLIC;

-- ---------------------------------------------------------------- montagem (gatilhos desligados só aqui)
SET LOCAL session_replication_role = replica;
DO $$
DECLARE A uuid := pg_temp.id('org-A'); B uuid := pg_temp.id('org-B'); _cv uuid; k int;
BEGIN
  INSERT INTO public.organizations (id, slug, nome, status) VALUES
    (A, 'ficticia-tca0a10a7-a', 'Imobiliaria Ficticia A', 'ativa'),
    (B, 'ficticia-tca0a10a7-b', 'Imobiliaria Ficticia B', 'ativa');
  INSERT INTO auth.users (id) VALUES (pg_temp.id('DONO')), (pg_temp.id('DB'));
  INSERT INTO public.profiles (id, nome, email, ativo, organization_id, telefone) VALUES
    (pg_temp.id('DONO'), 'Pessoa Ficticia DONO', 'tca0a10a7-dono@exemplo.test', true, A, '15999990011'),
    (pg_temp.id('DB'), 'Pessoa Ficticia DB', 'tca0a10a7-db@exemplo.test', true, B, '15999990012');
  INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES (A, pg_temp.id('DONO'), true), (B, pg_temp.id('DB'), true);
  INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
    (pg_temp.id('DONO'), 'admin'::public.app_role, A), (pg_temp.id('DB'), 'admin'::public.app_role, B);
  INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES (A, 'leads', true), (B, 'leads', true);
  -- A: Reativação ligada (como a Única), assistente ligada, aquecimento DESLIGADO (nada sai pelo chip), sem chip real.
  -- B: aquecimento comum (aquecer_reativacao = false), para o controle "fora da Reativação" e o token de outra org.
  INSERT INTO public.lead_config (organization_id, reativo_dono_id, ia_corretor_passagem_id, ia_ativa, ia_canal,
                                  aquecer_ativo, aquecer_reativacao, ia_canal_numero, aquecer_retorno_token_hash)
  VALUES (A, pg_temp.id('DONO'), pg_temp.id('DONO'), true, 'teste', false, true, '15911110001',
          encode(extensions.digest(pg_temp.tok('A'), 'sha256'), 'hex')),
         (B, pg_temp.id('DB'), pg_temp.id('DB'), true, 'teste', false, false, '15911110002',
          encode(extensions.digest(pg_temp.tok('B'), 'sha256'), 'hex'));
  -- Leads 1..45 = casos reais; 101.. = extras (A); 201 = extra fora da Reativação (B). Todos da Reativação em A
  -- (origem 'outro' + externo_id 'c2s-reativ:%'), sem responsável, convite enviado ontem e ainda sem resposta.
  FOR k IN SELECT generate_series(1, 45) UNION ALL SELECT generate_series(101, 114) UNION ALL SELECT generate_series(201, 203) LOOP
    INSERT INTO public.leads (id, organization_id, nome, telefone, origem, externo_id, etapa, funil, sem_prazo, created_at)
    VALUES (pg_temp.id('lead-' || k), CASE WHEN k >= 201 THEN B ELSE A END, 'Cliente Ficticio ' || k, pg_temp.tel(k), 'outro',
            'c2s-reativ:tca0a10a7-' || k, 'novo', 'venda', true, now() - interval '400 days');
    INSERT INTO public.lead_conversas (id, organization_id, lead_id, canal, estado, passo, encerrada_em, resumo)
    VALUES (pg_temp.id('cv-' || k), CASE WHEN k >= 201 THEN B ELSE A END, pg_temp.id('lead-' || k), 'teste', 'parada', 'fim', now(),
            'Conversa aberta pelo aquecimento de lead parado.') RETURNING id INTO _cv;
    INSERT INTO public.lead_aquecer (organization_id, lead_id, conversa_id, estado, modo_real, enviado_em, created_at)
    VALUES (CASE WHEN k >= 201 THEN B ELSE A END, pg_temp.id('lead-' || k), _cv, 'enviado', false,
            now() - interval '1 day', now() - interval '1 day');
    INSERT INTO public.lead_mensagens (organization_id, conversa_id, autor, texto, status, created_at)
    VALUES (CASE WHEN k >= 201 THEN B ELSE A END, _cv, 'ia', 'Oi! Aqui é a Victoria. Você ainda está procurando imóvel?',
            'nao_enviada', now() - interval '1 day');
  END LOOP;
END $$;
SET LOCAL session_replication_role = origin;

-- ---------------------------------------------------------------- acesso (antes de qualquer fala)
-- Só o service_role (Worker) chama o retorno. Negativa = 42501 E nada mudou (lead continua 'enviado', 0 mensagem).
SELECT pg_temp.ok(pg_temp.fala('A', 101, 'anon', 'Sim, ainda procuro', 'anon') = '42501'
                  AND (SELECT estado FROM pg_temp.fim(101)) = 'enviado'
                  AND (SELECT count(*) FROM public.lead_mensagens WHERE conversa_id = pg_temp.id('cv-101') AND autor = 'cliente') = 0,
                  'acesso: sem login (anon) não chama lead_aquecer_retorno_receber: 42501 e nada muda');
SELECT pg_temp.ok(pg_temp.fala('A', 101, 'auth', 'Sim, ainda procuro', 'authenticated') = '42501'
                  AND (SELECT estado FROM pg_temp.fim(101)) = 'enviado'
                  AND (SELECT count(*) FROM public.lead_mensagens WHERE conversa_id = pg_temp.id('cv-101') AND autor = 'cliente') = 0,
                  'acesso: logado (authenticated) não chama lead_aquecer_retorno_receber: 42501 e nada muda');
SELECT pg_temp.ok(pg_temp.fala('B', 101, 'outra-org', 'Sim, ainda procuro') = 'desconhecido'
                  AND (SELECT estado FROM pg_temp.fim(101)) = 'enviado'
                  AND (SELECT count(*) FROM public.lead_mensagens WHERE conversa_id = pg_temp.id('cv-101') AND autor = 'cliente') = 0,
                  'acesso: token de OUTRA imobiliária não acha o lead de A (desconhecido) e nada muda');
SELECT pg_temp.ok(
  -- alteradas: ACL exatamente a vigente; novas (o dono depende de quem aplica): só service_role (e o dono) executam.
  (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('lead_aquecer_motivo_nao', 'lead_aquecer_retorno_receber')
      AND p.proacl::text = '{postgres=X/postgres,service_role=X/postgres}' AND p.proconfig = ARRAY['search_path=""']) = 2
  AND (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('lead_aquecer_adiamento', 'lead_aquecer_recusa_clara', 'lead_aquecer_nao_claro',
                        'lead_aquecer_motivo_reativacao', 'lead_aquecer_sinal_claro', 'lead_aquecer_duvida')
      AND p.proconfig = ARRAY['search_path=""'] AND NOT p.prosecdef AND p.provolatile = 'i'
      AND has_function_privilege('service_role', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) x WHERE x.grantee = 0)) = 6
  AND (SELECT prosecdef AND provolatile = 'v' FROM pg_proc WHERE oid = 'public.lead_aquecer_retorno_receber(text,jsonb)'::regprocedure)
  AND NOT has_function_privilege('anon', 'public.lead_aquecer_retorno_receber(text,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.lead_aquecer_retorno_receber(text,jsonb)', 'EXECUTE'),
  'acesso: funções novas e alteradas só para postgres e service_role; retorno_receber SECURITY DEFINER, search_path vazio');

-- ---------------------------------------------------------------- os 45 casos reais (falas anonimizadas, na ordem)
DO $$
DECLARE c jsonb; t text; i int := 0; j int; _r text;
BEGIN
  FOR c IN SELECT value FROM jsonb_array_elements('[{"id": "caso-01", "esperado": "interesse", "cliente": ["Oi, estou bem e você ?", "Pesquisei várias opções", "Poderia por gentileza me enviar o link ? \nEstou procurando para uma cliente .", "Orçamento máximo 320000,00", "Ok"]}, {"id": "caso-02", "esperado": "interesse", "cliente": ["Sim estou", "Bom dia Victoria", "Ola. Me liguem. É melhor pessoal", "Me enviem foto", "Não me lembro da casa"]}, {"id": "caso-03", "esperado": "interesse", "cliente": ["Vc tem meu histórico aí. Pra eu lembrar qual casa é essa.?", "Por 295k né?", "Tendi.   O proprietário aprecia uma permuta?", "Vc não é atendente virtual né?"]}, {"id": "caso-04", "esperado": "interesse", "cliente": ["Boa tarde, Victoria.\nA Caixa Liberou 95 mil apenas para financiamento, busco apto neste valor no Carandá ou Altos do Ipanema Sorocaba", "Qual região você teria nesse valor?", "Zona norte seria minha preferência", "Zona Leste"]}, {"id": "caso-05", "esperado": "sem_interesse", "cliente": ["o problema é a entrada , que vou ter que levantar", "ok", "às casas são muito pequenas pelo o valor , agente está optando para comprar em campinas, Hortolândia e Sumaré", "e região que é mais em conta e às casas é maiores"]}, {"id": "caso-06", "esperado": "duvida", "cliente": ["Oi bom dia", "Estava vendo um AP no Cecília mas não deu certo"]}, {"id": "caso-07", "esperado": "interesse", "cliente": ["Qual casa seria?", "Teria Foto?", "Eu acho que me interesso sim", "Gostaria de ver financiamento", "Obrigada", "Essa mesmo", "Estava vendo se aprovava já um comprador na casa", "Por isso não entrei mais contato"]}, {"id": "caso-08", "esperado": "interesse", "cliente": ["Oi bom dia!", "tudo bem?", "estou procurando uma casa terrea em condominio", "apartamento ja comprei"]}, {"id": "caso-09", "esperado": "interesse", "cliente": ["Sim, sobrado no Jardim São Guilherme"]}, {"id": "caso-10", "esperado": "interesse", "cliente": ["Olá Bom dia...", "Manda o link...", "Pode ser apartamento térreo ou no máximo 1o.andar.", "Nas imediações do Bairro Jardim Dos Estados."]}, {"id": "caso-11", "esperado": "interesse", "cliente": ["Ola", "Seria para venda ou aluguel?", "Gostaria sim", "As condições para pagamentos", "Aguardo"]}, {"id": "caso-12", "esperado": "interesse", "cliente": ["Bom dia", "Ainda não comprei", "Mande as informações desse por favor", "Sim, outras opções e mais informações desse de 139", "Condomínio?", "Esse Village da serra é condomínio?", "Não quero", "Tem que ser condomínio", "Não entrou em contato"]}, {"id": "caso-13", "esperado": "interesse", "cliente": ["Sim", "Poço te ligar", "Agora", "Oi"]}, {"id": "caso-14", "esperado": "interesse", "cliente": ["Qual valor", "Ac permuta por terreno?", "Terreno 10x25.\nParque três meninos.\nAvaliação 350.000"]}, {"id": "caso-15", "esperado": "interesse", "cliente": ["Olá  tudo bem ?", "Em Sorocaba  certo ?", "Pode me passar mais informações  sobre o imóvel"]}, {"id": "caso-16", "esperado": "interesse", "cliente": ["Bom dia", "Zona leste com 2 banheiros pode ser apartamento ou casa", "Até 420 mil", "Qual era mesmo?", "Meu marido não gostou da localização", "Sim", "É zona leste?", "Pode enviar essa então", "Fotos"]}, {"id": "caso-17", "esperado": "interesse", "cliente": ["Oi boa tarde ela precisa vender a casa no Júlio de Mesquita filho", "Pra depois comprar o apartamento", "300 mil o terreno é grande", "Obrigada"]}, {"id": "caso-18", "esperado": "interesse", "cliente": ["Ainda estou", "Sim poderia mandar algumas fotos"]}, {"id": "caso-19", "esperado": "sem_sinal", "cliente": ["Bom dia", "Tudo bem"]}, {"id": "caso-20", "esperado": "interesse", "cliente": ["Boa tarde Victoria tudo bem", "Imóvel na Francisco Xavier de Barros"]}, {"id": "caso-21", "esperado": "sem_sinal", "cliente": ["Ola, tudo bem?"]}, {"id": "caso-22", "esperado": "sem_interesse", "cliente": ["Oi vitória, estou fora do país, no ano que vem retorno. Obrigada"]}, {"id": "caso-23", "esperado": "nao_lead", "cliente": ["Bom dia Victoria.\nObrigado por sua mensagem. \nSou seu colega, corretor, admirador da sua empresa Única Escolha.\nTrabalho Jundiaquara e região de Araçoiaba da Serra. Se precisar de imóvel aqui me chame. \nDevo ter pego um imóvel seu em pesquisa,  não lembro qual foi este imóvel. \nGrande abraço."]}, {"id": "caso-24", "esperado": "sem_interesse", "cliente": ["Oi bom dia", "Vou deixar pro ano que vem , obrigado"]}, {"id": "caso-25", "esperado": "sem_interesse", "cliente": ["Oi Victoria, ainda estou a procura de um apartamento p comprar mas, deixei p resolver isso no próximo ano", "Ok, obrigada e igualmente 🙏", "No momento não"]}, {"id": "caso-26", "esperado": "interesse", "cliente": ["Bom dia", "Pode quero próximo  do centro", "Para comprar", "Dois dormitórios", "300,000", "Em Sorocaba", "Com garagem  de uma suíte", "Ok obgda"]}, {"id": "caso-27", "esperado": "interesse", "cliente": ["Olá, boa tarde", "Ainda tenho interesse", "Estou sim", "Preciso de uma casa com 3 dormitórios com edícula ou com possibilidade da construção de mais um quarto com banheiro", "Você fala da cidade de Sorocaba?", "Meu teto máximo de valor é 500 mil"]}, {"id": "caso-28", "esperado": "interesse", "cliente": ["Oi Victoria, tudo bem e contigo?", "Menina eu até parei de ver pq tudo q eu gostava n tava dentro das minhas condições financeiras aí resolvi dar um tempo", "Tranquilo pode enviar msg sim", "Vivendas do Lago fica onde msm ?", "Por favor 🙏🏻", "Sim", "N custa saber", "Sobre o imóvel msm", "Tamanho do terreno é da construção", "Pode mandar"]}, {"id": "caso-29", "esperado": "duvida", "cliente": ["Olá . Vai estamos procurando mais, obrigado"]}, {"id": "caso-30", "esperado": "interesse", "cliente": ["Oi bom dia td bm", "Eu procuro  imóvel  proximo.ao.centro", "Se.possivel claro", "Sim poe", "Por favor", "Casa", "Vc manda novamente  por favor  n faixa ate 300mil", "Eu nao me lembro  nais vc manda novamente  por gentileza"]}, {"id": "caso-31", "esperado": "sem_sinal", "cliente": ["Mais"]}, {"id": "caso-32", "esperado": "interesse", "cliente": ["Bom dia, não me lembro, onde fica jardim dos ipês?", "Poderia me enviar opções de terrenos à venda nesse local ?"]}, {"id": "caso-33", "esperado": "interesse", "cliente": ["Bom dia tudo bem", "Consegui sim nas mesmas região que te falei", "Não , até agora não consegui", "Por gentileza pode me enviar as opções", "Pose"]}, {"id": "caso-34", "esperado": "sem_interesse", "cliente": ["No momento nao estou interessada.\nObrigada."]}, {"id": "caso-35", "esperado": "interesse", "cliente": ["Oie boa tarde, como está?\nFaz sim, por favor", "muito obrigada"]}, {"id": "caso-36", "esperado": "sem_interesse", "cliente": ["Olá agradeço contato nao estou em busca imóvel minha filha 6 anos vê vídeo meu Cel deve ser clicado em anúncio"]}, {"id": "caso-37", "esperado": "interesse", "cliente": ["Aonde fica msm?", "Bom dia", "Tem foto? Não me recordo"]}, {"id": "caso-38", "esperado": "sem_interesse", "cliente": ["bom dia, Victoria. Tudo bem?\nnão, obrigada"]}, {"id": "caso-39", "esperado": "interesse", "cliente": ["Sim", "Sim", "Quero ver a garagem", "Made foto", "Ok"]}, {"id": "caso-40", "esperado": "interesse", "cliente": ["Tô sim , casa com edicula no central parque Sorocaba", "Alho diferente", "Se tiver em Araçoiaba tbm", "Com edícula também", "Próximo ao centro"]}, {"id": "caso-41", "esperado": "sem_interesse", "cliente": ["Boa tarde não estou mais interessado obrigado pela atenção"]}, {"id": "caso-42", "esperado": "sem_interesse", "cliente": ["Bom dia", "Desculpe n responder", "Ainda não achamos imóvel", "Mas também decidi esperar", "Provavelmente em 2028 irei procurar apartamento"]}, {"id": "caso-43", "esperado": "interesse", "cliente": ["Olá tudo bem?", "Sim, algo que aceite permuta"]}, {"id": "caso-44", "esperado": "sem_interesse", "cliente": ["Bom dia tudo. Bem . Meus pais ainda não se resolveram. Idade avançada são bem devagar . Neste momento vamos deixar para ver ano que vem . Fico grato pelo contato.", "Muito obrigado e bom dia"]}, {"id": "caso-45", "esperado": "interesse", "cliente": ["Oi Victória, tudo bem? Aquele cliente não me respondeu mais... voce tem outro apartamento no Eden?", "Legal, pode me mandar o link?", "O link do anuncio, por favor", "Quero falar com um corretor"]}]'::jsonb) LOOP
    i := i + 1; j := 0;
    FOR t IN SELECT jsonb_array_elements_text(c->'cliente') LOOP
      j := j + 1;
      _r := pg_temp.fala('A', i, c->>'id' || '-' || j, t);
      IF _r IS DISTINCT FROM 'ok' THEN
        RAISE EXCEPTION 'caso % fala %: retorno inesperado %', i, j, coalesce(_r, 'NULL') USING ERRCODE = 'P0001';
      END IF;
    END LOOP;
  END LOOP;
END $$;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-01 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(1) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-02 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(2) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-03 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(3) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-04 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(4) e;
SELECT pg_temp.ok(e.estado = 'nao', 'caso-05 (sem_interesse): termina em nao') FROM pg_temp.fim(5) e;
SELECT pg_temp.ok(e.estado <> 'retomado' AND e.reperguntas <= 1, 'caso-06 (duvida): não termina em retomado; no máximo 1 repergunta') FROM pg_temp.fim(6) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-07 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(7) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-08 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(8) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-09 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(9) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-10 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(10) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-11 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(11) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-12 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(12) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-13 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(13) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-14 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(14) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-15 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(15) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-16 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(16) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-17 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(17) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-18 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(18) e;
SELECT pg_temp.ok(e.estado <> 'retomado' AND e.reperguntas <= 1, 'caso-19 (sem_sinal): não termina em retomado; no máximo 1 repergunta') FROM pg_temp.fim(19) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-20 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(20) e;
SELECT pg_temp.ok(e.estado <> 'retomado' AND e.reperguntas <= 1, 'caso-21 (sem_sinal): não termina em retomado; no máximo 1 repergunta') FROM pg_temp.fim(21) e;
SELECT pg_temp.ok(e.estado = 'nao', 'caso-22 (sem_interesse): termina em nao') FROM pg_temp.fim(22) e;
SELECT pg_temp.ok(e.estado = 'nao', 'caso-23 (nao_lead): termina em nao') FROM pg_temp.fim(23) e;
SELECT pg_temp.ok(e.estado = 'nao', 'caso-24 (sem_interesse): termina em nao') FROM pg_temp.fim(24) e;
SELECT pg_temp.ok(e.estado = 'nao', 'caso-25 (sem_interesse): termina em nao') FROM pg_temp.fim(25) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-26 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(26) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-27 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(27) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-28 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(28) e;
SELECT pg_temp.ok(e.estado <> 'retomado' AND e.reperguntas <= 1, 'caso-29 (duvida): não termina em retomado; no máximo 1 repergunta') FROM pg_temp.fim(29) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-30 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(30) e;
SELECT pg_temp.ok(e.estado <> 'retomado' AND e.reperguntas <= 1, 'caso-31 (sem_sinal): não termina em retomado; no máximo 1 repergunta') FROM pg_temp.fim(31) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-32 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(32) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-33 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(33) e;
SELECT pg_temp.ok(e.estado = 'nao', 'caso-34 (sem_interesse): termina em nao') FROM pg_temp.fim(34) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-35 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(35) e;
SELECT pg_temp.ok(e.estado = 'nao', 'caso-36 (sem_interesse): termina em nao') FROM pg_temp.fim(36) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-37 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(37) e;
SELECT pg_temp.ok(e.estado = 'nao', 'caso-38 (sem_interesse): termina em nao') FROM pg_temp.fim(38) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-39 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(39) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-40 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(40) e;
SELECT pg_temp.ok(e.estado = 'nao', 'caso-41 (sem_interesse): termina em nao') FROM pg_temp.fim(41) e;
SELECT pg_temp.ok(e.estado = 'nao', 'caso-42 (sem_interesse): termina em nao') FROM pg_temp.fim(42) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-43 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(43) e;
SELECT pg_temp.ok(e.estado = 'nao', 'caso-44 (sem_interesse): termina em nao') FROM pg_temp.fim(44) e;
SELECT pg_temp.ok(e.estado = 'retomado', 'caso-45 (interesse): termina em retomado (interesse)') FROM pg_temp.fim(45) e;

-- ---------------------------------------------------------------- extras
-- (a) dúvida: 1 repergunta (nunca 2), lead segue aguardando, sem responsável.
DO $f$ BEGIN PERFORM pg_temp.fala('A', 102, 'a1', 'Mais'); END $f$;
SELECT pg_temp.ok(e.estado = 'enviado' AND e.reperguntas = 1 AND e.responsavel IS NULL
                  AND (SELECT count(*) FROM public.lead_mensagens m WHERE m.conversa_id = pg_temp.id('cv-102') AND m.autor = 'sistema'
                        AND m.texto LIKE '%Só para eu entender: você ainda está procurando imóvel?') = 1,
                  'extra (a) dúvida ("Mais"): 1 repergunta, aquecer_repergunta, lead aguardando sem responsável') FROM pg_temp.fim(102) e;
DO $f$ BEGIN PERFORM pg_temp.fala('A', 102, 'a2', 'Bom dia, tudo bem?'); END $f$;
SELECT pg_temp.ok(e.estado = 'enviado' AND e.reperguntas = 1,
                  'extra (a) dúvida + cumprimento: nunca 2 reperguntas, lead aguardando') FROM pg_temp.fim(102) e;
-- (b) dúvida e, depois da repergunta, outra fala ambígua: aí passa (retomado, com o responsável padrão).
DO $f$ BEGIN PERFORM pg_temp.fala('A', 103, 'b1', 'Mais'); END $f$;
DO $f$ BEGIN PERFORM pg_temp.fala('A', 103, 'b2', 'Pesquisei várias opções'); END $f$;
SELECT pg_temp.ok(e.estado = 'retomado' AND e.reperguntas = 1 AND e.responsavel = pg_temp.id('DONO'),
                  'extra (b) dúvida + 2ª fala ambígua: retomado com o responsável padrão') FROM pg_temp.fim(103) e;
-- (c) SAIR = optout, como hoje.
DO $f$ BEGIN PERFORM pg_temp.fala('A', 104, 'c1', 'SAIR'); END $f$;
SELECT pg_temp.ok(e.estado = 'optout', 'extra (c) SAIR: optout como hoje') FROM pg_temp.fim(104) e;
-- (d) corretor = nao/corretor, como hoje.
DO $f$ BEGIN PERFORM pg_temp.fala('A', 105, 'd1', 'Sou corretor de imóveis, tenho clientes procurando apartamento'); END $f$;
SELECT pg_temp.ok(e.estado = 'nao' AND e.motivo = 'corretor', 'extra (d) corretor: nao/corretor como hoje') FROM pg_temp.fim(105) e;
-- (e) PR #529: "procuro casa" e depois "apartamento já comprei" continua com o dono.
DO $f$ BEGIN PERFORM pg_temp.fala('A', 106, 'e1', 'Sim, estou procurando casa terrea'); END $f$;
DO $f$ BEGIN PERFORM pg_temp.fala('A', 106, 'e2', 'apartamento ja comprei'); END $f$;
SELECT pg_temp.ok(e.estado = 'retomado' AND e.responsavel = pg_temp.id('DONO'),
                  'extra (e) procuro casa + apartamento já comprei: continua retomado (PR #529)') FROM pg_temp.fim(106) e;
-- (f) lead_aquecer_indicacao não muda: ela e as auxiliares que ela usa continuam com o corpo vigente da produção.
SELECT pg_temp.ok((SELECT count(*) FROM (VALUES
    ('public.lead_aquecer_indicacao(text)', 'c2ef83924c7f2957251ee8cb57de248c'),
    ('public.lead_aquecer_resposta_tipo(text)', '4cbb79255d263826c7f7702bef9bb18a'),
    ('public.lead_aquecer_recusa(text)', 'c5a068306549831867f9b75148472be2'),
    ('public.lead_aquecer_busca_ativa(text)', 'ccb88dc618b11dfc368476a51101c7ee'),
    ('public.lead_aquecer_desistencia(text)', '087973ed54138ec88f2f440d2b20edda'),
    ('public.lead_aquecer_neutra(text)', '19b617789299d6778e2316278c7ab9a1'),
    ('public.lead_aquecer_corretor(text)', '49e704a6ed7c1c33d83309a1626ff581'),
    ('public.lead_ia_e_optout(text)', 'bc3e718a81bf351e4c21bfd6f6b5b3dd'),
    ('public.lead_ia_norm(text)', '5d47b4b97b7cb14b44757a298caf02f0'),
    ('public.lead_aquecer_motivo_nao(text)', '499e27217f8b177d171f9e63edc25b28')) v(f, h)
   WHERE md5(pg_get_functiondef(v.f::regprocedure)) = v.h) = 10,
  'extra (f) lead_aquecer_indicacao e as auxiliares que ela usa: corpo igual ao vigente (md5)');
-- (g) recusa: motivo sem_interesse e a mesma mensagem de saída de hoje (com o convite do treinamento, 1x por telefone).
DO $f$ BEGIN PERFORM pg_temp.fala('A', 107, 'g1', 'No momento nao estou interessada. Obrigada.'); END $f$;
SELECT pg_temp.ok(e.estado = 'nao' AND e.motivo = 'sem_interesse'
                  AND (SELECT m.texto FROM public.lead_mensagens m JOIN public.lead_aquecer a ON a.saida_msg_id = m.id
                        WHERE a.lead_id = pg_temp.id('lead-107'))
                      = public.lead_aquecer_saida_texto('nao', 'sem_interesse', true, 'Imobiliaria Ficticia A'),
                  'extra (g) recusa na 1ª resposta: motivo sem_interesse e a mesma mensagem de saída de hoje') FROM pg_temp.fim(107) e;
DO $f$ BEGIN PERFORM pg_temp.fala('A', 108, 'g2', 'Vou deixar pro ano que vem , obrigado'); END $f$;
SELECT pg_temp.ok(e.estado = 'nao' AND e.motivo = 'desistiu', 'extra (g) adiamento na 1ª resposta: motivo desistiu') FROM pg_temp.fim(108) e;
-- (h) já em interesse e JÁ distribuído a corretor: adiamento não mexe (o corretor cuida), como a desistência hoje.
DO $f$ BEGIN PERFORM pg_temp.fala('A', 109, 'h1', 'Qual o valor?'); END $f$;
UPDATE public.leads SET reativo_distribuido_em = now() WHERE id = pg_temp.id('lead-109');
DO $f$ BEGIN PERFORM pg_temp.fala('A', 109, 'h2', 'Mas também decidi esperar'); END $f$;
SELECT pg_temp.ok(e.estado = 'retomado', 'extra (h) retomado + adiamento, já distribuído: não mexe (continua retomado)') FROM pg_temp.fim(109) e;
-- (i) aquecimento fora da Reativação (B): regra antiga intacta ("Mais" = retomado).
DO $f$ BEGIN PERFORM pg_temp.fala('B', 201, 'i1', 'Mais'); END $f$;
SELECT pg_temp.ok(e.estado = 'retomado' AND e.reperguntas = 0,
                  'extra (i) fora da Reativação (aquecer_reativacao desligado): "Mais" continua retomado como hoje') FROM pg_temp.fim(201) e;

-- ---------------------------------------------------------------- devolução 1
-- (j) Mensagem de dúvida gravada na conversa 30 s ANTES do envio desta tentativa não pode pular a 1ª repergunta.
INSERT INTO public.lead_mensagens (organization_id, conversa_id, autor, texto, status, created_at)
SELECT a.organization_id, a.conversa_id, 'cliente', 'Mais', 'recebida', a.enviado_em - interval '30 seconds'
  FROM public.lead_aquecer a WHERE a.lead_id = pg_temp.id('lead-110');
DO $f$ BEGIN PERFORM pg_temp.fala('A', 110, 'j1', 'Pesquisei várias opções'); END $f$;
SELECT pg_temp.ok(e.estado = 'enviado' AND e.reperguntas = 1 AND e.responsavel IS NULL,
                  'extra (j) dúvida do cliente ANTES do envio não conta: 1ª dúvida da tentativa fica aguardando com 1 repergunta') FROM pg_temp.fim(110) e;
DO $f$ BEGIN PERFORM pg_temp.fala('A', 110, 'j2', 'Mais'); END $f$;
SELECT pg_temp.ok(e.estado = 'retomado' AND e.reperguntas = 1 AND e.responsavel = pg_temp.id('DONO'),
                  'extra (j) 2ª dúvida da mesma tentativa: retomado, sem 2ª repergunta') FROM pg_temp.fim(110) e;
-- (k) Dúvida classificada "sim" pelo legado ("procurando mais, obrigado") NÃO é "sim" claro: depois de passar a
-- interesse pela 2ª dúvida, um adiamento ainda tira o lead da lista (nao/desistiu) com a mesma mensagem de saída.
DO $f$ BEGIN PERFORM pg_temp.fala('A', 111, 'k1', 'Vai estamos procurando mais, obrigado.'); END $f$;
SELECT pg_temp.ok(e.estado = 'enviado' AND e.reperguntas = 1,
                  'extra (k) dúvida ("procurando mais, obrigado"): aguardando com 1 repergunta') FROM pg_temp.fim(111) e;
DO $f$ BEGIN PERFORM pg_temp.fala('A', 111, 'k2', 'Mais'); END $f$;
DO $f$ BEGIN PERFORM pg_temp.fala('A', 111, 'k3', 'Mas também decidi esperar.'); END $f$;
SELECT pg_temp.ok(e.estado = 'nao' AND e.motivo = 'desistiu' AND e.reperguntas = 1
                  AND (SELECT m.texto FROM public.lead_mensagens m JOIN public.lead_aquecer a ON a.saida_msg_id = m.id
                        WHERE a.lead_id = pg_temp.id('lead-111'))
                      = public.lead_aquecer_saida_texto('nao', 'desistiu', true, 'Imobiliaria Ficticia A')
                  AND EXISTS (SELECT 1 FROM public.lead_eventos v WHERE v.lead_id = pg_temp.id('lead-111') AND v.para = 'aquecer_retomado')
                  AND EXISTS (SELECT 1 FROM public.lead_eventos v WHERE v.lead_id = pg_temp.id('lead-111') AND v.para = 'aquecer_nao'
                               AND v.nota LIKE '%(desistiu). Saiu de "Responderam com interesse".'),
                  'extra (k) dúvida + dúvida (retomado) + adiamento: nao/desistiu (dúvida não é "sim" claro), mensagem de saída') FROM pg_temp.fim(111) e;
-- (l) Recusa explícita classificada "nao" pelo legado: na Reativação o motivo é sem_interesse (não desistiu).
DO $f$ BEGIN PERFORM pg_temp.fala('A', 112, 'l1', 'Não estou procurando imóvel.'); END $f$;
SELECT pg_temp.ok(e.estado = 'nao' AND e.motivo = 'sem_interesse'
                  AND (SELECT m.texto FROM public.lead_mensagens m JOIN public.lead_aquecer a ON a.saida_msg_id = m.id
                        WHERE a.lead_id = pg_temp.id('lead-112'))
                      = public.lead_aquecer_saida_texto('nao', 'sem_interesse', true, 'Imobiliaria Ficticia A'),
                  'extra (l) recusa explícita na 1ª resposta ("Não estou procurando imóvel."): nao/sem_interesse e a mesma saída') FROM pg_temp.fim(112) e;
-- (m) Já em "Responderam com interesse" por pergunta (sinal claro) e depois recusa explícita: sai com sem_interesse.
DO $f$ BEGIN PERFORM pg_temp.fala('A', 113, 'm1', 'Qual o valor?'); END $f$;
DO $f$ BEGIN PERFORM pg_temp.fala('A', 113, 'm2', 'Não estou procurando imóvel.'); END $f$;
SELECT pg_temp.ok(e.estado = 'nao' AND e.motivo = 'sem_interesse'
                  AND EXISTS (SELECT 1 FROM public.lead_eventos v WHERE v.lead_id = pg_temp.id('lead-113') AND v.para = 'aquecer_nao'
                               AND v.nota LIKE '%(sem interesse). Saiu de "Responderam com interesse".'),
                  'extra (m) retomado ("Qual o valor?") + recusa explícita: nao/sem_interesse, saiu de "Responderam com interesse"') FROM pg_temp.fim(113) e;
-- (n) Fora da Reativação (B) o motivo e a classificação seguem os de hoje.
DO $f$ BEGIN PERFORM pg_temp.fala('B', 202, 'n1', 'Não, obrigado. Vou aguardar.'); END $f$;
SELECT pg_temp.ok(e.estado = 'nao' AND e.motivo = 'sem_interesse',
                  'extra (n) fora da Reativação: "Não, obrigado. Vou aguardar." continua nao/sem_interesse (motivo legado)') FROM pg_temp.fim(202) e;
DO $f$ BEGIN PERFORM pg_temp.fala('B', 203, 'n2', 'Vou deixar pro ano que vem'); END $f$;
SELECT pg_temp.ok(e.estado = 'retomado' AND e.reperguntas = 0,
                  'extra (n) fora da Reativação: "Vou deixar pro ano que vem" não vira "não" (regra só da Reativação)') FROM pg_temp.fim(203) e;

-- ---------------------------------------------------------------- resultado (protocolo do kit)
SELECT CASE WHEN ok THEN 'ok    ' ELSE 'FALHA ' END || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
