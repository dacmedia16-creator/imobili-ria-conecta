-- t_97233feb: Locação — o link do cliente avisa quando os arquivos de renda/matrícula não cabem no limite de 3.
--   * locacao_pre_link_ler: acrescenta 'ja_anexados' (arquivos ATIVOS que o corretor já tem no item) e 'nao_aceitos'
--     (só nomes, sem path: arquivos do link que não viraram documento da locação; só depois de 'enviado', senão []).
--   * locacao_pre_link_enviar: o retorno ok acrescenta 'aceitos' (int) e 'nao_aceitos' (nomes). O INSERT/ORDER BY/LIMIT
--     NÃO muda: o que ficou de fora é calculado DEPOIS dele, comparando com o que realmente virou documento. O evento só
--     ganha "(N arquivo(s) não couberam no limite)" quando houve descarte; nomes não vão para locacao_eventos.
-- Método (igual ao da 20270521120000): parte da definição VIGENTE no banco (pg_get_functiondef) e troca só o trecho
-- necessário; GRANT/REVOKE e search_path='' ficam intactos. Cada troca confere que o trecho existe uma única vez; se a
-- função vigente for outra, a migration aborta sem mudar nada. Reaplicar não faz nada.
-- Rollback: supabase/rollback/20270523120000_locacao_link_avisa_nao_aceitos.rollback.sql (troca inversa).
DO $mig$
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
       $a$_item text; _f text[];$a$,
       $b$_item text; _f text[]; _nao text[] := ARRAY[]::text[]; _aceitos integer := 0;$b$),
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
  RETURN jsonb_build_object('ok', true, 'aceitos', _aceitos, 'nao_aceitos', to_jsonb(_nao));$b$)
    ) v(fn, velho, novo)
  LOOP
    _def := pg_get_functiondef(_t.fn);
    CONTINUE WHEN position(_t.novo IN _def) > 0;  -- já aplicada: não faz nada
    IF (length(_def) - length(replace(_def, _t.velho, ''))) <> length(_t.velho) THEN
      RAISE EXCEPTION 'Definição vigente inesperada em %: trecho não encontrado exatamente uma vez.', _t.fn;
    END IF;
    EXECUTE replace(_def, _t.velho, _t.novo);
  END LOOP;
END
$mig$;
