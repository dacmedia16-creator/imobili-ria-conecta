-- F1b · kit runner-sql.sh: base → [migration, rollback, migration] → fixture → suíte. N=24.
-- Controle sem migration: só 10 e 24 já são verdadeiros na F1. Cada chamada roda de fato;
-- ausências de tabela/RPC são erros próprios, nunca valem como 42501, zero linhas ou sucesso.
CREATE TEMP TABLE r(ok bool, msg text);
CREATE TEMP TABLE sub(n int, ok bool NOT NULL);
CREATE FUNCTION pg_temp.ok(_n int, _ok bool) RETURNS void LANGUAGE sql AS $$
  INSERT INTO sub VALUES (_n, coalesce(_ok,false)) $$;
CREATE FUNCTION pg_temp.fecha(_msg text, _qtd int) RETURNS void LANGUAGE sql AS $$
  INSERT INTO r SELECT count(*)=_qtd AND bool_and(ok),_msg FROM sub WHERE n=left(_msg,2)::int $$;

-- SET ROLE sozinho sob supabase_admin não prova a trava de session_user.
-- SELECT devolve uma asserção booleana; DML devolve a quantidade. Sem saída de dados ou erros livres.
CREATE FUNCTION pg_temp.caso(n int, pessoa text, comando text, esperado text DEFAULT 'true')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE papel text; uid uuid; resultado text; afetou int;
BEGIN
  PERFORM set_config('mt.ctx','',true), set_config('mt.ctx_m','',true);
  IF pessoa='postgres' THEN
    SET LOCAL SESSION AUTHORIZATION postgres;
  ELSIF pessoa<>'lab' THEN
    IF pessoa IN ('anon','service_role') THEN papel:=pessoa;
    ELSE
      SELECT pg_temp.id(k) INTO STRICT uid FROM pessoas WHERE k=pessoa;
      papel:='authenticated';
    END IF;
    SET LOCAL SESSION AUTHORIZATION authenticator;
    PERFORM set_config('request.jwt.claims',json_build_object('role',papel,'sub',uid)::text,true),
            set_config('request.jwt.claim.sub',coalesce(uid::text,''),true);
    PERFORM set_config('role',papel,true);
    IF current_user<>papel OR session_user<>'authenticator' OR auth.uid() IS DISTINCT FROM uid THEN
      RAISE EXCEPTION 'sessão incorreta';
    END IF;
  END IF;
  BEGIN
    IF comando LIKE 'SELECT %' THEN
      EXECUTE comando INTO STRICT resultado;
    ELSE
      EXECUTE comando;
      GET DIAGNOSTICS afetou=ROW_COUNT;
      resultado:='n='||afetou;
    END IF;
  EXCEPTION WHEN others THEN
    resultado:=CASE WHEN SQLSTATE='42501' AND SQLERRM='Checklist travado: captação ativa' THEN 'trava'
                    WHEN SQLSTATE='42501' AND SQLERRM='Ação não permitida' THEN 'negado'
                    ELSE SQLSTATE END;
  END;
  RESET ROLE;
  RESET SESSION AUTHORIZATION;
  PERFORM set_config('request.jwt.claims','',true), set_config('request.jwt.claim.sub','',true),
          set_config('mt.ctx','',true), set_config('mt.ctx_m','',true);
  PERFORM pg_temp.ok(n,resultado=esperado);
END $$;
CREATE FUNCTION pg_temp.marca(n int,pessoa text,cap text,acao text,feito bool,esperado text DEFAULT 'true')
RETURNS void LANGUAGE sql AS $$
  SELECT pg_temp.caso(n,pessoa,format('SELECT (public.captacao_checklist_marcar(%L,%L,%L) IS NOT NULL)::text',
    pg_temp.id(cap),pg_temp.id(acao),feito),esperado) $$;
CREATE FUNCTION pg_temp.le(n int,pessoa text,cap text,teste text,esperado text DEFAULT 'true')
RETURNS void LANGUAGE sql AS $$
  SELECT pg_temp.caso(n,pessoa,format('SELECT (%s)::text FROM public.captacao_checklist(%L)',teste,pg_temp.id(cap)),esperado) $$;
CREATE FUNCTION pg_temp.total(n int,cap text,qtd int) RETURNS void LANGUAGE sql AS $$
  SELECT pg_temp.caso(n,'lab',format('SELECT (count(*)=%s)::text FROM public.exclusive_capture_checklist WHERE capture_id=%L',qtd,pg_temp.id(cap))) $$;
CREATE FUNCTION pg_temp.ins(cap text,acao text) RETURNS text LANGUAGE sql AS $$
  SELECT format('INSERT INTO public.exclusive_capture_checklist(organization_id,capture_id,action_id,done_by) VALUES (%L,%L,%L,%L)',
    pg_temp.id('A'),pg_temp.id(cap),pg_temp.id(acao),pg_temp.id('dono')) $$;

-- Duas jornadas sem link nem coleta, com Feedback desligado.
DO $$ DECLARE cap text; pessoa text; n int; BEGIN
  FOREACH cap IN ARRAY ARRAY['normal','manual'] LOOP
    PERFORM pg_temp.marca(1,'dono',cap,'k1',true);
    PERFORM pg_temp.total(1,cap,1);
    PERFORM pg_temp.caso(1,'lab',format('SELECT (done_by=pg_temp.id(''dono'') AND organization_id=pg_temp.id(''A''))::text
      FROM public.exclusive_capture_checklist WHERE capture_id=%L',pg_temp.id(cap)));
    PERFORM pg_temp.le(2,'dono',cap,$q$count(*)=5 AND count(done_at)=1 AND bool_and(NOT travado)
      AND count(*) FILTER (WHERE action_id=pg_temp.id('k1') AND label='Item k1' AND sort_order=1 AND done_at=now()
        AND origem='captacao' AND listing_code IS NULL)=1 AND count(origem)=1$q$);
    PERFORM pg_temp.marca(3,'dono',cap,'k1',true);
    PERFORM pg_temp.total(3,cap,1);
    PERFORM pg_temp.ok(3,(SELECT count(*)=1 AND bool_and(actor_id=pg_temp.id('dono') AND detail='Item k1')
      FROM public.exclusive_history WHERE capture_id=pg_temp.id(cap) AND action='checklist_marcado'));
    PERFORM pg_temp.marca(4,'dono',cap,'k1',false);
    PERFORM pg_temp.total(4,cap,0);
    PERFORM pg_temp.marca(4,'dono',cap,'k1',false);
    PERFORM pg_temp.ok(4,(SELECT count(*)=1 AND bool_and(actor_id=pg_temp.id('dono') AND detail='Item k1')
      FROM public.exclusive_history WHERE capture_id=pg_temp.id(cap) AND action='checklist_desmarcado'));
    PERFORM pg_temp.marca(4,'dono',cap,'k1',true);
  END LOOP;
  FOREACH pessoa IN ARRAY ARRAY['gestor','tl','admin','principal'] LOOP
    n:=CASE WHEN pessoa IN ('gestor','tl') THEN 5 ELSE 6 END;
    PERFORM pg_temp.marca(n,pessoa,'normal','k2',true);
    PERFORM pg_temp.total(n,'normal',2);
    PERFORM pg_temp.le(n,pessoa,'normal','count(done_at)=2 AND bool_and(NOT travado)');
    PERFORM pg_temp.marca(n,pessoa,'normal','k2',false);
    PERFORM pg_temp.total(n,'normal',1);
  END LOOP;
  n:=6;
  FOREACH cap IN ARRAY ARRAY['devolvida','enviada','em_assinatura'] LOOP
    n:=n+1;
    PERFORM pg_temp.marca(n,'dono',cap,'k1',true);
    PERFORM pg_temp.total(n,cap,1);
    PERFORM pg_temp.le(n,'dono',cap,'count(done_at)=1 AND bool_and(NOT travado)');
    PERFORM pg_temp.marca(n,'dono',cap,'k1',false);
    PERFORM pg_temp.total(n,cap,0);
  END LOOP;
END $$;
SELECT pg_temp.fecha('01 dono marca sem codigo',6);
SELECT pg_temp.fecha('02 recarga sem Feedback',2);
SELECT pg_temp.fecha('03 repetir nao duplica',6);
SELECT pg_temp.fecha('04 desmarca e registra historico',10);
SELECT pg_temp.fecha('05 gestor e TL',10);
SELECT pg_temp.fecha('06 administrador e principal',10);
SELECT pg_temp.fecha('07 devolvida',5);
SELECT pg_temp.fecha('08 enviada',5);
SELECT pg_temp.fecha('09 em assinatura',5);
SELECT pg_temp.caso(10,'lab',$$UPDATE public.exclusive_captures SET status='enviada' WHERE id=pg_temp.id('vazia')$$,'n=1');
SELECT pg_temp.ok(10,pg_temp.regras()=(SELECT regras FROM antes));
SELECT pg_temp.fecha('10 checklist opcional',2);

-- Aprovação pelo dono da tabela na cópia, sem desligar gatilhos. A vinculação virá só em 17.
SELECT pg_temp.marca(11,'dono','normal','k4',true);
SELECT pg_temp.caso(11,'lab',$$UPDATE public.exclusive_captures SET status='aprovada',signed_on=current_date
 WHERE id IN (pg_temp.id('normal'),pg_temp.id('manual'))$$,'n=2');
SELECT pg_temp.ok(11,NOT EXISTS(SELECT FROM public.exclusive_listing_links WHERE organization_id=pg_temp.id('A')));
DO $$ DECLARE cap text; pessoa text; qtd int; BEGIN
  FOREACH cap IN ARRAY ARRAY['normal','manual'] LOOP
    qtd:=CASE WHEN cap='normal' THEN 2 ELSE 1 END;
    PERFORM pg_temp.marca(11,'dono',cap,'k2',true,'trava');
    PERFORM pg_temp.total(11,cap,qtd);
    PERFORM pg_temp.marca(12,'dono',cap,'k1',false,'trava');
    PERFORM pg_temp.total(12,cap,qtd);
    FOREACH pessoa IN ARRAY ARRAY['gestor','tl','admin','principal'] LOOP
      PERFORM pg_temp.marca(13,pessoa,cap,'k2',true,'trava');
      PERFORM pg_temp.marca(13,pessoa,cap,'k1',false,'trava');
      PERFORM pg_temp.le(13,pessoa,cap,format('count(done_at)=%s AND bool_and(travado)',qtd));
      PERFORM pg_temp.total(13,cap,qtd);
    END LOOP;
  END LOOP;
END $$;
SELECT pg_temp.fecha('11 aprovada nao marca',7);
SELECT pg_temp.fecha('12 aprovada nao desmarca',4);
SELECT pg_temp.fecha('13 gestao tambem trava',32);
SELECT pg_temp.caso(14,'service_role',pg_temp.ins('normal','k2'),'trava');
SELECT pg_temp.caso(14,'service_role',$$DELETE FROM public.exclusive_capture_checklist WHERE capture_id=pg_temp.id('normal')$$,'trava');
SELECT pg_temp.caso(14,'service_role',$$UPDATE public.exclusive_capture_checklist SET capture_id=pg_temp.id('livre') WHERE capture_id=pg_temp.id('manual')$$,'trava');
SELECT pg_temp.caso(14,'service_role',pg_temp.ins('livre','k2'),'n=1');
SELECT pg_temp.caso(14,'service_role',$$UPDATE public.exclusive_capture_checklist SET capture_id=pg_temp.id('normal') WHERE capture_id=pg_temp.id('livre')$$,'trava');
SELECT pg_temp.caso(14,'service_role',$$DELETE FROM public.exclusive_capture_checklist WHERE capture_id=pg_temp.id('livre')$$,'n=1');
SELECT pg_temp.caso(14,'postgres',pg_temp.ins('normal','k2'),'n=1');
SELECT pg_temp.caso(14,'postgres',$$DELETE FROM public.exclusive_capture_checklist WHERE capture_id=pg_temp.id('normal') AND action_id=pg_temp.id('k2')$$,'n=1');
SELECT pg_temp.total(14,'normal',2);
SELECT pg_temp.fecha('14 acesso direto e manutencao',9);
SELECT pg_temp.marca(15,'dono','devolvida','k1',true);
UPDATE public.exclusive_captures SET archived_at=now(),archived_by=pg_temp.id('admin') WHERE id=pg_temp.id('devolvida');
SELECT pg_temp.marca(15,'dono','devolvida','k1',false,'trava');
SELECT pg_temp.caso(15,'service_role',pg_temp.ins('devolvida','k2'),'trava');
SELECT pg_temp.le(15,'dono','devolvida','count(done_at)=1 AND bool_and(travado)');
SELECT pg_temp.fecha('15 arquivada',4);
SELECT pg_temp.le(16,'dono','normal',$$count(*)=5 AND bool_and(travado) AND count(done_at)=2 AND
 count(*) FILTER (WHERE action_id IN (pg_temp.id('k1'),pg_temp.id('k4')) AND origem='captacao' AND done_at=now())=2$$);
SELECT pg_temp.le(16,'dono','manual',$$count(*)=5 AND bool_and(travado) AND count(done_at)=1 AND
 count(*) FILTER (WHERE action_id=pg_temp.id('k1') AND origem='captacao' AND done_at=now())=1$$);
SELECT pg_temp.fecha('16 leitura travada intacta',2);

-- Marcações sintéticas anteriores ao vínculo. O subbloco desfaz só os dados deste caso, inclusive o legado.
DO $$ DECLARE passou bool; BEGIN
  BEGIN
    INSERT INTO public.owner_feedback_action_done(organization_id,listing_code,action_id,done_by,done_at)
      SELECT pg_temp.id('A'),cod,pg_temp.id(k),pg_temp.id('dono'),now()+dias*interval '1 day'
      FROM (VALUES ('999100001X01','k1',-1), ('999100001-1','k3',-1), ('999100001-1','k4',1),
        ('999100001-1','m',-1), ('999100002-1','k2',-4), ('999100003-1','k3',-2)) x(cod,k,dias);
    UPDATE public.owner_feedback_actions SET active=false WHERE id IN (pg_temp.id('k3'),pg_temp.id('k4'));
    PERFORM pg_temp.caso(17,'admin',$q$SELECT public.exclusive_listing_link(pg_temp.id('normal'),'999100001-1')$q$,'ativo');
    PERFORM pg_temp.caso(17,'admin',$q$SELECT public.exclusive_listing_link(pg_temp.id('manual'),'999100002-1')$q$,'ativo');
    PERFORM pg_temp.le(17,'dono','normal',$q$count(*)=5 AND count(done_at)=3 AND bool_and(travado)
      AND count(*) FILTER (WHERE action_id=pg_temp.id('k1') AND origem='codigo' AND listing_code='999100001X01' AND done_at=now()-interval '1 day')=1
      AND count(*) FILTER (WHERE action_id=pg_temp.id('k3') AND origem='codigo' AND done_at=now()-interval '1 day')=1
      AND count(*) FILTER (WHERE action_id=pg_temp.id('k4') AND origem='captacao' AND listing_code IS NULL AND done_at=now())=1
      AND count(*) FILTER (WHERE action_id IN (pg_temp.id('k2'),pg_temp.id('k5')) AND done_at IS NULL)=2$q$);
    PERFORM pg_temp.le(17,'dono','manual',$q$count(*)=3 AND count(done_at)=2 AND bool_and(travado)
      AND count(*) FILTER (WHERE action_id=pg_temp.id('k1') AND origem='captacao')=1
      AND count(*) FILTER (WHERE action_id=pg_temp.id('k2') AND origem='codigo')=1$q$);
    PERFORM pg_temp.caso(17,'admin',$q$SELECT public.exclusive_listing_link(pg_temp.id('normal'),'888100001-1')$q$,'ativo');
    PERFORM pg_temp.le(17,'dono','normal','count(done_at)=3 AND count(listing_code)=2');
    PERFORM pg_temp.caso(17,'service_role',$q$DELETE FROM public.owner_feedback_action_done WHERE organization_id=pg_temp.id('A') AND listing_code='999100001-1' AND action_id=pg_temp.id('k3')$q$,'trava');
    -- Reatribuir o código antigo a outra captação: sai do histórico da primeira.
    PERFORM pg_temp.caso(17,'admin',$q$SELECT public.exclusive_listing_link(pg_temp.id('manual'),'999100001-1')$q$,'ativo');
    PERFORM pg_temp.le(17,'dono','normal','count(done_at)=2 AND count(listing_code)=0');
    -- Caso legado excepcional: link em rascunho. Desmarcar somente o item da própria captação.
    INSERT INTO public.exclusive_listing_links(organization_id,capture_id,listing_code,status,linked_by)
      VALUES(pg_temp.id('A'),pg_temp.id('livre'),'999100003-1','ativo',pg_temp.id('dono'));
    PERFORM pg_temp.le(17,'dono','livre','count(done_at)=1 AND count(listing_code)=1');
    PERFORM pg_temp.marca(17,'dono','livre','k3',false);
    PERFORM pg_temp.le(17,'dono','livre','count(done_at)=0');
    PERFORM pg_temp.ok(17,(SELECT count(*)=5 AND count(*) FILTER(WHERE listing_code='999100003-1')=0
      FROM public.owner_feedback_action_done WHERE organization_id=pg_temp.id('A')));
    PERFORM pg_temp.ok(17,(SELECT count(*) || ':' || md5(string_agg(to_jsonb(d)::text, ';' ORDER BY id))
      FROM public.owner_feedback_action_done d WHERE d.organization_id<>pg_temp.id('A'))=(SELECT legado FROM antes));
    SELECT count(*)=14 AND bool_and(ok) INTO passou FROM sub WHERE n=17;
    RAISE SQLSTATE 'P0099';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL;
  END;
  PERFORM pg_temp.ok(17,passou);
END $$;
SELECT pg_temp.fecha('17 codigo depois e historico',1);

SELECT pg_temp.marca(19,'donoB','outra','kb',true);
SELECT pg_temp.le(19,'adminB','outra','count(*)=1 AND count(done_at)=1');
SELECT pg_temp.marca(18,'dono','livre','k1',true);
DO $$ DECLARE cap text; pessoa text; n int; BEGIN
  FOREACH cap IN ARRAY ARRAY['normal','livre'] LOOP
    FOREACH pessoa IN ARRAY ARRAY['outro','adminB','donoB','anon'] LOOP
      n:=CASE pessoa WHEN 'outro' THEN 18 WHEN 'anon' THEN 20 ELSE 19 END;
      PERFORM pg_temp.le(n,pessoa,cap,'count(*)=0',CASE WHEN pessoa='anon' THEN '42501' ELSE 'true' END);
      PERFORM pg_temp.marca(n,pessoa,cap,'k2',true,CASE WHEN pessoa='anon' THEN '42501' ELSE 'negado' END);
      PERFORM pg_temp.marca(n,pessoa,cap,'k1',false,CASE WHEN pessoa='anon' THEN '42501' ELSE 'negado' END);
      PERFORM pg_temp.total(n,cap,CASE WHEN cap='normal' THEN 2 ELSE 1 END);
    END LOOP;
  END LOOP;
END $$;
SELECT pg_temp.fecha('18 outro corretor',9);
SELECT pg_temp.le(19,'admin','outra','count(*)=0');
SELECT pg_temp.marca(19,'admin','outra','kb',false,'negado');
SELECT pg_temp.total(19,'outra',1);
SELECT pg_temp.fecha('19 outra imobiliaria',21);
SELECT pg_temp.caso(20,'dono',pg_temp.ins('livre','k2'),'42501');
SELECT pg_temp.caso(20,'admin',$$DELETE FROM public.exclusive_capture_checklist$$,'42501');
SELECT pg_temp.caso(20,'anon',$$SELECT count(*) FROM public.exclusive_capture_checklist$$,'42501');
SELECT pg_temp.caso(20,'service_role',$$SELECT count(*) FROM public.captacao_checklist(pg_temp.id('livre'))$$,'42501');
SELECT pg_temp.marca(20,'service_role','livre','k1',false,'42501');
SELECT pg_temp.ok(20,(SELECT count(*)=2 AND bool_and(prosecdef AND has_function_privilege('authenticated',oid,'execute')
  AND NOT has_function_privilege('anon',oid,'execute') AND NOT has_function_privilege('service_role',oid,'execute'))
  FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('captacao_checklist','captacao_checklist_marcar')));
SELECT pg_temp.ok(20,(SELECT relrowsecurity AND NOT has_table_privilege('authenticated',oid,'insert,update,delete,truncate')
  AND NOT has_table_privilege('anon',oid,'select,insert,update,delete,truncate') FROM pg_class
  WHERE oid=to_regclass('public.exclusive_capture_checklist')));
SELECT pg_temp.fecha('20 anon e privilegios',15);
SELECT pg_temp.marca(21,'admin','livre','kb',true,'22023');
SELECT pg_temp.marca(21,'admin','livre','m',true,'22023');
SELECT pg_temp.marca(21,'admin','livre','k1',NULL,'22023');
SELECT pg_temp.total(21,'livre',1);
SELECT pg_temp.fecha('21 acao invalida',4);
UPDATE public.exclusive_captures SET discarded_at=now(),discarded_by=pg_temp.id('admin') WHERE id=pg_temp.id('manual');
SELECT pg_temp.le(22,'dono','manual','count(*)=0');
SELECT pg_temp.marca(22,'admin','manual','k1',false,'negado');
UPDATE public.organization_modules SET enabled=false WHERE organization_id=pg_temp.id('A') AND module='captacao_exclusiva';
SELECT pg_temp.le(22,'admin','livre','count(*)=0');
SELECT pg_temp.marca(22,'dono','livre','k1',false,'negado');
UPDATE public.organization_modules SET enabled=true WHERE organization_id=pg_temp.id('A') AND module='captacao_exclusiva';
SELECT pg_temp.fecha('22 descartada',4);

-- Ação k4 marcada só em aprovada; k5 só em rascunho. A política do catálogo requer Feedback ligado.
INSERT INTO public.organization_modules(organization_id,module,enabled) VALUES (pg_temp.id('A'),'feedback_proprietario',true);
SELECT pg_temp.marca(23,'dono','livre','k5',true);
SELECT pg_temp.caso(23,'admin',$$DELETE FROM public.owner_feedback_actions WHERE id=pg_temp.id('k4')$$,'trava');
SELECT pg_temp.caso(23,'service_role',$$DELETE FROM public.owner_feedback_actions WHERE id=pg_temp.id('k4')$$,'trava');
SELECT pg_temp.caso(23,'admin',$$UPDATE public.owner_feedback_actions SET list='marketing' WHERE id=pg_temp.id('k4')$$,'trava');
SELECT pg_temp.total(23,'normal',2);
SELECT pg_temp.caso(23,'admin',$$DELETE FROM public.owner_feedback_actions WHERE id=pg_temp.id('k5')$$,'n=1');
SELECT pg_temp.total(23,'livre',1);
SELECT pg_temp.caso(23,'service_role',pg_temp.ins('cascata','k1'),'n=1');
UPDATE public.exclusive_captures SET status='aprovada',signed_on=current_date WHERE id=pg_temp.id('cascata');
SELECT pg_temp.caso(23,'service_role',$$DELETE FROM public.exclusive_captures WHERE id=pg_temp.id('cascata')$$,'n=1');
SELECT pg_temp.total(23,'cascata',0);
SELECT pg_temp.fecha('23 catalogo e cascatas',10);
SELECT pg_temp.ok(24,pg_temp.legado()=(SELECT legado FROM antes));
SELECT pg_temp.fecha('24 legado intacto',1);
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
