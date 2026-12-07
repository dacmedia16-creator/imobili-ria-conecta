-- t_bfdac791 rodada 3 (Denis 07/12, opção A): fotografia ANTES da migration do texto do WhatsApp (lead_c2s_aviso_texto /
-- lead_reativo_aviso_texto) dos leads de CONTROLE, que não podem mudar: C2S sem "Origem no C2S" (rodapé "C2S"), C2S com
-- "Origem no C2S", reativação (origem 'outro', externo_id 'c2s-reativ:') e lead manual cadastrado pelo GESTOR.
-- Dados 100% fictícios (telefones 159000992xx). Roda como postgres na transação DESFEITA do runner, antes da migration.
SET LOCAL session_replication_role = replica;
DO $$
DECLARE A uuid := (SELECT v FROM _ids WHERE k = 'A'); C1 uuid := (SELECT v FROM _ids WHERE k = 'C1'); _k text; _id uuid;
BEGIN
  FOR _k, _id IN
    INSERT INTO public.leads (organization_id, nome, telefone, email, origem, etapa, responsavel_id, atribuido_em, aceito_em,
                              sem_prazo, externo_id, mensagem, simulado)
    VALUES (A, 'Controle Ficticio K1', '15900099201', NULL, 'c2s', 'em_atendimento', C1, now(), now(), true, 'c2s:ficticio-k1',
            E'Imóvel: Casa ficticia · Sorocaba/SP\n10/10 10:00 Cliente: quero visitar', false),
           (A, 'Controle Ficticio K2', '15900099202', NULL, 'c2s', 'em_atendimento', C1, now(), now(), true, 'c2s:ficticio-k2',
            E'Imóvel: Apto ficticio\nOrigem no C2S: Grupo Zap\n10/10 10:00 Cliente: tem vaga?', false),
           (A, 'Controle Ficticio K3', '15900099203', NULL, 'outro', 'em_atendimento', C1, now(), now(), true, 'c2s-reativ:ficticio-k3',
            NULL, false),
           (A, 'Controle Ficticio K4', '15900099204', NULL, 'manual', 'em_atendimento', C1, now(), now(), false, NULL, NULL, false)
    RETURNING right(nome, 2), id
  LOOP
    INSERT INTO _ids VALUES (_k, _id);
  END LOOP;
  -- K3 já distribuído pelo Reativo (só assim o gestor/admin o transfere; lead_pega barra o que ainda está no Reativo).
  UPDATE public.leads SET reativo_distribuido_em = now() WHERE id = (SELECT v FROM _ids WHERE k = 'K3');
  -- K4 = lead manual do GESTOR (evento de produção "escolhido pelo gestor"), não do ramo novo.
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota, autor_id)
  VALUES (A, (SELECT v FROM _ids WHERE k = 'K4'), 'atribuido', C1::text, 'escolhido pelo gestor', (SELECT v FROM _ids WHERE k = 'GA'));
END $$;
SET LOCAL session_replication_role = origin;
CREATE TEMP TABLE _aviso_antes AS
SELECT i.k, public.lead_c2s_aviso_texto(i.v, true) AS transf, public.lead_c2s_aviso_texto(i.v, false) AS chegada,
       public.lead_reativo_aviso_texto(i.v) AS reativo
  FROM _ids i WHERE i.k IN ('K1', 'K2', 'K3', 'K4');
INSERT INTO _t (nome, ok, info)
SELECT 'controle: lead_c2s_aviso_texto ANTES = corpo de producao (md5 1aa57016...)',
       md5(pg_get_functiondef('public.lead_c2s_aviso_texto(uuid,boolean)'::regprocedure)) = '1aa570166d57185ef64719dbc5990817',
       md5(pg_get_functiondef('public.lead_c2s_aviso_texto(uuid,boolean)'::regprocedure));
