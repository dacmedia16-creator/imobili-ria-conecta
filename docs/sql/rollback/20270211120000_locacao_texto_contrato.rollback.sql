-- Rollback da migration 20270211120000_locacao_texto_contrato (t_adc476cc). Só homologação/clone, ou produção com o
-- ok de Denis. Volta funções e CHECK ao estado anterior. Perde só o histórico NOVO de textos editados (tabela
-- locacao_minuta_textos); as minutas (PDFs) continuam: as de origem 'editada' passam a 'gerada' (mesmo modelo/versão)
-- para caber no CHECK antigo. Nenhuma minuta, documento ou locação é apagada.
BEGIN;
DROP FUNCTION IF EXISTS public.locacao_texto_guardar_gerada(uuid, text, text, text, integer, jsonb, text, jsonb);
DROP FUNCTION IF EXISTS public.locacao_texto_guardar(uuid, integer, text, text, text, jsonb, boolean, boolean);
DROP FUNCTION IF EXISTS public.locacao_texto_regerar(uuid, jsonb, integer, text, integer, text, jsonb);
DROP FUNCTION IF EXISTS public.locacao_texto_rascunho_salvar(uuid, jsonb, integer, text, integer, text, jsonb, boolean);
DROP FUNCTION IF EXISTS public.locacao_texto_ler(uuid, uuid);
DROP FUNCTION IF EXISTS public.locacao_texto_modelo_ok(public.locacoes, text, integer);
DROP FUNCTION IF EXISTS public.locacao_texto_trava_alterada(public.locacoes, text, jsonb);
DROP FUNCTION IF EXISTS public.locacao_texto_marcadores(jsonb);
DROP FUNCTION IF EXISTS public.locacao_texto_blocos_faltando(text, jsonb);
DROP FUNCTION IF EXISTS public.locacao_texto_validar(jsonb);
DROP FUNCTION IF EXISTS public.locacao_texto_linhas(jsonb);
DROP FUNCTION IF EXISTS public.locacao_texto_paragrafos(jsonb);
DROP FUNCTION IF EXISTS public.locacao_minuta_registrar(uuid, text, text, text, text, integer, uuid);
UPDATE public.locacao_minutas SET origem = 'gerada' WHERE origem = 'editada';
ALTER TABLE public.locacao_minutas DROP CONSTRAINT IF EXISTS locacao_minutas_origem_check;
ALTER TABLE public.locacao_minutas ADD CONSTRAINT locacao_minutas_origem_check CHECK (origem IN ('anexo', 'gerada', 'externa'));
ALTER TABLE public.locacao_minutas DROP COLUMN IF EXISTS texto_id;
DROP TABLE IF EXISTS public.locacao_minuta_textos;
DROP FUNCTION IF EXISTS public.locacao_texto_confere_rev(uuid, integer);
DROP FUNCTION IF EXISTS public.locacao_minuta_textos_rev_trg();
DROP FUNCTION IF EXISTS public.locacao_texto_rev(uuid);

-- locacao_minuta_registrar exatamente como em 20261217130000_locacao_intermediacao_financeiro.sql (6 parâmetros).
CREATE OR REPLACE FUNCTION public.locacao_minuta_registrar(_id uuid, _path text, _nome text, _origem text,
  _modelo_chave text DEFAULT NULL, _modelo_versao integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _l public.locacoes := public.locacao_pega(_id); _m jsonb; _v integer; _o text; _nm text; _novo uuid;
  _mod public.locacao_modelos;
BEGIN
  PERFORM public.locacao_exige(_l, ARRAY['minuta'], 'contratos');
  IF _origem IS NULL OR _origem NOT IN ('anexo', 'gerada') THEN
    RAISE EXCEPTION 'Origem inválida.' USING ERRCODE = '22023';
  END IF;
  IF _path IS NULL OR _path !~ ('^' || _l.organization_id::text || '/' || _l.id::text || '/minutas/[0-9a-f-]{36}[.](pdf|doc|docx)$')
     OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'locacao-documentos' AND o.name = _path) THEN
    RAISE EXCEPTION 'Arquivo da minuta não encontrado.' USING ERRCODE = '22023';
  END IF;
  IF _origem = 'gerada' THEN
    IF _path !~ '[.]pdf$' OR NOT public.locacao_modelo_garantia_ok(_l.garantia, _modelo_chave)
      OR _l.sem_administracao IS DISTINCT FROM (_modelo_chave LIKE '%_intermediacao') THEN
      RAISE EXCEPTION 'Esta garantia não tem modelo para gerar a minuta (PDF): anexe a minuta feita por fora.' USING ERRCODE = '22023';
    END IF;
    _mod := public.locacao_modelo_atual(_l.organization_id, _modelo_chave);
    IF _modelo_versao IS DISTINCT FROM (CASE WHEN _mod.organization_id IS NULL THEN 0 ELSE _mod.versao END) THEN
      RAISE EXCEPTION 'O modelo de contrato mudou enquanto você montava: recarregue e gere de novo.' USING ERRCODE = '22023';
    END IF;
  ELSIF _modelo_chave IS NOT NULL OR _modelo_versao IS NOT NULL THEN
    RAISE EXCEPTION 'Origem inválida.' USING ERRCODE = '22023';
  END IF;
  -- Tipo real gravado no storage tem de bater com a extensão (o navegador declara o tipo no upload).
  IF (SELECT o.metadata->>'mimetype' FROM storage.objects o WHERE o.bucket_id = 'locacao-documentos' AND o.name = _path)
     IS DISTINCT FROM (CASE WHEN _path LIKE '%.pdf' THEN 'application/pdf'
       WHEN _path LIKE '%.doc' THEN 'application/msword'
       ELSE 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' END) THEN
    RAISE EXCEPTION 'O tipo do arquivo não confere com a extensão (envie PDF ou Word).' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.locacao_minutas WHERE storage_path = _path) THEN
    RAISE EXCEPTION 'Arquivo já registrado.' USING ERRCODE = '22023';
  END IF;
  _m := _l.minuta;
  _o := CASE WHEN coalesce((_m->>'externa')::boolean, false) AND _origem = 'anexo' THEN 'externa' ELSE _origem END;
  _nm := left(coalesce(nullif(btrim(_nome), ''), 'minuta'), 200);
  -- A locação está travada (FOR UPDATE em locacao_pega): duas gravações seguidas não pegam o mesmo número.
  SELECT coalesce(max(versao), 0) + 1 INTO _v FROM public.locacao_minutas WHERE locacao_id = _l.id;
  INSERT INTO public.locacao_minutas (organization_id, locacao_id, versao, origem, storage_path, nome_arquivo, enviado_por,
    modelo_chave, modelo_versao)
  VALUES (_l.organization_id, _l.id, _v, _o, _path, _nm, auth.uid(), CASE WHEN _o = 'gerada' THEN _modelo_chave END,
    CASE WHEN _o = 'gerada' THEN _modelo_versao END) RETURNING id INTO _novo;
  PERFORM public.locacao_evento(_l, 'contratos', 'Minuta v' || _v || ' '
    || CASE _o WHEN 'gerada' THEN 'gerada pelo modelo "' || _mod.titulo || '" (texto '
         || CASE WHEN _modelo_versao = 0 THEN 'padrão' ELSE 'v' || _modelo_versao END || ') e guardada' WHEN 'externa' THEN 'de outra RE/MAX anexada'
       ELSE 'anexada' END || ' (' || _nm || ')');
  -- Versão nova depois do envio: volta a "elaborando" para o corretor conferir a versão nova.
  IF coalesce(_m->>'estado', '') IN ('', 'com_corretor', 'aprovada') THEN
    IF _m->>'estado' IN ('com_corretor', 'aprovada') THEN
      PERFORM public.locacao_evento(_l, 'contratos', 'Minuta volta a "elaborando": a versão v' || _v
        || ' ainda não foi enviada ao corretor');
    END IF;
    _m := _m || jsonb_build_object('estado', 'elaborando');
    UPDATE public.locacoes SET minuta = _m, atualizado_em = now() WHERE id = _l.id;
  ELSE
    UPDATE public.locacoes SET atualizado_em = now() WHERE id = _l.id;
  END IF;
  RETURN jsonb_build_object('id', _novo, 'versao', _v);
END $$;
REVOKE ALL ON FUNCTION public.locacao_minuta_registrar(uuid, text, text, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.locacao_minuta_registrar(uuid, text, text, text, text, integer) TO authenticated;
COMMIT;
