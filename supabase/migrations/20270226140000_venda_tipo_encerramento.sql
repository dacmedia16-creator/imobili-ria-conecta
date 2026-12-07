-- PR4a da SPEC t_9394be96 (item 7 / seção 5, ADR 1, opção C), cartão t_abacb0b6. Aprovado por Denis em 05/12/2026
-- ("Aprovado tudo").
-- "Distrato" como RÓTULO DERIVADO do histórico, sem status novo e sem coluna nova:
--   venda_tipo_encerramento(_sale) devolve
--     'distrato'     quando sales.status = 'cancelada' E existe em sale_status_history, ANTES do evento 'cancelada', um
--                    evento com para = 'contrato_assinado' (na modalidade Lançamento, também 'ocorrencia_analise_financeiro');
--     'cancelamento' quando 'cancelada' sem essa assinatura;
--     NULL           nos outros casos (arquivada NÃO é distrato), venda de outra organização ou venda que quem chama não vê.
--   Sem evento 'cancelada' no histórico (venda antiga), toda assinatura do histórico conta como anterior: 'cancelada' é
--   estado final (nenhuma transição sai dele), então o cancelamento é posterior a qualquer evento registrado.
-- Só leitura. SECURITY INVOKER: a RLS de sales/sale_status_history decide quem vê (a mesma da lista e do detalhe da
-- venda: corretor só as próprias, gestor/TL só a equipe que lidera, admin/financeiro a imobiliária; só-Locação e
-- só-fotógrafo não veem). Filtro EXPLÍCITO de organização (current_org_id) além da RLS.
-- NÃO toca vendas_comerciais_canonicas() nem vendas_comerciais_validas(): o status continua 'cancelada' e o efeito no
-- mês é o de hoje (item 4 / D7). Quem cancela, o motivo e a trava (org_admin_cancel_sale) não mudam.
-- Rollback: docs/sql/rollback/20270226140000_venda_tipo_encerramento.rollback.sql (DROP FUNCTION; o site volta a
-- mostrar "Cancelada" — fail-closed).
BEGIN;

CREATE FUNCTION public.venda_tipo_encerramento(_sale uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SECURITY INVOKER
 SET search_path TO ''
AS $function$
  SELECT CASE WHEN EXISTS (
           SELECT 1
             FROM public.sale_status_history h
            WHERE h.sale_id = s.id
              AND h.organization_id = s.organization_id
              AND (h.para = 'contrato_assinado'::public.sale_status
                   OR (s.modalidade = 'lancamento' AND h.para = 'ocorrencia_analise_financeiro'::public.sale_status))
              AND h.created_at < c.cancelada_em -- ORDEM_EVENTOS
         ) THEN 'distrato' ELSE 'cancelamento' END
    FROM public.sales s
    CROSS JOIN LATERAL (
      SELECT coalesce(max(x.created_at), 'infinity'::timestamptz) AS cancelada_em
        FROM public.sale_status_history x
       WHERE x.sale_id = s.id
         AND x.organization_id = s.organization_id
         AND x.para = 'cancelada'::public.sale_status
    ) c
   WHERE s.id = _sale
     AND s.status = 'cancelada'::public.sale_status
     AND s.organization_id = public.current_org_id() -- FILTRO_ORG
$function$;

COMMENT ON FUNCTION public.venda_tipo_encerramento(uuid) IS
  'PR4a (SPEC t_9394be96 item 7): rótulo derivado da venda cancelada — distrato (cancelada depois de assinada) ou '
  'cancelamento; NULL para os demais status, outra organização ou venda que quem chama não vê. Só leitura.';

REVOKE ALL ON FUNCTION public.venda_tipo_encerramento(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.venda_tipo_encerramento(uuid) TO authenticated, service_role;

COMMIT;
