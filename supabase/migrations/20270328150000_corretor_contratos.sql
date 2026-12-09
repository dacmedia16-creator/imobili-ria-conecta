-- Contrato do corretor: data e prazo (F1 da spec t_c22fe848; cartão t_61daf1dc; Denis 09/12/2026, tópico 6238).
--
-- O que cria (aditiva; não mexe em nenhuma tabela/função existente):
--   * public.corretor_contratos: uma linha por (organização, pessoa) SÓ quando data e prazo estão completos.
--     "Contrato pendente" = pessoa ativa da organização com papel corretor, gestor ou team_leader
--     (resposta 1 de Denis) e SEM linha aqui. Ninguém lê a tabela direto (RLS ligada, sem política,
--     REVOKE de PUBLIC/anon/authenticated); só service_role (servidor, na criação do login - F2).
--   * contrato_proxima_renovacao(data, prazo, hoje): renovações em série (data + k x prazo meses, k >= 1),
--     a primeira que seja hoje ou depois; hoje = dia de São Paulo. Fim de mês segue o Postgres.
--   * contratos_corretores_listar(de, ate, equipe, so_pendentes): relatório da organização atual.
--     Só staff, admin e super_admin (has_any_role, que vale só na unidade atual). Os demais: 42501.
--   * contrato_corretor_salvar(user, data, prazo): só admin e super_admin. (null, null) apaga e só o
--     super_admin pode (volta a "pendente"). Só um dos dois = recusado. Auditoria em activity_logs sem a data.
-- Organização: sempre public.current_org_id() da sessão; o corpo da chamada nunca escolhe a organização.
--
-- Rollback: supabase/rollback/20270328150000_corretor_contratos.sql (DROP das 3 funções e da tabela).
-- Sem BEGIN/COMMIT próprios: o teste a inclui numa transação desfeita. Idempotente.

-- 1) Tabela ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.corretor_contratos (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- Data finita: 'infinity'/'-infinity' quebrariam o cálculo da renovação (e o relatório inteiro).
  data_contrato date NOT NULL CONSTRAINT corretor_contratos_data_finita CHECK (isfinite(data_contrato)),
  prazo_meses smallint NOT NULL CONSTRAINT corretor_contratos_prazo_1_120 CHECK (prazo_meses BETWEEN 1 AND 120),
  criado_por uuid,
  atualizado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT corretor_contratos_pkey PRIMARY KEY (organization_id, user_id)
);
ALTER TABLE public.corretor_contratos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.corretor_contratos FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.corretor_contratos TO service_role;
COMMENT ON TABLE public.corretor_contratos IS
  'Data e prazo do contrato (corretor, gestor, team_leader). Sem linha = contrato pendente. '
  'Sem acesso direto: só contratos_corretores_listar / contrato_corretor_salvar e o servidor (service_role).';

-- 2) Próxima renovação (série) ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.contrato_proxima_renovacao(
  _data date,
  _prazo smallint,
  _hoje date DEFAULT ((now() AT TIME ZONE 'America/Sao_Paulo'))::date
) RETURNS date
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  _m integer;
  _k integer;
BEGIN
  -- Argumento ausente, prazo inválido ou data não finita: sem renovação (NULL), nunca erro.
  IF _data IS NULL OR _prazo IS NULL OR _hoje IS NULL OR _prazo < 1 OR _prazo > 120
     OR NOT isfinite(_data) OR NOT isfinite(_hoje) THEN
    RETURN NULL;
  END IF;
  -- Meses inteiros de calendário entre a data do contrato e hoje (estimativa por baixo de k).
  _m := (extract(year FROM _hoje)::integer - extract(year FROM _data)::integer) * 12
        + (extract(month FROM _hoje)::integer - extract(month FROM _data)::integer);
  _k := greatest(1, _m / _prazo);
  -- Sempre conta a partir da data original (31/01 + 1 mês = 28/02; + 2 meses = 31/03).
  WHILE (_data + make_interval(months => _k * _prazo))::date < _hoje LOOP
    _k := _k + 1;
  END LOOP;
  WHILE _k > 1 AND (_data + make_interval(months => (_k - 1) * _prazo))::date >= _hoje LOOP
    _k := _k - 1;
  END LOOP;
  RETURN (_data + make_interval(months => _k * _prazo))::date;
EXCEPTION WHEN datetime_field_overflow THEN
  RETURN NULL;  -- data finita, mas no limite do calendário do Postgres: sem renovação, sem derrubar a lista.
END $$;
REVOKE ALL ON FUNCTION public.contrato_proxima_renovacao(date, smallint, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contrato_proxima_renovacao(date, smallint, date) TO authenticated;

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
