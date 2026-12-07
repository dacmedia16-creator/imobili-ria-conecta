-- Casos que rodam ANTES (fase 1) e DEPOIS (fase 2) da migration 20270302120000 (t_b9bc4578).
-- 'cr:' = corretor/TL cadastram (esperado FALHAR antes; passar depois).
-- 'ge:' = gestor/admin/corretor+gestor: resultado guardado em _g para comparar antes x depois (nada muda).
-- Telefones fictícios por fase (1590008F...), para não cair na checagem de contato repetido.
DO $$
DECLARE
  F text := current_setting('t.fase');
  A uuid := (SELECT v FROM _ids WHERE k = 'A');
  C1 uuid := (SELECT v FROM _ids WHERE k = 'C1'); GO uuid := (SELECT v FROM _ids WHERE k = 'GO');
  GA uuid := (SELECT v FROM _ids WHERE k = 'GA'); AA uuid := (SELECT v FROM _ids WHERE k = 'AA');
  CG uuid := (SELECT v FROM _ids WHERE k = 'CG');
  r record; n0 bigint; a0 bigint; rod0 uuid; l public.leads; ev text; caso record;
BEGIN
  -- Corretor (C1) e team leader (GO) cadastram, sem responsável.
  FOR caso IN SELECT * FROM (VALUES ('corretor', C1, '1'), ('team leader', GO, '2')) v(papel, uid, s) LOOP
    n0 := (SELECT count(*) FROM public.notifications); a0 := (SELECT count(*) FROM public.lead_avisos_corretor);
    rod0 := (SELECT rodizio_ultimo_id FROM public.lead_config WHERE organization_id = A);
    r := pg_temp.cria(caso.uid, '(15) 90008-' || F || caso.s || '01', NULL);
    INSERT INTO _ids VALUES ('F' || F || caso.s, r.id) ON CONFLICT (k) DO UPDATE SET v = excluded.v;
    SELECT * INTO l FROM public.leads WHERE id = r.id;
    SELECT string_agg(e.tipo || ':' || coalesce(e.nota, ''), ',' ORDER BY e.tipo) INTO ev FROM public.lead_eventos e WHERE e.lead_id = r.id;
    INSERT INTO _t (nome, ok, info) VALUES
      ('cr: ' || caso.papel || ' cadastra lead (lead_criar devolve id)', r.st = 'ok', coalesce(r.st || ' ' || r.msg, r.st)),
      ('cr: ' || caso.papel || ': responsavel = ele mesmo, created_by = ele, org = a dele',
        l.responsavel_id IS NOT DISTINCT FROM caso.uid AND l.created_by IS NOT DISTINCT FROM caso.uid AND l.organization_id IS NOT DISTINCT FROM A,
        coalesce(l.responsavel_id::text, 'sem lead')),
      ('cr: ' || caso.papel || ': nasce aceito (aceito_em e atribuido_em), tentativas_aceite = 1, fora do banco',
        l.aceito_em IS NOT NULL AND l.atribuido_em IS NOT NULL AND l.tentativas_aceite = 1 AND l.no_banco_desde IS NULL
        AND l.distribuir_apos IS NULL, coalesce(l.aceito_em::text, 'sem aceite')),
      ('cr: ' || caso.papel || ': sem_prazo = true (resposta 4: fica fixo com o autor)',
        l.sem_prazo IS TRUE, coalesce(l.sem_prazo::text, 'sem lead')),
      ('cr: ' || caso.papel || ': eventos = 1 criado + 1 atribuido "cadastrado pelo próprio corretor" (sem distribuicao)',
        ev IS NOT DISTINCT FROM 'atribuido:cadastrado pelo próprio corretor,criado:', coalesce(ev, '-')),
      ('cr: ' || caso.papel || ': 0 notifications novas (ninguem avisado, nem gestor)',
        (SELECT count(*) FROM public.notifications) = n0 AND r.st = 'ok', ((SELECT count(*) FROM public.notifications) - n0)::text),
      ('cr: ' || caso.papel || ': fila de WhatsApp (lead_avisos_corretor) e ponteiro do rodizio intactos',
        (SELECT count(*) FROM public.lead_avisos_corretor) = a0
        AND (SELECT rodizio_ultimo_id FROM public.lead_config WHERE organization_id = A) IS NOT DISTINCT FROM rod0 AND r.st = 'ok', 'ok');
  END LOOP;

  -- Gestor/admin com e sem responsável, e quem acumula corretor + gestor: guarda o resultado para comparar.
  FOR caso IN SELECT * FROM (VALUES ('gestor com responsavel', GA, C1, '3'), ('gestor sem responsavel', GA, NULL::uuid, '4'),
                                    ('admin com responsavel', AA, GO, '5'), ('admin sem responsavel', AA, NULL::uuid, '6'),
                                    ('corretor+gestor sem responsavel', CG, NULL::uuid, '7')) v(nome, uid, resp, s) LOOP
    n0 := (SELECT count(*) FROM public.notifications);
    r := pg_temp.cria(caso.uid, '(15) 90008-' || F || caso.s || '01', NULL, 'manual', NULL, caso.resp);
    SELECT * INTO l FROM public.leads WHERE id = r.id;
    SELECT string_agg(e.tipo || ':' || regexp_replace(coalesce(e.nota, ''), '; rodizio$|; captador do imovel$', ''), ',' ORDER BY e.tipo)
      INTO ev FROM public.lead_eventos e WHERE e.lead_id = r.id;
    INSERT INTO _g VALUES (F, caso.nome, r.st, CASE WHEN caso.resp IS NULL THEN (l.responsavel_id IS NULL)::text ELSE l.responsavel_id::text END,
                           ev, (SELECT count(*) FROM public.notifications) - n0, l.aceito_em IS NULL, l.created_by = caso.uid);
    INSERT INTO _t (nome, ok, info) VALUES ('ge: ' || caso.nome || ' cadastra (caminho de producao)', r.st = 'ok', coalesce(r.st || ' ' || r.msg, r.st));
  END LOOP;
END $$;
