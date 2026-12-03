-- ADM MAX — Painel da Plataforma: marcação "imobiliária de teste" — t_222ac343 — pedido de Denis em 03/12/2026.
-- Desfazer: supabase/rollback/20270204120000_plataforma_org_teste.rollback.sql
--
-- Só muda CONTAGEM e ETIQUETA no Painel da Plataforma. A marcação NÃO mexe em acesso, login, módulos,
-- status nem dados da imobiliária: nenhuma política, função de acesso ou gatilho lê esta coluna.
-- Marca as 3 imobiliárias de teste pelo id, conferindo o nome exato (se algum nome não bater, aborta tudo).

BEGIN;

ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS eh_teste boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.organizations.eh_teste IS
  'Imobiliária de teste: fora dos totais do Painel da Plataforma. Só contagem/etiqueta; não altera acesso.';

DO $m$
DECLARE _esperado jsonb := jsonb_build_object(
  'c2c2c2c2-0000-4000-8000-000000000001', 'RE/MAX Única Escolha – Piloto C2S',
  '5314d395-4c38-4c56-b08f-31264cdd97b3', 'REMAX - Conferência MAX',
  'eb0a260a-db2f-4cbf-b031-f0c2aebb407c', 'ZZ Teste Provisionamento');
  _id text; _nome text; _real text;
BEGIN
  FOR _id, _nome IN SELECT key, value #>> '{}' FROM jsonb_each(_esperado) LOOP
    SELECT nome INTO _real FROM public.organizations WHERE id = _id::uuid;
    -- Banco sem a imobiliária (homologação/cópia): só pula. Nome diferente: aborta.
    IF FOUND AND _real IS DISTINCT FROM _nome THEN
      RAISE EXCEPTION 'Imobiliaria % com nome diferente do esperado; nada foi marcado', _id;
    END IF;
  END LOOP;
  UPDATE public.organizations SET eh_teste = true
   WHERE id IN (SELECT key::uuid FROM jsonb_each(_esperado)) AND NOT eh_teste;
END $m$;

-- Alternância pelo painel: só o super-admin da plataforma. Não há auditoria de imobiliária hoje
-- (status e perfil também não são auditados); por isso não cria tabela nova.
CREATE OR REPLACE FUNCTION public.platform_set_organization_test(_org uuid, _teste boolean)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _ator uuid := auth.uid();
BEGIN
  IF _ator IS NULL OR NOT public.is_platform_super_admin(_ator) THEN
    RAISE EXCEPTION 'Apenas o super-admin da plataforma marca imobiliaria de teste.' USING ERRCODE = '42501';
  END IF;
  IF _teste IS NULL THEN RAISE EXCEPTION 'Valor invalido' USING ERRCODE = '22023'; END IF;
  UPDATE public.organizations SET eh_teste = _teste WHERE id = _org AND eh_teste IS DISTINCT FROM _teste;
  IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = _org) THEN
    RAISE EXCEPTION 'Imobiliaria nao encontrada' USING ERRCODE = 'P0002';
  END IF;
  RETURN _teste;
END $function$;

REVOKE ALL ON FUNCTION public.platform_set_organization_test(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_set_organization_test(uuid, boolean) TO authenticated, service_role;

COMMIT;
