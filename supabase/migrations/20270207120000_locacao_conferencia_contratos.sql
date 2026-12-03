-- Locação: a etapa "Conferência" passa da gestora para o setor de contratos (t_fbd19cab, decisão de Denis em 03/12).
-- • Aprovação gestora (pré-análise) NÃO muda.
-- • Na Conferência, quem aprova (segue para a Minuta) ou devolve ao corretor (motivo obrigatório, volta à Documentação)
--   passa a ser o papel `contratos` (admin/super_admin continuam podendo, como em todo papel: locacao_tem_papel).
-- • A gestora continua VENDO a locação e os documentos (locacao_pode_ver/locacao_morador_pode não mudam para ela);
--   só perde a ação na Conferência.
-- • O setor de contratos passa a ver a ficha de moradores e as cópias de RG deles (antes só corretor, gerência e
--   gestora), porque agora é ele quem confere esses documentos.
-- • Aviso WhatsApp de "documentação devolvida" passa a dizer "pelo setor de contratos".
-- Nenhum dado é alterado: locações que já estão na Conferência passam a ser do setor de contratos pela própria regra.
-- Base: texto de PRODUÇÃO lido em 03/12/2026 (md5 pg_get_functiondef: gestora_decidir ee604792…, trg_avisos e4b6a699…,
-- morador_pode ce573309…). Reversão: supabase/rollback/20270207120000_locacao_conferencia_contratos.rollback.sql.
BEGIN;

-- Papel que decide cada etapa de decisão. Espelho de papelQueDecide() em src/lib/locacao.ts (o teste confere).
CREATE FUNCTION public.locacao_papel_decisao(_etapa text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT CASE _etapa WHEN 'aprovacao' THEN 'gestora' WHEN 'conferencia' THEN 'contratos' END
$$;
REVOKE ALL ON FUNCTION public.locacao_papel_decisao(text) FROM PUBLIC, anon, authenticated;

-- Mesma RPC de hoje (o site continua chamando locacao_gestora_decidir); muda só QUEM pode decidir a Conferência e o
-- papel registrado no histórico dela.
CREATE OR REPLACE FUNCTION public.locacao_gestora_decidir(_id uuid, _aprovar boolean, _motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE _l public.locacoes := public.locacao_pega(_id); _m text := nullif(btrim(coalesce(_motivo, '')), '');
  _c public.locacao_config;
BEGIN
  PERFORM public.locacao_exige(_l, ARRAY['aprovacao', 'conferencia'], public.locacao_papel_decisao(_l.etapa));
  IF _aprovar IS NULL THEN RAISE EXCEPTION 'Decisão inválida' USING ERRCODE = '22023'; END IF;
  IF NOT _aprovar AND (_m IS NULL OR length(_m) < 5) THEN
    RAISE EXCEPTION 'Informe o motivo para reprovar ou devolver.' USING ERRCODE = '22023';
  END IF;
  IF _l.etapa = 'aprovacao' THEN
    IF _aprovar THEN
      _l := public.locacao_mover(_id, 'documentacao', false, NULL);
      PERFORM public.locacao_evento(_l, 'gestora', 'Pré-análise APROVADA');
    ELSE
      _c := public.locacao_cfg(_l.organization_id);
      IF _c.reprovada_volta_ao_corretor THEN
        _l := public.locacao_mover(_id, 'pre_analise', true, left(_m, 500));
        PERFORM public.locacao_evento(_l, 'gestora', 'Pré-análise REPROVADA: ' || _m);
      ELSE
        UPDATE public.locacoes SET situacao = 'encerrada', motivo_devolucao = left(_m, 500), atualizado_em = now()
         WHERE id = _id RETURNING * INTO _l;
        PERFORM public.locacao_evento(_l, 'gestora', 'Pré-análise REPROVADA e locação encerrada: ' || _m);
      END IF;
    END IF;
  ELSE
    IF _aprovar THEN
      IF cardinality(public.locacao_docs_faltando(_l)) > 0 THEN
        RAISE EXCEPTION 'Ainda há documento pendente.' USING ERRCODE = '22023';
      END IF;
      UPDATE public.locacoes SET minuta = jsonb_build_object('estado', 'elaborando', 'externa', false) WHERE id = _id;
      _l := public.locacao_mover(_id, 'minuta', false, NULL);
      PERFORM public.locacao_evento(_l, 'contratos', 'Documentação conferida pelo setor de contratos — segue para a Minuta');
    ELSE
      _l := public.locacao_mover(_id, 'documentacao', true, left(_m, 500));
      PERFORM public.locacao_evento(_l, 'contratos', 'Documentação DEVOLVIDA: ' || _m);
    END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'etapa', _l.etapa, 'situacao', _l.situacao);
END $$;
REVOKE ALL ON FUNCTION public.locacao_gestora_decidir(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.locacao_gestora_decidir(uuid, boolean, text) TO authenticated;

-- Aviso ao corretor: só muda o texto da documentação devolvida (quem devolve agora é o setor de contratos).
CREATE OR REPLACE FUNCTION public.locacao_trg_avisos()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE _m jsonb := NEW.minuta; _o jsonb := OLD.minuta; _ev text; _txt text;
BEGIN
  BEGIN
    IF _m->>'estado' = 'com_corretor' AND (_o->>'estado' IS DISTINCT FROM 'com_corretor'
       OR _o->>'versao_enviada' IS DISTINCT FROM _m->>'versao_enviada') THEN
      _ev := 'minuta_enviada';
      _txt := 'Minuta' || coalesce(' v' || (_m->>'versao_enviada'), '') || ' pronta para você conferir e dar o de acordo.';
    ELSIF _m->>'estado' = 'pendencia' AND (_o->>'estado' IS DISTINCT FROM 'pendencia'
       OR _o->>'pendencia' IS DISTINCT FROM _m->>'pendencia') THEN
      _ev := 'pendencia'; _txt := 'Pendência para você resolver: ' || coalesce(_m->>'pendencia', '');
    ELSIF _m->>'estado' = 'ajuste' AND (_o->>'estado' IS DISTINCT FROM 'ajuste'
       OR _o->>'ajuste_motivo' IS DISTINCT FROM _m->>'ajuste_motivo') THEN
      _ev := 'ajuste'; _txt := 'Minuta em ajuste: ' || coalesce(_m->>'ajuste_motivo', '');
    ELSIF NEW.devolvida AND NEW.etapa IN ('pre_analise', 'documentacao') AND (NOT OLD.devolvida
       OR OLD.etapa IS DISTINCT FROM NEW.etapa OR OLD.motivo_devolucao IS DISTINCT FROM NEW.motivo_devolucao) THEN
      _ev := 'devolvida';
      _txt := CASE WHEN NEW.etapa = 'pre_analise' THEN 'Pré-análise devolvida pela gestora: '
        ELSE 'Documentação devolvida pelo setor de contratos: ' END || coalesce(NEW.motivo_devolucao, '');
    ELSE
      RETURN NULL;
    END IF;
    PERFORM public.locacao_aviso_novo(NEW, _ev,
      NEW.id::text || ':' || _ev || ':' || txid_current()::text || ':' || md5(_txt), _txt);
  EXCEPTION WHEN others THEN
    RAISE WARNING 'locacao_trg_avisos: % %', SQLSTATE, SQLERRM; -- aviso nunca trava a ação de quem clicou
  END;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.locacao_trg_avisos() FROM PUBLIC, anon, authenticated;

-- Ficha de moradores e cópias de RG: o setor de contratos passa a ver (é quem confere); gestora continua vendo.
CREATE OR REPLACE FUNCTION public.locacao_morador_pode(_l public.locacoes)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  SELECT coalesce(auth.uid() IS NOT NULL AND _l.organization_id = public.current_org_id() AND (
    _l.corretor_id = auth.uid() OR public.locacao_eh_gerencia(auth.uid())
    OR EXISTS (SELECT 1 FROM public.locacao_papeis p WHERE p.organization_id = _l.organization_id
                AND p.user_id = auth.uid() AND p.papel IN ('gestora', 'contratos'))), false)
$$;
REVOKE ALL ON FUNCTION public.locacao_morador_pode(public.locacoes) FROM PUBLIC, anon, authenticated;

COMMIT;
