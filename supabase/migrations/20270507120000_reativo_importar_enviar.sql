-- 6238 / 42077 · F4 (fatia 1 do cartão t_0aa1ff5e). Banco do "Importar lote" e do "Enviar" da Reativação da Única.
-- Aditiva e SEM EFEITO ao ser aplicada: não importa, não liga a chave (rodada.ativo segue false), não envia.
--  * prova relaxada: arquivado na C2S + data do arquivamento + telefone; base legal gravada UMA vez por rodada;
--  * coorte de 1 a 300 (era exatamente 300);
--  * importação por páginas (progresso salvo), idempotente, com backup antes de gravar e desfazer;
--  * "Enviar": confere saúde dos chips e histórico de verdade, grava a validade (2 h) com quem clicou e sela até 50;
--  * executor_pronto() só é true com a chave da rodada ligada pelo clique, canal e modelo cadastrados e 1 chip ativo.
-- Reversão: docs/sql/rollback/20270507120000_reativo_importar_enviar.rollback.sql (mantém dados e histórico).
BEGIN;
SET LOCAL search_path = pg_catalog, reativo_lote;

-- ===== (A) Estruturas novas (privadas: RLS ligada, sem concessão a nenhum papel) =====
ALTER TABLE reativo_lote.rodada ADD COLUMN IF NOT EXISTS base_legal text,
  ADD COLUMN IF NOT EXISTS liberado_por uuid, ADD COLUMN IF NOT EXISTS liberado_em timestamptz;

CREATE TABLE IF NOT EXISTS reativo_lote.importacao (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org uuid NOT NULL REFERENCES reativo_lote.rodada,
  estado text NOT NULL CHECK (estado IN ('baixando','pronta','gravada','desfeita')),
  pagina int NOT NULL DEFAULT 0, baixados int NOT NULL DEFAULT 0, resumo jsonb NOT NULL DEFAULT '{}',
  iniciada timestamptz NOT NULL DEFAULT clock_timestamp(), atualizada timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX IF NOT EXISTS importacao_uma_aberta ON reativo_lote.importacao(org) WHERE estado IN ('baixando','pronta');
-- Cópia de trabalho da C2S (só o necessário; apagada ao gravar). Nada disto sai para o navegador.
CREATE TABLE IF NOT EXISTS reativo_lote.baixa (
  importacao uuid NOT NULL REFERENCES reativo_lote.importacao ON DELETE CASCADE, c2s text NOT NULL, tel text NOT NULL,
  nome text, cod text, cidade text, aberto boolean NOT NULL DEFAULT false, arquivado timestamptz, criado timestamptz,
  PRIMARY KEY (importacao, c2s)
);
CREATE TABLE IF NOT EXISTS reativo_lote.importacao_lead (
  importacao uuid NOT NULL REFERENCES reativo_lote.importacao ON DELETE CASCADE, lead uuid NOT NULL, PRIMARY KEY (importacao, lead)
);
CREATE TABLE IF NOT EXISTS reativo_lote.importacao_backup (
  importacao uuid NOT NULL REFERENCES reativo_lote.importacao ON DELETE CASCADE, tabela text NOT NULL, dados jsonb NOT NULL,
  em timestamptz NOT NULL DEFAULT clock_timestamp()
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['importacao','baixa','importacao_lead','importacao_backup'] LOOP
    EXECUTE format('ALTER TABLE reativo_lote.%I ENABLE ROW LEVEL SECURITY',t);
  END LOOP;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA reativo_lote FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION reativo_lote.base_legal_texto() RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT 'Lead que procurou a RE/MAX Única Escolha por iniciativa própria (via C2S) e não fechou; contato para retomar o interesse dele em imóvel.'::text
$$;

-- ===== (B) Prova relaxada e coorte de 1 a 300, por âncora exata (cada âncora existe exatamente uma vez; senão para) =====
DO $migration$
DECLARE p record; fn regprocedure; ddl text; original text; modificado text; n integer;
BEGIN
  FOR p IN SELECT * FROM (VALUES
    ('reativo_lote.fichas(uuid,timestamptz,uuid[],uuid)','p.evento IS NOT NULL',
     $a$AND p.arquivado AND p.evento IS NOT NULL AND p.data_arquivo BETWEEN$a$, $b$AND p.arquivado AND p.data_arquivo BETWEEN$b$),
    ('reativo_lote.fichas(uuid,timestamptz,uuid[],uuid)','p.evento IS NOT NULL',
     $a$AND p.conferida BETWEEN p.data_arquivo AND t AND p.vigente_ate>t AND isfinite(p.vigente_ate)) IS NOT TRUE THEN 'arquivo'$a$,
     $b$) IS NOT TRUE THEN 'arquivo'$b$),
    ('reativo_lote.fichas(uuid,timestamptz,uuid[],uuid)','p.evento IS NOT NULL',
     $a$WHEN (p.whatsapp AND x.fone ~$a$, $b$WHEN (x.fone ~$b$),
    ('reativo_lote.fichas(uuid,timestamptz,uuid[],uuid)','p.evento IS NOT NULL',
     $a$p.finalidade='reativacao' AND p.documento IS NOT NULL AND p.data_base<=t AND isfinite(p.data_base) AND NOT p.revogada)$a$,
     $b$p.finalidade='reativacao' AND (SELECT r.base_legal=reativo_lote.base_legal_texto() FROM reativo_lote.rodada r WHERE r.org=o) AND p.revogada IS NOT TRUE)$b$),
    ('reativo_lote.impedimento(uuid,timestamptz)','WHERE org=o)<>300',
     $a$WHERE org=o)<>300$a$, $b$WHERE org=o) NOT BETWEEN 1 AND 300$b$)
  ) v(assinatura,marca,ancora,novo) LOOP
    fn:=p.assinatura::regprocedure;
    SELECT prosrc INTO original FROM pg_proc WHERE oid=fn;
    CONTINUE WHEN position(p.ancora IN original)=0 AND position(p.novo IN original)>0;   -- este trecho já foi trocado (idempotente)
    n:=(length(original)-length(replace(original,p.ancora,'')))/length(p.ancora);
    IF n<>1 THEN RAISE EXCEPTION 'Ancora de % encontrada % vezes',p.assinatura,n; END IF;
    modificado:=replace(original,p.ancora,p.novo);
    ddl:=pg_get_functiondef(fn);
    EXECUTE replace(ddl,original,modificado);
  END LOOP;
  IF position('p.evento IS NOT NULL' IN (SELECT prosrc FROM pg_proc WHERE oid='reativo_lote.fichas(uuid,timestamptz,uuid[],uuid)'::regprocedure))>0
    OR position('<>300' IN (SELECT prosrc FROM pg_proc WHERE oid='reativo_lote.impedimento(uuid,timestamptz)'::regprocedure))>0
  THEN RAISE EXCEPTION 'Relaxamento da prova nao aplicado'; END IF;
END $migration$;

-- Gate do executor: true SÓ quando a chave da rodada foi ligada pelo clique em Enviar (rodada.ativo), há canal e
-- modelo cadastrados (os mesmos chips e texto dos lotes 1–5) e ao menos 1 chip ativo (sem pausa). Nenhum outro gatilho.
CREATE OR REPLACE FUNCTION reativo_lote.executor_pronto() RETURNS boolean LANGUAGE sql SET search_path='' AS $$
  SELECT EXISTS(SELECT FROM reativo_lote.rodada r
    WHERE r.ativo AND EXISTS(SELECT FROM reativo_lote.canal a WHERE a.org=r.org)
      AND EXISTS(SELECT FROM reativo_lote.modelo m WHERE m.org=r.org)
      AND EXISTS(SELECT FROM public.lead_aquecer_chips k WHERE k.organization_id=r.org AND k.pausado_em IS NULL))
$$;

-- ===== (C) Importar: iniciar, receber página, gravar, desfazer =====
CREATE OR REPLACE FUNCTION reativo_lote.pendentes(o uuid) RETURNS integer LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT count(*)::int FROM reativo_lote.coorte c WHERE c.org=o
    AND NOT EXISTS(SELECT FROM public.lead_aquecer a WHERE a.lead_id=c.lead)
    AND NOT EXISTS(SELECT FROM reativo_lote.historico h WHERE h.org=o AND h.c2s=c.c2s)
$$;
CREATE OR REPLACE FUNCTION reativo_lote.somar_contagens(paginas jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT coalesce(jsonb_object_agg(k,s),'{}'::jsonb) FROM (
    SELECT c.key k, sum(c.value::int) s FROM jsonb_each(coalesce(paginas,'{}'::jsonb)) p, jsonb_each_text(p.value) c
    WHERE c.key<>'total' GROUP BY c.key) z
$$;
CREATE OR REPLACE FUNCTION reativo_lote.importacao_json(i reativo_lote.importacao) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT jsonb_build_object('id',i.id,'estado',i.estado,'pagina',i.pagina,'baixados',i.baixados,'resumo',i.resumo-'paginas','iniciada',i.iniciada)
$$;

CREATE OR REPLACE FUNCTION reativo_lote.importar_iniciar(o uuid, recomecar boolean) RETURNS jsonb LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE i reativo_lote.importacao; n int;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('importar:'||o,6238));
  -- Base legal: gravada UMA vez por rodada, nunca sobrescrita.
  UPDATE reativo_lote.rodada SET base_legal=reativo_lote.base_legal_texto() WHERE org=o AND base_legal IS NULL;
  SELECT * INTO i FROM reativo_lote.importacao WHERE org=o AND estado IN ('baixando','pronta');
  IF FOUND AND (recomecar OR i.atualizada < clock_timestamp()-interval '24 hours') THEN
    DELETE FROM reativo_lote.importacao WHERE id=i.id; i:=NULL;
  ELSIF FOUND THEN
    RETURN jsonb_build_object('importacao',reativo_lote.importacao_json(i),'pendentes',reativo_lote.pendentes(o));
  END IF;
  SELECT count(*)::int INTO n FROM reativo_lote.coorte WHERE org=o;
  IF n>=300 THEN RETURN jsonb_build_object('importacao',NULL,'completo',true,'pendentes',reativo_lote.pendentes(o)); END IF;
  INSERT INTO reativo_lote.importacao(org,estado) VALUES (o,'baixando') RETURNING * INTO i;
  RETURN jsonb_build_object('importacao',reativo_lote.importacao_json(i),'pendentes',reativo_lote.pendentes(o));
END $$;

CREATE OR REPLACE FUNCTION reativo_lote.importar_pagina(o uuid, imp uuid, pag int, registros jsonb, contagens jsonb, ultima boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE i reativo_lote.importacao;
BEGIN
  SELECT * INTO i FROM reativo_lote.importacao WHERE id=imp AND org=o AND estado='baixando' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('impedimento','importacao_invalida'); END IF;
  IF pag IS NULL OR pag<1 OR pag>i.pagina+1 THEN RETURN jsonb_build_object('impedimento','pagina_fora_de_ordem','pagina',i.pagina); END IF;
  IF jsonb_typeof(registros) IS DISTINCT FROM 'array' OR jsonb_array_length(registros)>100
     OR jsonb_typeof(contagens) IS DISTINCT FROM 'object'
     OR EXISTS(SELECT FROM jsonb_each_text(contagens) c WHERE c.key !~ '^[a-z0-9_]{1,40}$' OR c.value !~ '^[0-9]{1,6}$') THEN
    RAISE EXCEPTION 'pagina invalida' USING ERRCODE='22023';
  END IF;
  -- Reenviar a mesma página (resposta perdida) não duplica: chave (importacao, c2s) e contagem por página.
  INSERT INTO reativo_lote.baixa(importacao,c2s,tel,nome,cod,cidade,aberto,arquivado,criado)
  SELECT DISTINCT ON (r.c2s) imp,r.c2s,CASE WHEN r.tel ~ '^55[0-9]{10,11}$' THEN substr(r.tel,3) ELSE r.tel END,
         left(r.nome,120),left(r.cod,60),left(r.cidade,80),coalesce(r.aberto,false),r.arquivado,r.criado
    FROM jsonb_to_recordset(registros) AS r(c2s text,tel text,nome text,cod text,cidade text,aberto boolean,arquivado timestamptz,criado timestamptz)
   WHERE r.c2s ~ '^[A-Za-z0-9_-]{1,64}$' AND r.tel ~ '^[0-9]{10,13}$'
  ON CONFLICT (importacao,c2s) DO UPDATE SET tel=EXCLUDED.tel,nome=EXCLUDED.nome,cod=EXCLUDED.cod,cidade=EXCLUDED.cidade,
    aberto=EXCLUDED.aberto,arquivado=EXCLUDED.arquivado,criado=EXCLUDED.criado;
  UPDATE reativo_lote.importacao SET pagina=greatest(pagina,pag),
    resumo=jsonb_set(CASE WHEN resumo ? 'paginas' THEN resumo ELSE resumo||'{"paginas":{}}'::jsonb END,ARRAY['paginas',pag::text],contagens),
    estado=CASE WHEN ultima THEN 'pronta' ELSE estado END, atualizada=clock_timestamp()
   WHERE id=imp;
  UPDATE reativo_lote.importacao SET baixados=coalesce((SELECT sum(coalesce((v->>'total')::int,0)) FROM jsonb_each(resumo->'paginas') e(k,v)),0)
   WHERE id=imp RETURNING * INTO i;
  RETURN jsonb_build_object('importacao',reativo_lote.importacao_json(i));
END $$;

-- Canal e modelo dos lotes 1–5: os chips reais e o texto que o próprio montador gera para cada lead (sem texto novo).
CREATE OR REPLACE FUNCTION reativo_lote.preparar_canal_modelo(o uuid, t timestamptz) RETURNS uuid[] LANGUAGE plpgsql SET search_path='' AS $$
DECLARE mods uuid[];
BEGIN
  INSERT INTO reativo_lote.canal(org,chip,numero,tipo,versao,vigente_ate)
    SELECT o,k.id,k.numero,'oficial',gen_random_uuid(),t+interval '30 days' FROM public.lead_aquecer_chips k WHERE k.organization_id=o
    ON CONFLICT (chip) DO UPDATE SET numero=EXCLUDED.numero,tipo='oficial',vigente_ate=EXCLUDED.vigente_ate;
  UPDATE reativo_lote.modelo SET vigente_ate=t+interval '30 days' WHERE org=o;
  WITH f AS MATERIALIZED (SELECT * FROM reativo_lote.fichas(o,t) WHERE motivo='modelo'),
  ins AS (
    INSERT INTO reativo_lote.modelo(org,versao,primeira,lembrete,aprovacao,vigente_ate)
    SELECT o,a.versao,f.ficha->>'primeira',f.ficha->>'lembrete',gen_random_uuid(),t+interval '30 days'
      FROM f CROSS JOIN reativo_lote.canal a
     WHERE a.org=o AND f.ficha->>'primeira' IS NOT NULL AND f.ficha->>'lembrete' IS NOT NULL
       AND public.lead_aquecer_texto_ok(f.ficha->>'primeira',public.lead_ia_org_nome(o))
       AND NOT EXISTS(SELECT FROM reativo_lote.modelo m WHERE m.org=o AND m.versao=a.versao
                       AND m.primeira=f.ficha->>'primeira' AND m.lembrete=f.ficha->>'lembrete')
    RETURNING aprovacao)
  SELECT coalesce(array_agg(aprovacao),'{}'::uuid[]) INTO mods FROM ins;
  RETURN mods;
END $$;

CREATE OR REPLACE FUNCTION reativo_lote.importar_gravar(o uuid, imp uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE i reativo_lote.importacao; t timestamptz:=clock_timestamp(); falta int; atuais int; aptos int:=0; gravados int:=0;
  ids uuid[]; mods uuid[]; sql_desc jsonb; res jsonb; elegiveis int:=0; msg text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('importar:'||o,6238));
  SELECT * INTO i FROM reativo_lote.importacao WHERE id=imp AND org=o FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('impedimento','importacao_invalida'); END IF;
  IF i.estado='gravada' THEN RETURN (i.resumo-'paginas')||jsonb_build_object('repetida',true); END IF;
  IF i.estado<>'pronta' THEN RETURN jsonb_build_object('impedimento','download_incompleto'); END IF;
  PERFORM FROM public.lead_config WHERE organization_id=o FOR UPDATE;
  PERFORM FROM reativo_lote.rodada WHERE org=o FOR UPDATE;
  SELECT count(*)::int INTO atuais FROM reativo_lote.coorte WHERE org=o;
  falta:=greatest(0,300-atuais);
  -- Backup ANTES de qualquer gravação: estado anterior das tabelas da rodada (leads só recebe INSERT; ids em importacao_lead).
  INSERT INTO reativo_lote.importacao_backup(importacao,tabela,dados) VALUES
    (imp,'rodada',(SELECT to_jsonb(x) FROM reativo_lote.rodada x WHERE x.org=o)),
    (imp,'canal',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM reativo_lote.canal x WHERE x.org=o)),
    (imp,'coorte',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM reativo_lote.coorte x WHERE x.org=o)),
    (imp,'prova',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM reativo_lote.prova x WHERE x.org=o));

  DROP TABLE IF EXISTS pg_temp._imp; DROP TABLE IF EXISTS pg_temp._novos;
  CREATE TEMP TABLE _imp ON COMMIT DROP AS
    SELECT b.c2s,b.tel,b.nome,b.cod,b.cidade,b.arquivado,b.criado,NULL::text AS motivo
      FROM reativo_lote.baixa b WHERE b.importacao=imp AND NOT b.aberto;
  -- Mesma regra dos lotes 1–5: janela de 6 meses, arquivado há 31+ dias, celular válido, nunca importado, ninguém cuidando na C2S.
  UPDATE pg_temp._imp x SET motivo=CASE
    WHEN x.arquivado IS NULL THEN 'sem_data_arquivo'
    WHEN x.arquivado < reativo_lote.inicio(t) THEN 'arquivado_antes_6m'
    WHEN x.arquivado > t - interval '31 days' THEN 'arquivado_ha_menos_de_31d'
    WHEN x.tel !~ '^[1-9][0-9]9[0-9]{8}$' THEN 'sem_celular_valido'
    WHEN EXISTS(SELECT FROM public.leads l WHERE l.externo_id='c2s-reativ:'||x.c2s) THEN 'lotes_anteriores'
    WHEN EXISTS(SELECT FROM reativo_lote.baixa a WHERE a.importacao=imp AND a.aberto AND a.tel=x.tel) THEN 'corretor_cuidando_na_c2s'
  END;
  UPDATE pg_temp._imp x SET motivo='telefone_repetido' FROM (
    SELECT c2s,row_number() OVER (PARTITION BY tel ORDER BY arquivado DESC,c2s) rn FROM pg_temp._imp WHERE motivo IS NULL) d
   WHERE x.c2s=d.c2s AND d.rn>1;
  -- Conferência no banco (somente leitura): opt-out, já aquecido, telefone em outro lead C2S, aberto na Única, compra.
  WITH ab AS (SELECT DISTINCT y FROM public.leads l, unnest(public.lead_ia_contatos(l.telefone,NULL)) y
               WHERE l.organization_id=o AND l.telefone IS NOT NULL AND l.etapa NOT IN ('ganho','perdido') AND NOT l.simulado),
       cp AS (SELECT DISTINCT y FROM public.leads l, unnest(public.lead_ia_contatos(l.telefone,NULL)) y
               WHERE l.telefone IS NOT NULL AND (l.etapa='ganho' OR l.sale_id IS NOT NULL)),
       op AS (SELECT DISTINCT contato y FROM public.lead_ia_optouts),
       aq AS (SELECT DISTINCT y FROM public.lead_aquecer a JOIN public.leads l ON l.id=a.lead_id, unnest(public.lead_ia_contatos(l.telefone,NULL)) y),
       c2 AS (SELECT DISTINCT y FROM public.leads l, unnest(public.lead_ia_contatos(l.telefone,NULL)) y WHERE l.externo_id LIKE 'c2s%' AND l.telefone IS NOT NULL),
       chk AS (SELECT x.c2s,public.lead_ia_contatos(x.tel,NULL) ct FROM pg_temp._imp x WHERE x.motivo IS NULL)
  UPDATE pg_temp._imp x SET motivo=CASE
    WHEN cardinality(chk.ct)=0 THEN 'sem_contato'
    WHEN EXISTS(SELECT 1 FROM unnest(chk.ct) u(v) JOIN op ON op.y=u.v) THEN 'optout'
    WHEN EXISTS(SELECT 1 FROM unnest(chk.ct) u(v) JOIN aq ON aq.y=u.v) THEN 'ja_aquecido'
    WHEN EXISTS(SELECT 1 FROM unnest(chk.ct) u(v) JOIN c2 ON c2.y=u.v) THEN 'tel_em_lead_c2s'
    WHEN EXISTS(SELECT 1 FROM unnest(chk.ct) u(v) JOIN ab ON ab.y=u.v) THEN 'aberto_unica'
    WHEN EXISTS(SELECT 1 FROM unnest(chk.ct) u(v) JOIN cp ON cp.y=u.v) THEN 'comprou_adm'
  END FROM chk WHERE x.c2s=chk.c2s;
  SELECT count(*)::int INTO aptos FROM pg_temp._imp WHERE motivo IS NULL;
  SELECT coalesce(jsonb_object_agg(motivo,n),'{}') INTO sql_desc FROM (SELECT motivo,count(*) n FROM pg_temp._imp WHERE motivo IS NOT NULL GROUP BY motivo) z;

  CREATE TEMP TABLE _novos(id uuid, c2s text) ON COMMIT DROP;
  IF falta>0 AND aptos>0 THEN
    msg:='Reativação C2S importação '||imp::text||': lead de venda arquivado na C2S, reaquecimento pela assistente.';
    -- Mesmo INSERT do lote 1 (importar.py): sem disparar o gatilho que abre conversa (senão o lead "interagiu hoje").
    PERFORM set_config('session_replication_role','replica',true);
    WITH sel AS (SELECT * FROM pg_temp._imp WHERE motivo IS NULL ORDER BY arquivado DESC,c2s LIMIT falta),
    ins AS (
      INSERT INTO public.leads(organization_id,nome,telefone,origem,externo_id,mensagem,etapa,etapa_em,funil,anuncio_codigo,portal_transacao,
                               created_at,updated_at,ultima_interacao_em,sem_prazo)
      SELECT o,coalesce(nullif(btrim(s.nome),''),'Cliente C2S'),s.tel,'outro','c2s-reativ:'||s.c2s,msg,'novo',s.criado,'venda',s.cod,'venda',
             s.criado,now(),s.criado,true FROM sel s RETURNING id,externo_id)
    INSERT INTO pg_temp._novos SELECT id,substr(externo_id,length('c2s-reativ:')+1) FROM ins;
    PERFORM set_config('session_replication_role','origin',true);
    SELECT array_agg(id) INTO ids FROM pg_temp._novos; gravados:=coalesce(cardinality(ids),0);
    INSERT INTO reativo_lote.importacao_lead(importacao,lead) SELECT imp,id FROM pg_temp._novos;
    INSERT INTO reativo_lote.coorte(org,lead,c2s,fone) SELECT o,n.id,n.c2s,reativo_lote.fone(x.tel) FROM pg_temp._novos n JOIN pg_temp._imp x USING(c2s);
    -- Prova relaxada: arquivado na C2S + data do arquivamento + telefone. Nada inventado por lead.
    INSERT INTO reativo_lote.prova(org,lead,c2s,fone,arquivado,data_arquivo,finalidade)
      SELECT o,n.id,n.c2s,reativo_lote.fone(x.tel),true,x.arquivado,'reativacao' FROM pg_temp._novos n JOIN pg_temp._imp x USING(c2s);
    mods:=reativo_lote.preparar_canal_modelo(o,t);
    INSERT INTO reativo_lote.importacao_backup(importacao,tabela,dados) VALUES (imp,'modelo_criado',to_jsonb(coalesce(mods,'{}'::uuid[])));
    SELECT count(*)::int INTO elegiveis FROM reativo_lote.fichas(o,t,ids) WHERE motivo IS NULL;
  END IF;
  res:=jsonb_build_object('importacao',imp,'baixou',i.baixados,'descartes',reativo_lote.somar_contagens(i.resumo->'paginas')||sql_desc,
    'aptos_total',aptos,'faltavam',falta,'gravou',gravados,'elegiveis_agora',elegiveis,'pendentes',reativo_lote.pendentes(o));
  DELETE FROM reativo_lote.baixa WHERE importacao=imp;
  UPDATE reativo_lote.importacao SET estado='gravada',resumo=(resumo-'paginas')||res,atualizada=clock_timestamp() WHERE id=imp;
  RETURN res;
END $$;

-- Desfaz SOMENTE o que ainda não foi usado: lead sem aquecimento, sem conversa, sem ação de corretor, fora de lote e histórico.
CREATE OR REPLACE FUNCTION reativo_lote.importar_desfazer(o uuid, imp uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE i reativo_lote.importacao; ids uuid[]; removidos int:=0; mantidos int:=0; mods uuid[];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('importar:'||o,6238));
  SELECT * INTO i FROM reativo_lote.importacao WHERE id=imp AND org=o FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('impedimento','importacao_invalida'); END IF;
  IF i.estado NOT IN ('gravada','desfeita') THEN RETURN jsonb_build_object('impedimento','nada_para_desfazer'); END IF;
  PERFORM FROM public.lead_config WHERE organization_id=o FOR UPDATE;
  PERFORM FROM reativo_lote.rodada WHERE org=o FOR UPDATE;
  SELECT array_agg(l.id) INTO ids FROM reativo_lote.importacao_lead il JOIN public.leads l ON l.id=il.lead
   WHERE il.importacao=imp AND l.organization_id=o
     AND NOT EXISTS(SELECT FROM public.lead_aquecer a WHERE a.lead_id=l.id)
     AND NOT EXISTS(SELECT FROM public.lead_conversas cv WHERE cv.lead_id=l.id)
     AND NOT EXISTS(SELECT FROM public.lead_eventos e WHERE e.lead_id=l.id AND e.autor_id IS NOT NULL)
     AND NOT EXISTS(SELECT FROM reativo_lote.membro m WHERE m.lead=l.id)
     AND NOT EXISTS(SELECT FROM reativo_lote.historico h WHERE h.org=o AND h.c2s=substr(l.externo_id,length('c2s-reativ:')+1));
  IF ids IS NOT NULL THEN
    DELETE FROM reativo_lote.prova WHERE lead=ANY(ids);
    DELETE FROM reativo_lote.coorte WHERE lead=ANY(ids);
    DELETE FROM public.leads WHERE id=ANY(ids) AND organization_id=o;
    GET DIAGNOSTICS removidos=ROW_COUNT;
    DELETE FROM reativo_lote.importacao_lead WHERE importacao=imp AND lead=ANY(ids);
  END IF;
  SELECT count(*)::int INTO mantidos FROM reativo_lote.importacao_lead WHERE importacao=imp;
  IF mantidos=0 THEN
    SELECT array(SELECT jsonb_array_elements_text(dados)::uuid) INTO mods FROM reativo_lote.importacao_backup WHERE importacao=imp AND tabela='modelo_criado';
    DELETE FROM reativo_lote.modelo WHERE org=o AND aprovacao=ANY(coalesce(mods,'{}'::uuid[]));
    UPDATE reativo_lote.importacao SET estado='desfeita',atualizada=clock_timestamp() WHERE id=imp;
  END IF;
  RETURN jsonb_build_object('importacao',imp,'removidos',removidos,'mantidos_ja_usados',mantidos);
END $$;

-- ===== (D) Enviar: 1 clique = 1 lote de até 50 (mais recentes), pelo caminho selado lead_reativo_saida =====
CREATE OR REPLACE FUNCTION reativo_lote.rotacionar(o uuid) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  -- O lote anterior terminou: o que saiu vira histórico (conta no teto do dia); sai da coorte quem saiu ou foi barrado em definitivo.
  INSERT INTO reativo_lote.historico(org,c2s,fone,em,origem,conciliado)
    SELECT o,m.c2s,m.fone,coalesce(m.saida,clock_timestamp()),gen_random_uuid(),true FROM reativo_lote.membro m
     WHERE m.org=o AND m.reserva IS NOT NULL;
  DELETE FROM reativo_lote.prova WHERE lead IN (SELECT m.lead FROM reativo_lote.membro m WHERE m.org=o
    AND (m.reserva IS NOT NULL OR m.bloqueio IN ('historico','recusa','conflito','atendimento','arquivo','telefone','base')));
  DELETE FROM reativo_lote.coorte WHERE org=o AND lead IN (SELECT m.lead FROM reativo_lote.membro m WHERE m.org=o
    AND (m.reserva IS NOT NULL OR m.bloqueio IN ('historico','recusa','conflito','atendimento','arquivo','telefone','base')));
  DELETE FROM reativo_lote.membro WHERE org=o;
  DELETE FROM reativo_lote.selo WHERE org=o;
END $$;

CREATE OR REPLACE FUNCTION reativo_lote.falha_envio(o uuid, motivo text, detalhe jsonb DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  UPDATE reativo_lote.rodada SET ativo=false,saude_ate=NULL,historico_ate=NULL WHERE org=o;
  RETURN jsonb_build_object('impedimento',motivo,'detalhe',detalhe);
END $$;

CREATE OR REPLACE FUNCTION reativo_lote.enviar(o uuid, n int) RETURNS jsonb LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE t timestamptz:=clock_timestamp(); usados int; permitido int; ids uuid[]; p jsonb; r jsonb; hoje timestamptz;
  chips int; ativos int; pausados text[]; andamento boolean:=false; erro text; ate timestamptz:=clock_timestamp()+interval '2 hours';
BEGIN
  IF n IS NULL OR n<1 OR n>50 THEN RAISE EXCEPTION 'quantidade invalida' USING ERRCODE='22023'; END IF;
  PERFORM FROM public.lead_config WHERE organization_id=o FOR UPDATE;
  PERFORM FROM reativo_lote.rodada WHERE org=o FOR UPDATE;
  -- Conferência REAL de saúde: chips do canal no banco, sem pausa. Nada de validade fixa às cegas.
  SELECT count(*)::int,(count(*) FILTER(WHERE k.pausado_em IS NULL))::int,
         coalesce(array_agg(right(k.numero,4) ORDER BY k.numero) FILTER(WHERE k.pausado_em IS NOT NULL),'{}'::text[])
    INTO chips,ativos,pausados FROM public.lead_aquecer_chips k WHERE k.organization_id=o;
  IF chips=0 OR ativos=0 THEN
    RETURN reativo_lote.falha_envio(o,'saude',jsonb_build_object('chips',chips,'pausados',to_jsonb(pausados)));
  END IF;
  IF EXISTS(SELECT FROM reativo_lote.selo WHERE org=o) THEN
    IF EXISTS(SELECT FROM reativo_lote.membro WHERE org=o AND bloqueio IS NULL AND saida IS NULL) THEN andamento:=true;
    ELSE PERFORM reativo_lote.rotacionar(o); END IF;
  END IF;
  IF NOT andamento THEN
    hoje:=((t AT TIME ZONE 'America/Sao_Paulo')::date)::timestamp AT TIME ZONE 'America/Sao_Paulo';
    UPDATE reativo_lote.rodada SET corte=greatest(corte,hoje) WHERE org=o;
  END IF;
  -- Conferência REAL de histórico: a união (histórico + aquecimento + reservas) tem de ser contável e sem ambiguidade.
  usados:=reativo_lote.consumo(o);
  IF usados IS NULL THEN RETURN reativo_lote.falha_envio(o,'conciliacao'); END IF;
  IF NOT andamento THEN PERFORM reativo_lote.preparar_canal_modelo(o,t); END IF;
  UPDATE reativo_lote.rodada SET conciliados=CASE WHEN andamento THEN conciliados ELSE least(50,usados) END,
    saude_ate=ate,historico_ate=ate,liberado_por=auth.uid(),liberado_em=t,ativo=true WHERE org=o;
  IF andamento THEN
    erro:=reativo_lote.impedimento(o,clock_timestamp());
    IF erro IS NOT NULL THEN RETURN reativo_lote.falha_envio(o,erro); END IF;
    RETURN reativo_lote.estado(o)||jsonb_build_object('renovado',true,'liberado_ate',ate);
  END IF;
  permitido:=least(n,50-usados);
  IF permitido<=0 THEN RETURN reativo_lote.falha_envio(o,'limite'); END IF;
  SELECT array_agg(id ORDER BY d DESC,id) INTO ids FROM (
    SELECT f.id,(f.ficha->>'data_arquivo')::timestamptz d FROM reativo_lote.fichas(o,t) f WHERE f.motivo IS NULL
    ORDER BY (f.ficha->>'data_arquivo')::timestamptz DESC,f.id LIMIT permitido) z;
  IF ids IS NULL THEN RETURN reativo_lote.falha_envio(o,'vazio'); END IF;
  p:=reativo_lote.previa(o,ids);
  IF p->>'impedimento' IS NOT NULL OR p->>'revisao' IS NULL THEN
    RETURN reativo_lote.falha_envio(o,coalesce(p->>'impedimento','revisao'));
  END IF;
  r:=reativo_lote.iniciar(o,(p->>'revisao')::uuid);
  IF r->>'impedimento' IS NOT NULL THEN RETURN reativo_lote.falha_envio(o,r->>'impedimento'); END IF;
  RETURN r||jsonb_build_object('enviando',cardinality(ids),'liberado_ate',ate);
END $$;

CREATE OR REPLACE FUNCTION reativo_lote.parar(o uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  UPDATE reativo_lote.rodada SET ativo=false WHERE org=o;
  RETURN jsonb_build_object('ativo',false);
END $$;

-- Terminou o lote (ninguém mais aguardando saída): a chave volta a DESLIGADO sozinha.
CREATE OR REPLACE FUNCTION reativo_lote.desligar_ao_fim() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF NOT EXISTS(SELECT FROM reativo_lote.membro m WHERE m.org=NEW.org AND m.bloqueio IS NULL AND m.saida IS NULL) THEN
    UPDATE reativo_lote.rodada SET ativo=false WHERE org=NEW.org AND ativo;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS desligar_ao_fim ON reativo_lote.membro;
CREATE TRIGGER desligar_ao_fim AFTER UPDATE OF saida,bloqueio ON reativo_lote.membro FOR EACH ROW EXECUTE FUNCTION reativo_lote.desligar_ao_fim();

CREATE OR REPLACE FUNCTION reativo_lote.importar_estado(o uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE t timestamptz:=clock_timestamp(); i reativo_lote.importacao; u reativo_lote.importacao; r reativo_lote.rodada; eleg int:=0; usados int;
BEGIN
  SELECT * INTO r FROM reativo_lote.rodada WHERE org=o;
  SELECT * INTO i FROM reativo_lote.importacao WHERE org=o AND estado IN ('baixando','pronta');
  SELECT * INTO u FROM reativo_lote.importacao WHERE org=o AND estado='gravada' ORDER BY atualizada DESC LIMIT 1;
  usados:=reativo_lote.consumo(o);
  SELECT count(*)::int INTO eleg FROM reativo_lote.fichas(o,t) WHERE motivo IS NULL;
  RETURN jsonb_build_object('org',o,'ativo',coalesce(r.ativo,false),'pendentes',reativo_lote.pendentes(o),'elegiveis',eleg,
    'usados',usados,'saldo',CASE WHEN usados IS NULL THEN NULL ELSE 50-usados END,'liberado_ate',r.saude_ate,
    'importacao',CASE WHEN i.id IS NULL THEN NULL ELSE reativo_lote.importacao_json(i) END,
    'ultima',CASE WHEN u.id IS NULL THEN NULL ELSE reativo_lote.importacao_json(u) END,
    'envio',reativo_lote.estado(o));
END $$;

-- ===== (E) Entradas do navegador: mesma autorização e telemetria das 3 RPCs do lote (só o titular) =====
CREATE OR REPLACE FUNCTION reativo_lote.rpc2(op text, a jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE req uuid:=gen_random_uuid(); t timestamptz:=clock_timestamp(); o uuid:=public.current_org_id(); resposta jsonb;
BEGIN
  PERFORM reativo_lote.registrar(op,req,o,t,'inicio');
  PERFORM reativo_lote.exigir(o);
  resposta:=CASE op
    WHEN 'importar_estado' THEN reativo_lote.importar_estado(o)
    WHEN 'importar_iniciar' THEN reativo_lote.importar_iniciar(o,coalesce((a->>'recomecar')::boolean,false))
    WHEN 'importar_pagina' THEN reativo_lote.importar_pagina(o,(a->>'importacao')::uuid,(a->>'pagina')::int,a->'registros',a->'contagens',coalesce((a->>'ultima')::boolean,false))
    WHEN 'importar_gravar' THEN reativo_lote.importar_gravar(o,(a->>'importacao')::uuid)
    WHEN 'importar_desfazer' THEN reativo_lote.importar_desfazer(o,(a->>'importacao')::uuid)
    WHEN 'enviar' THEN reativo_lote.enviar(o,coalesce((a->>'n')::int,50))
    WHEN 'parar' THEN reativo_lote.parar(o)
  END;
  PERFORM reativo_lote.registrar(op,req,o,t,coalesce(resposta->>'impedimento','ok'));
  RETURN resposta;
EXCEPTION WHEN query_canceled OR OTHERS THEN
  PERFORM reativo_lote.registrar(op,req,o,t,SQLSTATE); RAISE;
END $$;
CREATE OR REPLACE FUNCTION public.lead_reativo_importar_estado() RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$SELECT reativo_lote.rpc2('importar_estado','{}'::jsonb)$$;
CREATE OR REPLACE FUNCTION public.lead_reativo_importar_iniciar(_recomecar boolean DEFAULT false) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$SELECT reativo_lote.rpc2('importar_iniciar',jsonb_build_object('recomecar',_recomecar))$$;
CREATE OR REPLACE FUNCTION public.lead_reativo_importar_pagina(_importacao uuid,_pagina int,_registros jsonb,_contagens jsonb,_ultima boolean DEFAULT false) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT reativo_lote.rpc2('importar_pagina',jsonb_build_object('importacao',_importacao,'pagina',_pagina,'registros',_registros,'contagens',_contagens,'ultima',_ultima))$$;
CREATE OR REPLACE FUNCTION public.lead_reativo_importar_gravar(_importacao uuid) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$SELECT reativo_lote.rpc2('importar_gravar',jsonb_build_object('importacao',_importacao))$$;
CREATE OR REPLACE FUNCTION public.lead_reativo_importar_desfazer(_importacao uuid) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$SELECT reativo_lote.rpc2('importar_desfazer',jsonb_build_object('importacao',_importacao))$$;
CREATE OR REPLACE FUNCTION public.lead_reativo_enviar(_n int DEFAULT 50) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$SELECT reativo_lote.rpc2('enviar',jsonb_build_object('n',_n))$$;
CREATE OR REPLACE FUNCTION public.lead_reativo_parar() RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$SELECT reativo_lote.rpc2('parar','{}'::jsonb)$$;
REVOKE ALL ON FUNCTION public.lead_reativo_importar_estado(),public.lead_reativo_importar_iniciar(boolean),
  public.lead_reativo_importar_pagina(uuid,int,jsonb,jsonb,boolean),public.lead_reativo_importar_gravar(uuid),
  public.lead_reativo_importar_desfazer(uuid),public.lead_reativo_enviar(int),public.lead_reativo_parar() FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.lead_reativo_importar_estado(),public.lead_reativo_importar_iniciar(boolean),
  public.lead_reativo_importar_pagina(uuid,int,jsonb,jsonb,boolean),public.lead_reativo_importar_gravar(uuid),
  public.lead_reativo_importar_desfazer(uuid),public.lead_reativo_enviar(int),public.lead_reativo_parar() TO authenticated;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA reativo_lote FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
