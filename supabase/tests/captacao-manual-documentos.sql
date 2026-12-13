-- F2. Só pelo runner-sql.sh (v3) em banco descartável, com -base.sql antes da migration.
RESET ROLE;
CREATE TEMP TABLE r(ok bool NOT NULL, msg text PRIMARY KEY);
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE TEMP TABLE subcasos(grupo text, ok bool NOT NULL);
CREATE FUNCTION pg_temp.fecha(_grupo text, _n int, _msg text) RETURNS void LANGUAGE sql AS $$
  SELECT pg_temp.ok(count(*)=_n AND bool_and(ok), _msg) FROM subcasos WHERE grupo=_grupo $$;

-- Contagens positivas e conteúdo integral, antes de fabricar qualquer outro caso.
SELECT pg_temp.ok(caps=(SELECT jsonb_agg(c ORDER BY id) FROM public.exclusive_captures c)
  AND EXISTS (SELECT FROM public.exclusive_captures WHERE id=pg_temp.id('antiga') AND status='aprovada' AND manual)
  AND NOT EXISTS (SELECT FROM public.exclusive_documents WHERE capture_id=pg_temp.id('antiga') AND kind<>'assinado'),
  'D1 aprovada antiga intacta') FROM antes;
SELECT pg_temp.ok((SELECT count(*) FROM public.exclusive_documents)=1 AND (SELECT count(*) FROM public.exclusive_history)=1
  AND docs=(SELECT jsonb_agg(d ORDER BY id) FROM public.exclusive_documents d)
  AND hist=(SELECT jsonb_agg(h ORDER BY id) FROM public.exclusive_history h), 'D2 documentos e historico intactos') FROM antes;
DO $$ BEGIN
  IF (SELECT count(*) FROM definicoes d JOIN pg_proc p USING(oid) WHERE d.atributos=to_jsonb(p)-'prosrc')<>3
    OR current_setting('max.banco_descartavel',true) IS DISTINCT FROM 't_2c85c0b1'
  THEN RAISE EXCEPTION 'Atributos ou ambiente inválidos'; END IF;
END $$;

-- Os mesmos cenários 1..8 nas duas modalidades. A normal tem os campos exigidos;
-- a manual deixa os campos digitados opcionais vazios. Um id novo por tentativa.
CREATE FUNCTION pg_temp.nova(n int, normal bool, estado text, captador uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  alvo uuid := gen_random_uuid(); org uuid := pg_temp.id('A');
  pessoa jsonb := '{"nome_completo":"Proprietario Ficticio","cpf":"111.444.777-35"}';
  ficha jsonb := '{"imovel":{"endereco":"Rua Teste","municipio":"Cidade"},"condicoes":{"prazo_dias_numero":"180","comissao_percentual_numero":"6"}}';
BEGIN
  IF normal THEN
    pessoa := pessoa || '{"rg":"x","endereco_completo":"x","nacionalidade":"x","estado_civil":"x","email":"x@example.test","telefone_1":"x"}'::jsonb;
    ficha := '{"imovel":{"tipo_imovel":"x","endereco":"x","bairro":"x","municipio":"x","estado":"SP",
      "classificacao_fiscal_iptu":"x","numero_matricula":"x","cartorio_registro":"x","valor_imovel":"1"},
      "condicoes":{"prazo_dias_numero":"180","prazo_dias_extenso":"x","prazo_dias_uteis_numero":"1",
      "prazo_dias_uteis_extenso":"x","comissao_percentual_numero":"6","comissao_percentual_extenso":"x","foro_comarca":"x","foro_estado":"SP"}}';
  END IF;
  ficha := ficha || jsonb_build_object('proprietario_1',pessoa,'proprietario_2','{}'::jsonb,
      'data_assinatura',pg_temp.hoje()-10,'dossie',jsonb_build_array(pg_temp.id('acao')));
  IF n IN (1,2,3,7,11) THEN ficha := ficha || jsonb_build_object('proprietario_2',pessoa); END IF;
  IF n=3 THEN ficha := ficha || jsonb_build_object('proprietarios_extras',jsonb_build_array(pessoa)); END IF;
  IF n IN (13,14) THEN ficha := ficha-'dossie'; END IF;
  IF n=15 THEN ficha := ficha-'data_assinatura'; END IF;
  IF n=0 THEN ficha := '{}'; END IF;
  SET LOCAL session_replication_role=replica;
  INSERT INTO public.exclusive_captures(id,captor_id,created_by,template,unit_id,status,form_data,broker_name,
    broker_cpf,broker_creci,organization_id,manual)
  VALUES (alvo,captador,captador,'remax-padrao',pg_temp.id('unidade'),estado,ficha,'Teste','11144477735','CRECI 1',org,NOT normal);
  INSERT INTO public.exclusive_documents(capture_id,kind,owner_index,storage_path,file_name,uploaded_by,organization_id,descricao)
  SELECT alvo, tipo, idx, org||'/'||alvo||'/'||gen_random_uuid()||'.pdf','teste.pdf',captador,org,
         CASE WHEN tipo='outros' THEN 'Outro' END
  FROM (VALUES ('assinado',0,NOT normal AND n<>16),('matricula',CASE WHEN n=10 THEN 1 ELSE 0 END,n NOT IN (4,11,12,13)),
    ('iptu',0,n NOT IN (5,11,12)),('cnh',1,n NOT IN (6,8,11,12)),('rg',1,n=8),('cpf',1,n=8),
    ('cnh',2,n IN (3,7)),('rg',2,n=2),('residencia',0,n IN (6,7,11)),('outros',-1,n=11)) d(tipo,idx,incluir)
  WHERE incluir AND n<>0;
  SET LOCAL session_replication_role=origin;
  RETURN alvo;
END $$;

CREATE FUNCTION pg_temp.foto(alvo uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_array(to_jsonb(c),
    (SELECT jsonb_agg(d ORDER BY id) FROM public.exclusive_documents d WHERE capture_id=alvo),
    (SELECT jsonb_agg(h ORDER BY id) FROM public.exclusive_history h WHERE capture_id=alvo),
    (SELECT jsonb_agg(a ORDER BY id) FROM public.exclusive_auto_registro a WHERE capture_id=alvo),
    (SELECT jsonb_agg(l ORDER BY document_id) FROM public.exclusive_auto_leitura l WHERE capture_id=alvo))
  FROM public.exclusive_captures c WHERE id=alvo $$;

-- Um subcaso = chamada real + resultado exato + efeitos lidos fora da RLS do ator.
CREATE FUNCTION pg_temp.caso(grupo text, n int, porta text, esperado text,
    quem text DEFAULT 'dono', titular text DEFAULT 'dono', estado text DEFAULT 'rascunho') RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  uid uuid := CASE WHEN quem<>'anon' THEN pg_temp.id(quem) END;
  papel text := CASE WHEN uid IS NULL THEN 'anon' ELSE 'authenticated' END;
  alvo uuid; caminho text; antes jsonb; ve bool; visivel bool; resposta jsonb;
  codigo text := '00000'; mensagem text; certo bool; aprovado bool; enviado bool;
  salvar jsonb := '{"imovel":{"bairro":"Novo"}}';
  documento uuid; leitura timestamptz;
BEGIN
  alvo := pg_temp.nova(n,porta='normal',estado,pg_temp.id(titular));
  caminho := pg_temp.id('A')||'/'||alvo||'/'||gen_random_uuid()||'.pdf';
  IF porta='anexo' THEN
    INSERT INTO storage.objects(bucket_id,name,metadata) VALUES ('exclusive-captures',caminho,'{"mimetype":"application/pdf"}');
  END IF;
  IF porta IN ('auto','contestada') THEN
    PERFORM public.exclusive_auto_gravar_leitura(alvo,d.id,d.storage_path,jsonb_build_object(
      'arquivo_sha256',md5(alvo::text)||md5('2'||alvo),'data_corpo',pg_temp.hoje()-10,'data_registro',pg_temp.hoje()-10,
      'data_base',pg_temp.hoje()-10,'data_fonte','registro','pdf_lido',true,'registro_lido',true,'rodadas',1,
      'envelope_incompleto',false,'data_manuscrita',false,'eh_contrato',true,'legivel',true,'assinatura_proprietario',true,
      'prazo_dias',180,'comissao','6','proprietarios',jsonb_build_array(jsonb_build_object('cpf','111.444.777-35','nome','Proprietario Ficticio')),
      'endereco','Rua Teste')) FROM public.exclusive_documents d WHERE d.capture_id=alvo AND kind='assinado';
    SELECT document_id,lido_em INTO STRICT documento,leitura FROM public.exclusive_auto_leitura WHERE capture_id=alvo;
  END IF;
  antes := pg_temp.foto(alvo);
  IF porta='aprovar' THEN
    -- Função interna, sem EXECUTE para o cliente. Estado inicial enviada, chamada direta pelo dono da transição.
    SET LOCAL ROLE mt_1b_definer;
  ELSE
    SELECT a.ve INTO ve FROM atores a WHERE k=quem;
    SET LOCAL SESSION AUTHORIZATION authenticator;
    PERFORM set_config('role',papel,true);
  END IF;
  PERFORM set_config('request.jwt.claims',json_build_object('role',papel,'sub',uid)::text,true);
  PERFORM set_config('request.jwt.claim.sub',coalesce(uid::text,''),true);
  IF auth.uid() IS DISTINCT FROM uid OR current_setting('session_replication_role')<>'origin'
     OR (porta<>'aprovar' AND (current_user<>papel OR session_user<>'authenticator'))
  THEN RAISE EXCEPTION 'Sessão inválida'; END IF;
  IF porta<>'aprovar' AND uid IS NOT NULL THEN
    SELECT EXISTS(SELECT FROM public.exclusive_captures WHERE id=alvo) INTO visivel;
    IF visivel IS DISTINCT FROM ve THEN RAISE EXCEPTION 'Visibilidade inesperada: %',quem; END IF;
    IF n<>0 AND (EXISTS (SELECT FROM public.exclusive_documents WHERE capture_id=alvo)) IS DISTINCT FROM ve THEN
      RAISE EXCEPTION 'Visibilidade de documentos inesperada';
    END IF;
  ELSIF uid IS NULL THEN
    BEGIN
      PERFORM 1 FROM public.exclusive_documents WHERE capture_id=alvo;
      RAISE EXCEPTION 'Leitura anônima';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END IF;
  BEGIN
    CASE porta
      WHEN 'gestor' THEN resposta := public.exclusive_auto_enviar_gestor(alvo,false,NULL,NULL,true);
      WHEN 'contestada' THEN resposta := public.exclusive_auto_enviar_gestor(alvo,true,documento,leitura,false);
      WHEN 'aprovar','aprovar_cliente' THEN PERFORM public.exclusive_aprovar_auto(alvo,'manual');
      WHEN 'helper' THEN PERFORM public.exclusive_documentos_faltantes(alvo);
      WHEN 'salvar' THEN PERFORM public.exclusive_save(alvo,salvar,'','');
      WHEN 'anexo' THEN PERFORM public.exclusive_register_document(alvo,'cnh',1,caminho,'teste.pdf');
      WHEN 'manual','normal','auto' THEN PERFORM public.exclusive_transition(alvo,'enviar');
      ELSE RAISE EXCEPTION 'Porta desconhecida';
    END CASE;
  EXCEPTION WHEN OTHERS THEN codigo:=SQLSTATE; mensagem:=SQLERRM;
  END;
  RESET ROLE;
  RESET SESSION AUTHORIZATION;
  IF esperado NOT IN ('enviada','aprovada','salvo','anexado') THEN
    certo := CASE WHEN esperado='42501' THEN codigo='42501' ELSE codigo='P0001' AND mensagem=esperado END
      AND antes=pg_temp.foto(alvo) AND (SELECT status=estado FROM public.exclusive_captures WHERE id=alvo)
      AND NOT EXISTS (SELECT FROM public.exclusive_history WHERE capture_id=alvo)
      AND NOT EXISTS (SELECT FROM public.exclusive_auto_registro WHERE capture_id=alvo);
  ELSIF esperado='salvo' THEN
    certo := codigo='00000' AND (SELECT status='rascunho' AND form_data=salvar FROM public.exclusive_captures WHERE id=alvo)
      AND NOT EXISTS (SELECT FROM public.exclusive_documents WHERE capture_id=alvo)
      AND EXISTS (SELECT FROM public.exclusive_history WHERE capture_id=alvo AND action='editada' AND actor_id=uid);
  ELSIF esperado='anexado' THEN
    certo := codigo='00000' AND (SELECT status=estado FROM public.exclusive_captures WHERE id=alvo)
      AND EXISTS (SELECT FROM public.exclusive_documents WHERE capture_id=alvo AND uploaded_by=uid AND kind='cnh' AND owner_index=1);
  ELSE
    aprovado := esperado='aprovada'; enviado := porta<>'aprovar';
    certo := codigo='00000' AND (SELECT status=esperado AND (NOT aprovado OR signed_on=pg_temp.hoje()-10)
      FROM public.exclusive_captures WHERE id=alvo)
      AND (SELECT count(*) FROM public.exclusive_history WHERE capture_id=alvo AND action='enviar' AND actor_id=uid)=enviado::int
      AND (SELECT count(*) FROM public.exclusive_history WHERE capture_id=alvo AND action='aprovar' AND actor_id=uid)=aprovado::int
      AND (SELECT count(*) FROM public.exclusive_auto_registro WHERE capture_id=alvo)=(enviado AND porta<>'normal')::int
      AND NOT EXISTS (SELECT FROM public.exclusive_documents WHERE capture_id=alvo AND kind='gerado')
      AND NOT EXISTS (SELECT FROM public.clicksign_envelopes WHERE capture_id=alvo)
      AND (porta NOT IN ('gestor','contestada') OR resposta->>'status'='enviada')
      AND (porta<>'contestada' OR (SELECT data_contestada FROM public.exclusive_auto_leitura WHERE capture_id=alvo));
  END IF;
  INSERT INTO subcasos VALUES (grupo,coalesce(certo,false));
END $$;

INSERT INTO storage.buckets(id,name) VALUES ('exclusive-captures','exclusive-captures');
-- Somente a projeção local dos metadados sintéticos de Storage (clone-bootstrap não traz suas políticas).
CREATE POLICY f2_arquivo ON storage.objects FOR SELECT TO mt_1b_definer USING (bucket_id='exclusive-captures');

DO $$ DECLARE
  pref text := 'Anexe os documentos que faltam antes de enviar: ';
  p1 text := 'RG e CPF ou CNH do proprietário 1'; p2 text := 'RG e CPF ou CNH do proprietário 2';
  mat text := 'Matrícula do imóvel'; iptu text := 'IPTU do imóvel';
  negado text := 'Ação não permitida'; invisivel text := 'Captação não disponível';
  k text; m10 bool;
BEGIN
  FOR i IN 1..8 LOOP
    PERFORM pg_temp.caso('M'||i,i,'manual', CASE i WHEN 1 THEN pref||p2 WHEN 2 THEN pref||p2
      WHEN 3 THEN pref||'RG e CPF ou CNH do proprietário 3' WHEN 4 THEN pref||mat WHEN 5 THEN pref||iptu
      WHEN 6 THEN pref||p1 ELSE 'aprovada' END);
    PERFORM pg_temp.caso('N'||i,i,'normal', CASE WHEN i IN (4,5) THEN 'Anexe a matrícula e o IPTU do imóvel antes de enviar'
      WHEN i<=6 THEN 'Anexe RG e CPF ou CNH de cada proprietário (falta o '||CASE i WHEN 6 THEN 1 WHEN 3 THEN 3 ELSE 2 END||'º)'
      ELSE 'enviada' END);
  END LOOP;
  PERFORM pg_temp.caso('M9',9,'manual','aprovada');
  -- O CHECK impede até montar M10. Subtransação exclusiva do descartável: desfaz DDL, fixture e tentativa.
  BEGIN
    ALTER TABLE public.exclusive_documents DROP CONSTRAINT exclusive_documents_check;
    PERFORM pg_temp.caso('M10',10,'manual',pref||mat);
    SELECT ok INTO STRICT m10 FROM subcasos WHERE grupo='M10';
    RAISE SQLSTATE 'ZX010';
  EXCEPTION WHEN SQLSTATE 'ZX010' THEN NULL; END;
  PERFORM pg_temp.ok(m10 AND EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.exclusive_documents'::regclass
    AND conname='exclusive_documents_check' AND convalidated), 'M10 matricula fora do imovel');
  PERFORM pg_temp.caso('M11',11,'manual',pref||p1||', '||p2||', '||mat||', '||iptu);
  PERFORM pg_temp.caso('M12',12,'manual',pref||p1||', '||mat||', '||iptu);
  PERFORM pg_temp.caso('M12',13,'manual',pref||mat);
  PERFORM pg_temp.caso('M12',14,'manual','Marque ao menos 1 ação no Plano de Marketing antes de enviar');
  PERFORM pg_temp.caso('M12',15,'manual','Informe a data de assinatura do contrato (não pode ser futura nem anterior a 01/01/2000)');
  PERFORM pg_temp.caso('M12',16,'manual','Anexe o contrato assinado antes de enviar');
  PERFORM pg_temp.caso('A1',1,'aprovar',pref||p2,'dono','dono','enviada');
  PERFORM pg_temp.caso('A2',7,'aprovar','aprovada','dono','dono','enviada');
  PERFORM pg_temp.caso('R1',1,'manual',pref||p2,'dono','dono','devolvida');
  PERFORM pg_temp.caso('R2',7,'manual','aprovada','dono','dono','devolvida');
  PERFORM pg_temp.caso('H1',1,'helper','42501','anon');
  PERFORM pg_temp.caso('H2',1,'helper','42501');
  PERFORM pg_temp.caso('S1',0,'salvar','salvo');
  FOR k IN SELECT a.k FROM atores a WHERE ve LOOP
    PERFORM pg_temp.caso('S1',0,'anexo','anexado',k);
    PERFORM pg_temp.caso('S1',0,'anexo','anexado',k,'dono','devolvida');
    IF k<>'dono' THEN
      PERFORM pg_temp.caso('M6',6,'manual',pref||p1,k);
      PERFORM pg_temp.caso('M9',9,'manual','aprovada',k);
      PERFORM pg_temp.caso('M6',6,'manual',pref||p1,k,k);
      PERFORM pg_temp.caso('M9',9,'manual','aprovada',k,k);
    END IF;
  END LOOP;
  INSERT INTO public.exclusive_auto_config(organization_id,modo) VALUES (pg_temp.id('A'),'valendo');
  PERFORM pg_temp.caso('G1',1,'gestor',pref||p2);
  PERFORM pg_temp.caso('G2',7,'gestor','enviada');
  PERFORM pg_temp.caso('G1',6,'contestada',pref||p1);
  PERFORM pg_temp.caso('G2',9,'contestada','enviada');
  PERFORM pg_temp.caso('M7',7,'auto','aprovada');
  PERFORM pg_temp.caso('M9',9,'auto','aprovada');
  PERFORM pg_temp.caso('M6',6,'auto',pref||p1);
  FOR k IN SELECT a.k FROM atores a WHERE a.k<>'dono' LOOP
    PERFORM pg_temp.caso('G1',1,'gestor',negado,k);
    PERFORM pg_temp.caso('G2',7,'gestor',negado,k);
    IF k IN ('outro','externo','vistoria','gestora','contratos') THEN
      PERFORM pg_temp.caso('I1',1,'manual',invisivel,k);
      PERFORM pg_temp.caso('I1',7,'manual',invisivel,k);
      PERFORM pg_temp.caso('I1',1,'aprovar_cliente','42501',k,'dono','enviada');
      PERFORM pg_temp.caso('I1',0,'anexo',invisivel,k);
      PERFORM pg_temp.caso('I1',0,'anexo',invisivel,k,'dono','devolvida');
    END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['manual','gestor','aprovar_cliente','anexo'] LOOP
    PERFORM pg_temp.caso('I2',1,k,'42501','anon');
  END LOOP;
  PERFORM pg_temp.caso('I2',0,'anexo','42501','anon','dono','devolvida');
END $$;

-- Relatório v3: cada rótulo exige todos os seus subcasos, quantidade exata.
SELECT pg_temp.fecha('M1',1,'M1 segundo sem documento');
SELECT pg_temp.fecha('M2',1,'M2 segundo so RG');
SELECT pg_temp.fecha('M3',1,'M3 extra sem documento');
SELECT pg_temp.fecha('M4',1,'M4 falta matricula');
SELECT pg_temp.fecha('M5',1,'M5 falta IPTU');
SELECT pg_temp.fecha('M6',8,'M6 primeiro sem documento e editores autorizados');
SELECT pg_temp.fecha('M7',2,'M7 segundo so CNH aprova');
SELECT pg_temp.fecha('M8',1,'M8 sem residencia aprova');
SELECT pg_temp.fecha('M9',8,'M9 assinado sem gerar nem Clicksign aprova');
SELECT pg_temp.fecha('M11',1,'M11 mensagem sem dados pessoais');
SELECT pg_temp.fecha('M12',5,'M12 recusa sem efeitos');
SELECT pg_temp.fecha('N1',1,'N1 segundo sem documento');
SELECT pg_temp.fecha('N2',1,'N2 segundo so RG');
SELECT pg_temp.fecha('N3',1,'N3 extra sem documento');
SELECT pg_temp.fecha('N4',1,'N4 falta matricula');
SELECT pg_temp.fecha('N5',1,'N5 falta IPTU');
SELECT pg_temp.fecha('N6',1,'N6 primeiro sem documento');
SELECT pg_temp.fecha('N7',1,'N7 segundo so CNH envia');
SELECT pg_temp.fecha('N8',1,'N8 sem residencia envia');
SELECT pg_temp.fecha('G1',10,'G1 encaminhar sem documento recusa');
SELECT pg_temp.fecha('G2',10,'G2 encaminhar completo envia so pelo captador');
SELECT pg_temp.fecha('A1',1,'A1 enviada sem documento recusa');
SELECT pg_temp.fecha('A2',1,'A2 enviada completa aprova');
SELECT pg_temp.fecha('R1',1,'R1 devolvida incompleta recusa');
SELECT pg_temp.fecha('R2',1,'R2 devolvida completa aprova');
SELECT pg_temp.fecha('H1',1,'H1 auxiliar privado anon');
SELECT pg_temp.fecha('H2',1,'H2 auxiliar privado authenticated');
SELECT pg_temp.fecha('I1',25,'I1 isolamento por equipe e imobiliaria');
SELECT pg_temp.fecha('I2',5,'I2 sem login');
SELECT pg_temp.fecha('S1',9,'S1 salvar rascunho sem documento e anexar');
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
