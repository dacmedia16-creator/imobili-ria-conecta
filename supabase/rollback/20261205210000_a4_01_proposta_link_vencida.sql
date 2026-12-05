-- Rollback de 20261205210000_a4_01_proposta_link_vencida.sql (A4-01, t_62d49441). GERADO a partir do
-- pg_get_functiondef de produção (xvvymgurpchhlmbpjbgc, read-only, 05/12/2026; t_c47480d9/prod_ler.sql), VERBATIM.
-- Remove só a mudança A4-01: proposta_publica_ler volta a devolver os dados da proposta vencida pelo link
-- (comportamento anterior). Não toca dado, tabela, outras funções nem proposta_publica_assinar (que já bloqueava
-- vencida). Mesma assinatura: OID e ACL permanecem; REVOKE/GRANT repetidos por segurança.
-- Reverter junto o PR do front (texto "Esta proposta expirou…" volta a "Esta proposta venceu…").
-- Depois: DELETE FROM supabase_migrations.schema_migrations WHERE version = '20261205210000';
BEGIN;
SELECT set_config('lock_timeout', '5s', true);

CREATE OR REPLACE FUNCTION public.proposta_publica_ler(_token text, _ip_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _x public.proposta_partes; _p public.propostas_compra; _org text; _cor public.profiles;
BEGIN
  IF _ip_hash IS NULL OR _ip_hash !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('ok', false, 'erro', 'invalido'); END IF;
  IF public.proposta_ip_bloqueado(_ip_hash)
     AND NOT EXISTS (SELECT 1 FROM public.proposta_partes WHERE _token ~ '^[A-Za-z0-9_-]{43}$'
                      AND token_hash = public.proposta_sha(_token)) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'limite');
  END IF;
  _x := public.proposta_publica_parte(_token, _ip_hash);
  IF _x.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'indisponivel'); END IF;
  SELECT * INTO _p FROM public.propostas_compra WHERE id = _x.proposta_id AND organization_id = _x.organization_id;
  SELECT o.nome INTO _org FROM public.organizations o WHERE o.id = _p.organization_id AND o.status = 'ativa';
  IF _p.id IS NULL OR _org IS NULL OR NOT public.proposta_compra_modulo_ligado(_p.organization_id)
     OR _p.situacao = 'rascunho' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'indisponivel');
  END IF;
  SELECT * INTO _cor FROM public.profiles WHERE id = _p.corretor_id;
  RETURN jsonb_build_object(
    'ok', true, 'imobiliaria', _org, 'documento', public.proposta_codigo_documento(_p.id), 'versao', _p.versao,
    'situacao', public.proposta_situacao(_p.situacao, _p.validade_ate), 'validade_ate', _p.validade_ate,
    'conteudo_hash', public.proposta_conteudo_hash(_p.id),
    'voce', jsonb_build_object('papel', _x.papel, 'ordem', _x.ordem, 'nome', _x.nome,
      'documento_final', right(_x.cpf_cnpj, 2),
      'assinado_em', (SELECT a.assinado_em FROM public.proposta_assinaturas a WHERE a.parte_id = _x.id AND a.invalidada_em IS NULL)),
    'imovel', jsonb_build_object('tipo', _p.imovel->>'tipo', 'endereco', _p.imovel->>'endereco',
      'complemento', _p.imovel->>'complemento', 'bairro', _p.imovel->>'bairro', 'cidade', _p.imovel->>'cidade',
      'uf', _p.imovel->>'uf', 'matricula', _p.imovel->>'matricula', 'cartorio', _p.imovel->>'cartorio',
      'iptu', _p.imovel->>'iptu', 'codigo', _p.imovel->>'codigo'),
    'valores', jsonb_build_object('oferta', _p.valor_oferta, 'forma_pagamento', _p.forma_pagamento,
      'sinal', _p.sinal_valor, 'sinal_prazo_dias', _p.sinal_prazo_dias, 'sinal_tipo', _p.sinal_tipo,
      'financiamento_banco', _p.financiamento_banco, 'financiamento_valor', _p.financiamento_valor),
    'condicoes', jsonb_build_object('validade_dias', _p.validade_dias, 'prazo_contrato_dias', _p.prazo_contrato_dias,
      'certidoes', _p.certidoes, 'observacoes', _p.observacoes),
    -- Texto oficial (t_b4e7c368): termos SEM dado pessoal/bancário (RG, endereço, CPF do representante e conta do
    -- vendedor ficam só no PDF), data do documento e o cadastro público da imobiliária.
    'termos', _p.termos - ARRAY['comprador_rg', 'comprador_endereco', 'comprador_representante_cpf', 'vendedor_conta'],
    'documento_data', _p.documento_data, 'cadastro', _p.cadastro,
    'partes', coalesce((SELECT jsonb_agg(jsonb_build_object('papel', y.papel, 'ordem', y.ordem, 'nome', y.nome,
        'tipo_pessoa', y.tipo_pessoa, 'estado_civil', y.estado_civil,
        'assinou', EXISTS (SELECT 1 FROM public.proposta_assinaturas a WHERE a.parte_id = y.id AND a.invalidada_em IS NULL))
        ORDER BY array_position(ARRAY['comprador', 'comprador_conjuge', 'vendedor', 'vendedor_conjuge', 'corretor'], y.papel), y.ordem)
      FROM public.proposta_partes y WHERE y.proposta_id = _p.id), '[]'::jsonb),
    'corretor', jsonb_build_object('nome', nullif(btrim(_cor.nome), ''), 'telefone', public.proposta_fone(_cor.telefone)));
END $function$
;
REVOKE ALL ON FUNCTION public.proposta_publica_ler(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.proposta_publica_ler(text, text) TO service_role;

COMMIT;
