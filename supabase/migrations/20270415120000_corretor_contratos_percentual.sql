-- Contrato do corretor v2: percentual (40/45/60/70) + prazo final manual (data) + avisos de 60 e 30 dias.
-- F1 da spec t_3fcef02a; cartão t_7729fdfd; decisões de Denis em 09/12/2026 (tópico 6238).
--
-- ADITIVA sobre a 20270328150000_corretor_contratos (já em produção). O código no ar continua funcionando:
--   * colunas antigas (data_contrato, prazo_meses), contrato_corretor_salvar(uuid, date, smallint) e as chaves
--     antigas da leitura ficam; nenhuma linha existente muda de valor.
--   * data_contrato/prazo_meses passam a aceitar NULL JUNTOS (CHECK: os dois ou nenhum), para que o percentual
--     possa ser gravado antes da data de início. "Contrato pendente" (chave antiga `pendente`) continua = sem
--     data/prazo, agora medido pela coluna, não pela existência da linha.
-- O que acrescenta:
--   * percentual smallint (40, 45, 60, 70; nulo = "sem percentual", começa vazio).
--   * prazo_final date: só para 60/70 (40/45 nunca têm; o banco recusa), pode ficar vazio (pendência),
--     data finita e igual ou depois da data de início quando ela existe.
--   * contrato_aviso_prazo(percentual, prazo_final, hoje): 'vencido' (antes de hoje), 'aviso_30' (0 a 30 dias),
--     'aviso_60' (31 a 60 dias) ou NULL. Só 60/70 com prazo preenchido geram aviso.
--   * contrato_corretor_percentual_salvar(user, percentual, prazo_final): quem tem a permissão de CRIAR
--     USUÁRIO (admin e super_admin da organização atual, e a plataforma em "Entrar como") — decisão 3 de Denis.
--     Grava os dois valores exatamente como vierem; trocar 60/70 -> 40/45 exige prazo_final nulo e o apaga.
--   * contratos_corretores_listar: mesma assinatura e mesma guarda (staff, admin, super_admin); acrescenta por
--     pessoa percentual, prazo_final, aviso_prazo, sem_percentual, sem_prazo_final, sem_data_inicio e, no topo,
--     `pendencias` e `avisos` (contagens da organização inteira, sem filtros).
-- Organização: sempre public.current_org_id(); o corpo da chamada nunca escolhe a organização. Hoje = dia SP.
--
-- Rollback: supabase/rollback/20270415120000_corretor_contratos_percentual.sql.
-- Sem BEGIN/COMMIT próprios: o teste a inclui numa transação desfeita. Idempotente.

-- 1) Tabela: colunas novas e regras ----------------------------------------------------------------------
ALTER TABLE public.corretor_contratos ADD COLUMN IF NOT EXISTS percentual smallint;
ALTER TABLE public.corretor_contratos ADD COLUMN IF NOT EXISTS prazo_final date;
ALTER TABLE public.corretor_contratos ALTER COLUMN data_contrato DROP NOT NULL;
ALTER TABLE public.corretor_contratos ALTER COLUMN prazo_meses DROP NOT NULL;
ALTER TABLE public.corretor_contratos DROP CONSTRAINT IF EXISTS corretor_contratos_data_prazo_juntos;
ALTER TABLE public.corretor_contratos ADD CONSTRAINT corretor_contratos_data_prazo_juntos
  CHECK ((data_contrato IS NULL) = (prazo_meses IS NULL));
ALTER TABLE public.corretor_contratos DROP CONSTRAINT IF EXISTS corretor_contratos_percentual_lista;
ALTER TABLE public.corretor_contratos ADD CONSTRAINT corretor_contratos_percentual_lista
  CHECK (percentual IS NULL OR percentual IN (40, 45, 60, 70));
ALTER TABLE public.corretor_contratos DROP CONSTRAINT IF EXISTS corretor_contratos_prazo_final_so_60_70;
ALTER TABLE public.corretor_contratos ADD CONSTRAINT corretor_contratos_prazo_final_so_60_70
  -- coalesce: com percentual NULL, "percentual IN (60, 70)" é NULL e o CHECK aceitaria (revisão t_7729fdfd).
  CHECK (prazo_final IS NULL OR coalesce(percentual IN (60, 70), false));
ALTER TABLE public.corretor_contratos DROP CONSTRAINT IF EXISTS corretor_contratos_prazo_final_finito;
ALTER TABLE public.corretor_contratos ADD CONSTRAINT corretor_contratos_prazo_final_finito
  CHECK (prazo_final IS NULL OR isfinite(prazo_final));
ALTER TABLE public.corretor_contratos DROP CONSTRAINT IF EXISTS corretor_contratos_prazo_final_depois_inicio;
ALTER TABLE public.corretor_contratos ADD CONSTRAINT corretor_contratos_prazo_final_depois_inicio
  CHECK (prazo_final IS NULL OR data_contrato IS NULL OR prazo_final >= data_contrato);
-- Linha só existe com algum dado (data/prazo ou percentual).
ALTER TABLE public.corretor_contratos DROP CONSTRAINT IF EXISTS corretor_contratos_algum_dado;
ALTER TABLE public.corretor_contratos ADD CONSTRAINT corretor_contratos_algum_dado
  CHECK (data_contrato IS NOT NULL OR percentual IS NOT NULL);
COMMENT ON TABLE public.corretor_contratos IS
  'Contrato (corretor, gestor, team_leader): data/prazo em meses (legado), percentual 40/45/60/70 e prazo final '
  '(só 60/70). Sem data = contrato pendente. Sem acesso direto: só contratos_corretores_listar, '
  'contrato_corretor_salvar, contrato_corretor_percentual_salvar e o servidor (service_role).';

-- 2) "Hoje" = dia de São Paulo, de uma única fonte -----------------------------------------------------------
-- contrato_agora(): o relógio (now()). Único ponto de leitura do relógio na lista e no aviso padrão; a suíte o
-- congela num instante fixo (dentro da transação desfeita) para provar a virada UTC x SP.
-- contrato_hoje_sp(instante): converte o instante para o dia civil de São Paulo.
CREATE OR REPLACE FUNCTION public.contrato_agora()
RETURNS timestamptz LANGUAGE sql STABLE SET search_path TO '' AS $$ SELECT now() $$;
CREATE OR REPLACE FUNCTION public.contrato_hoje_sp(_instante timestamptz DEFAULT public.contrato_agora())
RETURNS date LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT (_instante AT TIME ZONE 'America/Sao_Paulo')::date
$$;
REVOKE ALL ON FUNCTION public.contrato_agora() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.contrato_hoje_sp(timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contrato_agora() TO authenticated;
GRANT EXECUTE ON FUNCTION public.contrato_hoje_sp(timestamptz) TO authenticated;

-- 2b) Aviso de vencimento do prazo final --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.contrato_aviso_prazo(
  _percentual smallint,
  _prazo_final date,
  _hoje date DEFAULT public.contrato_hoje_sp(public.contrato_agora())
) RETURNS text
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT CASE
    WHEN _percentual IS NULL OR _percentual NOT IN (60, 70) OR _prazo_final IS NULL OR _hoje IS NULL
         OR NOT isfinite(_prazo_final) OR NOT isfinite(_hoje) THEN NULL
    WHEN _prazo_final < _hoje THEN 'vencido'
    WHEN _prazo_final - _hoje <= 30 THEN 'aviso_30'
    WHEN _prazo_final - _hoje <= 60 THEN 'aviso_60'
    ELSE NULL
  END
$$;
REVOKE ALL ON FUNCTION public.contrato_aviso_prazo(smallint, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contrato_aviso_prazo(smallint, date, date) TO authenticated;

-- 3) Relatório: mesma assinatura e guarda; campos novos -----------------------------------------------------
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
  _hoje date := public.contrato_hoje_sp(public.contrato_agora());
BEGIN
  IF _uid IS NULL OR _org IS NULL
     OR NOT public.has_any_role(_uid, ARRAY['staff', 'admin', 'super_admin']::public.app_role[]) THEN
    RAISE EXCEPTION 'Sem permissao para ver os contratos dos corretores' USING ERRCODE = '42501';
  END IF;

  RETURN (
    WITH pessoas AS (
      SELECT p.id, p.nome, c.data_contrato, c.prazo_meses, c.percentual, c.prazo_final,
             (c.data_contrato IS NULL) AS pendente,
             (c.percentual IS NULL) AS sem_percentual,
             (c.percentual IN (60, 70) AND c.prazo_final IS NULL) IS TRUE AS sem_prazo_final,
             public.contrato_aviso_prazo(c.percentual, c.prazo_final, _hoje) AS aviso_prazo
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
      'pendencias', jsonb_build_object(
        'sem_percentual', (SELECT count(*) FROM pessoas WHERE sem_percentual),
        'sem_prazo_final', (SELECT count(*) FROM pessoas WHERE sem_prazo_final),
        'sem_data_inicio', (SELECT count(*) FROM pessoas WHERE pendente)),
      'avisos', jsonb_build_object(
        'aviso_60', (SELECT count(*) FROM pessoas WHERE aviso_prazo = 'aviso_60'),
        'aviso_30', (SELECT count(*) FROM pessoas WHERE aviso_prazo = 'aviso_30'),
        'vencido', (SELECT count(*) FROM pessoas WHERE aviso_prazo = 'vencido')),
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
                 'pendente', f.pendente,
                 'percentual', f.percentual,
                 'prazo_final', f.prazo_final,
                 'aviso_prazo', f.aviso_prazo,
                 'sem_percentual', f.sem_percentual,
                 'sem_prazo_final', f.sem_prazo_final,
                 'sem_data_inicio', f.pendente)
               ORDER BY f.nome, f.id)
          FROM filtradas f), '[]'::jsonb))
  );
END $$;
REVOKE ALL ON FUNCTION public.contratos_corretores_listar(date, date, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contratos_corretores_listar(date, date, uuid, boolean) TO authenticated;

-- 4) Salvar data/prazo (legado): mesma assinatura e guarda; preserva percentual/prazo final ---------------
-- Mudanças: (null, null) limpa só data/prazo (a linha fica se houver percentual); data nova depois do prazo
-- final já gravado = recusado 22023 (antes de qualquer efeito).
CREATE OR REPLACE FUNCTION public.contrato_corretor_salvar(_user uuid, _data date, _prazo smallint)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  _uid uuid := auth.uid();
  _org uuid := public.current_org_id();
  _tinha boolean;
  _prazo_final date;
BEGIN
  IF _uid IS NULL OR _org IS NULL
     OR NOT public.has_any_role(_uid, ARRAY['admin', 'super_admin']::public.app_role[]) THEN
    RAISE EXCEPTION 'Sem permissao para editar o contrato' USING ERRCODE = '42501';
  END IF;
  IF _user IS NULL OR NOT EXISTS (SELECT 1 FROM public.organization_members m
                                    JOIN public.profiles p ON p.id = m.user_id AND p.ativo IS TRUE
                                   WHERE m.organization_id = _org AND m.user_id = _user AND m.ativo) THEN
    RAISE EXCEPTION 'Pessoa fora desta imobiliaria' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_roles ur
                  WHERE ur.user_id = _user AND ur.organization_id = _org
                    AND ur.role IN ('corretor', 'gestor', 'team_leader')) THEN
    RAISE EXCEPTION 'Contrato so para corretor, gestor ou team leader desta imobiliaria' USING ERRCODE = '42501';
  END IF;

  -- Linha travada até o fim: a checagem do prazo final e a gravação veem o mesmo estado. A trava por
  -- imobiliária/pessoa vale também para a 1ª gravação (sem linha ainda); mesma chave do salvar percentual.
  PERFORM pg_advisory_xact_lock(hashtextextended('corretor_contratos:' || _org::text || ':' || _user::text, 0));
  SELECT c.data_contrato IS NOT NULL, c.prazo_final INTO _tinha, _prazo_final
    FROM public.corretor_contratos c WHERE c.organization_id = _org AND c.user_id = _user FOR UPDATE;
  _tinha := coalesce(_tinha, false);

  IF _data IS NULL AND _prazo IS NULL THEN
    IF NOT public.has_role(_uid, 'super_admin'::public.app_role) THEN
      RAISE EXCEPTION 'So o Administrador principal pode deixar o contrato pendente' USING ERRCODE = '42501';
    END IF;
    DELETE FROM public.corretor_contratos c
     WHERE c.organization_id = _org AND c.user_id = _user AND c.percentual IS NULL;
    UPDATE public.corretor_contratos c SET data_contrato = NULL, prazo_meses = NULL,
           atualizado_por = _uid, updated_at = now()
     WHERE c.organization_id = _org AND c.user_id = _user;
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
  IF _prazo_final IS NOT NULL AND _data > _prazo_final THEN
    RAISE EXCEPTION 'Data de inicio depois do prazo final' USING ERRCODE = '22023';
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

-- 5) Salvar percentual + prazo final (novo) -------------------------------------------------------------------
-- Quem edita = quem tem a permissão de criar usuário no ADM MAX (admin e super_admin da organização atual;
-- plataforma só com "Entrar como" válido, via has_any_role). Os demais: 42501 sem efeito.
-- Valores: percentual obrigatório e da lista (22023); 40/45 com prazo final = 22023; 60/70 aceitam prazo
-- vazio (pendência) ou data finita igual ou depois da data de início. Os dois valores são gravados exatamente
-- como vieram: 70 -> 40 (com prazo nulo) apaga o prazo final. Data e prazo em meses não são tocados.
CREATE OR REPLACE FUNCTION public.contrato_corretor_percentual_salvar(
  _user uuid,
  _percentual smallint,
  _prazo_final date DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  _uid uuid := auth.uid();
  _org uuid := public.current_org_id();
  _antes_pct smallint;
  _antes_prazo date;
  _data date;
BEGIN
  IF _uid IS NULL OR _org IS NULL
     OR NOT public.has_any_role(_uid, ARRAY['admin', 'super_admin']::public.app_role[]) THEN
    RAISE EXCEPTION 'Sem permissao para editar o percentual' USING ERRCODE = '42501';
  END IF;
  IF _user IS NULL OR NOT EXISTS (SELECT 1 FROM public.organization_members m
                                    JOIN public.profiles p ON p.id = m.user_id AND p.ativo IS TRUE
                                   WHERE m.organization_id = _org AND m.user_id = _user AND m.ativo) THEN
    RAISE EXCEPTION 'Pessoa fora desta imobiliaria' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_roles ur
                  WHERE ur.user_id = _user AND ur.organization_id = _org
                    AND ur.role IN ('corretor', 'gestor', 'team_leader')) THEN
    RAISE EXCEPTION 'Contrato so para corretor, gestor ou team leader desta imobiliaria' USING ERRCODE = '42501';
  END IF;

  IF _percentual IS NULL OR _percentual NOT IN (40, 45, 60, 70) THEN
    RAISE EXCEPTION 'Percentual deve ser 40, 45, 60 ou 70' USING ERRCODE = '22023';
  END IF;
  IF _percentual IN (40, 45) AND _prazo_final IS NOT NULL THEN
    RAISE EXCEPTION 'Percentual 40 ou 45 nao tem prazo final' USING ERRCODE = '22023';
  END IF;
  IF _prazo_final IS NOT NULL AND NOT isfinite(_prazo_final) THEN
    RAISE EXCEPTION 'Prazo final invalido' USING ERRCODE = '22023';
  END IF;

  -- Serializa TODAS as gravações da mesma imobiliária/pessoa, inclusive a primeira (quando ainda não existe linha
  -- para FOR UPDATE travar). Só depois lê o estado anterior: a 2ª gravação concorrente registra 60->70, não NULL->70
  -- (revisão 2 t_7729fdfd). Mesma chave em contrato_corretor_salvar.
  PERFORM pg_advisory_xact_lock(hashtextextended('corretor_contratos:' || _org::text || ':' || _user::text, 0));
  SELECT c.percentual, c.prazo_final, c.data_contrato INTO _antes_pct, _antes_prazo, _data
    FROM public.corretor_contratos c WHERE c.organization_id = _org AND c.user_id = _user FOR UPDATE;
  IF _prazo_final IS NOT NULL AND _data IS NOT NULL AND _prazo_final < _data THEN
    RAISE EXCEPTION 'Prazo final antes da data de inicio' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.corretor_contratos AS c
    (organization_id, user_id, percentual, prazo_final, criado_por, atualizado_por, created_at, updated_at)
  VALUES (_org, _user, _percentual, _prazo_final, _uid, _uid, now(), now())
  ON CONFLICT (organization_id, user_id) DO UPDATE SET
    percentual = EXCLUDED.percentual,
    prazo_final = EXCLUDED.prazo_final,
    atualizado_por = EXCLUDED.atualizado_por,
    updated_at = now();
  -- Auditoria sem datas: só percentual antes/depois e se o prazo final existia/existe.
  INSERT INTO public.activity_logs (organization_id, autor_id, sale_id, acao, payload)
  VALUES (_org, _uid, NULL, 'corretor_contrato_percentual_salvo',
          jsonb_build_object('alvo', _user, 'percentual_antes', _antes_pct, 'percentual', _percentual,
                             'tinha_prazo_final', _antes_prazo IS NOT NULL,
                             'tem_prazo_final', _prazo_final IS NOT NULL));
END $$;
REVOKE ALL ON FUNCTION public.contrato_corretor_percentual_salvar(uuid, smallint, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contrato_corretor_percentual_salvar(uuid, smallint, date) TO authenticated;
