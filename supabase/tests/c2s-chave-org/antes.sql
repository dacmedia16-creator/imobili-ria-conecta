-- t_15752e22: roda ANTES da F1 e da migration (transação do runner, desfeita no fim).
-- Monta, no estado de PRODUÇÃO (sem as colunas novas), a imobiliária "u" que JÁ buscava lead com a chave do servidor
-- (c2s_busca_api = true) e as imobiliárias "a" e "b" que não buscavam. A migration tem de marcar só a "u".
DO $a$
BEGIN
  IF EXISTS (SELECT FROM public.organizations) THEN RAISE EXCEPTION 'laboratorio com dados: use o clone vazio'; END IF;
END $a$;
SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations(id, slug, nome, status)
  SELECT md5('c2schave:' || o)::uuid, 'teste-chave-' || o, 'Teste ' || o, 'ativa' FROM unnest('{a,b,u}'::text[]) o;
INSERT INTO public.organization_modules(organization_id, module, enabled)
  SELECT md5('c2schave:' || o)::uuid, 'leads', true FROM unnest('{a,b,u}'::text[]) o;
INSERT INTO public.lead_config(organization_id, c2s_token_hash, c2s_desde, c2s_busca_api, c2s_aviso_whats, ia_ativa, aquecer_ativo)
  VALUES (md5('c2schave:a')::uuid, encode(extensions.digest('tokChaveAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'sha256'), 'hex'), '2026-12-01 00:00:00+00', false, false, false, false),
         (md5('c2schave:b')::uuid, encode(extensions.digest('tokChaveBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', 'sha256'), 'hex'), '2026-12-01 00:00:00+00', false, false, false, false),
         (md5('c2schave:u')::uuid, encode(extensions.digest('tokChaveUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUU', 'sha256'), 'hex'), '2026-12-01 00:00:00+00', true, false, false, false);
SET LOCAL session_replication_role = origin;
CREATE TEMP TABLE ensaio (caso text PRIMARY KEY, ok boolean NOT NULL);
