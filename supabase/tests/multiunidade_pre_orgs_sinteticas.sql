-- Pré-requisito das suítes isolation_multiunidade* fora da produção (t_8ef3aa3d/t_c3a8a5ea). Não é migration.
-- As suítes usam os ids das unidades da produção (Única Escolha III; Volute = FORA do grupo; OUTRA). Na homologação
-- ou num banco descartável elas não existem: cria imobiliárias SINTÉTICAS com os mesmos ids, para que a M1 monte o
-- grupo "Única" e as suítes rodem. Roda DENTRO da transação da suíte (ROLLBACK no fim); ON CONFLICT não mexe em
-- unidade que já exista.
INSERT INTO public.organizations (id, slug, nome, status) VALUES
  ('817aa8cd-3883-484a-a594-18ecd2d36035', 'sintetica-iii-' || substr(md5(random()::text), 1, 8), 'Unidade III sintetica', 'ativa'),
  ('b775f8ae-4269-471a-93bb-5901ea87e310', 'sintetica-fora-' || substr(md5(random()::text), 1, 8), 'Unidade FORA sintetica', 'ativa'),
  ('f911369d-0bc6-4f4f-a9d1-d427f47d9698', 'sintetica-outra-' || substr(md5(random()::text), 1, 8), 'Unidade OUTRA sintetica', 'ativa')
ON CONFLICT (id) DO NOTHING;
