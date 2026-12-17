-- "Virou venda" (t_f780fa98 / t_b7d81156, decisão de Denis 17/12/2026): SÓ o botão muda.
-- Botão: captador dono, líder dele e admin/super_admin da mesma organização. Colega de equipe fora.
-- Proposta de compra e conversão de lead do CRM seguem com a regra de hoje (exclusive_pode_virar_venda
-- NÃO é alterada). Para não duplicar a criação da venda:
--   exclusive_virar_venda_interna(_id)  = criação da venda, sem checagem de quem pode (só o servidor chama)
--   exclusive_virar_venda(_id)          = porta do botão: confere exclusive_pode_abrir_venda e chama a interna
--   crm_converter_venda / proposta_criar_venda = mesma checagem de hoje, agora chamam a interna
-- Corpos copiados da produção; só mudam as linhas citadas. Donos e permissões preservados.
BEGIN;

CREATE FUNCTION public.exclusive_pode_abrir_venda(_id uuid, _actor uuid)
 RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
  RETURN coalesce((
    SELECT public.exclusive_capture_enabled()
      AND _actor IS NOT NULL AND _actor = auth.uid()
      AND public.is_active_user(_actor)
      AND public.has_any_role(_actor, ARRAY['corretor','gestor','team_leader','admin','super_admin']::public.app_role[])
      AND EXISTS (
        SELECT 1 FROM public.exclusive_captures c
        WHERE c.id = _id AND c.organization_id = public.current_org_id()
          AND c.status = 'aprovada' AND c.archived_at IS NULL AND c.discarded_at IS NULL
          AND (
            c.captor_id = _actor
            OR public.is_lead_of(_actor, c.captor_id)
            OR public.has_any_role(_actor, ARRAY['admin','super_admin']::public.app_role[])
          ))), false);
END $function$;

-- Criação da venda, sem checagem de quem pode.
CREATE FUNCTION public.exclusive_virar_venda_interna(_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _actor uuid := auth.uid(); _sale uuid;
        _im jsonb; _p1 jsonb; _p2 jsonb; _v text; _valor numeric; _uf text;
        _lider uuid; _lider_nome text; _captador_nome text; _existente jsonb;
        _fi jsonb; _tipo text; _util numeric; _terreno numeric;
BEGIN
  -- Trava a captação: chamadas simultâneas esperam aqui e enxergam a venda já criada.
  SELECT * INTO _c FROM public.exclusive_captures
    WHERE id = _id AND organization_id = public.current_org_id() FOR UPDATE;
  -- Sem checagem de quem pode: cada porta (botão, CRM, proposta) confere a sua regra antes de chamar.
  IF NOT FOUND OR _actor IS NULL THEN
    RAISE EXCEPTION 'Captação não disponível' USING ERRCODE = '42501';
  END IF;
  _existente := public.exclusive_venda_ativa(_id);
  IF _existente IS NOT NULL THEN
    RETURN jsonb_build_object('criada', false, 'venda', _existente);
  END IF;

  _im := coalesce(_c.form_data->'imovel', '{}'::jsonb);
  _p1 := _c.form_data->'proprietario_1';
  _p2 := _c.form_data->'proprietario_2';
  _fi := CASE WHEN jsonb_typeof(_c.form_data->'ficha') = 'object' THEN _c.form_data->'ficha' ELSE '{}'::jsonb END;
  _tipo := public.ficha_tipo_do_texto(_im->>'tipo_imovel');
  _util := CASE WHEN _tipo IS DISTINCT FROM 'Terreno' THEN public.ficha_area_do_texto(_fi->>'area_util_m2') END;
  -- Unidade em condomínio: "terreno" seria fração ideal; não leva.
  _terreno := CASE WHEN _tipo IN ('Apartamento', 'Cobertura', 'Studio') THEN NULL
                   ELSE public.ficha_area_do_texto(_fi->>'area_terreno_m2') END;
  -- "R$ 870.000,00" -> 870000.00 (texto livre da captação; inválido fica em branco)
  _v := regexp_replace(coalesce(_im->>'valor_imovel', ''), '[^0-9,.]', '', 'g');
  _v := CASE WHEN _v LIKE '%,%' THEN replace(replace(_v, '.', ''), ',', '.') ELSE replace(_v, '.', '') END;
  _valor := CASE WHEN _v ~ '^[0-9]{1,13}([.][0-9]{1,2})?$' THEN _v::numeric END;
  _uf := upper(btrim(coalesce(_im->>'estado', '')));
  IF _uf !~ '^[A-Z]{2}$' THEN _uf := NULL; END IF;
  SELECT coalesce(nullif(btrim(p.nome), ''), nullif(btrim(_c.broker_name), '')) INTO _captador_nome
    FROM public.profiles p WHERE p.id = _c.captor_id;
  SELECT t.lider_id, nullif(btrim(lp.nome), '') INTO _lider, _lider_nome
    FROM public.team_members tm
    JOIN public.teams t ON t.id = tm.team_id AND t.organization_id = _c.organization_id
    LEFT JOIN public.profiles lp ON lp.id = t.lider_id
    WHERE tm.membro_id = _c.captor_id AND t.lider_id IS DISTINCT FROM _c.captor_id
    LIMIT 1;

  PERFORM set_config('app.virou_venda', 'on', true);
  INSERT INTO public.sales (
    corretor_id, status, modalidade, exclusive_capture_id,
    imovel_endereco, imovel_logradouro, imovel_complemento, imovel_bairro, imovel_cidade, imovel_uf,
    matricula, iptu, valor_anunciado,
    corretor_captador_id, corretor_captador, lider_captador_id, lider_captador_nome,
    corretor_vendedor_id, corretor_vendedor,
    tipo_imovel, area_util_m2, area_construida_m2, area_terreno_m2, ano_construcao,
    quartos, suites, banheiros, vagas, area_origem)
  VALUES (
    _actor, 'rascunho', 'padrao', _c.id,
    nullif(concat_ws(' - ', nullif(btrim(_im->>'endereco'), ''), nullif(btrim(_im->>'complemento'), '')), ''),
    -- endereço da captação é texto livre: número e CEP ficam para o corretor (decisão 08/10)
    nullif(btrim(_im->>'endereco'), ''),
    nullif(btrim(_im->>'complemento'), ''),
    nullif(btrim(_im->>'bairro'), ''),
    nullif(btrim(_im->>'municipio'), ''),
    _uf,
    nullif(concat_ws(' — ', nullif(btrim(_im->>'numero_matricula'), ''), nullif(btrim(_im->>'cartorio_registro'), '')), ''),
    nullif(btrim(_im->>'classificacao_fiscal_iptu'), ''),
    _valor,
    _c.captor_id, _captador_nome, _lider, CASE WHEN _lider IS NOT NULL THEN _lider_nome END,
    _actor, (SELECT nullif(btrim(nome), '') FROM public.profiles WHERE id = _actor),
    _tipo, _util,
    CASE WHEN _tipo IS DISTINCT FROM 'Terreno' THEN public.ficha_area_do_texto(_fi->>'area_construida_m2') END,
    _terreno,
    CASE WHEN _tipo IS DISTINCT FROM 'Terreno' THEN
      public.ficha_int_do_texto(_fi->>'ano_construcao', 1800, extract(year FROM now())::int + 1) END,
    CASE WHEN _tipo IS DISTINCT FROM 'Terreno' THEN public.ficha_int_do_texto(_fi->>'quartos', 0, 99) END,
    CASE WHEN _tipo IS DISTINCT FROM 'Terreno' THEN public.ficha_int_do_texto(_fi->>'suites', 0, 99) END,
    CASE WHEN _tipo IS DISTINCT FROM 'Terreno' THEN public.ficha_int_do_texto(_fi->>'banheiros', 0, 99) END,
    CASE WHEN _tipo IS DISTINCT FROM 'Terreno' THEN public.ficha_int_do_texto(_fi->>'vagas', 0, 99) END,
    CASE WHEN _util IS NOT NULL OR _terreno IS NOT NULL THEN 'captacao' END)
  RETURNING id INTO _sale;
  PERFORM set_config('app.virou_venda', 'off', true);

  INSERT INTO public.sale_parties (sale_id, papel, tipo_pessoa, nome, rg, cpf_cnpj, email, telefone,
    endereco, nacionalidade, estado_civil)
  SELECT _sale, x.papel, 'fisica', nullif(btrim(x.o->>'nome_completo'), ''), nullif(btrim(x.o->>'rg'), ''),
    nullif(btrim(x.o->>'cpf'), ''), nullif(btrim(x.o->>'email'), ''), nullif(btrim(x.o->>'telefone_1'), ''),
    nullif(btrim(x.o->>'endereco_completo'), ''), nullif(btrim(x.o->>'nacionalidade'), ''),
    nullif(btrim(x.o->>'estado_civil'), '')
  -- Todos os proprietários viram vendedor_N (1º sempre; demais com nome) — t_58effd65.
  FROM (SELECT 'vendedor_' || l.n, l.o
          FROM jsonb_array_elements(public.exclusive_owner_list(_c.form_data)) WITH ORDINALITY l(o, n)) x(papel, o)
  WHERE x.papel = 'vendedor_1' OR nullif(btrim(coalesce(x.o->>'nome_completo', '')), '') IS NOT NULL;
  INSERT INTO public.sale_parties (sale_id, papel, tipo_pessoa) VALUES (_sale, 'comprador_1', 'fisica');

  INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail)
    VALUES (_c.id, _actor, 'virou_venda', _sale::text);
  RETURN jsonb_build_object('criada', true, 'venda', public.exclusive_venda_ativa(_id));
END $function$;

-- Porta do botão.
CREATE OR REPLACE FUNCTION public.exclusive_virar_venda(_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NOT public.exclusive_pode_abrir_venda(_id, auth.uid()) THEN
    RAISE EXCEPTION 'Só o corretor captador, o líder dele ou um administrador podem transformar esta captação em venda.'
      USING ERRCODE = '42501';
  END IF;
  RETURN public.exclusive_virar_venda_interna(_id);
END $function$;

-- Tela da captação: pode_virar (regra de hoje, proposta) + pode_abrir (botão).
CREATE OR REPLACE FUNCTION public.exclusive_venda_da_captacao(_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _pode boolean := public.exclusive_pode_virar_venda(_id, auth.uid());
        _abrir boolean := public.exclusive_pode_abrir_venda(_id, auth.uid());
BEGIN
  IF NOT (_pode OR _abrir OR coalesce(public.exclusive_can_view(_id, auth.uid()), false)) THEN
    RAISE EXCEPTION 'Captação não disponível' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('pode_virar', _pode, 'pode_abrir', _abrir, 'venda', public.exclusive_venda_ativa(_id));
END $function$;

-- Lista/mapa: pode_virar_venda passa a seguir a regra do botão.
CREATE OR REPLACE FUNCTION public.mapa_captacoes_v2()
 RETURNS TABLE(id uuid, codigo text, tipo_imovel text, bairro text, cidade text, captador text, geo_lat double precision, geo_lon double precision, detalhe boolean, pode_abrir boolean, endereco text, status text, signed_on date, prazo_dias text, estado text, geo_key text, valor_imovel text, captador_id uuid, captador_telefone text, captador_email text, equipe text, negociacao boolean, negociacao_desde date, pode_virar_venda boolean, codigo_remax text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  _org uuid := public.current_org_id();
  _amplo boolean;
BEGIN
  IF NOT public.relatorio_regiao_permitido() THEN
    RAISE EXCEPTION 'Ação não permitida' USING ERRCODE = '42501';
  END IF;
  IF NOT coalesce(public.exclusive_capture_enabled(), false) THEN
    RETURN;  -- módulo de captação desligado nesta imobiliária: mapa vazio
  END IF;
  _amplo := coalesce(public.has_any_role(auth.uid(),
    ARRAY['gestor','admin','super_admin']::public.app_role[]), false);
  RETURN QUERY
  WITH c AS (
    SELECT x.id, x.form_data, x.broker_name, x.captor_id, x.geo_lat, x.geo_lon, x.geo_key, x.status,
           x.signed_on, x.created_at,
           coalesce(public.exclusive_can_view(x.id, auth.uid()), false) AS abre,
           v.id AS venda_id, v.status AS venda_status
    FROM public.exclusive_captures x
    LEFT JOIN public.sales v ON v.exclusive_capture_id = x.id AND v.organization_id = _org
      AND v.status NOT IN ('arquivada', 'cancelada')
    WHERE x.organization_id = _org
      -- PR2b (t_c20f3723): regra única captacao_ativa — vendida e vencida saem do mapa (finalizada também).
      AND public.captacao_ativa(x)
  ), d AS (
    SELECT c.*, (_amplo OR c.abre) AS det,
           (c.venda_id IS NOT NULL AND public.venda_situacao_captacao(c.venda_status) = 'em_negociacao') AS neg
    FROM c
  )
  SELECT d.id,
         upper(left(d.id::text, 8)),
         nullif(btrim(d.form_data->'imovel'->>'tipo_imovel'), ''),
         nullif(btrim(d.form_data->'imovel'->>'bairro'), ''),
         nullif(btrim(d.form_data->'imovel'->>'municipio'), ''),
         coalesce(nullif(btrim(d.broker_name), ''), nullif(btrim(p.nome), '')),
         d.geo_lat,
         d.geo_lon,
         d.det,
         d.abre,
         CASE WHEN d.det THEN nullif(btrim(d.form_data->'imovel'->>'endereco'), '') END,
         CASE WHEN d.det THEN d.status END,
         CASE WHEN d.det THEN d.signed_on END,
         CASE WHEN d.det THEN d.form_data->'condicoes'->>'prazo_dias_numero' END,
         CASE WHEN d.abre THEN nullif(btrim(d.form_data->'imovel'->>'estado'), '') END,
         CASE WHEN d.abre THEN d.geo_key END,
         nullif(btrim(d.form_data->'imovel'->>'valor_imovel'), ''),
         d.captor_id,
         -- contato do corretor captador: só de perfil ativo da mesma imobiliária
         CASE WHEN p.ativo THEN nullif(btrim(p.telefone), '') END,
         CASE WHEN p.ativo THEN nullif(btrim(p.email), '') END,
         eq.nome,
         d.neg,
         CASE WHEN d.neg THEN (
           SELECT (min(h.created_at) AT TIME ZONE 'America/Sao_Paulo')::date
           FROM public.exclusive_history h
           WHERE h.capture_id = d.id AND h.action = 'em_negociacao' AND h.detail = d.venda_id::text) END,
         (d.venda_id IS NULL AND public.exclusive_pode_abrir_venda(d.id, auth.uid())),
         -- código do anúncio RE/MAX ("Anúncio nos portais"), vínculo vigente: ativo ou aguardando o
         -- gestor (Denis, 29/11). Já é público no site RE/MAX; nenhum dado do proprietário.
         anu.codigo
  FROM d
  LEFT JOIN public.profiles p ON p.id = d.captor_id AND p.organization_id = _org
  LEFT JOIN LATERAL (
    SELECT nullif(btrim(t.nome), '') AS nome
    FROM public.team_members tm
    JOIN public.teams t ON t.id = tm.team_id AND t.organization_id = _org
    WHERE tm.membro_id = d.captor_id AND tm.organization_id = _org
    ORDER BY tm.created_at
    LIMIT 1
  ) eq ON true
  LEFT JOIN public.mapa_captacoes_codigos_remax(_org) anu ON anu.capture_id = d.id
  ORDER BY d.created_at DESC;
END $function$;

-- CRM e proposta: checagem de hoje, criação pela interna.
CREATE OR REPLACE FUNCTION public.crm_converter_venda(_lead uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.crm_ctx(); _me uuid := auth.uid(); _l public.leads; _sale uuid; _r jsonb;
  _vend uuid; _vend_nome text; _cap uuid; _cap_nome text; _cod text;
BEGIN
  _l := public.lead_pega(_lead, _org);
  IF _l.funil <> 'venda' THEN RAISE EXCEPTION 'Lead nao e do funil de venda' USING ERRCODE = '22023'; END IF;
  IF _l.sale_id IS NOT NULL THEN RETURN _l.sale_id; END IF;
  IF _l.etapa = 'perdido' THEN RAISE EXCEPTION 'Lead encerrado' USING ERRCODE = '42501'; END IF;
  -- A venda recebe telefone/e-mail do lead: só depois do aceite (mesma regra do lead_contatos), para ninguém.
  IF _l.aceito_em IS NULL OR _l.no_banco_desde IS NOT NULL THEN
    RAISE EXCEPTION 'Aceite o lead antes de converter' USING ERRCODE = '42501';
  END IF;
  IF NOT public.has_any_role(_me, ARRAY['corretor','gestor','team_leader','admin','super_admin']::public.app_role[]) THEN
    RAISE EXCEPTION 'Seu papel nao cria venda' USING ERRCODE = '42501';
  END IF;
  IF _l.responsavel_id IS NULL AND NOT public.leads_gestor() THEN
    RAISE EXCEPTION 'Lead sem responsavel' USING ERRCODE = '42501';
  END IF;
  PERFORM public.lead_checar_atendimento(_l, _me);
  _vend := coalesce(_l.responsavel_id, _me);
  SELECT nullif(btrim(nome), '') INTO _vend_nome FROM public.profiles WHERE id = _vend;

  IF _l.capture_id IS NOT NULL AND public.exclusive_capture_enabled()
     AND public.exclusive_pode_virar_venda(_l.capture_id, _me) THEN
    _r := public.exclusive_virar_venda_interna(_l.capture_id);
    IF NOT coalesce((_r->>'criada')::boolean, false) THEN
      RAISE EXCEPTION 'Este imovel ja tem venda em andamento (%)', coalesce(_r->'venda'->>'codigo', '')
        USING ERRCODE = '23505';
    END IF;
    _sale := (_r->'venda'->>'id')::uuid;
    UPDATE public.sales SET corretor_vendedor_id = _vend, corretor_vendedor = _vend_nome WHERE id = _sale;
  ELSE
    IF _l.captador_id IS NOT NULL AND public.lead_pode_ser_responsavel(_l.captador_id, _org) THEN
      _cap := _l.captador_id;
      SELECT nullif(btrim(nome), '') INTO _cap_nome FROM public.profiles WHERE id = _cap;
    END IF;
    _cod := nullif(btrim(coalesce(_l.anuncio_codigo, '')), '');
    IF _cod IS NOT NULL AND EXISTS (SELECT 1 FROM public.sales WHERE organization_id = _org AND imovel_id = _cod
         AND status NOT IN ('arquivada', 'cancelada')) THEN
      _cod := NULL; -- código já tem venda em andamento: o corretor informa depois
    END IF;
    INSERT INTO public.sales (corretor_id, imovel_id, corretor_vendedor_id, corretor_vendedor,
                              corretor_captador_id, corretor_captador)
    VALUES (_me, _cod, _vend, _vend_nome, _cap, _cap_nome)
    RETURNING id INTO _sale;
    INSERT INTO public.sale_parties (sale_id, papel, tipo_pessoa) VALUES (_sale, 'vendedor_1', 'fisica');
    INSERT INTO public.sale_parties (sale_id, papel, tipo_pessoa) VALUES (_sale, 'comprador_1', 'fisica');
  END IF;
  UPDATE public.sale_parties SET nome = _l.nome, telefone = _l.telefone, email = _l.email
   WHERE sale_id = _sale AND papel = 'comprador_1';

  UPDATE public.leads SET sale_id = _sale, convertido_em = now(), updated_at = now(),
         etapa = 'ganho', etapa_em = CASE WHEN etapa = 'ganho' THEN etapa_em ELSE now() END,
         proximo_contato_em = NULL, proximo_contato_motivo = NULL,
         ultima_interacao_em = CASE WHEN responsavel_id = _me THEN now() ELSE ultima_interacao_em END
   WHERE id = _l.id;
  IF _l.etapa <> 'ganho' THEN
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, de, para, autor_id)
    VALUES (_org, _l.id, 'etapa', _l.etapa, 'ganho', _me);
  END IF;
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota, autor_id)
  VALUES (_org, _l.id, 'convertido', 'venda', upper(left(_sale::text, 8)), _me);
  RETURN _sale;
END $function$;

CREATE OR REPLACE FUNCTION public.proposta_criar_venda(_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _p public.propostas_compra; _r jsonb; _sale uuid; _c public.proposta_partes; _cc public.proposta_partes;
        _v record;
BEGIN
  _p := public.proposta_pega(_id);
  IF _p.venda_id IS NOT NULL THEN
    RETURN jsonb_build_object('criada', false, 'venda_id', _p.venda_id);
  END IF;
  IF _p.situacao <> 'aceita' THEN
    RAISE EXCEPTION 'Só proposta aceita (todas as partes assinaram) vira venda.' USING ERRCODE = '22023';
  END IF;
  -- Mesma regra de hoje (proposta segue como era): a porta confere antes da interna.
  IF NOT public.exclusive_pode_virar_venda(_p.capture_id, auth.uid()) THEN
    RAISE EXCEPTION 'Só o captador, corretores e o gestor da mesma equipe podem transformar esta captação em venda.'
      USING ERRCODE = '42501';
  END IF;
  _r := public.exclusive_virar_venda_interna(_p.capture_id);
  IF NOT coalesce((_r->>'criada')::boolean, false) THEN
    RAISE EXCEPTION 'Já existe uma venda aberta para este imóvel (código %). Abra a venda existente.',
      _r->'venda'->>'codigo' USING ERRCODE = '22023';
  END IF;
  _sale := (_r->'venda'->>'id')::uuid;

  UPDATE public.sales SET valor_negociado = _p.valor_oferta,
         forma_pagamento = CASE _p.forma_pagamento WHEN 'a_vista' THEN 'À vista'
           WHEN 'sinal_financiamento' THEN 'Sinal + financiamento' WHEN 'sinal_parcelas' THEN 'Sinal + parcelas' END
   WHERE id = _sale;

  SELECT * INTO _c FROM public.proposta_partes WHERE proposta_id = _id AND papel = 'comprador' AND ordem = 1;
  SELECT * INTO _cc FROM public.proposta_partes WHERE proposta_id = _id AND papel = 'comprador_conjuge' AND ordem = 1;
  UPDATE public.sale_parties SET tipo_pessoa = _c.tipo_pessoa, nome = _c.nome,
         razao_social = CASE WHEN _c.tipo_pessoa = 'juridica' THEN _c.nome END,
         cpf_cnpj = _c.cpf_cnpj, cnpj = CASE WHEN _c.tipo_pessoa = 'juridica' THEN _c.cpf_cnpj END,
         email = _c.email, telefone = _c.telefone,
         estado_civil = CASE _c.estado_civil WHEN 'casado' THEN 'Casado(a)' WHEN 'uniao_estavel' THEN 'União estável'
           WHEN 'solteiro' THEN 'Solteiro(a)' WHEN 'divorciado' THEN 'Divorciado(a)' WHEN 'viuvo' THEN 'Viúvo(a)'
           WHEN 'separado' THEN 'Separado(a)' END,
         conjuge_nome = _cc.nome, conjuge_cpf = _cc.cpf_cnpj
   WHERE sale_id = _sale AND papel = 'comprador_1';

  -- Vendedores: completa o que veio da captação com o que foi conferido na proposta (cônjuge, contato).
  FOR _v IN SELECT x.*, cj.nome AS cj_nome, cj.cpf_cnpj AS cj_doc FROM public.proposta_partes x
              LEFT JOIN public.proposta_partes cj ON cj.proposta_id = x.proposta_id AND cj.papel = 'vendedor_conjuge' AND cj.ordem = x.ordem
             WHERE x.proposta_id = _id AND x.papel = 'vendedor' LOOP
    UPDATE public.sale_parties SET nome = coalesce(_v.nome, nome), cpf_cnpj = coalesce(_v.cpf_cnpj, cpf_cnpj),
           telefone = coalesce(_v.telefone, telefone), email = coalesce(_v.email, email),
           conjuge_nome = coalesce(_v.cj_nome, conjuge_nome), conjuge_cpf = coalesce(_v.cj_doc, conjuge_cpf)
     WHERE sale_id = _sale AND papel = 'vendedor_' || _v.ordem;
  END LOOP;

  INSERT INTO public.sale_payment (sale_id, organization_id, tipo_pagamento, entrada_valor, financiamento,
    financiamento_banco, financiamento_valor, observacoes)
  VALUES (_sale, _p.organization_id, CASE WHEN _p.forma_pagamento = 'sinal_financiamento' THEN 'financiamento' ELSE 'vista' END,
    CASE WHEN _p.forma_pagamento <> 'a_vista' THEN _p.sinal_valor END, _p.forma_pagamento = 'sinal_financiamento',
    CASE WHEN _p.forma_pagamento = 'sinal_financiamento' THEN _p.financiamento_banco END,
    CASE WHEN _p.forma_pagamento = 'sinal_financiamento' THEN _p.financiamento_valor END,
    left('Da proposta ' || public.proposta_codigo_documento(_p.id) || ' v' || _p.versao ||
         coalesce(' (sinal em até ' || _p.sinal_prazo_dias || ' dias úteis, arras ' ||
           CASE _p.sinal_tipo WHEN 'penitenciais' THEN 'penitenciais' ELSE 'confirmatórias' END || ')', '') ||
         coalesce('. ' || _p.observacoes, ''), 2000))
  ON CONFLICT (sale_id) DO NOTHING;

  UPDATE public.propostas_compra SET venda_id = _sale, venda_criada_em = now(), venda_criada_por = auth.uid(),
         atualizado_em = now() WHERE id = _id RETURNING * INTO _p;
  PERFORM public.proposta_evento(_p, 'venda_criada', _r->'venda'->>'codigo');
  RETURN jsonb_build_object('criada', true, 'venda_id', _sale, 'venda', _r->'venda');
END $function$;

GRANT CREATE ON SCHEMA public TO mt_1b_definer;
ALTER FUNCTION public.exclusive_pode_abrir_venda(uuid, uuid) OWNER TO mt_1b_definer;
ALTER FUNCTION public.exclusive_virar_venda_interna(uuid) OWNER TO mt_1b_definer;
REVOKE CREATE ON SCHEMA public FROM mt_1b_definer;

REVOKE ALL ON FUNCTION public.exclusive_pode_abrir_venda(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exclusive_pode_abrir_venda(uuid, uuid) TO authenticated, service_role;
-- Interna: o cliente (authenticated/anon) não chama. Só as portas SECURITY DEFINER.
REVOKE ALL ON FUNCTION public.exclusive_virar_venda_interna(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.exclusive_virar_venda_interna(uuid) TO postgres;

COMMIT;
