-- t_508dca89: escolhe usuários e conversas por papel na cópia descartável (sem imprimir id/nome) e grava em _t508_sel.
-- Critério: org com mais conversas; TL que lidera equipe com membro responsável por lead aceito, fora do banco e com
-- conversa; gestor que lidera equipe; admin; corretor com lead aceito e conversa; admin de outra org.
-- Conversas medidas: 'tl' (a do membro do TL), 'maior' (a com mais mensagens da org, preservada mesmo se negada) e,
-- por papel medido, 'maior_vis_tl' / 'maior_vis_gestor' = a conversa com mais mensagens que a RLS de lead_conversas
-- (fonte única da regra, inalterada) entrega àquele usuário. É o caso POSITIVO da medição: tem de devolver linhas.
SET client_min_messages = warning;
DROP TABLE IF EXISTS public._t508_sel;
CREATE TABLE public._t508_sel(papel text PRIMARY KEY, uid uuid, conversa uuid);
WITH org AS (SELECT organization_id o FROM public.lead_conversas GROUP BY 1 ORDER BY count(*) DESC LIMIT 1),
conv AS (SELECT c.id cid, l.responsavel_id resp, l.aceito_em, l.no_banco_desde, l.reativacao, l.reativo_distribuido_em,
                (SELECT count(*) FROM public.lead_mensagens m WHERE m.conversa_id = c.id) nmsg
           FROM public.lead_conversas c JOIN public.leads l ON l.id = c.lead_id, org WHERE c.organization_id = org.o),
ok AS (SELECT * FROM conv WHERE aceito_em IS NOT NULL AND no_banco_desde IS NULL AND resp IS NOT NULL
         AND NOT (coalesce(reativacao,false) AND reativo_distribuido_em IS NULL)),
tl AS (SELECT t.lider_id uid, ok.cid FROM ok JOIN public.team_members tm ON tm.membro_id = ok.resp
         JOIN public.teams t ON t.id = tm.team_id, org
        WHERE t.organization_id = org.o AND t.lider_id <> ok.resp
          AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = t.lider_id AND r.role = 'team_leader')
          AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = t.lider_id AND r.role IN ('admin','super_admin','gestor'))
          AND EXISTS (SELECT 1 FROM public.organization_members m WHERE m.user_id = t.lider_id AND m.ativo AND m.organization_id = org.o)
        ORDER BY ok.nmsg DESC LIMIT 1),
ge AS (SELECT r.user_id uid FROM public.user_roles r, org WHERE r.role = 'gestor' AND r.organization_id = org.o
          AND NOT EXISTS (SELECT 1 FROM public.user_roles x WHERE x.user_id = r.user_id AND x.role IN ('admin','super_admin'))
          AND EXISTS (SELECT 1 FROM public.organization_members m JOIN public.profiles pf ON pf.id = m.user_id AND pf.ativo IS TRUE AND pf.organization_id = m.organization_id WHERE m.user_id = r.user_id AND m.ativo AND m.organization_id = org.o)
          AND EXISTS (SELECT 1 FROM public.teams t WHERE t.lider_id = r.user_id AND t.organization_id = org.o)
        LIMIT 1),
ad AS (SELECT r.user_id uid FROM public.user_roles r, org WHERE r.role = 'admin' AND r.organization_id = org.o
          AND EXISTS (SELECT 1 FROM public.organization_members m JOIN public.profiles pf ON pf.id = m.user_id AND pf.ativo IS TRUE AND pf.organization_id = m.organization_id WHERE m.user_id = r.user_id AND m.ativo AND m.organization_id = org.o)
          AND (SELECT count(*) FROM public.organization_members m WHERE m.user_id = r.user_id AND m.ativo) = 1 LIMIT 1),
co AS (SELECT ok.resp uid, ok.cid FROM ok WHERE EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = ok.resp AND r.role = 'corretor')
          AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = ok.resp AND r.role IN ('admin','super_admin','gestor','team_leader'))
        ORDER BY ok.nmsg DESC LIMIT 1),
ob AS (SELECT r.user_id uid FROM public.user_roles r JOIN public.profiles pf ON pf.id = r.user_id AND pf.ativo IS TRUE AND pf.organization_id = r.organization_id JOIN public.organizations oo ON oo.id = r.organization_id AND oo.status = 'ativa', org WHERE r.role = 'admin' AND r.organization_id <> org.o
          AND EXISTS (SELECT 1 FROM public.lead_conversas c WHERE c.organization_id = r.organization_id)
          AND (SELECT count(*) FROM public.organization_members m WHERE m.user_id = r.user_id AND m.ativo) = 1 LIMIT 1),
maior AS (SELECT cid FROM conv ORDER BY nmsg DESC, cid LIMIT 1)
INSERT INTO public._t508_sel
SELECT 'tl', uid, cid FROM tl UNION ALL
SELECT 'gestor', uid, NULL FROM ge UNION ALL
SELECT 'admin', uid, NULL FROM ad UNION ALL
SELECT 'corretor', uid, cid FROM co UNION ALL
SELECT 'outra_org', uid, NULL FROM ob UNION ALL
SELECT 'maior', NULL, cid FROM maior;

-- Maior conversa VISÍVEL por papel: a lista de conversas vem da RLS de lead_conversas, como o próprio usuário.
CREATE TEMP TABLE nmsg AS SELECT conversa_id cid, count(*) n FROM public.lead_mensagens GROUP BY 1;
GRANT SELECT ON nmsg TO authenticated;
CREATE TEMP TABLE vis_conv(papel text, cid uuid);
GRANT ALL ON vis_conv TO authenticated;
DO $$ DECLARE l record; BEGIN
  FOR l IN SELECT papel, uid FROM public._t508_sel WHERE papel IN ('tl', 'gestor') LOOP
    PERFORM set_config('mt.ctx', '', true);
    PERFORM set_config('mt.ctx_m', '', true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', l.uid, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', l.uid::text, true);
    SET LOCAL ROLE authenticated;
    INSERT INTO vis_conv SELECT l.papel, c.id FROM public.lead_conversas c;
    RESET ROLE;
  END LOOP; END $$;
INSERT INTO public._t508_sel
SELECT DISTINCT ON (v.papel) 'maior_vis_' || v.papel, NULL, v.cid
  FROM vis_conv v JOIN nmsg n ON n.cid = v.cid ORDER BY v.papel, n.n DESC, v.cid;

SELECT 'selecionados=' || count(*) || ' papeis=' || string_agg(papel, ',' ORDER BY papel) FROM public._t508_sel;
SELECT 'conversas_visiveis tl=' || count(*) FILTER (WHERE papel = 'tl') || ' gestor=' || count(*) FILTER (WHERE papel = 'gestor') FROM vis_conv;
SELECT 'conversa_msgs ' || s.papel || '=' || coalesce(n.n, 0)
  FROM public._t508_sel s LEFT JOIN nmsg n ON n.cid = s.conversa
 WHERE s.papel IN ('tl', 'maior', 'maior_vis_tl', 'maior_vis_gestor') ORDER BY s.papel;
SELECT 'conversa_maior_base_msgs=' || coalesce(max(n), 0) FROM nmsg;
