-- Ficha do colaborador F1 (cartão t_762be97b, SPEC t_76608e99 §14 F1, §4, §8 e §16).
-- A RPC ficha_colaboradores_listar() passa a devolver também os dados de cadastro que o colaborador preenche
-- no "Meu acesso": cpf, creci, remax_id, pagina_pessoal_url, instagram_url e posicionamento.
-- Decisão de Denis (10/12/2026): staff, admin e super_admin da mesma imobiliária veem CPF completo e CRECI.
-- Banco/PIX fica FORA.
--
-- O que NÃO muda: assinatura (sem parâmetros), retorno jsonb, SECURITY DEFINER, STABLE, search_path '',
-- dono, grants, porteiro ficha_pode_ver_colaboradores(), filtro por current_org_id(), chaves antigas
-- (mesmos valores), ordem por nome, exclusão do dono da plataforma e de usuário/membro inativo. Nenhuma RLS,
-- nenhuma outra função, nenhuma tela.
-- Corpo de partida = produção em 10/12/2026: md5(prosrc) 955b630c7b524dca14277bae8e6680ba
-- (= 20261104150000_comemora_aniversario.sql), proconfig {search_path=""}, provolatile s, prosecdef true.
--
-- Chaves novas (só acrescentadas):
--   cpf, creci, remax_id, pagina_pessoal_url, instagram_url: texto como foi gravado, sem reformatar nem
--     validar; sem valor = null. Nunca "": as CHECKs de profiles (exclusive_profile_cpf_valid,
--     exclusive_profile_creci_valid, profiles_remax_id_format, profiles_pagina_pessoal_url_http,
--     profiles_instagram_url_https) já recusam texto vazio nessas 5 colunas (provado na suíte);
--   posicionamento: array [{nome, tipo, cidade, uf, zona}] (até 2 locais), [] se nenhum. Dois filtros de
--     unidade, independentes:
--       (1) a SELEÇÃO foi feita na imobiliária atual (corretor_positioning_regions.organization_id = _org):
--           quem tem vínculo em A e B e escolheu o local só em B não leva essa escolha para a ficha de A;
--       (2) o LOCAL está ativo para a imobiliária atual (positioning_region_orgs.organization_id = _org AND
--           status = 'ativa') e no catálogo (positioning_regions.ativo). O catálogo é compartilhado: sem esse
--           filtro, local ativo só em outra imobiliária vazaria.
--
-- Rollback: docs/sql/rollback/20270418120000_ficha_listar_cadastro.rollback.sql (recria o corpo anterior,
-- md5 955b630c…). Sem BEGIN/COMMIT próprios (o teste a inclui numa transação desfeita).

CREATE OR REPLACE FUNCTION public.ficha_colaboradores_listar() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _org uuid;
BEGIN
  IF NOT public.ficha_pode_ver_colaboradores() THEN
    RAISE EXCEPTION 'Sem permissao para ver as fichas dos colaboradores' USING ERRCODE = '42501';
  END IF;
  _org := public.current_org_id();
  RETURN jsonb_build_object(
    'obrigatoria_a_partir_de', public.ficha_obrigatoria_desde(_org),
    'colaboradores', coalesce((
      SELECT jsonb_agg(x.j ORDER BY x.nome) FROM (
        SELECT p.nome, jsonb_build_object(
          'user_id', p.id,
          'nome', p.nome,
          'email', p.email,
          'telefone', p.telefone,
          'avatar_url', p.avatar_url,
          'papeis', coalesce((SELECT jsonb_agg(DISTINCT ur.role::text) FROM public.user_roles ur
                               WHERE ur.user_id = p.id AND ur.organization_id = _org), '[]'::jsonb),
          'equipes', coalesce((SELECT jsonb_agg(DISTINCT t.nome) FROM public.teams t
                                WHERE t.organization_id = _org
                                  AND (t.lider_id = p.id OR EXISTS (
                                        SELECT 1 FROM public.team_members tm
                                         WHERE tm.team_id = t.id AND tm.membro_id = p.id))), '[]'::jsonb),
          'data_nascimento', b.data_nascimento,
          'comemora_aniversario', CASE WHEN b.user_id IS NULL THEN NULL ELSE b.comemora_aniversario END,
          'completa', public.ficha_esta_completa(f, b.data_nascimento),
          'cadastro_pendente', to_jsonb(public.cadastro_pendencias(p.id, _org)),
          'qtd_filhos', f.qtd_filhos,
          'filhos_faixas', to_jsonb(coalesce(f.filhos_faixas, ARRAY[]::text[])),
          'tem_plano_saude', f.tem_plano_saude,
          'plano_saude', f.plano_saude,
          'emergencia_nome', f.emergencia_nome,
          'emergencia_parentesco', f.emergencia_parentesco,
          'emergencia_telefone', f.emergencia_telefone,
          'hospital_preferencia', f.hospital_preferencia,
          'religiao', f.religiao,
          'preenchida_em', f.preenchida_em,
          'updated_at', f.updated_at)
        || jsonb_build_object(
          'cpf', p.cpf,
          'creci', p.creci,
          'remax_id', p.remax_id,
          'pagina_pessoal_url', p.pagina_pessoal_url,
          'instagram_url', p.instagram_url,
          'posicionamento', coalesce((
            SELECT jsonb_agg(jsonb_build_object('nome', r.nome, 'tipo', r.tipo, 'cidade', r.cidade,
                                                'uf', r.uf, 'zona', r.zona)
                             ORDER BY r.cidade, r.zona NULLS LAST, r.nome, r.id)
              FROM public.corretor_positioning_regions cpr
              JOIN public.positioning_regions r ON r.id = cpr.region_id AND r.ativo
              JOIN public.positioning_region_orgs l ON l.region_id = r.id
                                                   AND l.organization_id = _org AND l.status = 'ativa'
             WHERE cpr.corretor_id = p.id AND cpr.organization_id = _org), '[]'::jsonb)) AS j
        FROM public.organization_members m
        JOIN public.profiles p ON p.id = m.user_id AND p.ativo IS TRUE
        LEFT JOIN public.colaborador_fichas f ON f.user_id = p.id AND f.organization_id = _org
        LEFT JOIN public.profile_birthdates b ON b.user_id = p.id
        WHERE m.organization_id = _org AND m.ativo
          AND NOT EXISTS (SELECT 1 FROM public.platform_admins pa WHERE pa.user_id = p.id)
      ) x), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.ficha_colaboradores_listar() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_colaboradores_listar() TO authenticated;

NOTIFY pgrst, 'reload schema';
