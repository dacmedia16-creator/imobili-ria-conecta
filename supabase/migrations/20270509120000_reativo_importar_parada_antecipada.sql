-- 6238 · t_4efb8cf0 — "Importar lote" para em 300 aptos (regra de Denis, 17/12/2026).
-- Aditiva, SEM EFEITO ao ser aplicada: só troca o corpo de 2 funções internas e cria 1 interna. Não importa, não grava, não envia.
--  * reativo_lote.classificar_baixa: a classificação do gravar (janela, 31 dias, celular, lotes anteriores, corretor cuidando,
--    telefone repetido, opt-out, já aquecido, telefone em outro lead, aberto na Única, comprou) numa função única;
--  * importar_gravar passa a chamá-la (mesma regra, mesmo resultado);
--  * importar_pagina: depois da varredura dos abertos (sinal_fim_neg) conta os aptos a cada página pela mesma regra e,
--    ao chegar em 300 (menos a coorte atual), deixa a importação 'pronta' (resumo.parada='antecipada'). Sem a varredura
--    dos abertos nada muda (comportamento anterior). Sinais: contagens 'sinal_*' (ver o corpo).
-- Reversão: docs/sql/rollback/20270509120000_reativo_importar_parada_antecipada.rollback.sql (restaura as definições da F4).
BEGIN;
SET LOCAL search_path = pg_catalog, reativo_lote;

-- Mesma classificação do gravar, numa função só: o download e o gravar chamam a MESMA regra.
CREATE OR REPLACE FUNCTION reativo_lote.classificar_baixa(o uuid, imp uuid, t timestamptz) RETURNS void
LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
BEGIN
  DROP TABLE IF EXISTS pg_temp._imp;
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
END $$;

CREATE OR REPLACE FUNCTION reativo_lote.importar_pagina(o uuid, imp uuid, pag int, registros jsonb, contagens jsonb, ultima boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE i reativo_lote.importacao; t timestamptz:=clock_timestamp(); falta int; apt int; cont jsonb; sinais jsonb;
BEGIN
  SELECT * INTO i FROM reativo_lote.importacao WHERE id=imp AND org=o AND estado='baixando' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('impedimento','importacao_invalida'); END IF;
  IF pag IS NULL OR pag<1 OR pag>i.pagina+1 THEN RETURN jsonb_build_object('impedimento','pagina_fora_de_ordem','pagina',i.pagina); END IF;
  IF jsonb_typeof(registros) IS DISTINCT FROM 'array' OR jsonb_array_length(registros)>100
     OR jsonb_typeof(contagens) IS DISTINCT FROM 'object'
     OR EXISTS(SELECT FROM jsonb_each_text(contagens) c WHERE c.key !~ '^[a-z0-9_]{1,40}$' OR c.value !~ '^[0-9]{1,6}$') THEN
    RAISE EXCEPTION 'pagina invalida' USING ERRCODE='22023';
  END IF;
  -- Sinais de controle (não são descarte): chaves 'sinal_*' viram resumo.* = nº desta página (sinal_fluxo = fluxo novo;
  -- sinal_fim_novo / sinal_fim_neg = última página da varredura dos abertos 'novo' e 'em negociação').
  sinais:=(SELECT coalesce(jsonb_object_agg(substr(k.key,7),pag),'{}'::jsonb) FROM jsonb_object_keys(contagens) AS k(key) WHERE k.key LIKE 'sinal\_%');
  cont:=contagens-ARRAY(SELECT k.key FROM jsonb_object_keys(contagens) AS k(key) WHERE k.key LIKE 'sinal\_%');
  INSERT INTO reativo_lote.baixa(importacao,c2s,tel,nome,cod,cidade,aberto,arquivado,criado)
  SELECT DISTINCT ON (r.c2s) imp,r.c2s,CASE WHEN r.tel ~ '^55[0-9]{10,11}$' THEN substr(r.tel,3) ELSE r.tel END,
         left(r.nome,120),left(r.cod,60),left(r.cidade,80),coalesce(r.aberto,false),r.arquivado,r.criado
    FROM jsonb_to_recordset(registros) AS r(c2s text,tel text,nome text,cod text,cidade text,aberto boolean,arquivado timestamptz,criado timestamptz)
   WHERE r.c2s ~ '^[A-Za-z0-9_-]{1,64}$' AND r.tel ~ '^[0-9]{10,13}$'
  ON CONFLICT (importacao,c2s) DO UPDATE SET tel=EXCLUDED.tel,nome=EXCLUDED.nome,cod=EXCLUDED.cod,cidade=EXCLUDED.cidade,
    aberto=EXCLUDED.aberto,arquivado=EXCLUDED.arquivado,criado=EXCLUDED.criado;
  UPDATE reativo_lote.importacao SET pagina=greatest(pagina,pag),
    resumo=jsonb_set(CASE WHEN resumo ? 'paginas' THEN resumo ELSE resumo||'{"paginas":{}}'::jsonb END,ARRAY['paginas',pag::text],cont)
           ||sinais,
    estado=CASE WHEN ultima THEN 'pronta' ELSE estado END, atualizada=clock_timestamp()
   WHERE id=imp;
  UPDATE reativo_lote.importacao SET baixados=coalesce((SELECT sum(coalesce((v->>'total')::int,0)) FROM jsonb_each(resumo->'paginas') e(k,v)),0)
   WHERE id=imp RETURNING * INTO i;
  -- Parada antecipada (regra de Denis, 17/12): com todos os abertos já na baixa, cada página conta os aptos pela MESMA regra do
  -- gravar; ao chegar nos que faltam para 300 a importação fica 'pronta' sem ler a janela inteira.
  IF NOT ultima AND i.resumo ? 'fim_neg' AND pag>(i.resumo->>'fim_neg')::int THEN
    falta:=greatest(0,300-(SELECT count(*)::int FROM reativo_lote.coorte WHERE org=o));
    PERFORM reativo_lote.classificar_baixa(o,imp,t);
    SELECT count(*)::int INTO apt FROM pg_temp._imp WHERE motivo IS NULL;
    UPDATE reativo_lote.importacao SET resumo=resumo||jsonb_build_object('aptos',apt)
      ||CASE WHEN apt>=falta THEN '{"parada":"antecipada"}'::jsonb ELSE '{}'::jsonb END,
      estado=CASE WHEN apt>=falta THEN 'pronta' ELSE estado END
     WHERE id=imp RETURNING * INTO i;
  END IF;
  RETURN jsonb_build_object('importacao',reativo_lote.importacao_json(i));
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
  PERFORM reativo_lote.classificar_baixa(o,imp,t);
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

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA reativo_lote FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
