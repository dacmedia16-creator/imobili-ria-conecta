-- ROLLBACK da 20270328180000_ficha_listar_cadastro.sql (cartão t_762be97b).
-- Recria a ficha_colaboradores_listar() EXATAMENTE como estava (corpo copiado byte a byte da
-- 20261104150000_comemora_aniversario.sql = produção em 10/12/2026, md5(prosrc) 955b630c7b524dca14277bae8e6680ba,
-- search_path '', STABLE, SECURITY DEFINER, mesmos grants). Só tira as chaves novas (cpf, creci, remax_id,
-- pagina_pessoal_url, instagram_url, posicionamento). Não apaga dado nenhum.
-- Aborta se o md5 do corpo recriado ou os atributos não forem os de antes.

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
          'updated_at', f.updated_at) AS j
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

DO $$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.ficha_colaboradores_listar()'::regprocedure)
       <> '955b630c7b524dca14277bae8e6680ba'
     OR (SELECT proconfig::text FROM pg_proc WHERE oid = 'public.ficha_colaboradores_listar()'::regprocedure)
       <> '{"search_path=\"\""}'
     OR NOT (SELECT prosecdef AND provolatile = 's' FROM pg_proc
              WHERE oid = 'public.ficha_colaboradores_listar()'::regprocedure) THEN
    RAISE EXCEPTION 'rollback: ficha_colaboradores_listar diferente da versao anterior';
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
