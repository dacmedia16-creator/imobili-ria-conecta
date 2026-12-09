-- Contrato do corretor v2 (F2, cartão t_070d6985): data de início gravável SEM o prazo legado em meses.
-- Decisão do MAX Principal em 09/12/2026 (regra de Denis): "preencher a data de início e deixar o prazo final para
-- preencher manual". O prazo em meses deixa de ser obrigatório ao completar o início, em qualquer percentual.
-- Nunca inventar meses.
--
-- MÍNIMA e ADITIVA sobre a 20270328160000 (já em produção). Nenhuma linha existente muda (sem UPDATE em dados):
--   1) corretor_contratos_data_prazo_juntos: antes "data e meses juntos ou nenhum"; agora "meses só com data".
--      Toda linha válida antes continua válida (a regra nova é mais fraca).
--   2) contrato_corretor_salvar(uuid, date, smallint): mesma assinatura, mesma guarda (admin/super_admin da
--      organização atual), mesmas recusas. Única mudança: (_data preenchida, _prazo NULL) passa a gravar só a
--      data de início e MANTÉM os meses que a linha já tinha (NULL se não tinha). Chamadas da v1 (data + meses) e
--      (NULL, NULL) = apagar (só super_admin) seguem idênticas. (NULL, meses) continua 22023.
-- Leitores: contrato_proxima_renovacao(data, NULL) já devolve NULL (sem renovação); "pendente" = sem data, igual.
--
-- Rollback: supabase/rollback/20270415120000_corretor_contratos_inicio_sem_meses.sql.
-- Sem BEGIN/COMMIT próprios: o teste a inclui numa transação desfeita. Idempotente.

ALTER TABLE public.corretor_contratos DROP CONSTRAINT IF EXISTS corretor_contratos_data_prazo_juntos;
ALTER TABLE public.corretor_contratos ADD CONSTRAINT corretor_contratos_data_prazo_juntos
  CHECK (prazo_meses IS NULL OR data_contrato IS NOT NULL);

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

  -- Meses sem data continua recusado; data sem meses agora é aceita (início sem prazo em meses).
  IF _data IS NULL THEN
    RAISE EXCEPTION 'Informe a data do contrato' USING ERRCODE = '22023';
  END IF;
  IF NOT isfinite(_data) THEN
    RAISE EXCEPTION 'Data do contrato invalida' USING ERRCODE = '22023';
  END IF;
  IF _prazo IS NOT NULL AND (_prazo < 1 OR _prazo > 120) THEN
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
    -- _prazo NULL = "não informado": mantém os meses que já existiam (nunca inventa, nunca apaga).
    prazo_meses = coalesce(EXCLUDED.prazo_meses, c.prazo_meses),
    atualizado_por = EXCLUDED.atualizado_por,
    updated_at = now();
  INSERT INTO public.activity_logs (organization_id, autor_id, sale_id, acao, payload)
  VALUES (_org, _uid, NULL, 'corretor_contrato_salvo',
          jsonb_build_object('alvo', _user, 'tinha_contrato', _tinha, 'prazo_meses', _prazo));
END $$;
REVOKE ALL ON FUNCTION public.contrato_corretor_salvar(uuid, date, smallint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contrato_corretor_salvar(uuid, date, smallint) TO authenticated;
