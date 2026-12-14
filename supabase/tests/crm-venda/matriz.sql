-- Comparação integral (e não só cardinalidade). Asserção falsa/nula interrompe o subcaso.
CREATE FUNCTION pg_temp.marcas() RETURNS jsonb LANGUAGE sql AS $$
 SELECT coalesce(jsonb_object_agg(lead_id,to_jsonb(t)),'{}') FROM crm_venda_temperaturas t
$$;
CREATE FUNCTION pg_temp.grupo(k text,q int,a int,s int) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('responsavel_id',pg_temp.id(k),'quentes',q,'atrasados_quentes',a,'sem_proximo_quentes',s)
$$;
CREATE FUNCTION pg_temp.painel(grupos jsonb) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('hoje_sp',crm_hoje(),'total_grupos',jsonb_array_length(grupos),
    'grupos',coalesce((SELECT jsonb_agg(x ORDER BY x->>'responsavel_id') FROM jsonb_array_elements(grupos) x),'[]'))
$$;
CREATE FUNCTION pg_temp.logar(k text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN PERFORM pg_temp.as_user(nullif(k,'anon'),CASE WHEN k='vencida' THEN k END,CASE WHEN k='exp' THEN 1 END); END $$;
-- Erro específico e foto privilegiada após CADA chamada. Nunca ler o estado como o papel negado.
CREATE FUNCTION pg_temp.negar(k text,q text,codigo text DEFAULT '42501') RETURNS void LANGUAGE plpgsql AS $$
DECLARE foto jsonb:=pg_temp.marcas(); e text;
BEGIN
 PERFORM pg_temp.logar(k); e:=pg_temp.err(q); RESET ROLE;
 PERFORM pg_temp.exigir(e=codigo AND foto=pg_temp.marcas(),k||' negativa '||left(q,35)||' '||coalesce(e,'sucesso'));
END $$;
CREATE FUNCTION pg_temp.w(k text,l uuid,t text,v bigint,d timestamptz,esperado bigint) RETURNS void LANGUAGE plpgsql AS $$
DECLARE j jsonb; foto jsonb:=pg_temp.marcas(); org uuid; alvo jsonb;
BEGIN
 SELECT organization_id INTO STRICT org FROM leads WHERE id=l;
 alvo:=jsonb_build_object('lead_id',l,'temperatura',t,'revisao',esperado);
 PERFORM pg_temp.logar(k); j:=crm_venda_temperatura_definir(l,t,v,d); RESET ROLE;
 IF esperado>0 THEN foto:=foto||jsonb_build_object(l,alvo||jsonb_build_object('organization_id',org)); END IF;
 PERFORM pg_temp.exigir(j=alvo AND foto=pg_temp.marcas(),k||' W');
 PERFORM pg_temp.logar(k); j:=crm_venda_quadro(); RESET ROLE;
 PERFORM pg_temp.exigir((SELECT count(*)=1 FROM jsonb_array_elements(j->'itens') i
   WHERE i @> jsonb_build_object('id',l,'temperatura',t,'revisao',esperado)),'releitura W');
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO PUBLIC;
DO $$ DECLARE
 a record; ator text; j jsonb; p jsonb; g jsonb; d jsonb; foto jsonb; l uuid; q text; x text;
 k text; n int; np int; ng int; nw int; nd int; previstos int;
 pode boolean; visiveis uuid[]; ts timestamptz:='2026-01-01 00:00:00.123456+00';
BEGIN
 PERFORM pg_temp.exigir((SELECT count(*) FROM atores)= (SELECT count(*) FROM crm_venda_temperaturas),'S16');
 PERFORM pg_temp.as_user('ca');
 PERFORM pg_temp.ok((crm_venda_quadro()#>'{itens,0}') @> '{"temperatura":"quente","revisao":1}'
  AND (leads_painel_contagem()->>'total')::int>1,'S16');
 RESET ROLE;
 FOR linha IN 1..22 LOOP
  n:=linha;
  np:=0; ng:=0; nw:=0; nd:=0;
  previstos:=CASE n WHEN 11 THEN 2 WHEN 13 THEN 5 WHEN 15 THEN 5 WHEN 17 THEN 4 WHEN 19 THEN 5 ELSE 1 END;
  FOR a IN SELECT * FROM atores a1 WHERE a1.n=linha LOOP
   k:=a.k; ator:=a.k; l:=pg_temp.id('l'||k); pode:=a.w OR a.g IS NOT NULL;
   PERFORM pg_temp.exigir(ARRAY(SELECT role FROM user_roles WHERE user_id=pg_temp.id(k) AND organization_id=pg_temp.id(a.org) ORDER BY role)
      =ARRAY(SELECT unnest(a.papeis) ORDER BY 1) AND EXISTS(SELECT FROM leads WHERE id=l AND responsavel_id=pg_temp.id(k)),'fixture '||k);
   IF n IN (20,21) THEN
    UPDATE organization_modules SET enabled=false WHERE organization_id=pg_temp.id('a') AND module=CASE n WHEN 20 THEN 'leads' ELSE 'crm' END;
   END IF;
   foto:=pg_temp.marcas();
   SELECT coalesce(array_agg(pg_temp.id('l'||b.k)),'{}'),pg_temp.painel(coalesce(jsonb_agg(pg_temp.grupo(b.k,1,0,1)),'[]'))
    INTO visiveis,g FROM atores b WHERE pode AND b.org=a.org AND (a.g IN ('a','b') OR b.k=ator OR (a.g='e' AND b.k='c1'));
   -- Todos os campos do cartão e nenhum outro, inclusive por ID alheio.
   SELECT jsonb_build_object('hoje_sp',crm_hoje(),'total',1,'itens',jsonb_build_array(to_jsonb(i))) INTO STRICT p FROM (
    SELECT id,nome,origem,mensagem,etapa,etapa_em,responsavel_id,atribuido_em,capture_id,captador_id,motivo_perda_id,
     motivo_perda_obs,created_at,updated_at,aceito_em,ultima_interacao_em,no_banco_desde,simulado,anuncio_codigo,
     anuncio_portal_id,portal_tipo,portal_temperatura,portal_transacao,funil,proximo_contato_em,proximo_contato_motivo,
     sale_id,capture_convertida_id,convertido_em,arquivado_em,imovel_interesse,'quente'::text temperatura,1 revisao,a.w pode_classificar
    FROM leads WHERE id=l) i;
   IF pode THEN
    PERFORM pg_temp.logar(k); j:=crm_venda_quadro(); RESET ROLE;
    PERFORM pg_temp.exigir(j=p AND foto=pg_temp.marcas(),'P '||k);
   ELSE PERFORM pg_temp.negar(k,'SELECT crm_venda_quadro()'); END IF;
   np:=np+1;
   FOREACH x IN ARRAY ARRAY['todos','venda'] LOOP
    IF a.g IS NOT NULL THEN
     PERFORM pg_temp.logar(k); j:=crm_venda_quentes_por_corretor(x); RESET ROLE;
     PERFORM pg_temp.exigir(j=g AND foto=pg_temp.marcas(),'G '||k);
    ELSE PERFORM pg_temp.negar(k,format('SELECT crm_venda_quentes_por_corretor(%L)',x)); END IF;
    ng:=ng+1;
   END LOOP;
   SELECT coalesce(jsonb_agg(to_jsonb(t)-'organization_id' ORDER BY lead_id),'[]') INTO d FROM crm_venda_temperaturas t WHERE lead_id=ANY(visiveis);
   IF n=22 THEN PERFORM pg_temp.negar(k,'SELECT lead_id FROM crm_venda_temperaturas');
   ELSE
    PERFORM pg_temp.logar(k);
    SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY lead_id),'[]') INTO j FROM (SELECT lead_id,temperatura,revisao FROM crm_venda_temperaturas) t;
    RESET ROLE; PERFORM pg_temp.exigir(j=d AND foto=pg_temp.marcas(),'D '||k);
   END IF;
   PERFORM pg_temp.negar(k,'SELECT organization_id FROM crm_venda_temperaturas');
   FOREACH x IN ARRAY ARRAY[k,'c1','c2','cb'] LOOP
    q:=format('SELECT crm_venda_temperatura_definir(%L,%%L,1,%L)',pg_temp.id('l'||x),ts);
    IF x<>k OR NOT a.w THEN
     PERFORM pg_temp.negar(k,format(q,'frio')); PERFORM pg_temp.negar(k,format(q,null));
    END IF;
    PERFORM pg_temp.negar(k,format('UPDATE crm_venda_temperaturas SET temperatura=null WHERE lead_id=%L',pg_temp.id('l'||x)));
    PERFORM pg_temp.negar(k,format('DELETE FROM crm_venda_temperaturas WHERE lead_id=%L',pg_temp.id('l'||x)));
   END LOOP;
   -- INSERT possível com pai real e chave livre (sem confundir 23505 com recusa).
   DELETE FROM crm_venda_temperaturas WHERE lead_id=l;
   PERFORM pg_temp.negar(k,format('INSERT INTO crm_venda_temperaturas VALUES(%L,%L,''frio'',1)',l,pg_temp.id(a.org)));
   nd:=nd+1;
   IF a.w THEN
    PERFORM pg_temp.w(k,l,'quente',0,ts,1); PERFORM pg_temp.w(k,l,'morno',1,ts,2); PERFORM pg_temp.w(k,l,null,2,ts,3);
    DELETE FROM crm_venda_temperaturas WHERE lead_id=l;
   ELSE
    PERFORM pg_temp.negar(k,format('SELECT crm_venda_temperatura_definir(%L,''quente'',0,%L)',l,ts));
   END IF;
   INSERT INTO crm_venda_temperaturas VALUES(l,pg_temp.id(a.org),'quente',1);
   PERFORM pg_temp.exigir(pg_temp.marcas()=foto,'restauração '||k);
   nw:=nw+1;
   IF n=21 THEN
    PERFORM pg_temp.logar(k); PERFORM pg_temp.exigir((leads_painel_contagem()->>'total')::int>0,'painel legado'); RESET ROLE;
   END IF;
   IF n IN (20,21) THEN UPDATE organization_modules SET enabled=true; END IF;
  END LOOP;
  PERFORM pg_temp.ok(np=previstos,'P'||lpad(n::text,2,'0'));
  PERFORM pg_temp.ok(ng=2*previstos,'G'||lpad(n::text,2,'0'));
  PERFORM pg_temp.ok(nd=previstos,'D'||lpad(n::text,2,'0'));
  PERFORM pg_temp.ok(nw=previstos,'W'||lpad(n::text,2,'0'));
 END LOOP;
END $$;
