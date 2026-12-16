-- 6238 / 42077 · F1. Não importa, não configura titular, não habilita o transporte.
-- Reversão em docs/sql/rollback/20270502120000_reativo_lote.rollback.sql.
BEGIN;
CREATE SCHEMA IF NOT EXISTS reativo_lote;
REVOKE ALL ON SCHEMA reativo_lote FROM PUBLIC, anon, authenticated, service_role;
SET LOCAL search_path = pg_catalog, reativo_lote;

-- Uma única autoridade privada. Nenhuma linha inferida do placar, dos papéis ou do prefixo.
-- conciliados: total independente da união anterior ao selo, nunca o limite do dia.
CREATE TABLE IF NOT EXISTS reativo_lote.rodada (
  org uuid PRIMARY KEY, denis uuid NOT NULL, corte timestamptz NOT NULL CHECK(isfinite(corte)),
  conciliados int CHECK(conciliados BETWEEN 0 AND 50), saude_ate timestamptz, historico_ate timestamptz,
  erro text CHECK(erro IN ('57014','preparo'))
);
CREATE TABLE IF NOT EXISTS reativo_lote.coorte (
  org uuid NOT NULL REFERENCES reativo_lote.rodada, lead uuid PRIMARY KEY,
  c2s text NOT NULL CHECK(btrim(c2s)<>'' AND c2s=btrim(c2s)), fone text NOT NULL
);
-- Vínculo, estado e evento vigentes atestados pela fonte; validade não é TTL da importação.
CREATE TABLE IF NOT EXISTS reativo_lote.prova (
  org uuid NOT NULL, lead uuid PRIMARY KEY REFERENCES reativo_lote.coorte, c2s text, fone text,
  evento uuid, arquivado boolean, data_arquivo timestamptz, conferida timestamptz, vigente_ate timestamptz,
  whatsapp boolean, finalidade text, documento uuid, data_base timestamptz, revogada boolean
);
CREATE TABLE IF NOT EXISTS reativo_lote.canal (
  org uuid NOT NULL, chip uuid PRIMARY KEY, numero text NOT NULL, tipo text NOT NULL,
  versao uuid UNIQUE NOT NULL, vigente_ate timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS reativo_lote.modelo (
  org uuid NOT NULL, versao uuid NOT NULL, primeira text NOT NULL, lembrete text NOT NULL,
  aprovacao uuid PRIMARY KEY, vigente_ate timestamptz NOT NULL
);
-- Prova histórica integral, inclusive identidades/destinos que mudaram ou desapareceram no ADM.
CREATE TABLE IF NOT EXISTS reativo_lote.historico (
  org uuid NOT NULL, c2s text NOT NULL, fone text NOT NULL, em timestamptz NOT NULL,
  origem uuid PRIMARY KEY, conciliado boolean NOT NULL
);
CREATE TABLE IF NOT EXISTS reativo_lote.revisao (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org uuid NOT NULL, titular uuid NOT NULL, sessao uuid NOT NULL,
  corte timestamptz NOT NULL, usados integer NOT NULL, selecao jsonb NOT NULL, dia date NOT NULL
);
CREATE TABLE IF NOT EXISTS reativo_lote.selo (
  org uuid PRIMARY KEY, revisao uuid UNIQUE NOT NULL REFERENCES reativo_lote.revisao,
  em timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS reativo_lote.membro (
  org uuid NOT NULL REFERENCES reativo_lote.selo, lead uuid PRIMARY KEY, c2s text NOT NULL UNIQUE,
  fone text NOT NULL UNIQUE, ficha jsonb NOT NULL, bloqueio text,
  reserva uuid UNIQUE, envio uuid UNIQUE, saida timestamptz, provedor text UNIQUE, aceite timestamptz,
  CHECK ((reserva IS NULL) = (envio IS NULL)), CHECK (saida IS NULL OR envio IS NOT NULL),
  CHECK (aceite IS NULL OR (saida IS NOT NULL AND aceite >= saida AND nullif(btrim(provedor),'') IS NOT NULL))
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['rodada','coorte','prova','canal','modelo','historico','revisao','selo','membro'] LOOP
    EXECUTE format('ALTER TABLE reativo_lote.%I ENABLE ROW LEVEL SECURITY',t);
  END LOOP;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA reativo_lote FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION reativo_lote.titular(o uuid) RETURNS uuid LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT r.denis FROM reativo_lote.rodada r
  JOIN public.organizations g ON g.id=r.org AND g.legacy_default AND g.status='ativa'
  JOIN public.profiles p ON p.id=r.denis AND p.ativo
  JOIN public.lead_config c ON c.organization_id=r.org AND c.reativo_dono_id=r.denis
  JOIN public.organization_members m ON m.organization_id=r.org AND m.user_id=r.denis AND m.ativo
  JOIN public.organization_modules u ON u.organization_id=r.org AND u.module='leads' AND u.enabled
  WHERE r.org=o
$$;
CREATE OR REPLACE FUNCTION reativo_lote.exigir(o uuid) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE s uuid := public.mt_pc_auth_session();
BEGIN
  IF (auth.uid()=reativo_lote.titular(o) AND s IS NOT NULL AND public.current_org_id()=o
      AND public.leads_enabled() AND public.lead_reativo_e_dono(o)
      AND NOT EXISTS(SELECT FROM public.operational_impersonation_sessions WHERE auth_session_id=s)
      AND NOT EXISTS(SELECT FROM public.platform_org_context_sessions WHERE auth_session_id=s AND ended_at IS NULL)) IS NOT TRUE
  THEN RAISE insufficient_privilege; END IF;
END $$;
CREATE OR REPLACE FUNCTION reativo_lote.fone(t text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT CASE WHEN n ~ '^[1-9][0-9][0-9]{8}$' THEN left(n,2)||'9'||substr(n,3) ELSE n END
  FROM (SELECT (public.lead_ia_contatos(t,NULL))[1] n) x
$$;
CREATE OR REPLACE FUNCTION reativo_lote.inicio(t timestamptz) RETURNS timestamptz LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT ((t AT TIME ZONE 'America/Sao_Paulo')::date - interval '6 months') AT TIME ZONE 'America/Sao_Paulo'
$$;
-- Toda reserva (mesmo sem tentativa) e toda primeira (mesmo com reserva anterior ao corte).
-- A união por par só é contável se houver bijeção; ambiguidade bloqueia, não libera saldo.
CREATE OR REPLACE FUNCTION reativo_lote.consumo(o uuid) RETURNS integer LANGUAGE sql STABLE SET search_path='' AS $$
  WITH fatos AS (
    SELECT h.c2s,reativo_lote.fone(h.fone) f,h.conciliado ok FROM reativo_lote.historico h
    JOIN reativo_lote.rodada r ON r.org=h.org WHERE h.org=o AND h.em>=r.corte
    UNION ALL
    SELECT substr(l.externo_id,length('c2s-reativ:')+1),reativo_lote.fone(l.telefone),
      a.estado<>'enviando' OR m.reserva IS NOT NULL
    FROM public.lead_aquecer a JOIN public.leads l ON l.id=a.lead_id
    JOIN reativo_lote.rodada r ON r.org=a.organization_id
    LEFT JOIN reativo_lote.membro m ON m.reserva=a.id
    WHERE r.org=o AND l.reativacao AND a.modo_real AND (a.created_at>=r.corte OR EXISTS(
      SELECT FROM public.lead_aquecer_envios e WHERE e.aquecer_id=a.id AND e.tipo='primeira' AND e.created_at>=r.corte))
    UNION ALL SELECT c2s,fone,true FROM reativo_lote.membro WHERE org=o AND reserva IS NOT NULL
  ) SELECT CASE WHEN count(*) FILTER (WHERE (ok AND nullif(c2s,'') IS NOT NULL AND f ~ '^[0-9]{10,11}$') IS NOT TRUE)=0
    AND count(DISTINCT (c2s,f))=count(DISTINCT c2s) AND count(DISTINCT c2s)=count(DISTINCT f)
    THEN count(DISTINCT c2s)::int END FROM fatos
$$;
CREATE OR REPLACE FUNCTION reativo_lote.impedimento(o uuid,t timestamptz) RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT CASE
    WHEN reativo_lote.titular(o) IS NULL THEN 'titular'
    WHEN r.erro IS NOT NULL OR (r.saude_ate>t AND isfinite(r.saude_ate)) IS NOT TRUE THEN 'preparo'
    WHEN r.corte>t OR (r.historico_ate>t AND isfinite(r.historico_ate)) IS NOT TRUE
      OR (SELECT count(*) FROM reativo_lote.coorte WHERE org=o)<>300 THEN 'fonte'
    WHEN r.conciliados IS NULL OR reativo_lote.consumo(o) IS DISTINCT FROM
      r.conciliados+(SELECT count(*) FROM reativo_lote.membro WHERE org=o AND reserva IS NOT NULL)
      OR EXISTS (SELECT FROM reativo_lote.selo s JOIN reativo_lote.revisao v ON v.id=s.revisao
        WHERE s.org=o AND (v.corte<>r.corte OR v.titular<>r.denis OR v.usados<>r.conciliados)) THEN 'conciliacao'
    WHEN NOT c.aquecer_reativacao OR NOT c.ia_ativa OR NOT c.aquecer_ativo OR c.aquecer_pausado_em IS NOT NULL
      OR c.aquecer_intervalo_min_s<300 OR c.aquecer_intervalo_max_s>540 OR c.aquecer_lembrete_horas<>2
      OR c.aquecer_limite_dia>15 THEN 'configuracao'
    WHEN NOT EXISTS(SELECT FROM public.lead_aquecer_chips k WHERE k.organization_id=o)
      OR EXISTS(SELECT FROM public.lead_aquecer_chips k WHERE k.organization_id=o AND NOT EXISTS(
        SELECT FROM reativo_lote.canal a WHERE a.org=o AND a.chip=k.id AND a.numero=k.numero AND a.tipo='oficial'
          AND isfinite(a.vigente_ate) AND a.vigente_ate>t)) THEN 'canal'
  END FROM reativo_lote.rodada r JOIN public.lead_config c ON c.organization_id=r.org WHERE r.org=o
$$;

-- Um único classificador, inclusive no consumo da reserva. O parâmetro proprio só é
-- fornecido pela função interna que confere a reserva ainda não consumida.
CREATE OR REPLACE FUNCTION reativo_lote.fichas(o uuid,t timestamptz,ids uuid[] DEFAULT NULL,proprio uuid DEFAULT NULL)
RETURNS TABLE(id uuid,motivo text,ficha jsonb) LANGUAGE sql STABLE SET search_path='' AS $$
 WITH pessoas AS MATERIALIZED (
   SELECT l.id,l.organization_id,l.reativacao,l.externo_id,reativo_lote.fone(l.telefone) f,
          l.etapa,l.arquivado_em,l.email FROM public.leads l WHERE l.telefone IS NOT NULL OR l.reativacao
 ), vistos AS MATERIALIZED (
   SELECT p.id,p.f,p.externo_id,nullif(lower(btrim(p.email)),'') email FROM pessoas p JOIN public.lead_aquecer a ON a.lead_id=p.id WHERE a.id IS DISTINCT FROM proprio
   UNION ALL SELECT NULL,reativo_lote.fone(h.fone),'c2s-reativ:'||h.c2s,NULL FROM reativo_lote.historico h
   UNION ALL SELECT m.lead,m.fone,'c2s-reativ:'||m.c2s,NULL FROM reativo_lote.membro m WHERE m.reserva IS NOT NULL AND m.reserva IS DISTINCT FROM proprio
 ), candidatos AS MATERIALIZED (
   SELECT x.lead,x.c2s,x.fone,l.nome,l.telefone,p.evento,p.data_arquivo,p.documento,
     public.lead_ia_org_nome(o) imobiliaria,coalesce(nullif(btrim(c.ia_nome),''),'Victoria') ia,
     CASE
       WHEN (l.organization_id=o AND l.reativacao AND l.externo_id='c2s-reativ:'||x.c2s AND p.org=o AND p.c2s=x.c2s
         AND p.fone=x.fone AND p.arquivado AND p.evento IS NOT NULL AND p.data_arquivo BETWEEN reativo_lote.inicio(t) AND t
         AND p.conferida BETWEEN p.data_arquivo AND t AND p.vigente_ate>t AND isfinite(p.vigente_ate)) IS NOT TRUE THEN 'arquivo'
       WHEN (p.whatsapp AND x.fone ~ '^[1-9][0-9]9[0-9]{8}$' AND x.fone !~ '^[0-9]{2}([0-9])\1{8}$'
         AND x.fone=(public.lead_ia_contatos(l.telefone,NULL))[1]) IS NOT TRUE THEN 'telefone'
       WHEN (p.finalidade='reativacao' AND p.documento IS NOT NULL AND p.data_base<=t AND isfinite(p.data_base) AND NOT p.revogada) IS NOT TRUE THEN 'base'
       WHEN EXISTS(SELECT FROM vistos v WHERE v.id=l.id OR v.f=x.fone OR v.externo_id=l.externo_id OR v.email=lower(btrim(l.email))) THEN 'historico'
       WHEN EXISTS(SELECT FROM public.lead_ia_optouts op WHERE op.contato=ANY(public.lead_ia_contatos(l.telefone,l.email))
           OR reativo_lote.fone(op.contato)=x.fone) THEN 'recusa'
       WHEN EXISTS(SELECT FROM pessoas b WHERE b.id<>l.id AND (b.externo_id=l.externo_id OR (b.f=x.fone AND
           (b.reativacao OR (b.etapa NOT IN ('ganho','perdido') AND (b.arquivado_em IS NULL OR b.arquivado_em>=l.created_at)))))) THEN 'conflito'
       WHEN l.reativo_distribuido_em IS NOT NULL OR l.responsavel_id IS NOT NULL OR l.arquivado_em IS NOT NULL OR l.simulado
         OR l.sale_id IS NOT NULL OR l.funil<>'venda' OR l.etapa IN ('ganho','perdido') OR l.proximo_contato_em>t
         OR EXISTS(SELECT FROM public.lead_conversas cv WHERE cv.lead_id=l.id AND cv.estado='ativa')
         OR EXISTS(SELECT FROM public.lead_eventos e WHERE e.lead_id=l.id AND e.autor_id IS NOT NULL)
         OR public.lead_aquecer_teve_contato(l) IS NOT TRUE OR public.lead_aquecer_ultima_interacao(l)>t-make_interval(days=>c.aquecer_dias)
         OR (proprio IS NULL AND public.lead_aquecer_elegivel(l,c.aquecer_dias) IS NOT TRUE) THEN 'atendimento'
     END motivo
   FROM reativo_lote.coorte x LEFT JOIN public.leads l ON l.id=x.lead LEFT JOIN reativo_lote.prova p ON p.lead=x.lead
   JOIN public.lead_config c ON c.organization_id=o WHERE x.org=o AND (ids IS NULL OR x.lead=ANY(ids))
 ), textos AS MATERIALIZED (
   SELECT b.*,public.lead_aquecer_texto('primeira_reativacao',public.lead_aquecer_nome(b.nome),public.lead_aquecer_frase(l),b.ia,b.imobiliaria,b.lead::text) msg,
     public.lead_aquecer_texto('lembrete_reativacao',public.lead_aquecer_nome(b.nome),NULL,b.ia,b.imobiliaria,b.lead::text||':l') lembrete
   FROM candidatos b JOIN public.leads l ON l.id=b.lead WHERE b.motivo IS NULL
 ), finais AS MATERIALIZED (
   SELECT b.*,CASE WHEN public.lead_aquecer_texto_ok(msg,imobiliaria) THEN msg ELSE
     public.lead_aquecer_texto('primeira_reativacao',public.lead_aquecer_nome(nome),NULL,ia,imobiliaria,lead::text) END primeira FROM textos b
 ) SELECT x.lead,coalesce(x.motivo,CASE WHEN public.lead_aquecer_texto_ok(b.primeira,b.imobiliaria) IS NOT TRUE OR aprov.total<>aprov.chips OR aprov.total=0 THEN 'modelo' END),
   jsonb_build_object('id',x.lead,'nome',x.nome,'telefone',x.telefone,'fone',x.fone,'c2s',x.c2s,'evento',x.evento,
     'data_arquivo',x.data_arquivo,'documento',x.documento,'primeira',b.primeira,'lembrete',b.lembrete,'canais',aprov.lista)
 FROM candidatos x LEFT JOIN finais b USING(lead) CROSS JOIN LATERAL (
   SELECT count(m.aprovacao) total,count(*) chips,jsonb_agg(jsonb_build_array(k.id,k.numero,a.versao,m.aprovacao) ORDER BY k.id) lista
   FROM public.lead_aquecer_chips k LEFT JOIN reativo_lote.canal a ON a.chip=k.id AND a.org=o AND a.numero=k.numero
   LEFT JOIN reativo_lote.modelo m ON m.org=o AND m.versao=a.versao AND m.primeira=b.primeira AND m.lembrete=b.lembrete AND m.vigente_ate>t AND isfinite(m.vigente_ate)
   WHERE k.organization_id=o
 ) aprov
$$;

-- A F1 não tem adaptador apto. Somente a F2 poderá reconhecer o chamador novo.
CREATE OR REPLACE FUNCTION reativo_lote.executor_pronto() RETURNS boolean LANGUAGE sql SET search_path='' AS $$SELECT false$$;

CREATE OR REPLACE FUNCTION reativo_lote.travar(o uuid,ids uuid[]) RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE chave bigint;
BEGIN
  -- Mesma ordem do agendador: config -> rodada -> contatos em ordem global.
  PERFORM FROM public.lead_config WHERE organization_id=o FOR UPDATE;
  PERFORM FROM reativo_lote.rodada WHERE org=o FOR UPDATE;
  FOR chave IN SELECT DISTINCT hashtextextended(k,6238) FROM reativo_lote.coorte c,
    LATERAL unnest(ARRAY['identidade:'||c.c2s,'telefone:'||c.fone]) k
    WHERE c.org=o AND c.lead=ANY(ids) ORDER BY 1 LOOP
    PERFORM pg_advisory_xact_lock(chave);
  END LOOP;
  PERFORM FROM reativo_lote.coorte WHERE lead=ANY(ids) ORDER BY lead FOR SHARE;
  PERFORM FROM reativo_lote.prova WHERE lead=ANY(ids) ORDER BY lead FOR SHARE;
  PERFORM FROM reativo_lote.canal WHERE org=o ORDER BY chip FOR SHARE;
  PERFORM FROM reativo_lote.modelo WHERE org=o ORDER BY aprovacao FOR SHARE;
  PERFORM FROM public.leads WHERE id=ANY(ids) ORDER BY id FOR UPDATE;
END $$;

CREATE OR REPLACE FUNCTION reativo_lote.estado(o uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE t timestamptz:=clock_timestamp(); dia date:=(t AT TIME ZONE 'America/Sao_Paulo')::date;
  erro text:=reativo_lote.impedimento(o,t); usados int:=reativo_lote.consumo(o); dados record; cotas record;
  selo uuid; etapa text; proxima timestamptz;
BEGIN
  SELECT revisao INTO selo FROM reativo_lote.selo WHERE org=o;
  SELECT count(*) total,count(*) FILTER(WHERE m.envio IS NULL AND m.bloqueio IS NULL) restantes,
    count(*) FILTER(WHERE m.bloqueio IS NOT NULL) bloqueados,
    count(*) FILTER(WHERE m.aceite IS NOT NULL) aceitos,
    count(*) FILTER(WHERE m.bloqueio IS NULL AND m.aceite IS NULL AND e.status='falhou') falhas,
    count(*) FILTER(WHERE m.bloqueio IS NULL AND m.aceite IS NULL AND m.envio IS NOT NULL AND e.status IS DISTINCT FROM 'falhou') inconclusivos
    INTO dados FROM reativo_lote.membro m LEFT JOIN public.lead_aquecer_envios e ON e.id=m.envio WHERE m.org=o;
  WITH chips AS (
    SELECT k.id,k.pausado_em IS NOT NULL pausado,k.proximo_em,
      least(15,c.aquecer_limite_dia,c.aquecer_rampa_inicio+c.aquecer_rampa_passo*greatest(0,dia-coalesce(k.rampa_desde,dia))) limite,
      (SELECT count(*) FROM public.lead_aquecer_envios e WHERE e.modo_real AND e.chip_numero=k.numero
        AND (e.created_at AT TIME ZONE 'America/Sao_Paulo')::date=dia) usados
    FROM public.lead_aquecer_chips k JOIN public.lead_config c USING(organization_id) WHERE k.organization_id=o
  ) SELECT coalesce(jsonb_agg(to_jsonb(chips)-'id' ORDER BY id),'[]') lista,bool_and(pausado) pausados,
    min(coalesce(proximo_em,t)) FILTER(WHERE NOT pausado AND chips.usados<limite) livre INTO cotas FROM chips;
  IF erro IS NOT NULL THEN etapa:=erro;
  ELSIF NOT reativo_lote.executor_pronto() AND selo IS NULL THEN etapa:='preparo';
  ELSIF selo IS NULL THEN etapa:=CASE WHEN usados=50 THEN 'encerrado' ELSE 'selecao' END;
  ELSIF dados.restantes=0 THEN etapa:='encerrado';
  ELSIF cotas.pausados THEN etapa:='pausa';
  ELSIF cotas.livre IS NULL OR NOT public.lead_aquecer_horario(false,t) THEN
    etapa:=CASE WHEN cotas.livre IS NULL THEN 'cota' ELSE 'horario' END;
    proxima:=(dia+CASE WHEN cotas.livre IS NULL OR (t AT TIME ZONE 'America/Sao_Paulo')::time>=time '19:00' THEN 1 ELSE 0 END+time '09:00') AT TIME ZONE 'America/Sao_Paulo';
    IF extract(isodow FROM proxima AT TIME ZONE 'America/Sao_Paulo')=7 THEN proxima:=proxima+interval '1 day'; END IF;
  ELSIF cotas.livre>t THEN etapa:='intervalo'; proxima:=cotas.livre;
  ELSE etapa:='andamento'; END IF;
  RETURN to_jsonb(dados)||jsonb_build_object('lote',selo,'comprometidos',usados,'chips',cotas.lista,'estado',etapa,'proxima',proxima,
    'motivos',(SELECT coalesce(jsonb_object_agg(bloqueio,n),'{}') FROM
      (SELECT bloqueio,count(*) n FROM reativo_lote.membro WHERE org=o AND bloqueio IS NOT NULL GROUP BY bloqueio) z));
END $$;

CREATE OR REPLACE FUNCTION reativo_lote.previa(o uuid,ids uuid[]) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE t timestamptz:=clock_timestamp(); erro text:=reativo_lote.impedimento(o,t); usados int:=reativo_lote.consumo(o);
  opcoes jsonb; motivos jsonb; selecionados jsonb; fichas jsonb; rev uuid;
BEGIN
  IF ids IS NULL OR cardinality(ids)>50 OR cardinality(ids)<>(SELECT count(DISTINCT lead) FROM reativo_lote.coorte WHERE org=o AND lead=ANY(ids))
  THEN RAISE insufficient_privilege; END IF;
  IF EXISTS(SELECT FROM reativo_lote.selo WHERE org=o) THEN RETURN jsonb_build_object('impedimento','lote_fechado'); END IF;
  IF erro IN ('fonte','conciliacao') THEN RETURN jsonb_build_object('impedimento',erro); END IF;
  WITH f AS MATERIALIZED (SELECT * FROM reativo_lote.fichas(o,t))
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
END $$;

CREATE OR REPLACE FUNCTION reativo_lote.iniciar(o uuid,rev uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE v reativo_lote.revisao; ids uuid[]; anterior uuid; t timestamptz; erro text;
BEGIN
  SELECT * INTO v FROM reativo_lote.revisao WHERE id=rev AND org=o AND titular=auth.uid();
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  SELECT array_agg((x->>'id')::uuid) INTO ids FROM jsonb_array_elements(v.selecao) x;
  PERFORM reativo_lote.travar(o,ids);
  PERFORM reativo_lote.exigir(o);
  SELECT revisao INTO anterior FROM reativo_lote.selo WHERE org=o;
  IF anterior=rev THEN RETURN reativo_lote.estado(o); END IF;
  IF anterior IS NOT NULL THEN RETURN jsonb_build_object('impedimento','lote_fechado'); END IF;
  t:=clock_timestamp(); erro:=reativo_lote.impedimento(o,t);
  IF erro IS NOT NULL OR NOT reativo_lote.executor_pronto() THEN RETURN jsonb_build_object('impedimento',coalesce(erro,'preparo')); END IF;
  IF v.sessao IS DISTINCT FROM public.mt_pc_auth_session() OR v.dia<>(t AT TIME ZONE 'America/Sao_Paulo')::date
    OR v.corte IS DISTINCT FROM (SELECT corte FROM reativo_lote.rodada WHERE org=o)
    OR v.usados IS DISTINCT FROM reativo_lote.consumo(o) OR v.usados+cardinality(ids)>50 OR cardinality(ids)=0
    OR v.selecao IS DISTINCT FROM (SELECT jsonb_agg(ficha ORDER BY id) FROM reativo_lote.fichas(o,t,ids) WHERE motivo IS NULL)
  THEN RETURN jsonb_build_object('impedimento','revisao'); END IF;
  INSERT INTO reativo_lote.selo(org,revisao) VALUES(o,rev);
  INSERT INTO reativo_lote.membro(org,lead,c2s,fone,ficha)
    SELECT o,(x->>'id')::uuid,x->>'c2s',x->>'fone',x FROM jsonb_array_elements(v.selecao) x;
  RETURN reativo_lote.estado(o);
END $$;

-- As três entradas compartilham a mesma autorização e telemetria. Sem parâmetros livres no log.
CREATE OR REPLACE FUNCTION reativo_lote.registrar(op text,req uuid,o uuid,t timestamptz,resultado text) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$ BEGIN
  RAISE LOG '%',jsonb_build_object('operacao',op,'id',req,'org',o,'resultado',resultado,'ms',round(extract(epoch FROM clock_timestamp()-t)*1000));
END $$;
CREATE OR REPLACE FUNCTION reativo_lote.rpc(op text,ids uuid[],rev uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE req uuid:=gen_random_uuid(); t timestamptz:=clock_timestamp(); o uuid:=public.current_org_id(); resposta jsonb;
BEGIN
  PERFORM reativo_lote.registrar(op,req,o,t,'inicio');
  PERFORM reativo_lote.exigir(o);
  resposta:=CASE op WHEN 'previa' THEN reativo_lote.previa(o,ids) WHEN 'iniciar' THEN reativo_lote.iniciar(o,rev) WHEN 'estado' THEN reativo_lote.estado(o) END;
  PERFORM reativo_lote.registrar(op,req,o,t,coalesce(resposta->>'impedimento','ok'));
  RETURN resposta;
EXCEPTION WHEN query_canceled OR OTHERS THEN
  PERFORM reativo_lote.registrar(op,req,o,t,SQLSTATE); RAISE;
END $$;
CREATE OR REPLACE FUNCTION public.lead_reativo_lote_previa(_ids uuid[]) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$SELECT reativo_lote.rpc('previa',_ids,NULL)$$;
CREATE OR REPLACE FUNCTION public.lead_reativo_lote_iniciar(_revisao uuid) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$SELECT reativo_lote.rpc('iniciar',NULL,_revisao)$$;
CREATE OR REPLACE FUNCTION public.lead_reativo_lote_estado() RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$SELECT reativo_lote.rpc('estado',NULL,NULL)$$;
REVOKE ALL ON FUNCTION public.lead_reativo_lote_previa(uuid[]),public.lead_reativo_lote_iniciar(uuid),public.lead_reativo_lote_estado() FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.lead_reativo_lote_previa(uuid[]),public.lead_reativo_lote_iniciar(uuid),public.lead_reativo_lote_estado() TO authenticated;

-- Dentro da transação original do preparo, depois da prioridade do lembrete.
CREATE OR REPLACE FUNCTION reativo_lote.candidatos(o uuid) RETURNS uuid[] LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE ids uuid[]; t timestamptz;
BEGIN
  IF NOT reativo_lote.executor_pronto() THEN RETURN '{}'; END IF;
  SELECT array_agg(lead) INTO ids FROM reativo_lote.membro WHERE org=o AND envio IS NULL AND bloqueio IS NULL;
  IF ids IS NULL THEN RETURN '{}'; END IF;
  PERFORM reativo_lote.travar(o,ids);
  t:=clock_timestamp();
  IF reativo_lote.impedimento(o,t) IS NOT NULL OR (reativo_lote.consumo(o)<50) IS NOT TRUE THEN RETURN '{}'; END IF;
  WITH atuais AS MATERIALIZED (SELECT * FROM reativo_lote.fichas(o,t,ids))
    UPDATE reativo_lote.membro m SET bloqueio=coalesce(a.motivo,'revisao') FROM atuais a
    WHERE m.lead=a.id AND (a.motivo IS NOT NULL OR m.ficha IS DISTINCT FROM a.ficha);
  RETURN ARRAY(SELECT m.lead FROM reativo_lote.membro m JOIN reativo_lote.coorte c ON c.lead=m.lead AND c.org=m.org
    WHERE m.org=o AND m.envio IS NULL AND m.bloqueio IS NULL AND m.lead=ANY(ids));
END $$;

-- Só o executor atualizado poderá consumir esta autorização, uma vez. Sem concessão na F1.
CREATE OR REPLACE FUNCTION reativo_lote.saida(eid uuid) RETURNS boolean LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE m reativo_lote.membro; t timestamptz; atual record; motivo text;
BEGIN
  SELECT * INTO m FROM reativo_lote.membro WHERE envio=eid;
  IF NOT FOUND OR NOT reativo_lote.executor_pronto() THEN RETURN false; END IF;
  PERFORM reativo_lote.travar(m.org,ARRAY[m.lead]);
  SELECT * INTO m FROM reativo_lote.membro WHERE envio=eid AND saida IS NULL AND bloqueio IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  t:=clock_timestamp();
  SELECT * INTO atual FROM reativo_lote.fichas(m.org,t,ARRAY[m.lead],m.reserva);
  motivo:=coalesce(reativo_lote.impedimento(m.org,t),atual.motivo,CASE
    WHEN atual.ficha IS DISTINCT FROM m.ficha THEN 'revisao'
    WHEN NOT EXISTS(SELECT FROM public.lead_aquecer_envios e JOIN public.lead_aquecer a ON a.id=e.aquecer_id
      JOIN public.lead_aquecer_chips k ON k.numero=e.chip_numero AND k.organization_id=m.org
      WHERE e.id=eid AND e.organization_id=m.org AND a.organization_id=m.org AND a.id=m.reserva AND a.lead_id=m.lead
      AND a.estado='enviando' AND a.respondeu_em IS NULL AND a.chip_numero=k.numero AND k.pausado_em IS NULL
      AND e.tipo='primeira' AND e.texto=m.ficha->>'primeira' AND e.status='enviando' AND e.modo_real AND a.modo_real
      AND NOT EXISTS(SELECT FROM public.lead_aquecer_envios z WHERE z.aquecer_id=a.id AND z.id<>eid)) THEN 'reserva' END);
  UPDATE reativo_lote.membro SET bloqueio=motivo,saida=CASE WHEN motivo IS NULL THEN t END WHERE envio=eid;
  RETURN motivo IS NULL;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA reativo_lote FROM PUBLIC,anon,authenticated,service_role;

-- Delta estrito do corpo 20270124120000. A assinatura curta delega para este mesmo
-- preparo. Mantém SKIP LOCKED, rampa, freios, ordem, limpeza e prioridade de lembrete.
DO $migration$
DECLARE oid_fn regprocedure:='public.lead_aquecer_preparar_chips(text[],timestamptz)'::regprocedure;
  ddl text:=pg_get_functiondef(oid_fn); original text; modificado text;
BEGIN
  SELECT prosrc INTO original FROM pg_proc WHERE oid=oid_fn;
  IF md5(original)='47eb8d082ba6f68378b949f8d18fc15b' THEN
    modificado:=replace(original,'DECLARE _c public.lead_config;',
      'DECLARE _unica boolean; _permitidos uuid[]; _c public.lead_config;');
    modificado:=replace(modificado,'    EXIT WHEN _n >= 10;', $delta$    EXIT WHEN _n >= 10;
    _unica := EXISTS (SELECT FROM public.organizations WHERE id=_c.organization_id AND legacy_default);$delta$);
    modificado:=replace(modificado,'        SELECT l.* INTO _l FROM public.leads l', $delta$        _permitidos := '{}';
        IF _unica AND _c.aquecer_reativacao THEN
          CONTINUE WHEN NOT _real OR NOT public.lead_aquecer_horario(false,_agora);
          _permitidos := reativo_lote.candidatos(_c.organization_id);
          CONTINUE WHEN cardinality(_permitidos)=0;
        END IF;
        SELECT l.* INTO _l FROM public.leads l$delta$);
    modificado:=replace(modificado,'           AND l.funil = ', $delta$           AND (NOT _unica OR (NOT l.reativacao AND NOT _c.aquecer_reativacao) OR l.id=ANY(_permitidos))
           AND l.funil = $delta$);
    modificado:=replace(modificado,'        IF _cv.id IS NULL THEN', $delta$        IF _unica AND _l.reativacao AND _cv.estado='ativa' THEN
          UPDATE reativo_lote.membro SET bloqueio='atendimento' WHERE lead=_l.id;
          CONTINUE;
        END IF;
        IF _cv.id IS NULL THEN$delta$);
    modificado:=replace(modificado,'      IF _real THEN', $delta$      IF _unica AND _l.reativacao AND _a.estado='enviando' THEN
        UPDATE reativo_lote.membro SET reserva=_a.id,envio=_env WHERE lead=_l.id AND org=_c.organization_id
          AND reserva IS NULL AND bloqueio IS NULL AND ficha->>'primeira'=_txt AND ficha->>'telefone'=_l.telefone;
        IF NOT FOUND OR reativo_lote.impedimento(_c.organization_id,clock_timestamp()) IS NOT NULL
          OR (reativo_lote.consumo(_c.organization_id)<=50) IS NOT TRUE THEN
          RAISE EXCEPTION 'reserva divergente' USING ERRCODE='23514';
        END IF;
      END IF;
      IF _real THEN$delta$);
    EXECUTE replace(ddl,original,modificado);
  ELSIF md5(original)<>'531fd169f75a99f2297f7f9ccd560d42' THEN
    RAISE EXCEPTION 'Versão de preparo não reconhecida';
  END IF;
END $migration$;
COMMIT;
