-- Regressão (T1 e "a Única não muda"): o MESMO roteiro roda ANTES e DEPOIS da migration, num bloco desfeito, e devolve
-- a lista de resultados. O runner exige as duas listas IGUAIS. Cobre os 3 valores de hoje (captador_depois_rodizio,
-- rodizio, manual), o job de prazos, a atribuição pelo gestor e o C2S (com aviso). Só usa colunas que já existem.
CREATE OR REPLACE FUNCTION pg_temp.regressao() RETURNS text[] LANGUAGE plpgsql AS $c$
DECLARE
  A uuid := pg_temp.u('A'); r text[] := '{}'; _x text; L1 uuid; L2 uuid; L3 uuid; L4 uuid; L5 uuid; L6 uuid; L7 uuid;
BEGIN
  BEGIN
    -- 1) captador_depois_rodizio (valor antigo; Única III e organização de teste em produção)
    UPDATE public.lead_config SET distribuicao = 'captador_depois_rodizio', rodizio_ultimo_id = NULL, prazo_aceite_min = 60
     WHERE organization_id = A;
    L1 := pg_temp.lead('R01', pg_temp.u('ANA'));
    L2 := pg_temp.lead('R02', NULL);
    L7 := pg_temp.lead('R07', pg_temp.u('GA'));  -- captador gestor: pode ser responsável (regra de hoje)
    r := r || ('cdr: captador=' || pg_temp.r(L1) || ' sem imovel=' || pg_temp.r(L2) || ' captador gestor=' || pg_temp.r(L7));
    UPDATE public.leads SET atribuido_em = now() - interval '2 days' WHERE id IN (L1, L2, L7);
    r := r || ('cdr: job1=' || public.leads_processar_prazos()::text);
    r := r || ('cdr: depois job1=' || pg_temp.r(L1) || ',' || pg_temp.r(L2) || ',' || pg_temp.r(L7));
    UPDATE public.leads SET atribuido_em = now() - interval '2 days' WHERE id IN (L1, L2, L7);
    r := r || ('cdr: job2=' || public.leads_processar_prazos()::text);
    r := r || ('cdr: depois job2=' || pg_temp.r(L1) || ',' || pg_temp.r(L2) || ',' || pg_temp.r(L7));
    -- 2) rodizio (Eleita e Volute hoje): ordem por id, ponteiro anda
    UPDATE public.lead_config SET distribuicao = 'rodizio', rodizio_ultimo_id = pg_temp.u('FER') WHERE organization_id = A;
    L3 := pg_temp.lead('R03', pg_temp.u('ANA'));
    L4 := pg_temp.lead('R04', NULL);
    L5 := pg_temp.lead('R05', NULL);
    r := r || ('rod: ' || pg_temp.r(L3) || ',' || pg_temp.r(L4) || ',' || pg_temp.r(L5));
    UPDATE public.leads SET atribuido_em = now() - interval '2 days' WHERE id = L4;
    r := r || ('rod: job=' || public.leads_processar_prazos()::text || ' -> ' || pg_temp.r(L4));
    -- corretor desativado sai do rodízio e o lead dele volta à distribuição
    PERFORM pg_temp.ativo('IGO', false);
    r := r || ('rod: job desativado=' || public.leads_processar_prazos()::text || ' -> ' || pg_temp.r(L3) || ',' || pg_temp.r(L4) || ',' || pg_temp.r(L5));
    PERFORM pg_temp.ativo('IGO', true);
    SELECT pg_temp.ap(rodizio_ultimo_id::text) INTO _x FROM public.lead_config WHERE organization_id = A;
    r := r || ('rod: ponteiro=' || _x);
    -- 3) manual (Única hoje): banco
    UPDATE public.lead_config SET distribuicao = 'manual' WHERE organization_id = A;
    L6 := pg_temp.lead('R06', pg_temp.u('ANA'));
    r := r || ('manual: ' || pg_temp.r(L6));
    r := r || ('gestor atribui=' || pg_temp.ap(pg_temp.chamar(pg_temp.u('AA'), format('SELECT public.lead_atribuir(%L, %L)::text', L6, pg_temp.u('HEL')))));
    r := r || ('atribuido: ' || pg_temp.r(L6));
    UPDATE public.leads SET atribuido_em = now() - interval '2 days' WHERE id = L6;
    r := r || ('manual: job=' || public.leads_processar_prazos()::text || ' -> ' || pg_temp.r(L6));
    -- 4) C2S (Única): recebe, fica com o corretor do C2S, sem prazo, aviso enfileirado
    UPDATE public.lead_config SET c2s_token_hash = encode(extensions.digest('c2sD_' || repeat('d', 40), 'sha256'), 'hex'),
           c2s_desde = now() - interval '1 day', c2s_aviso_whats = true WHERE organization_id = A;
    r := r || ('c2s=' || pg_temp.c2s('c2sD_' || repeat('d', 40), 'KD1', '5515999900001', 'dist-hel@exemplo.test'));
    r := r || ('c2s sem corretor=' || pg_temp.c2s('c2sD_' || repeat('d', 40), 'KD2', '5515999900002', 'ninguem@exemplo.test'));
    UPDATE public.leads SET atribuido_em = now() - interval '9 days' WHERE organization_id = A AND origem = 'c2s';
    r := r || ('c2s job=' || public.leads_processar_prazos()::text);
    -- Resumo do estado (sem id; ordem determinística)
    SELECT string_agg(l.nome || ':' || pg_temp.r(l.id) || ':' || l.tentativas_aceite || ':' || (l.aceito_em IS NOT NULL)::text
                      || ':' || l.sem_prazo::text, ',' ORDER BY l.nome, l.externo_id) INTO _x
      FROM public.leads l WHERE l.organization_id = A;
    r := r || ('leads=' || coalesce(_x, ''));
    SELECT string_agg(e.tipo || ':' || pg_temp.ap(e.de) || ':' || pg_temp.ap(e.para) || ':' || coalesce(e.nota, ''), ' | '
                      ORDER BY l.nome, l.externo_id, e.tipo, e.para, e.nota) INTO _x
      FROM public.lead_eventos e JOIN public.leads l ON l.id = e.lead_id WHERE e.organization_id = A;
    r := r || ('eventos=' || coalesce(_x, ''));
    SELECT string_agg(av.evento || ':' || pg_temp.ap(av.user_id::text) || ':' || av.status, ',' ORDER BY av.evento, av.user_id) INTO _x
      FROM public.lead_avisos_corretor av WHERE av.organization_id = A;
    r := r || ('avisos=' || coalesce(_x, ''));
    SELECT pg_temp.ap(rodizio_ultimo_id::text) || ':' || distribuicao INTO _x FROM public.lead_config WHERE organization_id = A;
    r := r || ('config=' || _x);
    RAISE EXCEPTION 'desfaz_regressao';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'desfaz_regressao' THEN RAISE; END IF;
  END;
  RETURN r;
END $c$;
