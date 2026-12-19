-- Locação / Documentação — "Imóvel locado": foto das contas, vaga detalhada, link do proprietário (t_c88381bb, tópico 6238,
-- pedido de Denis 18/12/2026). LOCAL-ONLY: aplicar em produção só depois da revisão e do "pode publicar".
--
-- Rollback: supabase/rollback/20270529120000_locacao_imovel_locado_anexos.rollback.sql
-- Teste:    supabase/tests/locacao-imovel-locado.sql (pelo runner-sql.sh do kit; banco descartável; nunca produção).
--
-- O que muda (nenhuma tabela, linha ou arquivo é alterado; nada já salvo é apagado):
--  1) locacao_contrato_chaves / locacao_contrato_valor_ok: 3 chaves novas da vaga (imv_vaga_cobertura = coberta|descoberta,
--     imv_vaga_uso = fixa|rotativa, imv_vaga_numero = texto). Dado antigo (só imv_vagas livre) segue valendo.
--  2) locacao_contrato_faltando: com vaga (imv_vagas preenchido e diferente de "não possui") pede cobertura, uso e, se fixa,
--     o número. Só no fluxo que já exige os dados do contrato; locação antiga com vaga em texto livre passa a mostrar a falta
--     até o corretor ou o locador completar (única mudança de comportamento: é o pedido).
--  3) locacao_imovel_fotos (nova, fechada ao navegador): itens "Foto da conta de energia/água/gás" quando a conta tem código
--     (vazio, "não possui" e "incluída no condomínio" dispensam — mesma regra de locacao_tem_gas/locacao_contas_condominio).
--     locacao_partes ganha a parte "Imóvel (contas)" só quando há foto a pedir; locacao_docs_parte entrega esses itens.
--     Checklist, progresso, trava de envio e pacote da administradora usam a mesma lista (faltando é calculado ao vivo).
--  4) Link do proprietário (e só dele): locacao_link_itens_extra (nova) libera as fotos e o boleto do condomínio;
--     locacao_link_ler lista esses itens, locacao_link_preparar os aceita e locacao_link_salvar aceita as chaves imv_*
--     apenas para parte = proprietario. Locatário e fiador continuam sem a seção (conferido no servidor).
--  5) Matrícula ou contrato de compra e venda: o item "Matrícula atualizada do imóvel" já é obrigatório e aceita qualquer
--     arquivo; só o rótulo mostrado muda (na tela). O nome gravado e as listas por imobiliária não mudam. Boleto do
--     condomínio: já existe obrigatório só para imóvel de condomínio (parte "Condomínio").
-- As 7 funções existentes são alteradas por troca de trecho sobre o texto VIGENTE (pg_get_functiondef), conferida uma
-- única vez: se o texto de produção for outro, a migration aborta sem mudar nada.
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

-- 3) funções novas ---------------------------------------------------------------------------------------------------
CREATE FUNCTION public.locacao_imovel_fotos(_l public.locacoes) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce(array_agg(t.item ORDER BY t.n), ARRAY[]::text[])
    FROM (VALUES (1, 'imv_energia', 'Foto da conta de energia'), (2, 'imv_agua', 'Foto da conta de água'),
                 (3, 'imv_gas', 'Foto da conta de gás')) t(n, k, item),
         LATERAL (SELECT btrim(coalesce(public.locacao_contrato_valores(_l)->>t.k, '')) AS v) s
   WHERE s.v <> '' AND s.v !~* '^(n[ãa]o|sem)([[:space:]]|$)' AND s.v !~* 'condom[ií]nio'
$$;

CREATE FUNCTION public.locacao_link_itens_extra(_l public.locacoes, _parte text) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT CASE WHEN _parte = 'proprietario'
    THEN public.locacao_imovel_fotos(_l)
         || CASE WHEN _l.imovel_tipo = 'condominio' THEN ARRAY['Boleto do condomínio'] ELSE ARRAY[]::text[] END
    ELSE ARRAY[]::text[] END
$$;

-- 1) chaves e validação ----------------------------------------------------------------------------------------------
SELECT pg_temp.troca('public.locacao_contrato_chaves()'::regprocedure,
  $a$'imv_vagas',$a$, $b$'imv_vagas', 'imv_vaga_cobertura', 'imv_vaga_uso', 'imv_vaga_numero',$b$);
SELECT pg_temp.troca('public.locacao_contrato_valor_ok(text,text)'::regprocedure,
  $a$  IF _k = 'seg_seguradora' THEN$a$,
  $b$  IF _k = 'imv_vaga_cobertura' THEN RETURN _v IN ('coberta', 'descoberta'); END IF;
  IF _k = 'imv_vaga_uso' THEN RETURN _v IN ('fixa', 'rotativa'); END IF;
  IF _k = 'imv_vaga_numero' THEN RETURN length(_v) <= 20; END IF;
  IF _k = 'seg_seguradora' THEN$b$);

-- 2) faltando --------------------------------------------------------------------------------------------------------
SELECT pg_temp.troca('public.locacao_contrato_faltando(public.locacoes)'::regprocedure,
  $a$  -- t_8f09d406: moradores obrigatórios em todas as garantias.$a$,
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
  -- t_8f09d406: moradores obrigatórios em todas as garantias.$b$);

-- 3) checklist: parte "Imóvel (contas)" ------------------------------------------------------------------------------
SELECT pg_temp.troca('public.locacao_docs_parte(public.locacoes,text,text)'::regprocedure,
  $a$public.locacao_docs_grupo(_l.organization_id, _grupo)$a$,
  $b$(CASE WHEN _grupo = 'imovel' THEN public.locacao_imovel_fotos(_l) ELSE public.locacao_docs_grupo(_l.organization_id, _grupo) END)$b$);
SELECT pg_temp.troca('public.locacao_partes(public.locacoes)'::regprocedure,
  $a$    (5, 'gas', 'gas', 'Gás')$a$,
  $b$    (5, 'gas', 'gas', 'Gás'),
    (6, 'imovel', 'imovel', 'Imóvel (contas)')$b$);
SELECT pg_temp.troca('public.locacao_partes(public.locacoes)'::regprocedure,
  $a$    AND (v.ordem <> 5 OR public.locacao_tem_gas(_l))$a$,
  $b$    AND (v.ordem <> 5 OR public.locacao_tem_gas(_l))
    AND (v.ordem <> 6 OR cardinality(public.locacao_imovel_fotos(_l)) > 0)$b$);

-- 4) link do proprietário --------------------------------------------------------------------------------------------
SELECT pg_temp.troca('public.locacao_link_salvar(text,text,jsonb)'::regprocedure,
  $a$WHEN 'proprietario' THEN '^(prop_|prop_conj_)'$a$, $b$WHEN 'proprietario' THEN '^(prop_|prop_conj_|imv_)'$b$);
SELECT pg_temp.troca('public.locacao_link_preparar(text,text,text,text)'::regprocedure,
  $a$OR NOT (_item = ANY(public.locacao_docs_grupo($a$,
  $b$OR NOT (_item = ANY(public.locacao_link_itens_extra(_l, _k.parte) || public.locacao_docs_grupo($b$);
SELECT pg_temp.troca('public.locacao_link_ler(text,text)'::regprocedure,
  $a$FROM unnest(public.locacao_docs_grupo($a$,
  $b$FROM unnest(public.locacao_link_itens_extra(_l, _k.parte) || public.locacao_docs_grupo($b$);

SELECT pg_temp.troca('public.locacao_link_ler(text,text)'::regprocedure,
  $a$jsonb_build_object('ok', true, 'parte', _k.parte,$a$,
  $b$jsonb_build_object('ok', true, 'parte', _k.parte, 'imovel_tipo', CASE WHEN _k.parte = 'proprietario' THEN _l.imovel_tipo END,$b$);

-- ACL: as 2 funções novas ficam fechadas; as redefinidas mantêm a ACL de produção (CREATE OR REPLACE não a muda).
REVOKE ALL ON FUNCTION public.locacao_imovel_fotos(public.locacoes) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.locacao_link_itens_extra(public.locacoes, text) FROM PUBLIC, anon, authenticated;
COMMIT;
