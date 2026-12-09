-- Rollback da 20270415120000_corretor_contratos_inicio_sem_meses (t_070d6985).
-- Volta EXATAMENTE ao estado da 20270328160000 (já em produção):
--   1) linhas que só esta migration permite (data de início SEM prazo em meses): a data de início volta a vazio
--      (dado introduzido por esta migration; percentual e prazo final ficam). Se a linha ficar sem nenhum dado
--      (sem percentual), ela é apagada, como a 20270328160000 exige (corretor_contratos_algum_dado).
--      Linhas com data + meses, ou sem data, não mudam.
--   2) corretor_contratos_data_prazo_juntos volta a "data e meses juntos ou nenhum";
--   3) contrato_corretor_salvar volta ao texto LITERAL da 20270328160000 (copiado do arquivo; mesmo search_path,
--      volatilidade e SECURITY DEFINER).
-- Auditoria em activity_logs fica (histórico). Idempotente. Ensaiado em
-- supabase/tests/run-corretor-contratos-inicio-sem-meses.sh com linhas da v2 e desta migration (md5 antes/depois).
UPDATE public.corretor_contratos SET data_contrato = NULL, updated_at = now()
 WHERE data_contrato IS NOT NULL AND prazo_meses IS NULL AND percentual IS NOT NULL;
DELETE FROM public.corretor_contratos WHERE data_contrato IS NOT NULL AND prazo_meses IS NULL;
ALTER TABLE public.corretor_contratos DROP CONSTRAINT IF EXISTS corretor_contratos_data_prazo_juntos;
ALTER TABLE public.corretor_contratos ADD CONSTRAINT corretor_contratos_data_prazo_juntos
  CHECK ((data_contrato IS NULL) = (prazo_meses IS NULL));

-- Corpo literal da 20270328160000 (seção 4):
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
