-- Rollback de 20270505120000_leads_c2s_chave_org (t_15752e22, F4a).
-- ANTES DE TUDO (rollback operacional, sem SQL): remover a chave da imobiliária pela server function removerChaveC2sFn.
-- Isso apaga o segredo do Vault e o GET /leads/:id volta ao caminho da chave do servidor (só quem já usava) ou a não buscar.
-- Este arquivo é para remover as funções de vez, DEPOIS de tirar a server function do ar.
--
-- PARTE 1 (segura): remove as RPCs novas e devolve lead_origens_painel() ao corpo da F1 (md5 conferido no fim).
-- Colunas, auditoria e segredos do Vault FICAM (são dados da imobiliária; a PARTE 2 comentada os remove à parte, só
-- depois de remover cada chave pela função, para não deixar segredo órfão no Vault).
BEGIN;

DO $f2$
DECLARE d text;
  a text := $depois$'c2s_acompanhar_em', _c.c2s_acompanhar_em,
                            'c2s_chave_configurada', _c.c2s_api_secret_id IS NOT NULL,
                            'c2s_chave_em', _c.c2s_api_set_at,
                            'c2s_chave_por', (SELECT p.nome FROM public.profiles p WHERE p.id = _c.c2s_api_set_por),
                            'c2s_chave_invalida', coalesce(_c.c2s_api_invalida, false));$depois$;
BEGIN
  d := pg_get_functiondef('public.lead_origens_painel()'::regprocedure);
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'Rollback: trecho do painel não encontrado'; END IF;
  EXECUTE replace(d, a, $antes$'c2s_acompanhar_em', _c.c2s_acompanhar_em);$antes$);
  IF md5(pg_get_functiondef('public.lead_origens_painel()'::regprocedure)) <> '6cbb36f7e43145641bdd969fdb6df1cd' THEN
    RAISE EXCEPTION 'Rollback: lead_origens_painel diferente do corpo da F1';
  END IF;
END $f2$;

DROP FUNCTION IF EXISTS public.lead_c2s_chave_gravar(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.lead_c2s_chave_remover(uuid, uuid);
DROP FUNCTION IF EXISTS public.lead_c2s_chave_status(uuid);
DROP FUNCTION IF EXISTS public.lead_c2s_chave_obter(text);
DROP FUNCTION IF EXISTS public.lead_c2s_chave_da_org(uuid, uuid);
DROP FUNCTION IF EXISTS public.lead_c2s_token_definir(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.lead_c2s_assinatura_registrar(uuid, uuid, text[], text);
DROP FUNCTION IF EXISTS public.lead_c2s_chave_autorizar();
DROP FUNCTION IF EXISTS public.lead_c2s_ator_admin(uuid, uuid);

COMMIT;

-- PARTE 2 (DESTRUTIVA, opcional; NÃO roda junto): só depois de remover a chave de cada imobiliária pela função
-- (senão sobra segredo no Vault). Em publicação separada.
-- BEGIN;
-- DELETE FROM vault.secrets WHERE id IN (SELECT c2s_api_secret_id FROM public.lead_config WHERE c2s_api_secret_id IS NOT NULL);
-- ALTER TABLE public.lead_config DROP COLUMN IF EXISTS c2s_api_secret_id, DROP COLUMN IF EXISTS c2s_api_set_at,
--   DROP COLUMN IF EXISTS c2s_api_set_por, DROP COLUMN IF EXISTS c2s_chave_servidor, DROP COLUMN IF EXISTS c2s_api_invalida,
--   DROP COLUMN IF EXISTS c2s_assinaturas, DROP COLUMN IF EXISTS c2s_assinado_em;
-- DROP TABLE IF EXISTS public.lead_c2s_chave_log;
-- COMMIT;
