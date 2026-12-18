-- Rollback de 20270522120000_locacao_dados_bancarios.sql (t_d4dc2208).
-- ATENÇÃO: apaga os dados bancários já digitados (a tabela é removida). Arquivos anexados ao item não são tocados:
-- depois do rollback o item volta a ser só anexo e conta como entregue apenas com arquivo.
BEGIN;

-- 1) Funções do checklist voltam ao texto de 20270210120000_locacao_troca_garantia.sql.
CREATE OR REPLACE FUNCTION public.locacao_docs_faltando(_l public.locacoes) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce(array_agg(i ORDER BY n), ARRAY[]::text[])
    FROM unnest(public.locacao_checklist_l(_l)) WITH ORDINALITY AS t(i, n)
   WHERE NOT public.locacao_doc_opcional(t.i)
     AND NOT EXISTS (SELECT 1 FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.item = t.i
                        AND d.removido_em IS NULL AND d.arquivado_troca_id IS NULL)
$$;

CREATE OR REPLACE FUNCTION public.locacao_partes_json(_l locacoes)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object('parte', p.parte, 'grupo', p.grupo, 'rotulo', p.rotulo,
      'itens', (SELECT coalesce(jsonb_agg(jsonb_build_object('item', i.x, 'obrigatorio', NOT public.locacao_doc_opcional(i.x),
          'entregue', EXISTS (SELECT 1 FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.item = i.x
                                AND d.removido_em IS NULL AND d.arquivado_troca_id IS NULL)) ORDER BY i.n), '[]'::jsonb)
        -- t_2e01a599: mesma lista do checklist (item "(se casado)" só para parte casada/união estável).
        FROM unnest(public.locacao_docs_parte(_l, p.parte, p.grupo)
          || CASE WHEN p.parte = 'locatario' THEN public.locacao_morador_itens(_l) ELSE ARRAY[]::text[] END)
          WITH ORDINALITY i(x, n)))
    ORDER BY p.ordem), '[]'::jsonb)
    FROM public.locacao_partes(_l) p
$function$;

CREATE OR REPLACE FUNCTION public.locacao_docs_completos_em(_l public.locacoes) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.locacao_link_modos m WHERE m.locacao_id = _l.id AND m.modo = 'cliente')
    THEN CASE WHEN _l.etapa <> 'documentacao' AND cardinality(public.locacao_docs_faltando(_l)) = 0
      THEN coalesce(_l.docs_completos_em, now()) END
    ELSE CASE WHEN cardinality(public.locacao_docs_faltando(_l)) = 0 THEN coalesce(
    (SELECT max(primeiro) FROM (SELECT min(d.enviado_em) AS primeiro FROM public.locacao_documentos d
      WHERE d.locacao_id = _l.id AND d.removido_em IS NULL AND d.arquivado_troca_id IS NULL AND NOT public.locacao_doc_opcional(d.item)
        AND d.item = ANY (public.locacao_checklist_l(_l)) GROUP BY d.item) s),
    _l.docs_completos_em, _l.criado_em) END END
$$;
REVOKE ALL ON FUNCTION public.locacao_docs_completos_em(public.locacoes) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.locacao_docs_completos_em(public.locacoes) TO service_role;

-- 2) RPCs, auxiliares, grafo do ciclo e tabela.
DROP FUNCTION IF EXISTS public.locacao_dados_bancarios_salvar(uuid, jsonb);
DROP FUNCTION IF EXISTS public.locacao_dados_bancarios_ver(uuid);
DROP FUNCTION IF EXISTS public.locacao_dados_bancarios_ok(public.locacoes);
DROP FUNCTION IF EXISTS public.locacao_item_dados_bancarios();
DELETE FROM loc_ciclo.grafo WHERE rel = 'public.locacao_dados_bancarios'::regclass;
DROP TABLE IF EXISTS public.locacao_dados_bancarios;

COMMIT;
