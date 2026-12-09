-- Rollback da 20270415120000_corretor_contratos_percentual (t_7729fdfd).
-- Volta EXATAMENTE ao estado da 20270328150000 (já em produção):
--   1) apaga as 2 funções novas (contrato_corretor_percentual_salvar e contrato_aviso_prazo);
--   2) apaga só as linhas que a v2 criou e a v1 não aceita (sem data/prazo, só com percentual) e devolve as
--      demais ao formato antigo (percentual e prazo final somem com as colunas). Linhas da v1 ficam iguais.
--   3) remove as 6 regras novas e as 2 colunas; data_contrato/prazo_meses voltam a NOT NULL;
--   4) recria contratos_corretores_listar e contrato_corretor_salvar com o texto LITERAL da 20270328150000
--      (copiado do arquivo; mesmo search_path, volatilidade e SECURITY DEFINER).
-- Auditoria em activity_logs fica (histórico). Idempotente. Ensaiado em
-- supabase/tests/run-corretor-contratos-percentual.sh com linhas da v1 e da v2 (md5 antes/depois).
DROP FUNCTION IF EXISTS public.contrato_corretor_percentual_salvar(uuid, smallint, date);
DROP FUNCTION IF EXISTS public.contrato_aviso_prazo(smallint, date, date);
DROP FUNCTION IF EXISTS public.contrato_hoje_sp(timestamptz);
DROP FUNCTION IF EXISTS public.contrato_agora();
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'corretor_contratos' AND column_name = 'percentual') THEN
    DELETE FROM public.corretor_contratos WHERE data_contrato IS NULL OR prazo_meses IS NULL;
  END IF;
END $$;
ALTER TABLE public.corretor_contratos DROP CONSTRAINT IF EXISTS corretor_contratos_algum_dado;
ALTER TABLE public.corretor_contratos DROP CONSTRAINT IF EXISTS corretor_contratos_prazo_final_depois_inicio;
ALTER TABLE public.corretor_contratos DROP CONSTRAINT IF EXISTS corretor_contratos_prazo_final_finito;
ALTER TABLE public.corretor_contratos DROP CONSTRAINT IF EXISTS corretor_contratos_prazo_final_so_60_70;
ALTER TABLE public.corretor_contratos DROP CONSTRAINT IF EXISTS corretor_contratos_percentual_lista;
ALTER TABLE public.corretor_contratos DROP CONSTRAINT IF EXISTS corretor_contratos_data_prazo_juntos;
ALTER TABLE public.corretor_contratos DROP COLUMN IF EXISTS prazo_final;
ALTER TABLE public.corretor_contratos DROP COLUMN IF EXISTS percentual;
ALTER TABLE public.corretor_contratos ALTER COLUMN data_contrato SET NOT NULL;
ALTER TABLE public.corretor_contratos ALTER COLUMN prazo_meses SET NOT NULL;
COMMENT ON TABLE public.corretor_contratos IS
  'Data e prazo do contrato (corretor, gestor, team_leader). Sem linha = contrato pendente. '
  'Sem acesso direto: só contratos_corretores_listar / contrato_corretor_salvar e o servidor (service_role).';

-- Corpos literais da 20270328150000 (a partir da seção 3):
-- 3) Relatório "Contratos dos corretores" ---------------------------------------------------------------
-- Pessoas: membro ativo da organização atual, perfil ativo, papel corretor/gestor/team_leader NESTA
-- organização, fora de platform_admins. Saída sem e-mail, telefone ou CPF.
--   _de/_ate: período da data do contrato (pendente não tem data: sai quando há período).
--   _equipe: líder, co-líder (TL) ou membro da equipe (casa com qualquer equipe da pessoa).
--   _so_pendentes: só quem está sem data/prazo.
-- total_pendentes: da organização inteira, sem filtros (para a faixa de aviso).
-- imobiliaria: nome da organização atual (a mesma da leitura; cabeçalho da folha de impressão).
-- equipes_opcoes: TODAS as equipes da organização atual [{id, nome, lider_nome}], sem filtros, ordem nome,
--   lider_nome, id. É a fonte do filtro _equipe na tela: staff não lê public.teams pela RLS, e o id separa
--   equipes homônimas. Sem e-mail, telefone ou CPF (t_6d58d4aa).
-- tempo_de_casa_meses: meses inteiros desde a data do contrato; NULL quando o contrato começa no futuro.
CREATE OR REPLACE FUNCTION public.contratos_corretores_listar(
  _de date DEFAULT NULL,
  _ate date DEFAULT NULL,
  _equipe uuid DEFAULT NULL,
  _so_pendentes boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  _uid uuid := auth.uid();
  _org uuid := public.current_org_id();
  _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  IF _uid IS NULL OR _org IS NULL
     OR NOT public.has_any_role(_uid, ARRAY['staff', 'admin', 'super_admin']::public.app_role[]) THEN
    RAISE EXCEPTION 'Sem permissao para ver os contratos dos corretores' USING ERRCODE = '42501';
  END IF;

  RETURN (
    WITH pessoas AS (
      SELECT p.id, p.nome, c.data_contrato, c.prazo_meses, (c.user_id IS NULL) AS pendente
        FROM public.organization_members m
        JOIN public.profiles p ON p.id = m.user_id AND p.ativo IS TRUE
        LEFT JOIN public.corretor_contratos c ON c.organization_id = _org AND c.user_id = p.id
       WHERE m.organization_id = _org AND m.ativo
         AND EXISTS (SELECT 1 FROM public.user_roles ur
                      WHERE ur.user_id = p.id AND ur.organization_id = _org
                        AND ur.role IN ('corretor', 'gestor', 'team_leader'))
         AND NOT EXISTS (SELECT 1 FROM public.platform_admins pa WHERE pa.user_id = p.id)
    ), filtradas AS (
      SELECT x.* FROM pessoas x
       WHERE (NOT coalesce(_so_pendentes, false) OR x.pendente)
         AND (_de IS NULL OR x.data_contrato >= _de)
         AND (_ate IS NULL OR x.data_contrato <= _ate)
         AND (_equipe IS NULL OR EXISTS (
               SELECT 1 FROM public.teams t
                WHERE t.id = _equipe AND t.organization_id = _org
                  AND (t.lider_id = x.id
                       OR EXISTS (SELECT 1 FROM public.team_members tm
                                   WHERE tm.team_id = t.id AND tm.membro_id = x.id)
                       OR EXISTS (SELECT 1 FROM public.team_co_leaders cl
                                   WHERE cl.team_id = t.id AND cl.user_id = x.id))))
    )
    SELECT jsonb_build_object(
      'hoje', _hoje,
      'imobiliaria', (SELECT o.nome FROM public.organizations o WHERE o.id = _org),
      'equipes_opcoes', coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', t.id, 'nome', t.nome, 'lider_nome', lp.nome)
                         ORDER BY t.nome, lp.nome, t.id)
          FROM public.teams t
          LEFT JOIN public.profiles lp ON lp.id = t.lider_id
         WHERE t.organization_id = _org), '[]'::jsonb),
      'total_pendentes', (SELECT count(*) FROM pessoas WHERE pendente),
      'corretores', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
                 'user_id', f.id,
                 'nome', f.nome,
                 'equipes', coalesce((
                   SELECT jsonb_agg(DISTINCT t.nome) FROM public.teams t
                    WHERE t.organization_id = _org
                      AND (t.lider_id = f.id
                           OR EXISTS (SELECT 1 FROM public.team_members tm
                                       WHERE tm.team_id = t.id AND tm.membro_id = f.id)
                           OR EXISTS (SELECT 1 FROM public.team_co_leaders cl
                                       WHERE cl.team_id = t.id AND cl.user_id = f.id))), '[]'::jsonb),
                 'data_contrato', f.data_contrato,
                 'prazo_meses', f.prazo_meses,
                 'tempo_de_casa_meses', CASE WHEN f.data_contrato IS NULL OR f.data_contrato > _hoje THEN NULL
                   ELSE (extract(year FROM age(_hoje, f.data_contrato)) * 12
                         + extract(month FROM age(_hoje, f.data_contrato)))::integer END,
                 'proxima_renovacao', public.contrato_proxima_renovacao(f.data_contrato, f.prazo_meses, _hoje),
                 'pendente', f.pendente)
               ORDER BY f.nome, f.id)
          FROM filtradas f), '[]'::jsonb))
  );
END $$;
REVOKE ALL ON FUNCTION public.contratos_corretores_listar(date, date, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contratos_corretores_listar(date, date, uuid, boolean) TO authenticated;

-- 4) Editar / apagar ------------------------------------------------------------------------------------
-- Só admin e super_admin da organização atual. O alvo precisa ser membro da organização atual (senão 42501,
-- sem dizer se existe). Data e prazo juntos; (null, null) apaga e só o super_admin pode.
CREATE OR REPLACE FUNCTION public.contrato_corretor_salvar(_user uuid, _data date, _prazo smallint)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  _uid uuid := auth.uid();
  _org uuid := public.current_org_id();
  _tinha boolean;
BEGIN
  IF _uid IS NULL OR _org IS NULL
     OR NOT public.has_any_role(_uid, ARRAY['admin', 'super_admin']::public.app_role[]) THEN
    RAISE EXCEPTION 'Sem permissao para editar o contrato' USING ERRCODE = '42501';
  END IF;
  -- Alvo: vínculo ativo nesta imobiliária e perfil ativo (os mesmos que o relatório mostra).
  IF _user IS NULL OR NOT EXISTS (SELECT 1 FROM public.organization_members m
                                    JOIN public.profiles p ON p.id = m.user_id AND p.ativo IS TRUE
                                   WHERE m.organization_id = _org AND m.user_id = _user AND m.ativo) THEN
    RAISE EXCEPTION 'Pessoa fora desta imobiliaria' USING ERRCODE = '42501';
  END IF;
  -- Contrato só para corretor, gestor ou team_leader NESTA imobiliária (resposta 1 de Denis). Papel elegível
  -- só em outra unidade não vale.
  IF NOT EXISTS (SELECT 1 FROM public.user_roles ur
                  WHERE ur.user_id = _user AND ur.organization_id = _org
                    AND ur.role IN ('corretor', 'gestor', 'team_leader')) THEN
    RAISE EXCEPTION 'Contrato so para corretor, gestor ou team leader desta imobiliaria' USING ERRCODE = '42501';
  END IF;

  _tinha := EXISTS (SELECT 1 FROM public.corretor_contratos c WHERE c.organization_id = _org AND c.user_id = _user);

  IF _data IS NULL AND _prazo IS NULL THEN
    IF NOT public.has_role(_uid, 'super_admin'::public.app_role) THEN
      RAISE EXCEPTION 'So o Administrador principal pode deixar o contrato pendente' USING ERRCODE = '42501';
    END IF;
    DELETE FROM public.corretor_contratos c WHERE c.organization_id = _org AND c.user_id = _user;
    INSERT INTO public.activity_logs (organization_id, autor_id, sale_id, acao, payload)
    VALUES (_org, _uid, NULL, 'corretor_contrato_apagado', jsonb_build_object('alvo', _user, 'tinha_contrato', _tinha));
    RETURN;
  END IF;

  IF _data IS NULL OR _prazo IS NULL THEN
    RAISE EXCEPTION 'Informe a data e o prazo do contrato juntos' USING ERRCODE = '22023';
  END IF;
  IF NOT isfinite(_data) THEN
    RAISE EXCEPTION 'Data do contrato invalida' USING ERRCODE = '22023';
  END IF;
  IF _prazo < 1 OR _prazo > 120 THEN
    RAISE EXCEPTION 'Prazo do contrato deve ser de 1 a 120 meses' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.corretor_contratos AS c
    (organization_id, user_id, data_contrato, prazo_meses, criado_por, atualizado_por, created_at, updated_at)
  VALUES (_org, _user, _data, _prazo, _uid, _uid, now(), now())
  ON CONFLICT (organization_id, user_id) DO UPDATE SET
    data_contrato = EXCLUDED.data_contrato,
    prazo_meses = EXCLUDED.prazo_meses,
    atualizado_por = EXCLUDED.atualizado_por,
    updated_at = now();
  INSERT INTO public.activity_logs (organization_id, autor_id, sale_id, acao, payload)
  VALUES (_org, _uid, NULL, 'corretor_contrato_salvo',
          jsonb_build_object('alvo', _user, 'tinha_contrato', _tinha, 'prazo_meses', _prazo));
END $$;
REVOKE ALL ON FUNCTION public.contrato_corretor_salvar(uuid, date, smallint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contrato_corretor_salvar(uuid, date, smallint) TO authenticated;
