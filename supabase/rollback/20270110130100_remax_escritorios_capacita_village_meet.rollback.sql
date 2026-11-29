-- Reversão da 20270110130100: tira os 3 escritórios e o que a coleta guardou deles nessas imobiliárias.
-- Se a 20270110130000 já estiver no ar, reverta-a antes (apaga os vínculos com origem automática).
BEGIN;

CREATE TEMP TABLE _cfg ON COMMIT DROP AS
SELECT o.id AS org, x.office FROM public.organizations o
  JOIN (VALUES ('remax-capacita', 63055), ('remax-village', 63019), ('remax-meet', 63025)) AS x(slug, office)
    ON x.slug = o.slug;

DELETE FROM public.remax_site_listings l USING _cfg c WHERE l.organization_id = c.org AND l.office_id = c.office;
DELETE FROM public.remax_site_agents a USING _cfg c WHERE a.organization_id = c.org AND a.office_id = c.office;
DELETE FROM public.remax_site_offices s USING _cfg c WHERE s.organization_id = c.org AND s.office_id = c.office;
-- histórico de coletas só some se a imobiliária ficou sem nenhum escritório
DELETE FROM public.remax_site_runs r USING _cfg c
 WHERE r.organization_id = c.org
   AND NOT EXISTS (SELECT 1 FROM public.remax_site_offices s WHERE s.organization_id = c.org);

COMMIT;
