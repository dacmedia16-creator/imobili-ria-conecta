-- Jurídico vê COMPLETO, só leitura, os dados bancários da equipe (spec t_e86e5e32, F1, cartão t_419563a9).
-- Decisão de Denis (11/12/2026, tópico 6238): o papel juridico passa a ler sem máscara
--   (a) o cadastro bancário (corretor_dados_pagamento) de todos da MESMA imobiliária;
--   (b) a cópia por venda (sale_dados_pagamento) e a RPC venda_dados_pagamento nas vendas que ele já enxerga
--       (can_view_sale, inalterada: a partir de aprovada_gestor).
-- Única mudança: 'juridico' entra no array de cdp_ler, sdp_ler e _priv da RPC. Nada mais muda:
--   escrita (cdp_inserir/alterar/apagar_proprio, salvar_dados_pagamento_venda), org_isolation, usuario_ativo,
--   sale_bank_accounts e can_view_sale ficam como estão. Nenhuma linha de dado é alterada.
-- Rollback: supabase/rollback/20270417120000_juridico_dados_pagamento_completo.sql
BEGIN;

ALTER POLICY cdp_ler ON public.corretor_dados_pagamento
  USING (user_id = (SELECT auth.uid())
         OR (SELECT public.has_any_role((SELECT auth.uid()),
                    ARRAY['admin', 'super_admin', 'financeiro', 'juridico']::public.app_role[])));

ALTER POLICY sdp_ler ON public.sale_dados_pagamento
  USING ((user_id = (SELECT auth.uid())
          OR (SELECT public.has_any_role((SELECT auth.uid()),
                     ARRAY['admin', 'super_admin', 'financeiro', 'juridico']::public.app_role[])))
         AND public.can_view_sale((SELECT auth.uid()), sale_id));

-- Corpo copiado literalmente de 20261016230000 (mesma assinatura, mesmo RETURNS TABLE de 18 colunas,
-- STABLE SECURITY DEFINER, search_path ''). CREATE OR REPLACE: sem DROP, grants mantidos.
CREATE OR REPLACE FUNCTION public.venda_dados_pagamento(_sale_id uuid)
RETURNS TABLE(user_id uuid, nome text, origem text, modo text, completo boolean, tem_cadastro boolean,
              dados_completos boolean, titular text, documento text, tipo_conta text, banco text,
              agencia text, conta text, pix_tipo text, pix_chave text,
              preenchido_por uuid, preenchido_por_nome text, preenchido_em timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
#variable_conflict use_column
DECLARE _me uuid := auth.uid(); _org uuid := public.current_org_id(); _sale_org uuid; _priv boolean;
BEGIN
  IF _me IS NULL OR _org IS NULL OR NOT coalesce(public.is_active_user(_me), false) THEN
    RAISE EXCEPTION 'Login necessário' USING ERRCODE = '42501';
  END IF;
  SELECT s.organization_id INTO _sale_org FROM public.sales s WHERE s.id = _sale_id;
  IF _sale_org IS NULL OR _sale_org <> _org OR NOT coalesce(public.can_view_sale(_me, _sale_id), false) THEN
    RAISE EXCEPTION 'Venda não encontrada' USING ERRCODE = '42501';
  END IF;
  _priv := coalesce(public.has_any_role(_me, ARRAY['admin', 'super_admin', 'financeiro', 'juridico']::public.app_role[]), false);
  RETURN QUERY
  WITH eq AS (SELECT p.user_id FROM public.sale_equipe_pagamento(_sale_id) p),
  base AS (
    SELECT eq.user_id, pr.nome,
           CASE WHEN v.id IS NOT NULL THEN 'venda' WHEN c.user_id IS NOT NULL THEN 'cadastro' ELSE 'nenhum' END AS origem,
           CASE WHEN v.id IS NOT NULL THEN v.modo
                WHEN c.recebe_pela_imobiliaria THEN 'imobiliaria' ELSE 'conta_propria' END AS modo,
           (c.user_id IS NOT NULL) AS tem_cadastro,
           (eq.user_id = _me OR _priv) AS ve_tudo,
           CASE WHEN v.id IS NOT NULL THEN v.titular ELSE c.titular END AS titular,
           CASE WHEN v.id IS NOT NULL THEN v.documento ELSE c.documento END AS documento,
           CASE WHEN v.id IS NOT NULL THEN v.tipo_conta ELSE c.tipo_conta END AS tipo_conta,
           CASE WHEN v.id IS NOT NULL THEN v.banco ELSE c.banco END AS banco,
           CASE WHEN v.id IS NOT NULL THEN v.agencia ELSE c.agencia END AS agencia,
           CASE WHEN v.id IS NOT NULL THEN v.conta ELSE c.conta END AS conta,
           CASE WHEN v.id IS NOT NULL THEN v.pix_tipo ELSE c.pix_tipo END AS pix_tipo,
           CASE WHEN v.id IS NOT NULL THEN v.pix_chave ELSE c.pix_chave END AS pix_chave,
           v.preenchido_por, pp.nome AS preenchido_por_nome, v.preenchido_em
      FROM eq
      LEFT JOIN public.profiles pr ON pr.id = eq.user_id
      LEFT JOIN public.sale_dados_pagamento v ON v.sale_id = _sale_id AND v.user_id = eq.user_id
                                              AND v.organization_id = _org
      LEFT JOIN public.profiles pp ON pp.id = v.preenchido_por
      LEFT JOIN public.corretor_dados_pagamento c ON c.organization_id = _org AND c.user_id = eq.user_id
  )
  SELECT b.user_id, b.nome, b.origem, b.modo,
         (b.titular IS NOT NULL AND (b.pix_chave IS NOT NULL
           OR (b.banco IS NOT NULL AND b.agencia IS NOT NULL AND b.conta IS NOT NULL))) AS completo,
         b.tem_cadastro, b.ve_tudo,
         b.titular,
         CASE WHEN b.ve_tudo THEN b.documento ELSE public.pagamento_mascarar(b.documento) END,
         b.tipo_conta, b.banco,
         CASE WHEN b.ve_tudo THEN b.agencia ELSE public.pagamento_mascarar(b.agencia) END,
         CASE WHEN b.ve_tudo THEN b.conta ELSE public.pagamento_mascarar(b.conta) END,
         b.pix_tipo,
         CASE WHEN b.ve_tudo THEN b.pix_chave ELSE public.pagamento_mascarar(b.pix_chave) END,
         b.preenchido_por, b.preenchido_por_nome, b.preenchido_em
    FROM base b
   ORDER BY b.nome;
END $function$;
-- Grants reafirmados iguais aos de 20261016230000 (idempotente; anon segue sem EXECUTE).
REVOKE ALL ON FUNCTION public.venda_dados_pagamento(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.venda_dados_pagamento(uuid) TO authenticated, service_role;

COMMIT;
