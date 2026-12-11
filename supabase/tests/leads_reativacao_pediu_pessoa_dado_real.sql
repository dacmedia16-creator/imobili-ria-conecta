-- Ensaio com DADO REAL (t_7ee27bc3), SÓ numa CÓPIA descartável do backup de produção, dentro de BEGIN…ROLLBACK
-- montado por leads_reativacao_pediu_pessoa_dado_real.py. Refaz a passagem do caso de 10/12 (lead 5f846ddc…)
-- ANTES e DEPOIS da migration. Imprime só "chave=valor" com contagens, booleanos e md5; nunca nome, telefone ou texto.
-- Este arquivo tem 3 partes, separadas pelo .py: :parte = 'antes' | 'depois' (a migration entra entre as duas).
\set lead '5f846ddc-7bd5-4bd6-acd6-6ff1af40515e'

-- Reabre a conversa do caso real (como estava antes da passagem de 10/12) e refaz a passagem como o Worker.
SAVEPOINT s_:parte;
UPDATE public.lead_conversas SET estado = 'ativa', motivo_fim = NULL, passo = 'interesse', encerrada_em = NULL
 WHERE lead_id = :'lead';
DELETE FROM public.lead_avisos_corretor WHERE lead_id = :'lead';
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true) AS _ign_c \gset
SET LOCAL ROLE service_role;
SELECT public.lead_ia_passar((SELECT id FROM public.lead_conversas WHERE lead_id = :'lead'), 'pediu_pessoa',
                             (SELECT resumo FROM public.lead_conversas WHERE lead_id = :'lead')) IS NULL AS _ign \gset
RESET ROLE;
SELECT :'parte' || '.conversa=' || (SELECT estado || '/' || motivo_fim FROM public.lead_conversas WHERE lead_id = :'lead');
SELECT :'parte' || '.avisos_reativacao_pendentes_para_responsavel=' || count(*)
  FROM public.lead_avisos_corretor a JOIN public.leads l ON l.id = a.lead_id
 WHERE a.lead_id = :'lead' AND a.evento = 'reativacao' AND a.status = 'pendente' AND a.user_id = l.responsavel_id;
SELECT :'parte' || '.avisos_total=' || count(*) FROM public.lead_avisos_corretor WHERE lead_id = :'lead';
-- Destinatário aprovado (Denis, 11/12): o responsável ATUAL do lead, que é o responsável padrão da Reativação.
SELECT :'parte' || '.responsavel_e_dono_reativo=' || coalesce(bool_and(l.responsavel_id = c.reativo_dono_id), false)
  FROM public.leads l JOIN public.lead_config c ON c.organization_id = l.organization_id WHERE l.id = :'lead';
SELECT :'parte' || '.sinos_ao_responsavel=' || count(*) FROM public.notifications n JOIN public.leads l ON l.id = :'lead'
 WHERE n.user_id = l.responsavel_id AND n.titulo = 'Cliente pediu para falar com o corretor' AND n.created_at = now();
-- Reservar (caminho real do envio): devolve o aviso? texto com a linha 🙋 logo abaixo do título? Só booleanos/md5.
CREATE TEMP TABLE res_:parte AS SELECT * FROM public.lead_avisos_corretor_reservar(:'lead');
SELECT :'parte' || '.reservar_devolve=' || count(*) FROM res_:parte;
SELECT :'parte' || '.texto_linha2_e_pediu_corretor=' || coalesce(bool_and(split_part(texto, E'\n', 2) = '🙋 *Cliente pediu para falar com um corretor*'), false)
  FROM res_:parte;
SELECT :'parte' || '.telefone_valido=' || coalesce(bool_and(telefone ~ '^(55)?[1-9][0-9][0-9]{8,9}$'), false) FROM res_:parte;
SELECT :'parte' || '.texto_md5=' || coalesce(md5(string_agg(texto, '')), '-') FROM res_:parte;
ROLLBACK TO SAVEPOINT s_:parte;
