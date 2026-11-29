-- Escritórios RE/MAX das imobiliárias que estavam sem configuração (Denis 29/11: "todas imobiliarias tem q
-- estar igual", tópico 6238, t_e697af31). Só DADOS em remax_site_offices: a coleta diária do site (sem custo)
-- passa a buscar os anúncios públicos desses escritórios, e com isso a sugestão "É este" e a ligação automática
-- (migration 20270110130000) passam a valer para elas como já valem para a Única Escolha.
--
-- Como o código foi confirmado (29/11, site público remax.com.br, índice agent-search, filtro AgentId):
--   REMAX CAPACITÁ  -> 63055: 11 dos 12 IDs RE/MAX dos corretores cadastrados estão nesse escritório (1 não aparece).
--   RE/MAX Village  -> 63019: 16 dos 17 IDs estão nesse escritório (1 não aparece).
--   REMAX MEET      -> 63025: 15 dos 16 IDs estão nesse escritório; 1 está no 63060, que é da Única Escolha
--                    (fica como está: um escritório só pode ser de uma imobiliária).
-- Pendentes (sem corretor com ID RE/MAX cadastrado, não dá para confirmar): Rede Mais, Eleita, Pro Work, Volute.
--
-- Idempotente; se o escritório já estiver em outra imobiliária, não faz nada (ON CONFLICT DO NOTHING).
-- Rollback: supabase/rollback/20270110130100_remax_escritorios_capacita_village_meet.rollback.sql
BEGIN;

INSERT INTO public.remax_site_offices (organization_id, office_id)
SELECT o.id, x.office FROM public.organizations o
  JOIN (VALUES ('remax-capacita', 63055), ('remax-village', 63019), ('remax-meet', 63025)) AS x(slug, office)
    ON x.slug = o.slug
ON CONFLICT DO NOTHING;

-- Avisa (sem travar a migration) se alguma das 3 não ficou configurada: slug inexistente ou escritório já em
-- outra imobiliária.
DO $$
DECLARE _faltando text;
BEGIN
  SELECT string_agg(x.slug || ':' || x.office, ', ') INTO _faltando
    FROM (VALUES ('remax-capacita', 63055), ('remax-village', 63019), ('remax-meet', 63025)) AS x(slug, office)
   WHERE NOT EXISTS (SELECT 1 FROM public.remax_site_offices s JOIN public.organizations o ON o.id = s.organization_id
                      WHERE o.slug = x.slug AND s.office_id = x.office AND s.ativo);
  IF _faltando IS NOT NULL THEN
    RAISE WARNING 'escritórios RE/MAX não configurados: %', _faltando;
  END IF;
END $$;

COMMIT;
