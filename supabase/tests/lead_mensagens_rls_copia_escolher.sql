-- t_508dca89: escolhe usuários por papel na cópia descartável (sem imprimir id/nome) e grava em _sel.
-- Critério: org com mais conversas; TL que lidera equipe com membro responsável por lead aceito, fora do banco e com
-- conversa; gestor que vê lead com conversa; admin; corretor com lead aceito e conversa; admin de outra org.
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
maior AS (SELECT cid FROM conv ORDER BY nmsg DESC LIMIT 1)
INSERT INTO public._t508_sel
SELECT 'tl', uid, cid FROM tl UNION ALL
SELECT 'gestor', uid, NULL FROM ge UNION ALL
SELECT 'admin', uid, NULL FROM ad UNION ALL
SELECT 'corretor', uid, cid FROM co UNION ALL
SELECT 'outra_org', uid, NULL FROM ob UNION ALL
SELECT 'maior', NULL, cid FROM maior;
SELECT 'selecionados=' || count(*) || ' papeis=' || string_agg(papel, ',' ORDER BY papel) FROM public._t508_sel;
SELECT 'conversa_maior_msgs=' || (SELECT count(*) FROM public.lead_mensagens WHERE conversa_id = (SELECT conversa FROM public._t508_sel WHERE papel='maior'));
SELECT 'conversa_tl_msgs=' || (SELECT count(*) FROM public.lead_mensagens WHERE conversa_id = (SELECT conversa FROM public._t508_sel WHERE papel='tl'));
