-- Desfaz 20270529120000_locacao_imovel_locado_anexos (t_c88381bb). Troca os trechos de volta sobre o texto vigente (mesma
-- conferência de "exatamente uma vez") e remove as 2 funções novas. Nenhum dado é alterado: valores imv_vaga_* e arquivos
-- "Foto da conta ..." já gravados ficam onde estão (deixam de ser aceitos/pedidos).
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE FUNCTION pg_temp.troca(_f regprocedure, _a text, _b text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE _d text := pg_get_functiondef(_f);
BEGIN
  IF (length(_d) - length(replace(_d, _a, ''))) <> length(_a) THEN
    RAISE EXCEPTION 'trecho nao encontrado exatamente uma vez em %', _f;
  END IF;
  EXECUTE replace(_d, _a, _b);
END $$;

SELECT pg_temp.troca('public.locacao_link_ler(text,text)'::regprocedure,
  $b$jsonb_build_object('ok', true, 'parte', _k.parte, 'imovel_tipo', CASE WHEN _k.parte = 'proprietario' THEN _l.imovel_tipo END,$b$,
  $a$jsonb_build_object('ok', true, 'parte', _k.parte,$a$);
SELECT pg_temp.troca('public.locacao_link_ler(text,text)'::regprocedure,
  $b$FROM unnest(public.locacao_link_itens_extra(_l, _k.parte) || public.locacao_docs_grupo($b$, $a$FROM unnest(public.locacao_docs_grupo($a$);
SELECT pg_temp.troca('public.locacao_link_preparar(text,text,text,text)'::regprocedure,
  $b$OR NOT (_item = ANY(public.locacao_link_itens_extra(_l, _k.parte) || public.locacao_docs_grupo($b$, $a$OR NOT (_item = ANY(public.locacao_docs_grupo($a$);
SELECT pg_temp.troca('public.locacao_link_salvar(text,text,jsonb)'::regprocedure,
  $b$WHEN 'proprietario' THEN '^(prop_|prop_conj_|imv_)'$b$, $a$WHEN 'proprietario' THEN '^(prop_|prop_conj_)'$a$);
SELECT pg_temp.troca('public.locacao_partes(public.locacoes)'::regprocedure,
  $b$    AND (v.ordem <> 5 OR public.locacao_tem_gas(_l))
    AND (v.ordem <> 6 OR cardinality(public.locacao_imovel_fotos(_l)) > 0)$b$,
  $a$    AND (v.ordem <> 5 OR public.locacao_tem_gas(_l))$a$);
SELECT pg_temp.troca('public.locacao_partes(public.locacoes)'::regprocedure,
  $b$    (5, 'gas', 'gas', 'Gás'),
    (6, 'imovel', 'imovel', 'Imóvel (contas)')$b$, $a$    (5, 'gas', 'gas', 'Gás')$a$);
SELECT pg_temp.troca('public.locacao_docs_parte(public.locacoes,text,text)'::regprocedure,
  $b$(CASE WHEN _grupo = 'imovel' THEN public.locacao_imovel_fotos(_l) ELSE public.locacao_docs_grupo(_l.organization_id, _grupo) END)$b$,
  $a$public.locacao_docs_grupo(_l.organization_id, _grupo)$a$);
SELECT pg_temp.troca('public.locacao_contrato_faltando(public.locacoes)'::regprocedure,
  $b$  -- t_c88381bb: vaga detalhada (só com vaga, e quando os dados do contrato são exigidos).
  IF public.locacao_exige_contrato(_l) AND btrim(coalesce(_v->>'imv_vagas', '')) <> ''
     AND lower(btrim(_v->>'imv_vagas')) <> 'não possui' THEN
    IF coalesce(_v->>'imv_vaga_cobertura', '') NOT IN ('coberta', 'descoberta') THEN
      _f := array_append(_f, 'informe se a vaga é coberta ou descoberta');
    END IF;
    IF coalesce(_v->>'imv_vaga_uso', '') NOT IN ('fixa', 'rotativa') THEN
      _f := array_append(_f, 'informe se a vaga é fixa ou rotativa');
    ELSIF _v->>'imv_vaga_uso' = 'fixa' AND btrim(coalesce(_v->>'imv_vaga_numero', '')) = '' THEN
      _f := array_append(_f, 'informe o número da vaga');
    END IF;
  END IF;
  -- t_8f09d406: moradores obrigatórios em todas as garantias.$b$,
  $a$  -- t_8f09d406: moradores obrigatórios em todas as garantias.$a$);
SELECT pg_temp.troca('public.locacao_contrato_valor_ok(text,text)'::regprocedure,
  $b$  IF _k = 'imv_vaga_cobertura' THEN RETURN _v IN ('coberta', 'descoberta'); END IF;
  IF _k = 'imv_vaga_uso' THEN RETURN _v IN ('fixa', 'rotativa'); END IF;
  IF _k = 'imv_vaga_numero' THEN RETURN length(_v) <= 20; END IF;
  IF _k = 'seg_seguradora' THEN$b$, $a$  IF _k = 'seg_seguradora' THEN$a$);
SELECT pg_temp.troca('public.locacao_contrato_chaves()'::regprocedure,
  $b$'imv_vagas', 'imv_vaga_cobertura', 'imv_vaga_uso', 'imv_vaga_numero',$b$, $a$'imv_vagas',$a$);

DROP FUNCTION public.locacao_link_itens_extra(public.locacoes, text);
DROP FUNCTION public.locacao_imovel_fotos(public.locacoes);
COMMIT;
