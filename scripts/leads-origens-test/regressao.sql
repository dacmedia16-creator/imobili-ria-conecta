-- Regressão ZAP/C2S (t_badc5082, SPEC 14 i): o MESMO roteiro roda ANTES e DEPOIS da migration, dentro de um bloco
-- desfeito (RAISE no fim), e devolve a lista de resultados. O runner exige as duas listas IGUAIS (mesma contagem).
-- Só usa colunas que existem antes e depois. Nenhum envio.
CREATE OR REPLACE FUNCTION pg_temp.regressao() RETURNS text[] LANGUAGE plpgsql AS $c$
DECLARE
  A uuid := 'a2c00000-0000-4000-8000-0000000000a0'; B uuid := 'b2c00000-0000-4000-8000-0000000000b0';
  C1 uuid := 'a2c00000-0000-4000-8000-000000000004';
  ZA text := 'zapA_' || repeat('a', 40); ZB text := 'zapB_' || repeat('b', 40); CA text := 'c2sA_' || repeat('c', 40);
  r text[] := '{}'; _x text;
BEGIN
  BEGIN
    -- Grupo ZAP
    r := r || ('zap ok=' || pg_temp.zap(ZA, 'R1', '15900001001'));
    r := r || ('zap mesmo id=' || pg_temp.zap(ZA, 'R1', '15900001001'));
    r := r || ('zap mesmo tel outro evento=' || pg_temp.zap(ZA, 'R2', '15900001001'));
    r := r || ('zap reenvio do juntado=' || pg_temp.zap(ZA, 'R2', '15900001001'));
    r := r || ('zap sem contato=' || pg_temp.zap(ZA, 'R3', '1', '{"phone": "", "ddd": ""}'));
    r := r || ('zap sem id=' || (public.lead_grupo_olx_receber(ZA, '{"name": "x"}'::jsonb)->>'r'));
    r := r || ('zap token errado=' || pg_temp.zap('zapX_' || repeat('x', 40), 'R4', '15900001004'));
    r := r || ('zap token curto=' || pg_temp.zap('curto', 'R4', '15900001004'));
    r := r || ('zap outra org mesmo tel=' || pg_temp.zap(ZB, 'R1', '15900001001'));
    r := r || ('zap segundo lead=' || pg_temp.zap(ZA, 'R5', '15900001005'));
    SELECT string_agg(coalesce(right(responsavel_id::text, 2), '-') || ':' || origem || ':' || etapa, ',' ORDER BY externo_id)
      INTO _x FROM public.leads WHERE organization_id IN (A, B) AND externo_id LIKE 'R%';
    r := r || ('zap leads=' || coalesce(_x, ''));
    SELECT count(*)::text INTO _x FROM public.lead_portal_avisos WHERE organization_id = A;
    r := r || ('zap avisos juntados=' || _x);
    SELECT count(*)::text INTO _x FROM public.lead_portal_recebimentos WHERE organization_id IN (A, B);
    r := r || ('zap recebimentos=' || _x);
    -- C2S
    r := r || ('c2s ok=' || pg_temp.c2s(CA, 'K1', '5515900002001', 'origens-a20004@exemplo.test'));
    r := r || ('c2s duplicado=' || pg_temp.c2s(CA, 'K1', '5515900002001', 'origens-a20004@exemplo.test'));
    r := r || ('c2s antigo=' || pg_temp.c2s(CA, 'K2', '5515900002002', 'origens-a20004@exemplo.test', now() - interval '3 days'));
    r := r || ('c2s sem corretor=' || pg_temp.c2s(CA, 'K3', '5515900002003', 'ninguem@exemplo.test'));
    r := r || ('c2s sem contato=' || pg_temp.c2s(CA, 'K4', '', 'origens-a20004@exemplo.test'));
    r := r || ('c2s invalido=' || (public.lead_c2s_receber(CA, '{"data": {"id": "K5"}}'::jsonb)->>'r'));
    r := r || ('c2s token errado=' || pg_temp.c2s('c2sX_' || repeat('x', 40), 'K6', '5515900002006', 'origens-a20004@exemplo.test'));
    r := r || ('c2s mesmo tel do zap (nao junta)=' || pg_temp.c2s(CA, 'K7', '5515900001001', 'origens-a20005@exemplo.test'));
    UPDATE public.lead_config SET c2s_aviso_whats = true WHERE organization_id = A;
    r := r || ('c2s com aviso=' || pg_temp.c2s(CA, 'K8', '5515900002008', 'origens-a20004@exemplo.test'));
    SELECT string_agg(coalesce(right(responsavel_id::text, 2), '-') || ':' || origem || ':' || sem_prazo::text, ',' ORDER BY externo_id)
      INTO _x FROM public.leads WHERE organization_id = A AND externo_id LIKE 'K%';
    r := r || ('c2s leads=' || coalesce(_x, ''));
    SELECT string_agg(av.evento || ':' || right(av.user_id::text, 2) || ':' || av.status, ',' ORDER BY av.evento, ld.externo_id)
      INTO _x FROM public.lead_avisos_corretor av JOIN public.leads ld ON ld.id = av.lead_id WHERE av.organization_id IN (A, B);
    r := r || ('avisos=' || coalesce(_x, ''));
    SELECT count(*)::text INTO _x FROM public.lead_c2s_ignorados WHERE organization_id = A;
    r := r || ('c2s ignorados=' || _x);
    SELECT count(*)::text INTO _x FROM public.lead_eventos WHERE organization_id IN (A, B);
    r := r || ('eventos=' || _x);
    RAISE EXCEPTION 'desfaz_regressao';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'desfaz_regressao' THEN RAISE; END IF;
  END;
  RETURN r;
END $c$;
