-- ADM MAX — Multiunidade M11 — tela "Grupos de imobiliárias" — t_f96ddf5a — autorizado por Denis em 03/12/2026
-- ("pode fazer os grupos"). Desfazer: supabase/rollback/20270203120000_multiunidade_m11_grupos_renomear.rollback.sql
--
-- Reaproveita a M1: organization_groups, organizations.group_id (uma coluna = no máximo 1 grupo por imobiliária),
-- organization_group_audit, platform_group_create, platform_group_set_org e o gatilho mu_org_group_guard (que
-- impede tirar/trocar de grupo uma imobiliária com pessoas ligadas a outra unidade do grupo — nada é apagado).
-- Só acrescenta: renomear grupo (só o dono da plataforma) com auditoria do nome anterior e do novo.
-- O grupo "Única" (Única Escolha + Única Escolha III) não é tocado.

BEGIN;
DO $g$ BEGIN
  IF to_regprocedure('public.platform_group_create(text)') IS NULL THEN
    RAISE EXCEPTION 'Multiunidade: aplique M1 antes de M11';
  END IF;
END $g$;

ALTER TABLE public.organization_group_audit ADD COLUMN IF NOT EXISTS nome_anterior text;
ALTER TABLE public.organization_group_audit ADD COLUMN IF NOT EXISTS nome_novo text;
ALTER TABLE public.organization_group_audit DROP CONSTRAINT IF EXISTS organization_group_audit_acao_check;
ALTER TABLE public.organization_group_audit ADD CONSTRAINT organization_group_audit_acao_check
  CHECK (acao IN ('CRIAR_GRUPO', 'ENTRAR', 'SAIR', 'RENOMEAR'));

CREATE OR REPLACE FUNCTION public.platform_group_rename(_group uuid, _nome text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _ator uuid := auth.uid(); _ant text; _novo text := btrim(coalesce(_nome, ''));
BEGIN
  IF _ator IS NULL OR NOT public.is_platform_super_admin(_ator) THEN
    RAISE EXCEPTION 'Apenas o dono da plataforma renomeia grupos' USING ERRCODE = '42501';
  END IF;
  IF length(_novo) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'Nome do grupo invalido' USING ERRCODE = '22023';
  END IF;
  SELECT nome INTO _ant FROM public.organization_groups WHERE id = _group FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Grupo nao encontrado' USING ERRCODE = 'P0002'; END IF;
  IF _ant = _novo THEN RETURN; END IF;
  UPDATE public.organization_groups SET nome = _novo WHERE id = _group;
  INSERT INTO public.organization_group_audit (group_id, acao, ator_user_id, nome_anterior, nome_novo)
  VALUES (_group, 'RENOMEAR', _ator, _ant, _novo);
END $function$;
REVOKE ALL ON FUNCTION public.platform_group_rename(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_group_rename(uuid, text) TO authenticated;

-- Criar grupo também guarda o nome na auditoria (antes só o id).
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
  INSERT INTO public.organization_group_audit (group_id, acao, ator_user_id, nome_novo)
  VALUES (_id, 'CRIAR_GRUPO', _ator, btrim(_nome));
  RETURN _id;
END $function$;
REVOKE ALL ON FUNCTION public.platform_group_create(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_group_create(text) TO authenticated;

-- Pôr em grupo: uma imobiliária que já está em OUTRO grupo precisa sair dele antes (sem troca direta escondida).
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
  IF _ant IS NOT NULL AND _group IS NOT NULL THEN
    RAISE EXCEPTION 'Imobiliaria ja esta em outro grupo: retire-a de la antes' USING ERRCODE = '23505';
  END IF;
  UPDATE public.organizations SET group_id = _group WHERE id = _org;
  -- nome_novo guarda o nome do grupo na hora do evento (o histórico não muda se o grupo for renomeado depois).
  IF _ant IS NOT NULL THEN
    INSERT INTO public.organization_group_audit (group_id, organization_id, acao, ator_user_id, nome_novo)
    SELECT _ant, _org, 'SAIR', _ator, g.nome FROM public.organization_groups g WHERE g.id = _ant;
  END IF;
  IF _group IS NOT NULL THEN
    INSERT INTO public.organization_group_audit (group_id, organization_id, acao, ator_user_id, nome_novo)
    SELECT _group, _org, 'ENTRAR', _ator, g.nome FROM public.organization_groups g WHERE g.id = _group;
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public.platform_group_set_org(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_group_set_org(uuid,uuid) TO authenticated;

-- Leitura da tela "Grupos de imobiliárias" (só o dono da plataforma; as tabelas seguem fechadas para authenticated).
-- `dependentes` = pessoas com vínculo ATIVO nesta imobiliária e em QUALQUER outra: é exatamente a condição com
-- que o gatilho mu_org_group_guard (M1) barra a retirada (group_id novo nulo). Nada é removido automaticamente;
-- o dono decide revogando antes.
CREATE OR REPLACE FUNCTION public.platform_groups_painel()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _ator uuid := auth.uid(); _r jsonb;
BEGIN
  IF _ator IS NULL OR NOT public.is_platform_super_admin(_ator) THEN
    RAISE EXCEPTION 'Apenas o dono da plataforma ve os grupos' USING ERRCODE = '42501';
  END IF;
  WITH dep AS (
    SELECT a.organization_id AS org, count(DISTINCT a.user_id) AS n
      FROM public.organization_members a
      JOIN public.organization_members b ON b.user_id = a.user_id AND b.organization_id <> a.organization_id AND b.ativo
     WHERE a.ativo
     GROUP BY a.organization_id),
  orgs AS (
    SELECT o.id, o.nome, o.status, o.group_id, coalesce(d.n, 0) AS dependentes
      FROM public.organizations o LEFT JOIN dep d ON d.org = o.id)
  SELECT jsonb_build_object(
    'grupos', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', g.id, 'nome', g.nome, 'criado_em', g.created_at, 'admins_liberam', g.admins_liberam,
        'imobiliarias', coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'nome', o.nome, 'status', o.status,
                          'dependentes', o.dependentes) ORDER BY o.nome) FROM orgs o WHERE o.group_id = g.id), '[]'::jsonb))
        ORDER BY g.nome) FROM public.organization_groups g), '[]'::jsonb),
    'sem_grupo', coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'nome', o.nome, 'status', o.status) ORDER BY o.nome)
        FROM orgs o WHERE o.group_id IS NULL), '[]'::jsonb),
    'auditoria', coalesce((SELECT jsonb_agg(x ORDER BY x->>'em' DESC) FROM (
        SELECT jsonb_build_object('acao', a.acao,
                 'grupo', CASE WHEN a.acao IN ('ENTRAR', 'SAIR') THEN coalesce(a.nome_novo, g.nome) ELSE g.nome END,
                 'imobiliaria', o.nome,
                 'quem', CASE WHEN a.ator_user_id IS NULL THEN 'Sistema (migração)'
                              ELSE coalesce(p.nome, 'Desconhecido') END,
                 'em', a.em, 'nome_anterior', a.nome_anterior, 'nome_novo', a.nome_novo) AS x
          FROM public.organization_group_audit a
          JOIN public.organization_groups g ON g.id = a.group_id
          LEFT JOIN public.organizations o ON o.id = a.organization_id
          LEFT JOIN public.profiles p ON p.id = a.ator_user_id
         ORDER BY a.em DESC LIMIT 200) s), '[]'::jsonb)
  ) INTO _r;
  RETURN _r;
END $function$;
REVOKE ALL ON FUNCTION public.platform_groups_painel() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_groups_painel() TO authenticated;
COMMIT;
