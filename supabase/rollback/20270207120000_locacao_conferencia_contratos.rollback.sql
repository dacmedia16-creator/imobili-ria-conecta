-- Desfaz 20270207120000_locacao_conferencia_contratos (t_fbd19cab). Volta ao texto de PRODUÇÃO lido em 03/12/2026 (md5 pg_get_functiondef):
--   locacao_gestora_decidir = ee604792da2efb23316c7d692fc58b4d
--   locacao_trg_avisos = e4b6a699be5c13056b74f3929c770a3d
--   locacao_morador_pode = ce57330909c323dbeb1feb1d90b099f7
-- e apaga a função auxiliar locacao_papel_decisao. Nenhum dado é alterado (a migration também não altera).
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.locacao_gestora_decidir(_id uuid, _aprovar boolean, _motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _l public.locacoes := public.locacao_pega(_id); _m text := nullif(btrim(coalesce(_motivo, '')), '');
  _c public.locacao_config;
BEGIN
  PERFORM public.locacao_exige(_l, ARRAY['aprovacao', 'conferencia'], 'gestora');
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
      PERFORM public.locacao_evento(_l, 'gestora', 'Documentação conferida — enviada ao setor de contratos');
    ELSE
      _l := public.locacao_mover(_id, 'documentacao', true, left(_m, 500));
      PERFORM public.locacao_evento(_l, 'gestora', 'Documentação DEVOLVIDA: ' || _m);
    END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'etapa', _l.etapa, 'situacao', _l.situacao);
END $function$;
REVOKE ALL ON FUNCTION public.locacao_gestora_decidir(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.locacao_gestora_decidir(uuid, boolean, text) TO authenticated;
CREATE OR REPLACE FUNCTION public.locacao_trg_avisos()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
        ELSE 'Documentação devolvida pela gestora: ' END || coalesce(NEW.motivo_devolucao, '');
    ELSE
      RETURN NULL;
    END IF;
    PERFORM public.locacao_aviso_novo(NEW, _ev,
      NEW.id::text || ':' || _ev || ':' || txid_current()::text || ':' || md5(_txt), _txt);
  EXCEPTION WHEN others THEN
    RAISE WARNING 'locacao_trg_avisos: % %', SQLSTATE, SQLERRM; -- aviso nunca trava a ação de quem clicou
  END;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public.locacao_trg_avisos() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.locacao_morador_pode(_l locacoes)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT coalesce(auth.uid() IS NOT NULL AND _l.organization_id = public.current_org_id() AND (
    _l.corretor_id = auth.uid() OR public.locacao_eh_gerencia(auth.uid())
    OR EXISTS (SELECT 1 FROM public.locacao_papeis p WHERE p.organization_id = _l.organization_id
                AND p.user_id = auth.uid() AND p.papel = 'gestora')), false)
$function$;
REVOKE ALL ON FUNCTION public.locacao_morador_pode(public.locacoes) FROM PUBLIC, anon, authenticated;
DROP FUNCTION IF EXISTS public.locacao_papel_decisao(text);
COMMIT;
