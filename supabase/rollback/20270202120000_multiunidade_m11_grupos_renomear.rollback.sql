-- ADM MAX — Multiunidade M11 (DESFAZER) — t_f96ddf5a.
-- Volta platform_group_create / platform_group_set_org às definições da M1 (texto idêntico ao da M1) e remove
-- platform_group_rename / platform_groups_painel. A auditoria não pode ser apagada (gatilho da M1): se já houver
-- linhas RENOMEAR, a checagem antiga volta como NOT VALID (vale só para linhas novas); as colunas de nome só são
-- removidas se estiverem vazias, para nunca perder histórico.

BEGIN;
DROP FUNCTION IF EXISTS public.platform_groups_painel();
DROP FUNCTION IF EXISTS public.platform_group_rename(uuid, text);

CREATE OR REPLACE FUNCTION public.platform_group_create(_nome text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _ator uuid := auth.uid(); _id uuid;
BEGIN
  IF _ator IS NULL OR NOT public.is_platform_super_admin(_ator) THEN
    RAISE EXCEPTION 'Apenas o dono da plataforma cria grupos' USING ERRCODE = '42501';
  END IF;
  IF _nome IS NULL OR length(btrim(_nome)) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'Nome do grupo invalido' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.organization_groups (nome, created_by) VALUES (btrim(_nome), _ator) RETURNING id INTO _id;
  INSERT INTO public.organization_group_audit (group_id, acao, ator_user_id) VALUES (_id, 'CRIAR_GRUPO', _ator);
  RETURN _id;
END $function$;
REVOKE ALL ON FUNCTION public.platform_group_create(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_group_create(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.platform_group_set_org(_org uuid, _group uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _ator uuid := auth.uid(); _ant uuid;
BEGIN
  IF _ator IS NULL OR NOT public.is_platform_super_admin(_ator) THEN
    RAISE EXCEPTION 'Apenas o dono da plataforma poe unidades em grupos' USING ERRCODE = '42501';
  END IF;
  SELECT group_id INTO _ant FROM public.organizations WHERE id = _org FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Imobiliaria nao encontrada' USING ERRCODE = 'P0002'; END IF;
  IF _group IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.organization_groups WHERE id = _group) THEN
    RAISE EXCEPTION 'Grupo nao encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF _ant IS NOT DISTINCT FROM _group THEN RETURN; END IF;
  UPDATE public.organizations SET group_id = _group WHERE id = _org;
  IF _ant IS NOT NULL THEN
    INSERT INTO public.organization_group_audit (group_id, organization_id, acao, ator_user_id) VALUES (_ant, _org, 'SAIR', _ator);
  END IF;
  IF _group IS NOT NULL THEN
    INSERT INTO public.organization_group_audit (group_id, organization_id, acao, ator_user_id) VALUES (_group, _org, 'ENTRAR', _ator);
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public.platform_group_set_org(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_group_set_org(uuid,uuid) TO authenticated;

ALTER TABLE public.organization_group_audit DROP CONSTRAINT IF EXISTS organization_group_audit_acao_check;
DO $r$
BEGIN
  IF EXISTS (SELECT 1 FROM public.organization_group_audit WHERE acao = 'RENOMEAR') THEN
    ALTER TABLE public.organization_group_audit ADD CONSTRAINT organization_group_audit_acao_check
      CHECK (acao IN ('CRIAR_GRUPO', 'ENTRAR', 'SAIR')) NOT VALID;
    RAISE NOTICE 'Ha renomeacoes na auditoria: checagem de acao volta como NOT VALID';
  ELSE
    ALTER TABLE public.organization_group_audit ADD CONSTRAINT organization_group_audit_acao_check
      CHECK (acao IN ('CRIAR_GRUPO', 'ENTRAR', 'SAIR'));
  END IF;
END $r$;
-- Auditoria nunca perde informação: as colunas de nome só saem se estiverem vazias (caso do ensaio/sem uso).
-- Se já houver nomes gravados, ficam (a M1 não as usa; o fingerprint difere só por essas 2 colunas).
DO $c$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.organization_group_audit WHERE nome_novo IS NOT NULL OR nome_anterior IS NOT NULL) THEN
    ALTER TABLE public.organization_group_audit DROP COLUMN IF EXISTS nome_novo;
    ALTER TABLE public.organization_group_audit DROP COLUMN IF EXISTS nome_anterior;
  ELSE
    RAISE NOTICE 'Auditoria tem nomes gravados: colunas nome_novo/nome_anterior mantidas para nao perder historico';
  END IF;
END $c$;
COMMIT;
