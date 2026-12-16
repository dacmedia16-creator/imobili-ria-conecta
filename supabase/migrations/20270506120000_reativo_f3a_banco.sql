-- 6238 / 42077 · F3a. Banco da Reativação da Única: trava só da 1ª abordagem, chave por imobiliária,
-- erro de outra imobiliária não trava o lote e limpeza do erro de preparo.
-- Aditiva: não liga nenhuma imobiliária, não importa, não envia. executor_pronto() continua false.
-- Reversão: docs/sql/rollback/20270506120000_reativo_f3a_banco.rollback.sql (mantém trava, selo e histórico).
BEGIN;
SET LOCAL search_path = pg_catalog, reativo_lote;

-- (3) Chave por imobiliária. NASCE DESLIGADA e esta migration não liga nenhuma:
-- a Única é ligada depois, à parte (UPDATE reativo_lote.rodada SET ativo=true WHERE org=...), por Denis/MAX Tecnologia.
ALTER TABLE reativo_lote.rodada ADD COLUMN IF NOT EXISTS ativo boolean NOT NULL DEFAULT false;

-- (1) Quem já recebeu qualquer 1ª mensagem real (pelo aquecimento real OU pela fila antiga) deixa de ser "barrado".
-- A fila antiga marca lead_conversas.primeira_enviada_em quando a 1ª sai de verdade.
CREATE OR REPLACE FUNCTION reativo_lote.recebeu_primeira(l public.leads) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS(SELECT FROM public.lead_aquecer a WHERE a.lead_id=l.id AND a.modo_real AND a.enviado_em IS NOT NULL)
      OR EXISTS(SELECT FROM public.lead_conversas cv WHERE cv.lead_id=l.id AND cv.primeira_enviada_em IS NOT NULL)
      OR EXISTS(SELECT FROM public.lead_conversas cv JOIN public.lead_mensagens x ON x.conversa_id=cv.id
                 WHERE cv.lead_id=l.id AND x.autor='ia' AND x.status='enviada')
$$;

-- barrado() = barreira SÓ da 1ª abordagem: lead da Reativação da Única que ainda não recebeu nenhuma 1ª real nem escreveu.
-- Quem já recebeu a 1ª (por qualquer fila) e não respondeu CONTINUA com reengajar, toque15, espera e envio.
-- Quem nunca recebeu segue barrado na fila comum (só o lote selado envia a 1ª). Mesma assinatura: os 6 pontos de
-- chamada (iniciar, primeira_auto_proximo, reengajar, toque15, espera, envio_reservar) não mudam.
CREATE OR REPLACE FUNCTION reativo_lote.barrado(l public.leads) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce(l.reativacao,false)
    AND EXISTS(SELECT FROM public.organizations g WHERE g.id=l.organization_id AND g.legacy_default)
    AND NOT reativo_lote.recebeu_primeira(l)
    AND NOT EXISTS(SELECT FROM public.lead_conversas cv JOIN public.lead_mensagens x ON x.conversa_id=cv.id
                    WHERE cv.lead_id=l.id AND x.autor='cliente')
$$;

-- (3) Impedimento específico da chave desligada, por âncora exata (cada âncora precisa existir exatamente uma
-- vez no corpo atual; senão a migration para). Idempotente. previa/iniciar/estado/preparo/saída já consomem impedimento().
DO $migration$
DECLARE p record; fn regprocedure; ddl text; original text; modificado text; n integer;
BEGIN
  FOR p IN SELECT * FROM (VALUES
    ('reativo_lote.impedimento(uuid,timestamptz)',
     $a$WHEN reativo_lote.titular(o) IS NULL THEN 'titular'$a$,
     $b$WHEN NOT r.ativo THEN 'desligado'
    WHEN reativo_lote.titular(o) IS NULL THEN 'titular'$b$),
    ('reativo_lote.previa(uuid,uuid[])',
     $a$IF erro IN ('fonte','conciliacao') THEN RETURN jsonb_build_object('impedimento',erro); END IF;$a$,
     $b$IF erro IN ('desligado','fonte','conciliacao') THEN RETURN jsonb_build_object('impedimento',erro); END IF;$b$)
  ) v(assinatura,ancora,novo) LOOP
    fn:=p.assinatura::regprocedure;
    SELECT prosrc INTO original FROM pg_proc WHERE oid=fn;
    CONTINUE WHEN position('''desligado''' IN original)>0;
    n:=(length(original)-length(replace(original,p.ancora,'')))/length(p.ancora);
    IF n<>1 THEN RAISE EXCEPTION 'Ancora de % encontrada % vezes',p.assinatura,n; END IF;
    modificado:=replace(original,p.ancora,p.novo);
    ddl:=pg_get_functiondef(fn);
    EXECUTE replace(ddl,original,modificado);
    IF position('''desligado''' IN (SELECT prosrc FROM pg_proc WHERE oid=fn))=0 THEN
      RAISE EXCEPTION 'Impedimento desligado ausente em %',p.assinatura;
    END IF;
  END LOOP;
END $migration$;

-- (3) Erro de preparo só na rodada da imobiliária cujo preparo falhou. A org vem dos chips do preparo
-- (lead_aquecer_chips): só grava quando os chips pertencem a UMA única imobiliária. Chips de várias imobiliárias,
-- lista vazia ou nula: não é possível provar de quem foi, então NÃO grava em nenhuma (nunca trava a Única por erro alheio).
CREATE OR REPLACE FUNCTION reativo_lote.preparo_falhou(cod text, chips text[]) RETURNS integer
LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE req uuid:=gen_random_uuid(); t timestamptz:=clock_timestamp(); orgs uuid[]; n integer:=0; o uuid; r text;
BEGIN
  IF cod IS NULL OR cod NOT IN ('57014','preparo') THEN RAISE EXCEPTION 'codigo invalido' USING ERRCODE='22023'; END IF;
  SELECT array_agg(DISTINCT k.organization_id) INTO orgs FROM public.lead_aquecer_chips k WHERE k.numero=ANY(chips);
  IF coalesce(cardinality(orgs),0)=1 THEN
    o:=orgs[1];
    UPDATE reativo_lote.rodada x SET erro=cod WHERE x.org=o AND x.erro IS NULL AND EXISTS(SELECT FROM reativo_lote.selo s WHERE s.org=x.org);
    GET DIAGNOSTICS n=ROW_COUNT;
    r:=CASE WHEN n>0 THEN cod ELSE 'sem_efeito' END;
  ELSE r:='sem_prova'; END IF;
  PERFORM reativo_lote.registrar('preparo_falhou',req,o,t,r);
  RETURN n;
END $$;
-- Chamada antiga (só o código) não prova a org: registra e não grava em nenhuma rodada.
CREATE OR REPLACE FUNCTION reativo_lote.preparo_falhou(cod text) RETURNS integer LANGUAGE sql SET search_path='' AS $$
  SELECT reativo_lote.preparo_falhou(cod, NULL::text[]) $$;

-- (4) Limpeza do erro. Nunca limpa quando há outro motivo de bloqueio (fonte, conciliação, chave desligada, titular).
CREATE OR REPLACE FUNCTION reativo_lote.limpar_erro(o uuid, op text) RETURNS text
LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE req uuid:=gen_random_uuid(); t timestamptz:=clock_timestamp(); velho text; imp text; r text;
BEGIN
  SELECT erro INTO velho FROM reativo_lote.rodada WHERE org=o FOR UPDATE;
  IF NOT FOUND THEN r:='sem_rodada';
  ELSIF velho IS NULL THEN r:='sem_erro';
  ELSE
    UPDATE reativo_lote.rodada SET erro=NULL WHERE org=o;
    imp:=reativo_lote.impedimento(o,t);
    IF imp IN ('desligado','titular','fonte','conciliacao') THEN
      UPDATE reativo_lote.rodada SET erro=velho WHERE org=o;
      r:='mantido_'||imp;
    ELSE r:='limpo'; END IF;
  END IF;
  PERFORM reativo_lote.registrar(op,req,o,t,r);
  RETURN r;
EXCEPTION WHEN OTHERS THEN
  PERFORM reativo_lote.registrar(op,req,o,t,SQLSTATE); RAISE;
END $$;
-- Preparo saudável: uma nova tentativa que concluiu limpa o erro das imobiliárias donas dos chips preparados.
CREATE OR REPLACE FUNCTION reativo_lote.preparo_ok(chips text[]) RETURNS integer
LANGUAGE plpgsql SET search_path='' SET timezone='UTC' AS $$
DECLARE o uuid; n integer:=0;
BEGIN
  IF chips IS NULL THEN RETURN 0; END IF;
  FOR o IN SELECT DISTINCT r.org FROM reativo_lote.rodada r JOIN public.lead_aquecer_chips k ON k.organization_id=r.org
            WHERE r.erro IS NOT NULL AND k.numero=ANY(chips) ORDER BY 1 LOOP
    IF reativo_lote.limpar_erro(o,'preparo_ok')='limpo' THEN n:=n+1; END IF;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA reativo_lote FROM PUBLIC,anon,authenticated,service_role;

-- Entradas exclusivas do executor/operação (service_role). Nenhuma concessão ao cliente.
CREATE OR REPLACE FUNCTION public.lead_reativo_preparo_falhou(_codigo text,_chips text[]) RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT reativo_lote.preparo_falhou(_codigo,_chips) $$;
CREATE OR REPLACE FUNCTION public.lead_reativo_preparo_ok(_chips text[]) RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT reativo_lote.preparo_ok(_chips) $$;
CREATE OR REPLACE FUNCTION public.lead_reativo_limpar_erro(_org uuid) RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT reativo_lote.limpar_erro(_org,'limpar_erro') $$;
REVOKE ALL ON FUNCTION public.lead_reativo_preparo_falhou(text,text[]),public.lead_reativo_preparo_ok(text[]),
  public.lead_reativo_limpar_erro(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.lead_reativo_preparo_falhou(text,text[]),public.lead_reativo_preparo_ok(text[]),
  public.lead_reativo_limpar_erro(uuid) TO service_role;

-- O gate continua fechado: nenhum envio real nesta fatia.
CREATE OR REPLACE FUNCTION reativo_lote.executor_pronto() RETURNS boolean LANGUAGE sql SET search_path='' AS $$SELECT false$$;
REVOKE ALL ON FUNCTION reativo_lote.executor_pronto() FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
