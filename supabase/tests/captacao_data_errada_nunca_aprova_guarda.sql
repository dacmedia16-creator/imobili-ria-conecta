-- Guarda da suíte captacao_data_errada_nunca_aprova (t_3bf69511). 1º arquivo da lista do runner-sql.sh.
-- 1) Silencia o resultado das consultas da montagem (as funções da base devolvem uuid): o \echo do runner continua
--    no stdout; a suíte religa a saída (\o) só para o relatório.
-- 2) Recusa banco somente leitura e banco sem a F2 (cadeia: prod 08/12 + base PR3b + F1 + F2 vêm a seguir na lista).
\o /dev/null
DO $g$
BEGIN
  IF current_setting('transaction_read_only') = 'on' THEN RAISE EXCEPTION 'guarda: banco somente leitura'; END IF;
  IF EXISTS (SELECT 1 FROM public.organizations WHERE slug IN ('teste-fim-aprovacao-a', 'teste-fim-aprovacao-b')) THEN
    RAISE EXCEPTION 'guarda: dados de teste já existem fora da transação';
  END IF;
END $g$;
