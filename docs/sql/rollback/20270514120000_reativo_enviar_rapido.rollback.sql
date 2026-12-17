-- Rollback de 20270514120000: devolve fone(), lead_aquecer_elegivel() e enviar() aos corpos anteriores; remove previa_leve e o índice.
-- Não apaga dados. (O enviar antigo volta a estourar 8 s com a coorte de 300: só use se a nova versão causar outro problema.)
BEGIN;
SET LOCAL search_path = pg_catalog, reativo_lote;
CREATE OR REPLACE FUNCTION reativo_lote.fone(t text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $function$
  SELECT CASE WHEN n ~ '^[1-9][0-9][0-9]{8}$' THEN left(n,2)||'9'||substr(n,3) ELSE n END
  FROM (SELECT (public.lead_ia_contatos(t,NULL))[1] n) x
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
  IF position(a IN original)>0 THEN RETURN; END IF;
  IF position(b IN original)=0 THEN RAISE EXCEPTION 'lead_aquecer_elegivel nao esta na versao esperada'; END IF;
  modificado:=replace(original,b,a);
  EXECUTE replace(pg_get_functiondef(fn),original,modificado);
END $migration$;
CREATE OR REPLACE FUNCTION reativo_lote.enviar(o uuid, n int)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
 SET "TimeZone" TO 'UTC'
AS $function$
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
END $function$;
DROP FUNCTION IF EXISTS reativo_lote.previa_leve(uuid,uuid[]);
DROP INDEX IF EXISTS public.leads_contatos_gin;
COMMIT;
