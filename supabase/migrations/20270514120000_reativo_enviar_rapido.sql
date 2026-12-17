-- 6238 · Reativação Única: o "Enviar" estourava o limite de 8 s do banco (57014) e nada era gravado.
-- Causa: reativo_lote.fichas() levava ~5 s com os 300 da coorte e o enviar() a chamava 3x (preparo, seleção, prévia).
-- Correção sem mudar regra nem resultado (provado por comparação antes/depois na mesma transação):
--  1) reativo_lote.fone(): sem chamar lead_ia_contatos por linha e sem SET search_path (o Postgres embute a conta);
--  2) lead_aquecer_elegivel(): o EXISTS de aquecimento ficou em dois (o do próprio lead por índice; o dos outros leads com o mesmo contato por GIN);
--  3) índice GIN leads_contatos_gin (telefone+e-mail normalizados) para o item 2;
--  4) reativo_lote.enviar(): lê fichas() uma vez e reaproveita na seleção; a prévia (previa_leve) só lê as fichas dos ids escolhidos.
-- Não sobe statement_timeout. Não mexe em dados de clientes. Reversão: docs/sql/rollback/20270514120000_reativo_enviar_rapido.rollback.sql
BEGIN;
SET LOCAL search_path = pg_catalog, reativo_lote;

CREATE OR REPLACE FUNCTION reativo_lote.fone(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $function$
  -- Mesmo resultado de antes, mas sem SET search_path e sem chamar lead_ia_contatos: o Postgres consegue embutir
  -- a conta na consulta (antes, 1 chamada por linha custava ~2,7 s só na checagem de recusa).
  SELECT CASE WHEN n ~ '^[1-9][0-9][0-9]{8}$' THEN left(n,2)||'9'||substr(n,3) ELSE n END
  FROM (SELECT CASE WHEN d ~ '^55[0-9]{10,11}$' THEN substr(d,3) WHEN char_length(d)>=8 THEN d END n
        FROM (SELECT regexp_replace(coalesce(t,''),'[^0-9]','','g') d) x) y
$function$;

DO $migration$
DECLARE fn regprocedure:='public.lead_aquecer_elegivel(public.leads,integer)'::regprocedure; original text; modificado text;
  a text:=$anc$  IF EXISTS (SELECT 1 FROM public.lead_aquecer a JOIN public.leads l2 ON l2.id = a.lead_id
              WHERE a.organization_id = _l.organization_id
                AND (a.lead_id = _l.id OR public.lead_ia_contatos(l2.telefone, l2.email) && _ct)
                AND (a.estado IN ('enviando', 'enviado', 'lembrete')
                     OR (a.modo_real AND a.created_at > now() - interval '90 days')
                     OR (NOT a.modo_real AND a.created_at > now() - interval '7 days'))) THEN
    RETURN false;
  END IF;$anc$;
  b text:=$anc$  -- Dois EXISTS em vez de um com OR: o do próprio lead usa o índice por lead_id; o dos outros leads com o mesmo
  -- contato usa o índice GIN de contatos (antes calculava lead_ia_contatos para cada aquecimento da imobiliária).
  IF EXISTS (SELECT 1 FROM public.lead_aquecer a
              WHERE a.organization_id = _l.organization_id AND a.lead_id = _l.id
                AND (a.estado IN ('enviando', 'enviado', 'lembrete')
                     OR (a.modo_real AND a.created_at > now() - interval '90 days')
                     OR (NOT a.modo_real AND a.created_at > now() - interval '7 days')))
     OR EXISTS (SELECT 1 FROM public.leads l2 JOIN public.lead_aquecer a ON a.lead_id = l2.id
              WHERE a.organization_id = _l.organization_id
                AND public.lead_ia_contatos(l2.telefone, l2.email) && _ct
                AND (a.estado IN ('enviando', 'enviado', 'lembrete')
                     OR (a.modo_real AND a.created_at > now() - interval '90 days')
                     OR (NOT a.modo_real AND a.created_at > now() - interval '7 days'))) THEN
    RETURN false;
  END IF;$anc$;
BEGIN
  SELECT prosrc INTO original FROM pg_proc WHERE oid=fn;
  IF position(b IN original)>0 THEN RETURN; END IF;   -- já aplicado (idempotente)
  IF md5(original)<>'ee5ae7856d9db5052278580643684226' OR position(a IN original)=0 THEN RAISE EXCEPTION 'lead_aquecer_elegivel em producao difere do esperado'; END IF;
  modificado:=replace(original,a,b);
  EXECUTE replace(pg_get_functiondef(fn),original,modificado);
END $migration$;

CREATE INDEX IF NOT EXISTS leads_contatos_gin ON public.leads USING gin (public.lead_ia_contatos(telefone, email));

-- previa() sem a lista de 'opcoes' da tela: só as fichas dos ids escolhidos (o Enviar já escolheu os ids e ignora 'opcoes').
CREATE OR REPLACE FUNCTION reativo_lote.previa_leve(o uuid, ids uuid[]) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE t timestamptz:=clock_timestamp(); erro text:=reativo_lote.impedimento(o,t); usados int:=reativo_lote.consumo(o);
  opcoes jsonb; motivos jsonb; selecionados jsonb; fichas jsonb; rev uuid;
BEGIN
  IF ids IS NULL OR cardinality(ids)>50 OR cardinality(ids)<>(SELECT count(DISTINCT lead) FROM reativo_lote.coorte WHERE org=o AND lead=ANY(ids))
  THEN RAISE insufficient_privilege; END IF;
  IF EXISTS(SELECT FROM reativo_lote.selo WHERE org=o) THEN RETURN jsonb_build_object('impedimento','lote_fechado'); END IF;
  IF erro IN ('desligado','fonte','conciliacao') THEN RETURN jsonb_build_object('impedimento',erro); END IF;
  WITH f AS MATERIALIZED (SELECT * FROM reativo_lote.fichas(o,t,ids))
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'nome',ficha->'nome','data_arquivo',ficha->'data_arquivo') ORDER BY ficha->>'nome',id) FILTER(WHERE motivo IS NULL),'[]'),
      coalesce(jsonb_agg(ficha ORDER BY id) FILTER(WHERE motivo IS NULL AND id=ANY(ids)),'[]'),
      coalesce(jsonb_agg(jsonb_build_object('id',id,'nome',ficha->'nome','primeira',ficha->'primeira','lembrete',ficha->'lembrete') ORDER BY id) FILTER(WHERE motivo IS NULL AND id=ANY(ids)),'[]'),
      (SELECT coalesce(jsonb_object_agg(motivo,n),'{}') FROM (SELECT motivo,count(*) n FROM f WHERE motivo IS NOT NULL GROUP BY motivo) z)
    INTO opcoes,fichas,selecionados,motivos FROM f;
  erro:=coalesce(erro,CASE WHEN usados+cardinality(ids)>50 OR usados=50 THEN 'limite'
    WHEN cardinality(ids)=0 THEN 'vazio' WHEN jsonb_array_length(fichas)<>cardinality(ids) THEN 'exclusao'
    WHEN NOT reativo_lote.executor_pronto() THEN 'preparo' END);
  IF erro IS NULL THEN
    INSERT INTO reativo_lote.revisao(org,titular,sessao,corte,usados,selecao,dia)
    SELECT o,auth.uid(),public.mt_pc_auth_session(),r.corte,usados,fichas,(t AT TIME ZONE 'America/Sao_Paulo')::date
      FROM reativo_lote.rodada r WHERE r.org=o RETURNING id INTO rev;
  END IF;
  RETURN jsonb_build_object('opcoes',opcoes,'exclusoes',motivos,'selecionados',selecionados,'saldo',50-usados,'impedimento',erro,'revisao',rev);
END
$$;
REVOKE ALL ON FUNCTION reativo_lote.previa_leve(uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION reativo_lote.enviar(o uuid, n int) RETURNS jsonb LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE t timestamptz:=clock_timestamp(); usados int; permitido int; ids uuid[]; p jsonb; r jsonb; hoje timestamptz;
  chips int; ativos int; pausados text[]; andamento boolean:=false; erro text; ate timestamptz:=clock_timestamp()+interval '2 hours';
  fx jsonb; nmod int;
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
  -- Mesmo efeito de preparar_canal_modelo(o,t), mas com UMA só leitura de fichas() (a mais cara), reaproveitada na seleção.
  IF NOT andamento THEN
    INSERT INTO reativo_lote.canal(org,chip,numero,tipo,versao,vigente_ate)
      SELECT o,k.id,k.numero,'oficial',gen_random_uuid(),t+interval '30 days' FROM public.lead_aquecer_chips k WHERE k.organization_id=o
      ON CONFLICT (chip) DO UPDATE SET numero=EXCLUDED.numero,tipo='oficial',vigente_ate=EXCLUDED.vigente_ate;
    UPDATE reativo_lote.modelo SET vigente_ate=t+interval '30 days' WHERE org=o;
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',f.id,'motivo',f.motivo,'ficha',f.ficha)),'[]') INTO fx FROM reativo_lote.fichas(o,t) f;
    WITH f AS MATERIALIZED (SELECT (e->>'id')::uuid id,e->'ficha' ficha FROM jsonb_array_elements(fx) e WHERE e->>'motivo'='modelo'),
    ins AS (
      INSERT INTO reativo_lote.modelo(org,versao,primeira,lembrete,aprovacao,vigente_ate)
      SELECT o,a.versao,f.ficha->>'primeira',f.ficha->>'lembrete',gen_random_uuid(),t+interval '30 days'
        FROM f CROSS JOIN reativo_lote.canal a
       WHERE a.org=o AND f.ficha->>'primeira' IS NOT NULL AND f.ficha->>'lembrete' IS NOT NULL
         AND public.lead_aquecer_texto_ok(f.ficha->>'primeira',public.lead_ia_org_nome(o))
         AND NOT EXISTS(SELECT FROM reativo_lote.modelo m WHERE m.org=o AND m.versao=a.versao
                         AND m.primeira=f.ficha->>'primeira' AND m.lembrete=f.ficha->>'lembrete')
      RETURNING aprovacao)
    SELECT count(*)::int INTO nmod FROM ins;
    -- Só se um modelo novo foi aprovado agora, os motivos 'modelo' mudam: relê (caso raro, 1ª vez de um texto novo).
    IF nmod>0 THEN
      SELECT coalesce(jsonb_agg(jsonb_build_object('id',f.id,'motivo',f.motivo,'ficha',f.ficha)),'[]') INTO fx FROM reativo_lote.fichas(o,t) f;
    END IF;
  END IF;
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
    SELECT (e->>'id')::uuid id,(e->'ficha'->>'data_arquivo')::timestamptz d FROM jsonb_array_elements(fx) e WHERE e->>'motivo' IS NULL
    ORDER BY (e->'ficha'->>'data_arquivo')::timestamptz DESC,(e->>'id')::uuid LIMIT permitido) z;
  IF ids IS NULL THEN RETURN reativo_lote.falha_envio(o,'vazio'); END IF;
  p:=reativo_lote.previa_leve(o,ids);
  IF p->>'impedimento' IS NOT NULL OR p->>'revisao' IS NULL THEN
    RETURN reativo_lote.falha_envio(o,coalesce(p->>'impedimento','revisao'));
  END IF;
  r:=reativo_lote.iniciar(o,(p->>'revisao')::uuid);
  IF r->>'impedimento' IS NOT NULL THEN RETURN reativo_lote.falha_envio(o,r->>'impedimento'); END IF;
  RETURN r||jsonb_build_object('enviando',cardinality(ids),'liberado_ate',ate);
END
$$;

COMMIT;
