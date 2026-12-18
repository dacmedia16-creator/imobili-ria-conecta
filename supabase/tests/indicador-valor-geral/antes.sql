-- Montagem ANTES da migration (dados fictícios): 3 vendas "existentes" com indicador + foto do cálculo atual.
\set org 'a2289484-0000-4000-8000-0000000000a0'
\set capt 'a2289484-0000-4000-8000-000000000002'
\set vend 'a2289484-0000-4000-8000-000000000003'
\set ind 'a2289484-0000-4000-8000-000000000004'
\set admin 'a2289484-0000-4000-8000-000000000001'
SET LOCAL session_replication_role = replica;
INSERT INTO public.organizations (id, slug, nome, status, cnpj, cor_primaria, cor_secundaria) VALUES
  (:'org', 'teste-indicacao-geral', 'Imobiliaria Exemplo Indicacao', 'ativa', '00000000000191', '#112233', '#445566');
INSERT INTO auth.users (id) SELECT unnest(ARRAY[:'admin', :'capt', :'vend', :'ind']::uuid[]);
INSERT INTO public.profiles (id, nome, email, ativo, organization_id) VALUES
  (:'admin', 'Ana Admin', 'admin-ind@exemplo.test', true, :'org'),
  (:'capt', 'Carla Captadora', 'capt-ind@exemplo.test', true, :'org'),
  (:'vend', 'Rafael Vendedor', 'vend-ind@exemplo.test', true, :'org'),
  (:'ind', 'Felipe Indicador', 'ind-ind@exemplo.test', true, :'org');
INSERT INTO public.organization_members (organization_id, user_id, ativo) SELECT :'org', u, true FROM unnest(ARRAY[:'admin', :'capt', :'vend', :'ind']::uuid[]) u;
INSERT INTO public.user_roles (user_id, role, organization_id) VALUES
  (:'admin', 'admin', :'org'), (:'capt', 'corretor', :'org'), (:'vend', 'corretor', :'org'), (:'ind', 'corretor', :'org');
-- Caso-modelo: R$ 300.000 × 5% = 15.000 bruto; captador 2.936,25 e vendedor 2.936,25; indicador do captador 978,75;
-- sem REMAX: saldo inicial da imobiliária = valor_comissao_imobiliaria.
CREATE TEMP SEQUENCE seq_cod START 101;
CREATE FUNCTION pg_temp.venda(_cod text, _ind_capt numeric, _ind_vend numeric) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE _s uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.sales (id, organization_id, corretor_id, corretor_captador_id, corretor_captador,
    corretor_vendedor_id, corretor_vendedor, coordenador_id, status, modalidade, imovel_id, codigo_interno, midia,
    valor_anunciado, valor_negociado, percentual_comissao, valor_total_comissao,
    valor_comissao_captador, valor_comissao_vendedor, valor_comissao_imobiliaria,
    indicador_captador, indicador_captador_id, valor_comissao_indicador_captador,
    indicador_vendedor, indicador_vendedor_id, valor_comissao_indicador_vendedor)
  VALUES (_s, 'a2289484-0000-4000-8000-0000000000a0', 'a2289484-0000-4000-8000-000000000002',
    'a2289484-0000-4000-8000-000000000002', 'Carla Captadora', 'a2289484-0000-4000-8000-000000000003', 'Rafael Vendedor',
    'a2289484-0000-4000-8000-000000000001', 'rascunho'::public.sale_status, 'padrao', 'QA-IND-' || _cod,
    '999999997-' || nextval('pg_temp.seq_cod'), 'Placa', 300000, 300000, 5, 15000, 2936.25, 2936.25, 9127.50,
    CASE WHEN _ind_capt > 0 THEN 'Felipe Indicador' END, CASE WHEN _ind_capt > 0 THEN 'a2289484-0000-4000-8000-000000000004'::uuid END, NULLIF(_ind_capt, 0),
    CASE WHEN _ind_vend > 0 THEN 'Felipe Indicador' END, CASE WHEN _ind_vend > 0 THEN 'a2289484-0000-4000-8000-000000000004'::uuid END, NULLIF(_ind_vend, 0));
  RETURN _s;
END $$;
DO $$ BEGIN PERFORM pg_temp.venda('1', 978.75, 0); END $$;
DO $$ BEGIN PERFORM pg_temp.venda('2', 0, 500); END $$;
DO $$ BEGIN PERFORM pg_temp.venda('3', 978.75, 500); END $$;
DO $$ BEGIN PERFORM pg_temp.venda('4', 0, 0); END $$;
-- Estado de produção (migration 20261223120000): anon sem execução.
REVOKE EXECUTE ON FUNCTION public.calcular_distribuicao_venda(public.sales) FROM anon, PUBLIC;
-- Foto do cálculo ATUAL (antes da migration), sem trigger e sem linha gravada em venda_distribuicao.
CREATE TABLE public.zz_prova_antes AS
  SELECT s.id, public.calcular_distribuicao_venda(s) AS r FROM public.sales s;
