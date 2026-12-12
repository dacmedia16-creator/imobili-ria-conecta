-- Ensaio com dado real (cartão t_419563a9, spec t_e86e5e32 §8.2). SÓ em cópia descartável do backup (sem rede).
-- Uso: psql -v mig_corpo=<corpo da migration sem BEGIN/COMMIT> -v rb_corpo=<corpo do rollback sem BEGIN/COMMIT> < este
-- Tudo numa ÚNICA transação DESFEITA (ROLLBACK no fim). Escolhe, sem imprimir ids, o jurídico ativo cuja imobiliária
-- tem mais cadastros bancários, e um gestor e um TL ativos da mesma imobiliária. Mede ANTES, aplica o CORPO da
-- migration, mede DEPOIS, aplica o CORPO do rollback, mede ROLLBACK. Saída: SÓ contagens e ok/falha.
\set ON_ERROR_STOP 1
\pset footer off
BEGIN;
SET LOCAL client_min_messages = warning;
SET LOCAL statement_timeout = '120s';

CREATE FUNCTION pg_temp.as_user(_uid uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('mt.ctx', '', true);
  PERFORM set_config('mt.ctx_m', '', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', _uid::text, true);
  PERFORM set_config('role', 'authenticated', true);
END $$;

-- Escolha (superusuário). Jurídico: ativo, papel na própria organização; org com mais cadastros e vendas liberadas.
CREATE TEMP TABLE sel(papel text PRIMARY KEY, uid uuid, org uuid);
INSERT INTO sel
SELECT 'juridico', ur.user_id, ur.organization_id
  FROM public.user_roles ur JOIN public.profiles p ON p.id = ur.user_id AND p.ativo AND p.organization_id = ur.organization_id
 WHERE ur.role = 'juridico'
 ORDER BY (SELECT count(*) FROM public.corretor_dados_pagamento c WHERE c.organization_id = ur.organization_id) DESC,
          (SELECT count(*) FROM public.sales s WHERE s.organization_id = ur.organization_id
              AND s.status::text IN ('aprovada_gestor','contrato_assinado','aguardando_assinatura','ocorrencia_pendente')) DESC,
          ur.user_id
 LIMIT 1;
INSERT INTO sel
SELECT x.role::text, x.user_id, x.organization_id FROM (
  SELECT DISTINCT ON (ur.role) ur.role, ur.user_id, ur.organization_id
    FROM public.user_roles ur JOIN public.profiles p ON p.id = ur.user_id AND p.ativo AND p.organization_id = ur.organization_id
   WHERE ur.role IN ('gestor', 'team_leader') AND ur.organization_id = (SELECT org FROM sel WHERE papel = 'juridico')
     AND NOT EXISTS (SELECT 1 FROM public.user_roles o WHERE o.user_id = ur.user_id
                       AND o.role IN ('admin', 'super_admin', 'financeiro', 'juridico'))
   ORDER BY ur.role, (SELECT count(*) FROM public.sales s WHERE s.lider_captador_id = ur.user_id
                         OR s.lider_vendedor_id = ur.user_id) DESC, ur.user_id) x;
GRANT SELECT ON sel TO authenticated;
\echo
SELECT 'selecionados=' || count(*) || ' papeis=' || string_agg(papel, ',' ORDER BY papel) FROM sel;
SELECT 'cadastros_org_total=' || count(*) FROM public.corretor_dados_pagamento WHERE organization_id = (SELECT org FROM sel WHERE papel = 'juridico');

CREATE TEMP TABLE med(fase text, papel text, cdp int, vendas int, rpc_linhas int, rpc_completo int,
                      rpc_completo_proprio int, rpc_erros int);
GRANT ALL ON med TO authenticated;
-- Mede um papel (até 80 vendas visíveis da org, ordem fixa). Só contagens.
CREATE FUNCTION pg_temp.medir(_fase text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE l record; s record; _v int; _lin int; _comp int; _prop int; _err int; _cdp int; _a int; _b int; _c int;
BEGIN
  FOR l IN SELECT * FROM sel ORDER BY papel LOOP
    PERFORM pg_temp.as_user(l.uid);
    SELECT count(*) INTO _cdp FROM public.corretor_dados_pagamento;
    _v := 0; _lin := 0; _comp := 0; _prop := 0; _err := 0;
    FOR s IN SELECT id FROM public.sales WHERE organization_id = l.org AND public.can_view_sale(l.uid, id)
              ORDER BY id LIMIT 80 LOOP
      _v := _v + 1;
      BEGIN
        SELECT count(*), count(*) FILTER (WHERE dados_completos), count(*) FILTER (WHERE dados_completos AND user_id = l.uid)
          INTO _a, _b, _c FROM public.venda_dados_pagamento(s.id);
        _lin := _lin + _a; _comp := _comp + _b; _prop := _prop + _c;
      EXCEPTION WHEN others THEN _err := _err + 1;
      END;
    END LOOP;
    INSERT INTO med VALUES (_fase, l.papel, _cdp, _v, _lin, _comp, _prop, _err);
    PERFORM set_config('role', 'none', true);
  END LOOP;
END $$;

SELECT pg_temp.medir('antes') \g /dev/null
RESET ROLE;
\i :mig_corpo
RESET ROLE;
SELECT 'rpc_com_juridico_depois=' || (pg_get_functiondef('public.venda_dados_pagamento(uuid)'::regprocedure) LIKE '%''juridico''%')::text;
SELECT pg_temp.medir('depois') \g /dev/null
RESET ROLE;
\i :rb_corpo
RESET ROLE;
SELECT 'rpc_com_juridico_rollback=' || (pg_get_functiondef('public.venda_dados_pagamento(uuid)'::regprocedure) LIKE '%''juridico''%')::text;
SELECT pg_temp.medir('rollback') \g /dev/null
RESET ROLE;

SELECT fase || ' ' || papel || ' cadastros_visiveis=' || cdp || ' vendas_testadas=' || vendas || ' rpc_linhas=' || rpc_linhas
       || ' rpc_completo=' || rpc_completo || ' rpc_completo_proprio=' || rpc_completo_proprio || ' rpc_erros=' || rpc_erros
  FROM med ORDER BY papel, CASE fase WHEN 'antes' THEN 1 WHEN 'depois' THEN 2 ELSE 3 END;
-- Veredito (spec §8.2 a–c): jurídico antes <= 1 cadastro e 0 completo alheio; depois = total da org e completo = linhas;
-- gestor/TL: completo só nas próprias linhas e igual ao antes; rollback = antes para todos.
WITH a AS (SELECT * FROM med WHERE fase = 'antes'), d AS (SELECT * FROM med WHERE fase = 'depois'),
     r AS (SELECT * FROM med WHERE fase = 'rollback'),
     tot AS (SELECT count(*) AS n FROM public.corretor_dados_pagamento WHERE organization_id = (SELECT org FROM sel WHERE papel = 'juridico'))
SELECT 'veredito=' || CASE WHEN
      (SELECT count(*) FROM sel) = 3
  AND (SELECT a.cdp <= 1 AND a.rpc_completo = a.rpc_completo_proprio AND d.cdp = (SELECT n FROM tot) AND d.cdp > 1
              AND d.vendas > 0 AND d.rpc_linhas > 0 AND d.rpc_completo = d.rpc_linhas AND d.vendas = a.vendas
         FROM a JOIN d USING (papel) WHERE papel = 'juridico')
  AND (SELECT bool_and(d.rpc_completo = d.rpc_completo_proprio AND d.rpc_completo = a.rpc_completo AND d.cdp = a.cdp
                       AND d.rpc_linhas = a.rpc_linhas AND d.vendas > 0)
         FROM a JOIN d USING (papel) WHERE papel IN ('gestor', 'team_leader'))
  AND (SELECT bool_and(r.cdp = a.cdp AND r.vendas = a.vendas AND r.rpc_linhas = a.rpc_linhas AND r.rpc_completo = a.rpc_completo)
         FROM a JOIN r USING (papel))
  AND (SELECT sum(rpc_erros) FROM med) = 0
  THEN 'ok' ELSE 'falha' END;
ROLLBACK;
