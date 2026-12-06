-- t_badc5082 (D8 da SPEC t_96df44f9, Denis 06/12/2026): configuração inicial de leads da RE/MAX Eleita e da RE/MAX
-- Volute, TUDO DESLIGADO. Depende de 20270219120000_leads_origens_painel (lead_origens e portal_aviso_whats).
--  - lead_config: distribuição = só rodízio; sem token (Grupo ZAP e C2S desligados); portal_aviso_whats = false;
--    c2s_aviso_whats = false; ia_ativa fica como está (linha nova nasce com o padrão da tabela, false).
--  - lead_origens: 1 linha por origem com contadores zerados (o painel abre com "Desligado").
-- Se a imobiliária já tiver lead_config na hora da publicação, a linha NÃO é alterada (ON CONFLICT DO NOTHING).
-- Nada é ligado e nada é enviado. Ligar origem e aviso é outro passo, com o "sim" de Denis, pelo painel.
-- Desfazer: docs/sql/rollback/20270220120000_leads_origens_eleita_volute.rollback.sql
BEGIN;

INSERT INTO public.lead_config (organization_id, distribuicao, portal_aviso_whats, c2s_aviso_whats)
SELECT o.id, 'rodizio', false, false
  FROM public.organizations o
 WHERE o.id IN ('318bb5db-8c3d-4c40-8b13-e92ec5ad8273',   -- RE/MAX Eleita
                'b775f8ae-4269-471a-93bb-5901ea87e310')   -- RE/MAX Volute
ON CONFLICT (organization_id) DO NOTHING;

INSERT INTO public.lead_origens (organization_id, origem)
SELECT o.id, x.origem
  FROM public.organizations o
 CROSS JOIN unnest(ARRAY['grupo_olx', 'chavesnamao', 'imovelweb', 'cliqueimudei', 'c2s']) x(origem)
 WHERE o.id IN ('318bb5db-8c3d-4c40-8b13-e92ec5ad8273', 'b775f8ae-4269-471a-93bb-5901ea87e310')
ON CONFLICT (organization_id, origem) DO NOTHING;

-- Conferência: nas duas, nenhuma origem ligada e nenhum aviso no WhatsApp ligado.
DO $c$
BEGIN
  IF EXISTS (SELECT 1 FROM public.lead_config
              WHERE organization_id IN ('318bb5db-8c3d-4c40-8b13-e92ec5ad8273', 'b775f8ae-4269-471a-93bb-5901ea87e310')
                AND (grupo_olx_token_hash IS NOT NULL OR c2s_token_hash IS NOT NULL OR portal_aviso_whats
                     OR c2s_aviso_whats OR ia_aviso_corretor_whats)) THEN
    RAISE EXCEPTION 'Eleita/Volute com origem ou aviso ligado: confira antes de publicar';
  END IF;
  IF EXISTS (SELECT 1 FROM public.lead_origens
              WHERE organization_id IN ('318bb5db-8c3d-4c40-8b13-e92ec5ad8273', 'b775f8ae-4269-471a-93bb-5901ea87e310')
                AND token_hash IS NOT NULL) THEN
    RAISE EXCEPTION 'Eleita/Volute com token em lead_origens: confira antes de publicar';
  END IF;
END $c$;

COMMIT;
