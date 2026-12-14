-- Rollback da migration 20270428130000_feedback_acoes_divulgacao.sql (Ações de divulgação, t_e807de10).
-- RECUSA (RAISE EXCEPTION, nada é alterado) se já existir lançamento com canal fora de meta/google/outro OU com
-- canal_descricao/observacao preenchidos: reverter apagaria esse dado. Nesse caso Denis decide antes exportar
-- (SELECT * FROM public.listing_paid_traffic_entries WHERE canal NOT IN ('meta','google','outro')
--    OR canal_descricao IS NOT NULL OR observacao IS NOT NULL) e tratar essas linhas.
-- Sem esse dado: remove as 4 constraints novas, recria o CHECK antigo do canal (meta, google, outro), remove as 2
-- colunas e o comentário de visualizacoes. RLS, GRANT, gatilho, índices e as demais linhas não são tocados.
-- TRAVA a tabela (ACCESS EXCLUSIVE) ANTES da conferência e a mantém até o COMMIT: um INSERT/UPDATE concorrente com
-- tipo novo ou observação espera, ou é esperado, e a contagem já enxerga o que ele gravou (READ COMMITTED: o SELECT
-- seguinte ao LOCK usa foto nova). Sem isso, a conferência podia passar antes do commit do escritor e o DROP COLUMN
-- apagaria a nota dele.
BEGIN;
LOCK TABLE public.listing_paid_traffic_entries IN ACCESS EXCLUSIVE MODE;
DO $$
DECLARE _tipo_novo bigint; _texto bigint;
BEGIN
  SELECT count(*) FILTER (WHERE canal NOT IN ('meta','google','outro')),
         count(*) FILTER (WHERE canal_descricao IS NOT NULL OR observacao IS NOT NULL)
    INTO _tipo_novo, _texto
    FROM public.listing_paid_traffic_entries;
  IF _tipo_novo > 0 OR _texto > 0 THEN
    RAISE EXCEPTION 'Rollback recusado: % lançamento(s) com tipo novo e % com "qual"/observação preenchidos; exporte e trate antes',
      _tipo_novo, _texto USING ERRCODE = 'P0001';
  END IF;
END $$;
ALTER TABLE public.listing_paid_traffic_entries
  DROP CONSTRAINT IF EXISTS listing_paid_traffic_outro_qual,
  DROP CONSTRAINT IF EXISTS listing_paid_traffic_obs_tam,
  DROP CONSTRAINT IF EXISTS listing_paid_traffic_descricao_tam,
  DROP CONSTRAINT IF EXISTS listing_paid_traffic_canal_check;
ALTER TABLE public.listing_paid_traffic_entries
  ADD CONSTRAINT listing_paid_traffic_entries_canal_check CHECK (canal IN ('meta', 'google', 'outro'));
ALTER TABLE public.listing_paid_traffic_entries
  DROP COLUMN IF EXISTS canal_descricao,
  DROP COLUMN IF EXISTS observacao;
COMMENT ON COLUMN public.listing_paid_traffic_entries.visualizacoes IS NULL;
COMMIT;
