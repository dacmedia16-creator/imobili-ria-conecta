-- Rollback de 20270523120000_locacao_link_avisa_nao_aceitos.sql (t_97233feb): troca inversa nas 2 funções, a partir da
-- definição VIGENTE (GRANTs e search_path intactos). Só funções, sem perda de dado. Idempotente: função que já está no
-- texto antigo é ignorada.
DO $rb$
DECLARE
  _t record;
  _def text;
BEGIN
  FOR _t IN
    SELECT * FROM (VALUES
      ('public.locacao_pre_link_ler(text,text)'::regprocedure,
       $a$    'arquivos', (SELECT coalesce(jsonb_agg(a.nome ORDER BY a.registrado_em), '[]'::jsonb)$a$,
       $b$    -- t_97233feb: quantos arquivos o corretor já anexou no item (ativos) e, depois do envio, o que não coube no limite.
    'ja_anexados', CASE WHEN _k.parte = 'locatario' THEN coalesce(public.locacao_pre_renda_ativos(_l), 0)
      ELSE (SELECT count(*)::integer FROM public.locacao_documentos d WHERE d.locacao_id = _l.id
        AND d.item = public.locacao_pre_item_matricula(_l) AND d.removido_em IS NULL) END,
    'nao_aceitos', CASE WHEN _k.status = 'enviado'
        AND CASE WHEN _k.parte = 'locatario' THEN public.locacao_pre_item_renda(_l) ELSE public.locacao_pre_item_matricula(_l) END IS NOT NULL
      THEN (SELECT coalesce(jsonb_agg(left(coalesce(nullif(btrim(a.nome), ''), 'arquivo'), 200) ORDER BY a.registrado_em, a.path), '[]'::jsonb)
        FROM public.locacao_pre_link_arquivos a WHERE a.link_id = _k.id AND a.registrado_em IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.storage_path = a.path
           AND d.item = CASE WHEN _k.parte = 'locatario' THEN public.locacao_pre_item_renda(_l)
             ELSE public.locacao_pre_item_matricula(_l) END))
      ELSE '[]'::jsonb END,
    'arquivos', (SELECT coalesce(jsonb_agg(a.nome ORDER BY a.registrado_em), '[]'::jsonb)$b$),
      ('public.locacao_pre_link_enviar(text,text)'::regprocedure,
       $a$  UPDATE public.locacao_pre_links SET status = 'enviado', enviado_em = now() WHERE id = _k.id;
  PERFORM public.locacao_evento(_l, 'corretor', 'Link do cliente: ' || CASE _k.parte WHEN 'locatario' THEN 'locatário'
    ELSE 'fiador' END || ' enviou os dados da pré-aprovação');
  RETURN jsonb_build_object('ok', true);$a$,
       $b$  -- t_97233feb: o que ficou de fora do limite de 3 (nomes só no retorno; o evento leva apenas a contagem).
  IF _item IS NOT NULL THEN
    _nao := ARRAY(SELECT left(coalesce(nullif(btrim(a.nome), ''), 'arquivo'), 200)
      FROM public.locacao_pre_link_arquivos a WHERE a.link_id = _k.id AND a.registrado_em IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.storage_path = a.path AND d.item = _item)
      ORDER BY a.registrado_em, a.path);
    _aceitos := (SELECT count(*)::integer FROM public.locacao_pre_link_arquivos a WHERE a.link_id = _k.id AND a.registrado_em IS NOT NULL)
      - cardinality(_nao);
  END IF;
  UPDATE public.locacao_pre_links SET status = 'enviado', enviado_em = now() WHERE id = _k.id;
  PERFORM public.locacao_evento(_l, 'corretor', 'Link do cliente: ' || CASE _k.parte WHEN 'locatario' THEN 'locatário'
    ELSE 'fiador' END || ' enviou os dados da pré-aprovação'
    || CASE WHEN cardinality(_nao) > 0 THEN ' (' || cardinality(_nao) || ' arquivo(s) não couberam no limite)' ELSE '' END);
  RETURN jsonb_build_object('ok', true, 'aceitos', _aceitos, 'nao_aceitos', to_jsonb(_nao));$b$),
  -- a declaração sai por último: o trecho acima ainda usa _nao.
      ('public.locacao_pre_link_enviar(text,text)'::regprocedure,
       $a$_item text; _f text[];$a$,
       $b$_item text; _f text[]; _nao text[] := ARRAY[]::text[]; _aceitos integer := 0;$b$)
    ) v(fn, antigo, novo)
  LOOP
    _def := pg_get_functiondef(_t.fn);
    CONTINUE WHEN position(_t.novo IN _def) = 0;  -- já no texto antigo: não faz nada
    IF (length(_def) - length(replace(_def, _t.novo, ''))) <> length(_t.novo) THEN
      RAISE EXCEPTION 'Definição vigente inesperada em %: trecho não encontrado exatamente uma vez.', _t.fn;
    END IF;
    EXECUTE replace(_def, _t.novo, _t.antigo);
  END LOOP;
END
$rb$;
