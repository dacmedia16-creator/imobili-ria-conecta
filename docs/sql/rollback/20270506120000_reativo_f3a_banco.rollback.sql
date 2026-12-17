-- Retirada da F3a. Volta ao comportamento da F2a (mais restritivo) e fecha as RPCs novas.
-- MANTÉM: coluna reativo_lote.rodada.ativo (e o valor de cada imobiliária), o selo, os membros, as reservas,
-- as respostas conciliadas, o histórico e o erro já gravado. Não abre nenhum envio.
-- Atenção: sem a F3a o impedimento "desligado" deixa de existir (a chave fica ignorada) e a fila comum volta a
-- barrar também quem recebeu a 1ª pela fila antiga. Reaplicar a migration 20270506120000 é idempotente.
BEGIN;
SET LOCAL search_path = pg_catalog, reativo_lote;

CREATE OR REPLACE FUNCTION reativo_lote.barrado(l public.leads) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(l.reativacao,false)
    AND EXISTS(SELECT FROM public.organizations g WHERE g.id=l.organization_id AND g.legacy_default)
    AND NOT EXISTS(SELECT FROM public.lead_aquecer a WHERE a.lead_id=l.id AND a.modo_real AND a.enviado_em IS NOT NULL)
    AND NOT EXISTS(SELECT FROM public.lead_conversas cv JOIN public.lead_mensagens x ON x.conversa_id=cv.id
                    WHERE cv.lead_id=l.id AND x.autor='cliente')
$$;

DO $rollback$
DECLARE p record; fn regprocedure; ddl text; original text; modificado text; n integer;
BEGIN
  FOR p IN SELECT * FROM (VALUES
    ('reativo_lote.impedimento(uuid,timestamptz)',
     E'WHEN NOT r.ativo THEN ''desligado''\n    WHEN reativo_lote.titular(o) IS NULL THEN ''titular''',
     $b$WHEN reativo_lote.titular(o) IS NULL THEN 'titular'$b$),
    ('reativo_lote.previa(uuid,uuid[])',
     $a$IF erro IN ('desligado','fonte','conciliacao') THEN RETURN jsonb_build_object('impedimento',erro); END IF;$a$,
     $b$IF erro IN ('fonte','conciliacao') THEN RETURN jsonb_build_object('impedimento',erro); END IF;$b$)
  ) v(assinatura,atual,antigo) LOOP
    fn:=p.assinatura::regprocedure;
    SELECT prosrc INTO original FROM pg_proc WHERE oid=fn;
    CONTINUE WHEN position('''desligado''' IN original)=0;
    n:=(length(original)-length(replace(original,p.atual,'')))/length(p.atual);
    IF n<>1 THEN RAISE EXCEPTION 'Trecho de % encontrado % vezes',p.assinatura,n; END IF;
    modificado:=replace(original,p.atual,p.antigo);
    ddl:=pg_get_functiondef(fn);
    EXECUTE replace(ddl,original,modificado);
  END LOOP;
END $rollback$;

-- Comportamento da F2a: o registro de falha grava em toda rodada com selo (mais restritivo; nada abre).
CREATE OR REPLACE FUNCTION reativo_lote.preparo_falhou(cod text) RETURNS integer LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE req uuid:=gen_random_uuid(); t timestamptz:=clock_timestamp(); n integer;
BEGIN
  IF cod IS NULL OR cod NOT IN ('57014','preparo') THEN RAISE EXCEPTION 'codigo invalido' USING ERRCODE='22023'; END IF;
  UPDATE reativo_lote.rodada r SET erro=cod WHERE r.erro IS NULL AND EXISTS(SELECT FROM reativo_lote.selo s WHERE s.org=r.org);
  GET DIAGNOSTICS n=ROW_COUNT;
  PERFORM reativo_lote.registrar('preparo_falhou',req,NULL,t,cod);
  RETURN n;
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA reativo_lote FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.lead_reativo_preparo_falhou(text,text[]),public.lead_reativo_preparo_ok(text[]),
  public.lead_reativo_limpar_erro(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION reativo_lote.executor_pronto() RETURNS boolean LANGUAGE sql SET search_path='' AS $$SELECT false$$;
REVOKE ALL ON FUNCTION reativo_lote.executor_pronto() FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
