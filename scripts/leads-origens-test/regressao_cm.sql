-- Regressão do Chaves na Mão para a migration da Cliquei Mudei (t_9da5244f, SPEC 10 S2): o MESMO roteiro roda ANTES e
-- DEPOIS de 20270303120000, num bloco desfeito (RAISE no fim), e devolve a lista de resultados. O runner exige as duas
-- listas IGUAIS. (ZAP/C2S usam pg_temp.regressao(), do PR1.) Token do Chaves de A: 'cnmA_' || 40 x 'n'. Nenhum envio.
CREATE OR REPLACE FUNCTION pg_temp.regressao_cnm() RETURNS text[] LANGUAGE plpgsql AS $c$
DECLARE
  A uuid := 'a2c00000-0000-4000-8000-0000000000a0';
  NA text := 'cnmA_' || repeat('n', 40); ZA text := 'zapA_' || repeat('a', 40);
  r text[] := '{}'; _x text;
BEGIN
  BEGIN
    UPDATE public.lead_origens SET token_hash = encode(extensions.digest(NA, 'sha256'), 'hex'), token_em = now()
     WHERE organization_id = A AND origem = 'chavesnamao';
    r := r || ('cnm ok=' || pg_temp.cnm(NA, 'RG1', '15900040001'));
    r := r || ('cnm mesmo id=' || pg_temp.cnm(NA, 'RG1', '15900040001'));
    r := r || ('cnm mesmo tel=' || pg_temp.cnm(NA, 'RG2', '15900040001'));
    r := r || ('cnm veiculo=' || pg_temp.cnm(NA, 'RG3', '15900040003', '{"segment": "VEHICLE"}'));
    r := r || ('cnm sem id=' || pg_temp.cnm(NA, 'RG4', '15900040004', '{"id": null}'));
    r := r || ('cnm sem contato=' || pg_temp.cnm(NA, 'RG5', '', '{"email": "x"}'));
    r := r || ('cnm token errado=' || pg_temp.cnm('cnmX_' || repeat('x', 40), 'RG6', '15900040006'));
    r := r || ('zap ok=' || pg_temp.zap(ZA, 'RG7', '15900040007'));
    r := r || ('cnm junta no zap=' || pg_temp.cnm(NA, 'RG8', '15900040007'));
    SELECT string_agg(origem || ':' || coalesce(anuncio_codigo, '-') || ':' || coalesce(portal_tipo, '-') || ':' || funil, ',' ORDER BY externo_id)
      INTO _x FROM public.leads WHERE organization_id = A AND externo_id LIKE 'RG%';
    r := r || ('leads=' || coalesce(_x, ''));
    SELECT string_agg(origem || ':' || externo_id, ',' ORDER BY externo_id) INTO _x
      FROM public.lead_portal_avisos WHERE organization_id = A AND externo_id LIKE 'RG%';
    r := r || ('avisos juntados=' || coalesce(_x, ''));
    RAISE EXCEPTION 'desfaz_regressao_cnm';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'desfaz_regressao_cnm' THEN RAISE; END IF;
  END;
  RETURN r;
END $c$;
