-- Feedback ao Proprietário: "Tráfego pago" vira "Ações de divulgação" (cartão t_e807de10, F1 da spec t_68259b16,
-- pedido de Denis 13/12/2026, tópico 6238).
-- ADITIVA em public.listing_paid_traffic_entries:
--   * canal passa a aceitar meta, google, panfletagem, placa, plantao, rede, outro (os 3 antigos continuam válidos);
--   * 2 colunas anuláveis: canal_descricao ("qual" do Outro, 1–60) e observacao (interna, até 200);
--   * "Outro exige qual" é NOT VALID: vale só para INSERT/UPDATE novos; linhas antigas 'outro' sem qual continuam.
-- O CHECK antigo do canal é localizado por pg_constraint (não depende do nome gerado pelo Postgres).
-- NÃO mexe em RLS, GRANT, gatilho (listing_paid_traffic_audit não referencia canal) nem índices; NÃO renomeia,
-- anula, apaga nem migra dado. visualizacoes continua NOT NULL DEFAULT 0 e passa a ser a "quantidade" da ação.
-- Rollback: supabase/rollback/20270425120000_feedback_acoes_divulgacao.sql (recusa se já houver dado novo).
BEGIN;
DO $$ DECLARE c text; BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid='public.listing_paid_traffic_entries'::regclass AND contype='c'
             AND pg_get_constraintdef(oid) ILIKE '%canal%' AND pg_get_constraintdef(oid) ILIKE '%meta%'
  LOOP EXECUTE format('ALTER TABLE public.listing_paid_traffic_entries DROP CONSTRAINT %I', c); END LOOP;
END $$;
ALTER TABLE public.listing_paid_traffic_entries
  ADD COLUMN IF NOT EXISTS canal_descricao text,
  ADD COLUMN IF NOT EXISTS observacao text;
ALTER TABLE public.listing_paid_traffic_entries
  ADD CONSTRAINT listing_paid_traffic_canal_check
    CHECK (canal IN ('meta','google','panfletagem','placa','plantao','rede','outro')),
  ADD CONSTRAINT listing_paid_traffic_descricao_tam
    CHECK (canal_descricao IS NULL OR length(btrim(canal_descricao)) BETWEEN 1 AND 60),
  ADD CONSTRAINT listing_paid_traffic_obs_tam
    CHECK (observacao IS NULL OR length(observacao) <= 200),
  ADD CONSTRAINT listing_paid_traffic_outro_qual
    CHECK (canal <> 'outro' OR canal_descricao IS NOT NULL) NOT VALID;
COMMENT ON COLUMN public.listing_paid_traffic_entries.visualizacoes IS 'Quantidade da ação (rótulo depende do canal). Nome mantido por compatibilidade.';
COMMIT;
