-- Pré-passo da suíte de proposta na HOMOLOGAÇÃO (A4-01, t_62d49441). Roda DENTRO da transação revertida de
-- run-proposta-compra.sh (PRE_SQL=...); nada fica gravado. Nunca produção.
-- Motivo: a homologação tem uma versão antiga do módulo de proposta (sem termos/cadastro/endereço) e linhas de
-- módulos que a CHECK da 20261109120000 ainda não conhecia (locacao, ajuda_max_locacao). Sem isto a migration do
-- repo não sobe ("organization_modules_module_check ... violated") e a suíte não roda.
DO $$
DECLARE _f regprocedure;
BEGIN
  FOR _f IN SELECT p.oid::regprocedure FROM pg_proc p
             WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'proposta%' LOOP
    EXECUTE 'DROP FUNCTION ' || _f::text || ' CASCADE';
  END LOOP;
END $$;
DROP TABLE IF EXISTS public.proposta_tentativas, public.proposta_eventos, public.proposta_assinaturas,
  public.proposta_codigos, public.proposta_partes, public.propostas_compra CASCADE;
DELETE FROM vault.secrets WHERE name = 'proposta_compra_chave';
DELETE FROM public.organization_modules WHERE module IN ('proposta_compra', 'locacao', 'ajuda_max_locacao');
ALTER TABLE public.organizations DROP COLUMN IF EXISTS endereco;
