-- 6238 / 42077 · F2a. Contrato interno do executor das primeiras da Reativação da Única.
-- Aditiva: não importa, não configura canal/modelo, não habilita transporte. executor_pronto() continua false.
-- Reversão: docs/sql/rollback/20270503120000_reativo_executor.rollback.sql (mantém trava e histórico).
BEGIN;
SET LOCAL search_path = pg_catalog, reativo_lote;

-- Resposta do transporte por membro. Nunca desfaz reserva, envio, saída ou aceite (sem estorno).
ALTER TABLE reativo_lote.membro
  ADD COLUMN IF NOT EXISTS resposta text CHECK (resposta IN ('recusado','sem_id','incerto','aceito','entregue')),
  ADD COLUMN IF NOT EXISTS resposta_em timestamptz,
  ADD COLUMN IF NOT EXISTS entrega timestamptz CHECK (entrega IS NULL OR aceite IS NOT NULL AND entrega >= aceite);

-- Lead da fila de Reativação da imobiliária histórica que ainda não foi abordado pelo aquecimento real
-- nem escreveu. Só o executor (lote selado) pode mandar a primeira; a fila comum/antiga nunca.
-- Quem já recebeu a primeira real ou já escreveu segue com respostas e conversa iguais.
CREATE OR REPLACE FUNCTION reativo_lote.barrado(l public.leads) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(l.reativacao,false)
    AND EXISTS(SELECT FROM public.organizations g WHERE g.id=l.organization_id AND g.legacy_default)
    AND NOT EXISTS(SELECT FROM public.lead_aquecer a WHERE a.lead_id=l.id AND a.modo_real AND a.enviado_em IS NOT NULL)
    AND NOT EXISTS(SELECT FROM public.lead_conversas cv JOIN public.lead_mensagens x ON x.conversa_id=cv.id
                    WHERE cv.lead_id=l.id AND x.autor='cliente')
$$;

-- Autorização atômica única imediatamente antes do transporte. Delegada a saida(), que revalida
-- titular, organização, destino, canal, modelo, texto exato, arquivo, janela, base, supressões e histórico.
CREATE OR REPLACE FUNCTION reativo_lote.autorizar(eid uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE req uuid:=gen_random_uuid(); t timestamptz:=clock_timestamp(); o uuid; exige boolean; ok boolean:=false; motivo text;
BEGIN
  SELECT e.organization_id, e.tipo='primeira' AND (l.reativacao AND g.legacy_default) IS TRUE INTO o, exige
    FROM public.lead_aquecer_envios e JOIN public.lead_aquecer a ON a.id=e.aquecer_id
    JOIN public.leads l ON l.id=a.lead_id JOIN public.organizations g ON g.id=a.organization_id WHERE e.id=eid;
  -- Envio desconhecido também exige (e falha): nunca libera por ausência de dado.
  exige:=NOT FOUND OR exige IS NOT FALSE OR EXISTS(SELECT FROM reativo_lote.membro WHERE envio=eid);
  PERFORM reativo_lote.registrar('saida',req,o,t,'inicio');
  IF exige THEN
    ok:=coalesce(reativo_lote.saida(eid),false);
    SELECT coalesce(bloqueio,CASE WHEN NOT ok THEN 'sem_autorizacao' END) INTO motivo FROM reativo_lote.membro WHERE envio=eid;
    motivo:=CASE WHEN ok THEN NULL ELSE coalesce(motivo,'sem_lote') END;
  END IF;
  PERFORM reativo_lote.registrar('saida',req,o,t,CASE WHEN NOT exige THEN 'nao_exige' WHEN ok THEN 'ok' ELSE motivo END);
  RETURN jsonb_build_object('exige',exige,'ok',exige AND ok,'motivo',motivo,'org',o);
EXCEPTION WHEN OTHERS THEN
  PERFORM reativo_lote.registrar('saida',req,o,t,SQLSTATE); RAISE;
END $$;

-- Conciliação do resultado do provedor. Só depois da saída autorizada; idempotente; nunca libera reenvio.
CREATE OR REPLACE FUNCTION reativo_lote.conciliar(eid uuid,res text,pid text,em timestamptz) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE req uuid:=gen_random_uuid(); t timestamptz:=clock_timestamp(); m reativo_lote.membro; r text;
BEGIN
  IF res IS NULL OR res NOT IN ('recusado','sem_id','incerto','aceito','entregue')
     OR (res IN ('aceito','entregue') AND (pid IS NULL OR pid !~ '^[A-Za-z0-9_.:-]{1,120}$' OR em IS NULL OR NOT isfinite(em)))
  THEN RAISE EXCEPTION 'conciliacao invalida' USING ERRCODE='22023'; END IF;
  SELECT * INTO m FROM reativo_lote.membro WHERE envio=eid FOR UPDATE;
  PERFORM reativo_lote.registrar('conciliar',req,m.org,t,'inicio');
  r:=CASE
    WHEN m.lead IS NULL THEN 'sem_lote'
    WHEN m.saida IS NULL THEN 'sem_saida'
    WHEN res='entregue' AND (m.provedor IS DISTINCT FROM pid OR m.aceite IS NULL OR em<m.aceite) THEN 'divergente'
    WHEN res='aceito' AND m.provedor IS NOT NULL AND m.provedor<>pid THEN 'divergente'
    WHEN res='aceito' AND em<m.saida THEN 'divergente'
    WHEN m.resposta IN ('aceito','entregue') AND res NOT IN ('aceito','entregue') THEN 'mantido'
    WHEN m.resposta='entregue' THEN 'mantido'
  END;
  IF r IS NULL THEN
    UPDATE reativo_lote.membro SET resposta=res, resposta_em=t,
      provedor=CASE WHEN res IN ('aceito','entregue') THEN pid ELSE provedor END,
      aceite=CASE WHEN res='aceito' THEN coalesce(aceite,em) ELSE aceite END,
      entrega=CASE WHEN res='entregue' THEN coalesce(entrega,em) ELSE entrega END
     WHERE envio=eid;
    r:='ok';
  END IF;
  PERFORM reativo_lote.registrar('conciliar',req,m.org,t,r);
  RETURN jsonb_build_object('ok',r IN ('ok','mantido'),'resultado',r);
EXCEPTION WHEN OTHERS THEN
  PERFORM reativo_lote.registrar('conciliar',req,m.org,t,SQLSTATE); RAISE;
END $$;

-- Falha de preparo (inclusive 57014) em transação própria: o preparo foi desfeito, nada foi debitado.
-- Só registra o impedimento; nunca limpa erro anterior nem reabre.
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

-- Entradas exclusivas do executor (service_role). Nenhuma concessão ao cliente.
CREATE OR REPLACE FUNCTION public.lead_reativo_saida(_envio uuid) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT reativo_lote.autorizar(_envio) $$;
CREATE OR REPLACE FUNCTION public.lead_reativo_conciliar(_envio uuid,_resposta text,_provedor_id text DEFAULT NULL,_em timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT reativo_lote.conciliar(_envio,_resposta,_provedor_id,_em) $$;
CREATE OR REPLACE FUNCTION public.lead_reativo_preparo_falhou(_codigo text) RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT reativo_lote.preparo_falhou(_codigo) $$;
REVOKE ALL ON FUNCTION public.lead_reativo_saida(uuid),public.lead_reativo_conciliar(uuid,text,text,timestamptz),
  public.lead_reativo_preparo_falhou(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.lead_reativo_saida(uuid),public.lead_reativo_conciliar(uuid,text,text,timestamptz),
  public.lead_reativo_preparo_falhou(text) TO service_role;

-- A fila comum/antiga não reserva, não consome nem contorna as primeiras da Reativação da Única.
-- Delta por âncora: cada âncora precisa existir exatamente uma vez no corpo atual; senão a migration para.
-- Respostas a conversas já abertas pelo aquecimento real continuam iguais (barrado() é falso para elas).
DO $migration$
DECLARE p record; fn regprocedure; ddl text; original text; modificado text; n integer;
BEGIN
  FOR p IN SELECT * FROM (VALUES
    ('public.lead_ia_iniciar()',
     $a$IF NEW.etapa IN ('ganho', 'perdido') THEN RETURN NULL; END IF;$a$,
     $b$IF NEW.etapa IN ('ganho', 'perdido') THEN RETURN NULL; END IF;
    IF reativo_lote.barrado(NEW) THEN RETURN NULL; END IF;$b$),
    ('public.lead_ia_primeira_auto_proximo()',
     $a$AND public.lead_ia_liberado(c, l)$a$, $b$AND public.lead_ia_liberado(c, l) AND NOT reativo_lote.barrado(l)$b$),
    ('public.lead_ia_reengajar_reservar()',
     $a$AND public.lead_ia_liberado(c, l)$a$, $b$AND public.lead_ia_liberado(c, l) AND NOT reativo_lote.barrado(l)$b$),
    ('public.lead_ia_toque15_elegivel(uuid,uuid)',
     $a$IF NOT public.lead_ia_liberado(_c, _l)$a$, $b$IF NOT public.lead_ia_liberado(_c, _l) OR reativo_lote.barrado(_l)$b$),
    ('public.lead_ia_espera_preparar()',
     $a$AND NOT l.simulado AND l.etapa NOT IN ('ganho', 'perdido')$a$,
     $b$AND NOT l.simulado AND l.etapa NOT IN ('ganho', 'perdido') AND NOT reativo_lote.barrado(l)$b$),
    ('public.lead_ia_envio_reservar(uuid)',
     $a$OR NOT public.lead_ia_liberado(_c, _l)$a$, $b$OR NOT public.lead_ia_liberado(_c, _l) OR reativo_lote.barrado(_l)$b$)
  ) v(assinatura,ancora,novo) LOOP
    fn:=p.assinatura::regprocedure;
    SELECT prosrc INTO original FROM pg_proc WHERE oid=fn;
    CONTINUE WHEN position('reativo_lote.barrado(' IN original)>0;
    n:=(length(original)-length(replace(original,p.ancora,'')))/length(p.ancora);
    IF n<>1 THEN RAISE EXCEPTION 'Ancora de % encontrada % vezes',p.assinatura,n; END IF;
    modificado:=replace(original,p.ancora,p.novo);
    ddl:=pg_get_functiondef(fn);
    EXECUTE replace(ddl,original,modificado);
    IF position('reativo_lote.barrado(' IN (SELECT prosrc FROM pg_proc WHERE oid=fn))=0 THEN
      RAISE EXCEPTION 'Filtro de reativação ausente em %',p.assinatura;
    END IF;
  END LOOP;
END $migration$;

-- O gate continua fechado: somente prova futura de canal/modelo poderá abrir, em fatia própria.
CREATE OR REPLACE FUNCTION reativo_lote.executor_pronto() RETURNS boolean LANGUAGE sql SET search_path='' AS $$SELECT false$$;
REVOKE ALL ON FUNCTION reativo_lote.executor_pronto() FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
