-- F1 "medir" da aprovação automática da captação manual (SPEC t_29c5d321, cartão t_5e4d5f24; migrations aprovadas
-- por Denis em 08/12/2026 dentro do escopo; decisão B de 08/12: só a–d bloqueiam, o resto aprova com selo).
-- NADA muda para o corretor nem para o resultado do envio: o cadastro manual continua aprovando no "Enviar" (PR3b).
-- 1) Tabelas novas exclusive_auto_config (modo por imobiliária; sem linha = 'so_registrar'), exclusive_auto_leitura
--    (leitura do contrato assinado, sem texto, sem nome, CPF/endereço/nome só em md5) e exclusive_auto_registro (medição).
--    RLS ligada e sem política: só as funções abaixo leem/escrevem.
-- 2) exclusive_auto_modo (ler) / exclusive_auto_set_modo (só a plataforma; na F1 só 'desligado'|'so_registrar').
-- 3) exclusive_auto_gravar_leitura: só service_role; exige o caminho original do documento (recusa documento trocado).
-- 4) exclusive_auto_avaliar (STABLE, não grava): bloqueios a–d, avisos e–h, motivos G1–G7, destino auto|selo|bloqueado.
--    Aviso e compara o PAR (CPF, nome) por proprietário (md5 por exclusive_auto_par_md5): nomes trocados divergem.
--    O hash do arquivo só aparece na resposta para a plataforma (MAX); nunca md5 de CPF/nome/endereço.
-- 5) exclusive_auto_registrar / exclusive_auto_decisao: internas (só mt_1b_definer, dono de exclusive_transition).
--    Telemetria NUNCA derruba o envio nem o desfazer: qualquer falha (avaliação, INSERT, modo) é capturada.
-- 6) exclusive_auto_registro_lista: relatório da medição para o admin da imobiliária atual (e a plataforma).
-- 7) exclusive_transition: corpo de PRODUÇÃO de 08/12/2026 (md5 d1694227…, dono mt_1b_definer, DEFINER,
--    search_path '') + 2 linhas: registra a medição no 'enviar' do manual (AUTO_REGISTRA) e marca 'desfeita' no
--    desfazer do admin (AUTO_DESFEITA). CREATE OR REPLACE preserva dono e ACL.
-- Versão 20270315120000: acima da main/produção (20270310120000) e da reserva do B1 papel (20270312120000, PR #544) e das do PR #545 (20270313120000 e 20270314120000).
-- Rollback: docs/sql/rollback/20270315120000_captacao_auto_medir.rollback.sql
BEGIN;

-- 1) Tabelas novas (RLS ligada, sem política: ninguém lê/escreve direto; tudo passa pelas funções abaixo) ----------
CREATE TABLE IF NOT EXISTS public.exclusive_auto_config (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  modo text NOT NULL DEFAULT 'so_registrar' CHECK (modo IN ('desligado', 'so_registrar', 'valendo')),
  alterado_por uuid,
  alterado_em timestamptz NOT NULL DEFAULT now()
);
-- Uma leitura por documento 'assinado'. Sem texto do contrato, sem nome e sem CPF: só datas, números, booleanos e
-- md5 (CPF só dígitos; nome normalizado por exclusive_auto_norm_nome; endereço normalizado por exclusive_norm_address).
CREATE TABLE IF NOT EXISTS public.exclusive_auto_leitura (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  capture_id uuid NOT NULL REFERENCES public.exclusive_captures(id) ON DELETE CASCADE,
  document_id uuid NOT NULL UNIQUE REFERENCES public.exclusive_documents(id) ON DELETE CASCADE,
  storage_path text NOT NULL,
  organization_id uuid NOT NULL,
  arquivo_sha256 text CHECK (arquivo_sha256 ~ '^[0-9a-f]{64}$'),
  data_corpo date, data_registro date, data_inicio date, data_base date,
  data_fonte text CHECK (data_fonte IN ('registro', 'corpo', 'corretor')),
  -- pdf_lido: null = arquivo não é PDF (foto/papel); false = o leitor de PDF falhou; true = o PDF foi lido.
  -- A data do corpo SÓ vale com ausência confirmada de registro (pdf_lido IS NOT FALSE E registro_lido IS NOT TRUE).
  pdf_lido boolean,
  registro_lido boolean, rodadas int CHECK (rodadas BETWEEN 0 AND 50), envelope_incompleto boolean,
  data_manuscrita boolean, eh_contrato boolean, legivel boolean, assinatura_proprietario boolean,
  prazo_dias int CHECK (prazo_dias BETWEEN 1 AND 3650), comissao text CHECK (comissao ~ '^\d{1,2}(,\d{1,2})?$'),
  -- Um PAR por proprietário lido: '<md5 dos dígitos do CPF>|<md5 do nome normalizado>' (lado vazio = não lido).
  -- O par preserva quem é quem: nomes trocados entre CPFs divergem (trava e). Nada em claro.
  proprietario_md5 text[] CHECK (proprietario_md5 IS NULL OR cardinality(proprietario_md5) <= 60),
  endereco_md5 text,
  data_contestada boolean NOT NULL DEFAULT false,
  lido_em timestamptz NOT NULL DEFAULT now(),
  CHECK ((data_base IS NULL) = (data_fonte IS NULL))
);
CREATE INDEX IF NOT EXISTS exclusive_auto_leitura_capture_idx ON public.exclusive_auto_leitura (capture_id);
CREATE INDEX IF NOT EXISTS exclusive_auto_leitura_hash_idx ON public.exclusive_auto_leitura (organization_id, arquivo_sha256);
-- Medição: o que teria acontecido a cada envio do cadastro manual.
CREATE TABLE IF NOT EXISTS public.exclusive_auto_registro (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  capture_id uuid NOT NULL REFERENCES public.exclusive_captures(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL,
  modo text NOT NULL CHECK (modo IN ('so_registrar', 'valendo')),
  bloqueios text[] NOT NULL DEFAULT '{}', avisos text[] NOT NULL DEFAULT '{}', motivos_gestor text[] NOT NULL DEFAULT '{}',
  -- Decisão B (Denis, 08/12): 'selo' = aprova na hora com selo para o gestor revisar; 'erro' = a avaliação falhou.
  destino_previsto text NOT NULL CHECK (destino_previsto IN ('auto', 'selo', 'bloqueado', 'erro')),
  enviado_por_escolha boolean NOT NULL DEFAULT false,
  decisao_final text CHECK (decisao_final IN ('desfeita')),
  criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS exclusive_auto_registro_org_idx ON public.exclusive_auto_registro (organization_id, criado_em);
CREATE INDEX IF NOT EXISTS exclusive_auto_registro_capture_idx ON public.exclusive_auto_registro (capture_id, criado_em);
ALTER TABLE public.exclusive_auto_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exclusive_auto_leitura ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exclusive_auto_registro ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.exclusive_auto_config, public.exclusive_auto_leitura, public.exclusive_auto_registro
  FROM PUBLIC, anon, authenticated;

-- 2) Modo da imobiliária -------------------------------------------------------------------------------------------
-- Ler: quem trabalha com captação na imobiliária atual (ou a plataforma). Sem linha = 'so_registrar'.
CREATE OR REPLACE FUNCTION public.exclusive_auto_modo(_org uuid)
 RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
  IF NOT (coalesce(public.is_platform_super_admin(auth.uid()), false)
          OR (_org = public.current_org_id() AND coalesce(public.has_any_role(auth.uid(),
              ARRAY['corretor','gestor','team_leader','admin','super_admin']::public.app_role[]), false)))
  THEN RAISE EXCEPTION 'Ação não permitida'; END IF;
  RETURN coalesce((SELECT modo FROM public.exclusive_auto_config WHERE organization_id = _org), 'so_registrar');
END $function$;
-- Alterar: só a plataforma (MAX). F1 só aceita 'desligado' e 'so_registrar'; 'valendo' chega com a F3.
CREATE OR REPLACE FUNCTION public.exclusive_auto_set_modo(_org uuid, _modo text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_platform_super_admin(auth.uid()), false)
  THEN RAISE EXCEPTION 'Só a plataforma altera o modo da aprovação automática'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = _org) THEN RAISE EXCEPTION 'Imobiliária inexistente'; END IF;
  IF _modo IS NULL OR _modo NOT IN ('desligado', 'so_registrar') -- MODO_VALENDO_F3
  THEN RAISE EXCEPTION 'Modo inválido'; END IF;
  INSERT INTO public.exclusive_auto_config (organization_id, modo, alterado_por, alterado_em)
    VALUES (_org, _modo, auth.uid(), now())
    ON CONFLICT (organization_id) DO UPDATE SET modo = excluded.modo, alterado_por = excluded.alterado_por,
      alterado_em = excluded.alterado_em;
END $function$;

-- 3) Gravar a leitura: SÓ o servidor (service_role), depois de ler o arquivo do storage --------------------------------
-- Normalização de nome para comparar proprietários sem guardar nome em claro (minúsculas, sem acento, espaços
-- simples). Usada na gravação (md5 do nome lido) e no avaliador (md5 do nome do cadastro).
CREATE OR REPLACE FUNCTION public.exclusive_auto_norm_nome(_t text)
 RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $function$
  SELECT nullif(regexp_replace(trim(lower(translate(coalesce(_t, ''),
    'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ',
    'aaaaaeeeeiiiiooooouuuucnAAAAAEEEEIIIIOOOOOUUUUCN'))), '\s+', ' ', 'g'), '')
$function$;
-- Par (CPF, nome) de um proprietário em md5 — mesmo formato na gravação e no avaliador. NULL = sem nenhum dos dois.
CREATE OR REPLACE FUNCTION public.exclusive_auto_par_md5(_cpf text, _nome text)
 RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO ''
AS $function$
  SELECT CASE WHEN length(regexp_replace(coalesce(_cpf, ''), '\D', '', 'g')) = 11
                OR public.exclusive_auto_norm_nome(_nome) IS NOT NULL
    THEN coalesce(CASE WHEN length(regexp_replace(coalesce(_cpf, ''), '\D', '', 'g')) = 11
                       THEN md5(regexp_replace(_cpf, '\D', '', 'g')) END, '')
         || '|' || coalesce(md5(public.exclusive_auto_norm_nome(_nome)), '') END
$function$;
-- _path: o caminho do arquivo de onde vieram os bytes (o mesmo que a RLS do usuário resolveu antes do download).
-- Se o documento foi substituído no meio da leitura (outro storage_path no mesmo ID), recusa: nunca grava leitura
-- velha num documento novo.
-- _json: arquivo_sha256, data_corpo, data_registro, data_inicio, data_base, data_fonte ('registro'|'corpo'), pdf_lido
-- (null = não-PDF; false = leitor falhou), registro_lido, rodadas, envelope_incompleto, data_manuscrita, eh_contrato,
-- legivel, assinatura_proprietario, prazo_dias, comissao, proprietarios (array de {cpf, nome}; vira o par md5 por
-- pessoa), endereco (texto; vira md5 do endereço normalizado). Nada em texto fica.
CREATE OR REPLACE FUNCTION public.exclusive_auto_gravar_leitura(_capture uuid, _doc uuid, _path text, _json jsonb)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _d public.exclusive_documents%ROWTYPE; _manual boolean; _id uuid; _base date; _fonte text;
  _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  _dt CONSTANT text := '^\d{4}-\d{2}-\d{2}$';
  _corpo date; _reg date; _ini date; _props text[]; _end text; _pl boolean; _rl boolean;
BEGIN
  SELECT * INTO _d FROM public.exclusive_documents WHERE id = _doc AND capture_id = _capture AND kind = 'assinado'
    FOR SHARE;
  SELECT manual INTO _manual FROM public.exclusive_captures WHERE id = _capture;
  IF _d.id IS NULL OR NOT coalesce(_manual, false) THEN RAISE EXCEPTION 'Documento inválido'; END IF;
  IF _path IS NULL OR _d.storage_path IS DISTINCT FROM _path THEN RAISE EXCEPTION 'Documento substituído'; END IF;
  IF jsonb_typeof(_json) <> 'object' THEN RAISE EXCEPTION 'Leitura inválida'; END IF;
  -- Datas: só AAAA-MM-DD válidas, de 2000 em diante e não futuras (início pode ser até 1 ano à frente).
  IF coalesce(_json->>'data_corpo', '') ~ _dt AND pg_input_is_valid(_json->>'data_corpo', 'date') THEN
    _corpo := (_json->>'data_corpo')::date; END IF;
  IF coalesce(_json->>'data_registro', '') ~ _dt AND pg_input_is_valid(_json->>'data_registro', 'date') THEN
    _reg := (_json->>'data_registro')::date; END IF;
  IF coalesce(_json->>'data_inicio', '') ~ _dt AND pg_input_is_valid(_json->>'data_inicio', 'date') THEN
    _ini := (_json->>'data_inicio')::date; END IF;
  IF _corpo > _hoje OR _corpo < date '2000-01-01' THEN _corpo := NULL; END IF;
  IF _reg > _hoje OR _reg < date '2000-01-01' THEN _reg := NULL; END IF;
  IF _ini > _hoje + 366 OR _ini < date '2000-01-01' THEN _ini := NULL; END IF;
  _rl := CASE WHEN jsonb_typeof(_json->'registro_lido') = 'boolean' THEN (_json->>'registro_lido')::boolean END;
  _pl := CASE WHEN jsonb_typeof(_json->'pdf_lido') = 'boolean' THEN (_json->>'pdf_lido')::boolean END;
  -- A regra da data é do servidor TS (captacao-data-base.ts); aqui só se confere que é coerente com a leitura.
  -- Fonte 'corpo' SÓ com ausência confirmada de registro (papel/foto): registro presente (mesmo sem data
  -- confiável) ou falha de leitura do PDF não viram corpo — ficam sem data base (trava a).
  _fonte := _json->>'data_fonte';
  IF _fonte = 'registro' AND _reg IS NOT NULL AND _rl IS TRUE THEN _base := _reg;
  ELSIF _fonte = 'corpo' AND _corpo IS NOT NULL AND _rl IS NOT TRUE AND _pl IS NOT FALSE THEN _base := _corpo;
  ELSE _fonte := NULL; END IF;
  IF _base IS DISTINCT FROM (CASE WHEN coalesce(_json->>'data_base', '') ~ _dt
       AND pg_input_is_valid(_json->>'data_base', 'date') THEN (_json->>'data_base')::date END)
  THEN _base := NULL; _fonte := NULL; END IF;
  SELECT array_agg(DISTINCT p) INTO _props FROM (
    SELECT public.exclusive_auto_par_md5(
             CASE WHEN jsonb_typeof(e->'cpf') = 'string' THEN e->>'cpf' END,
             CASE WHEN jsonb_typeof(e->'nome') = 'string' THEN e->>'nome' END) p
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(_json->'proprietarios') = 'array'
                                     THEN _json->'proprietarios' ELSE '[]'::jsonb END) e
     WHERE jsonb_typeof(e) = 'object' LIMIT 60) s
   WHERE p IS NOT NULL;
  _end := public.exclusive_norm_address(_json->>'endereco');
  INSERT INTO public.exclusive_auto_leitura AS l (capture_id, document_id, storage_path, organization_id, arquivo_sha256,
      data_corpo, data_registro, data_inicio, data_base, data_fonte, pdf_lido, registro_lido, rodadas, envelope_incompleto,
      data_manuscrita, eh_contrato, legivel, assinatura_proprietario, prazo_dias, comissao, proprietario_md5, endereco_md5)
  VALUES (_capture, _doc, _d.storage_path, _d.organization_id,
    CASE WHEN coalesce(_json->>'arquivo_sha256', '') ~ '^[0-9a-f]{64}$' THEN _json->>'arquivo_sha256' END,
    _corpo, _reg, _ini, _base, _fonte, _pl, _rl,
    CASE WHEN coalesce(_json->>'rodadas', '') ~ '^\d{1,2}$' THEN (_json->>'rodadas')::int END,
    CASE WHEN jsonb_typeof(_json->'envelope_incompleto') = 'boolean' THEN (_json->>'envelope_incompleto')::boolean END,
    CASE WHEN jsonb_typeof(_json->'data_manuscrita') = 'boolean' THEN (_json->>'data_manuscrita')::boolean END,
    CASE WHEN jsonb_typeof(_json->'eh_contrato') = 'boolean' THEN (_json->>'eh_contrato')::boolean END,
    CASE WHEN jsonb_typeof(_json->'legivel') = 'boolean' THEN (_json->>'legivel')::boolean END,
    CASE WHEN jsonb_typeof(_json->'assinatura_proprietario') = 'boolean' THEN (_json->>'assinatura_proprietario')::boolean END,
    CASE WHEN coalesce(_json->>'prazo_dias', '') ~ '^\d{1,4}$' AND (_json->>'prazo_dias')::int BETWEEN 1 AND 3650
      THEN (_json->>'prazo_dias')::int END,
    CASE WHEN coalesce(_json->>'comissao', '') ~ '^\d{1,2}(,\d{1,2})?$' THEN _json->>'comissao' END,
    _props, CASE WHEN _end IS NOT NULL THEN md5(_end) END)
  ON CONFLICT (document_id) DO UPDATE SET storage_path = excluded.storage_path, arquivo_sha256 = excluded.arquivo_sha256,
    data_corpo = excluded.data_corpo, data_registro = excluded.data_registro, data_inicio = excluded.data_inicio,
    data_base = excluded.data_base, data_fonte = excluded.data_fonte, pdf_lido = excluded.pdf_lido,
    registro_lido = excluded.registro_lido,
    rodadas = excluded.rodadas, envelope_incompleto = excluded.envelope_incompleto,
    data_manuscrita = excluded.data_manuscrita, eh_contrato = excluded.eh_contrato, legivel = excluded.legivel,
    assinatura_proprietario = excluded.assinatura_proprietario, prazo_dias = excluded.prazo_dias,
    comissao = excluded.comissao, proprietario_md5 = excluded.proprietario_md5, endereco_md5 = excluded.endereco_md5,
    data_contestada = false, lido_em = now()
  RETURNING l.id INTO _id;
  RETURN _id;
END $function$;

-- 4) Avaliador: STABLE, não grava. Usa SÓ dados do banco (leitura do documento 'assinado' ATUAL + cadastro), nunca
-- form_data.data_assinatura (editável). Decisão B (Denis, 08/12): só a–d bloqueiam; o resto aprova com selo.
CREATE OR REPLACE FUNCTION public.exclusive_auto_avaliar(_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _l public.exclusive_auto_leitura%ROWTYPE; _d public.exclusive_documents%ROWTYPE;
  _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date; _tem boolean := false;
  _b text[] := '{}'; _a text[] := '{}'; _g text[] := '{}'; _info text[] := '{}';
  _prazo int; _com text; _ini date; _vence date; _end text; _key text; _cad text[];
  _max boolean := coalesce(public.is_platform_super_admin(auth.uid()), false);
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id;
  -- Matriz §8: quem vê a captação (captador, gestor/TL do time, admin da org) ou a plataforma (MAX, qualquer org).
  IF NOT FOUND OR NOT (public.exclusive_can_view(_id, auth.uid()) OR _max)
  THEN RAISE EXCEPTION 'Captação não disponível'; END IF;
  IF NOT _c.manual THEN RAISE EXCEPTION 'A avaliação vale só para o cadastro manual'; END IF;
  SELECT * INTO _d FROM public.exclusive_documents WHERE capture_id = _id AND kind = 'assinado'
    ORDER BY created_at DESC LIMIT 1;
  -- Leitura de outro arquivo (documento trocado depois da leitura) = sem leitura (trava a: releia).
  IF _d.id IS NOT NULL THEN
    SELECT * INTO _l FROM public.exclusive_auto_leitura WHERE document_id = _d.id AND storage_path = _d.storage_path;
    _tem := FOUND;
  END IF;
  -- Bloqueios (a–d)
  IF _l.legivel IS FALSE OR _l.eh_contrato IS FALSE THEN _b := _b || 'd'::text; END IF;
  IF _l.data_base IS NULL THEN _b := _b || 'a'::text; END IF;
  _prazo := coalesce(_l.prazo_dias, CASE WHEN coalesce(_c.form_data->'condicoes'->>'prazo_dias_numero', '') ~ '^\d{1,4}$'
    THEN nullif((_c.form_data->'condicoes'->>'prazo_dias_numero')::int, 0) END);
  _com := coalesce(_l.comissao, nullif(trim(coalesce(_c.form_data->'condicoes'->>'comissao_percentual_numero', '')), ''));
  IF _prazo IS NULL OR _com IS NULL THEN _b := _b || 'b'::text; END IF;
  _ini := coalesce(_l.data_inicio, _l.data_base);
  IF _ini IS NOT NULL AND _prazo IS NOT NULL THEN
    _vence := _ini + _prazo;
    IF _vence < _hoje THEN _b := _b || 'c'::text; END IF;
  END IF;
  -- Avisos (e–h): aprova com selo
  -- Trava e por PROPRIETÁRIO, comparando o PAR (CPF, nome): cada proprietário lido precisa casar com UM mesmo
  -- proprietário do cadastro — CPF lido = CPF dele E nome lido = nome dele. Nomes trocados entre CPFs divergem;
  -- a ordem não importa. Campo não lido (lado vazio do par) não é comparado; campo lido que o cadastro não tem
  -- naquele proprietário diverge (como antes). Um proprietário que confere não encobre outro divergente.
  -- Nada em claro: md5 com md5 (exclusive_auto_par_md5).
  SELECT array_agg(public.exclusive_auto_par_md5(o->>'cpf', o->>'nome_completo'))
    INTO _cad FROM jsonb_array_elements(public.exclusive_owner_list(_c.form_data)) o;
  IF cardinality(_l.proprietario_md5) > 0 AND EXISTS (
       SELECT 1 FROM unnest(_l.proprietario_md5) lido
        WHERE NOT EXISTS (
          SELECT 1 FROM unnest(coalesce(_cad, '{}'::text[])) cad
           WHERE (split_part(lido, '|', 1) = '' OR split_part(lido, '|', 1) = split_part(cad, '|', 1))
             AND (split_part(lido, '|', 2) = '' OR split_part(lido, '|', 2) = split_part(cad, '|', 2))))
  THEN _a := _a || 'e'::text; END IF;
  _end := public.exclusive_norm_address(_c.form_data->'imovel'->>'endereco');
  IF _l.endereco_md5 IS NOT NULL AND _l.endereco_md5 IS DISTINCT FROM md5(_end) THEN _a := _a || 'f'::text; END IF;
  IF _l.assinatura_proprietario IS FALSE THEN _a := _a || 'g'::text; END IF;
  IF _end IS NOT NULL THEN
    _key := _end || '|' || coalesce(public.exclusive_norm_address(_c.form_data->'imovel'->>'complemento'), '')
                 || '|' || coalesce(public.exclusive_norm_address(_c.form_data->'imovel'->>'municipio'), '');
    -- Mesmo critério de exclusive_address_conflicts (ativa, não vencida, mesma imobiliária).
    WITH outras AS (
      SELECT o.captor_id FROM public.exclusive_captures o
       WHERE o.id <> _id AND o.organization_id = _c.organization_id
         AND o.discarded_at IS NULL AND o.archived_at IS NULL
         AND NOT (o.signed_on IS NOT NULL
                  AND (o.form_data->'condicoes'->>'prazo_dias_numero') ~ '^\d+$'
                  AND o.signed_on + (o.form_data->'condicoes'->>'prazo_dias_numero')::int < _hoje)
         AND public.exclusive_norm_address(o.form_data->'imovel'->>'endereco')
             || '|' || coalesce(public.exclusive_norm_address(o.form_data->'imovel'->>'complemento'), '')
             || '|' || coalesce(public.exclusive_norm_address(o.form_data->'imovel'->>'municipio'), '') = _key)
    SELECT CASE WHEN bool_or(captor_id IS DISTINCT FROM _c.captor_id) THEN 'h'
                WHEN count(*) > 0 THEN 'h_mesmo_corretor' END
      INTO _key FROM outras;
    IF _key = 'h' THEN _a := _a || 'h'::text; ELSIF _key IS NOT NULL THEN _info := _info || _key; END IF;
  END IF;
  -- Motivos de revisão do gestor (G1–G7): aprova com selo
  IF extract(year FROM _l.data_corpo) <> extract(year FROM _l.data_registro) THEN _g := _g || 'G1'::text; END IF;
  IF _l.envelope_incompleto IS TRUE THEN _g := _g || 'G2'::text; END IF;
  IF _l.rodadas > 1 THEN _g := _g || 'G3'::text; END IF;
  IF _l.data_manuscrita IS TRUE AND _l.data_fonte IS DISTINCT FROM 'registro' THEN _g := _g || 'G4'::text; END IF;
  IF _l.arquivo_sha256 IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.exclusive_auto_leitura x JOIN public.exclusive_captures o ON o.id = x.capture_id
        WHERE x.organization_id = _c.organization_id AND x.arquivo_sha256 = _l.arquivo_sha256
          AND x.capture_id <> _id AND o.discarded_at IS NULL) THEN _g := _g || 'G5'::text; END IF;
  IF _l.data_contestada THEN _g := _g || 'G6'::text; END IF;
  IF _l.data_fonte = 'corretor' THEN _g := _g || 'G7'::text; END IF;
  -- Saída alinhada à matriz §8: motivos + leitura (datas, prazo, flags) para quem vê a captação; o hash do
  -- arquivo SÓ para a plataforma (MAX). NUNCA md5 de CPF/nome/endereço, para ninguém.
  RETURN jsonb_build_object('bloqueios', to_jsonb(_b), 'avisos', to_jsonb(_a), 'motivos_gestor', to_jsonb(_g),
    'informativos', to_jsonb(_info),
    'destino', CASE WHEN cardinality(_b) > 0 THEN 'bloqueado'
                    WHEN cardinality(_a) + cardinality(_g) > 0 THEN 'selo' ELSE 'auto' END,
    'tem_leitura', _tem, 'data_base', _l.data_base, 'data_fonte', _l.data_fonte, 'vence_em', _vence,
    'data_corpo', _l.data_corpo, 'data_registro', _l.data_registro, 'data_inicio', _l.data_inicio,
    'prazo_dias', _l.prazo_dias, 'comissao', _l.comissao, 'pdf_lido', _l.pdf_lido,
    'registro_lido', _l.registro_lido, 'rodadas', _l.rodadas, 'envelope_incompleto', _l.envelope_incompleto,
    'data_manuscrita', _l.data_manuscrita, 'eh_contrato', _l.eh_contrato, 'legivel', _l.legivel,
    'assinatura_proprietario', _l.assinatura_proprietario)
    || CASE WHEN _max THEN jsonb_build_object('arquivo_sha256', _l.arquivo_sha256) ELSE '{}'::jsonb END;
END $function$;

-- 5) Registrar (interna, chamada por exclusive_transition no 'enviar' do manual). Telemetria NUNCA derruba o envio:
-- qualquer falha (obter modo, avaliar, INSERT) é capturada; em modo 'so_registrar' uma falha da avaliação vira
-- linha 'erro' (com o SQLSTATE) e o envio segue como hoje.
CREATE OR REPLACE FUNCTION public.exclusive_auto_registrar(_id uuid, _por_escolha boolean)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _org uuid; _modo text := 'so_registrar'; _r jsonb;
BEGIN
  BEGIN
    SELECT organization_id INTO _org FROM public.exclusive_captures WHERE id = _id;
    IF _org IS NOT NULL THEN
      _modo := coalesce((SELECT modo FROM public.exclusive_auto_config WHERE organization_id = _org), 'so_registrar');
    END IF;
  EXCEPTION WHEN others THEN _org := NULL; END;
  IF _org IS NULL OR _modo = 'desligado' THEN RETURN coalesce(_modo, 'desligado'); END IF;
  BEGIN
    _r := public.exclusive_auto_avaliar(_id);
    INSERT INTO public.exclusive_auto_registro (capture_id, organization_id, modo, bloqueios, avisos, motivos_gestor,
        destino_previsto, enviado_por_escolha)
      VALUES (_id, _org, _modo,
        ARRAY(SELECT jsonb_array_elements_text(_r->'bloqueios')), ARRAY(SELECT jsonb_array_elements_text(_r->'avisos')),
        ARRAY(SELECT jsonb_array_elements_text(_r->'motivos_gestor')), _r->>'destino', coalesce(_por_escolha, false));
  EXCEPTION WHEN others THEN
    BEGIN
      INSERT INTO public.exclusive_auto_registro (capture_id, organization_id, modo, avisos, destino_previsto,
          enviado_por_escolha)
        VALUES (_id, _org, _modo, ARRAY['erro:' || SQLSTATE], 'erro', coalesce(_por_escolha, false));
    EXCEPTION WHEN others THEN NULL; END;
  END;
  RETURN _modo;
END $function$;

-- 6) Desfeita pelo admin (exclusive_transition 'devolver' numa aprovada): marca o último registro da captação.
-- Telemetria: uma falha aqui NUNCA impede o desfazer legado.
CREATE OR REPLACE FUNCTION public.exclusive_auto_decisao(_id uuid, _decisao text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
  UPDATE public.exclusive_auto_registro SET decisao_final = _decisao
   WHERE id = (SELECT id FROM public.exclusive_auto_registro WHERE capture_id = _id ORDER BY criado_em DESC, id LIMIT 1);
EXCEPTION WHEN others THEN NULL;
END $function$;

-- 7) Relatório da medição: admin da imobiliária atual (ou a plataforma no contexto da imobiliária). Sem dados pessoais.
CREATE OR REPLACE FUNCTION public.exclusive_auto_registro_lista(_dias int DEFAULT 30)
 RETURNS TABLE(capture_id uuid, modo text, bloqueios text[], avisos text[], motivos_gestor text[], destino_previsto text,
   enviado_por_escolha boolean, decisao_final text, criado_em timestamptz)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _org uuid := public.current_org_id();
BEGIN
  IF auth.uid() IS NULL OR _org IS NULL OR NOT (coalesce(public.is_platform_super_admin(auth.uid()), false)
       OR coalesce(public.has_any_role(auth.uid(), ARRAY['admin','super_admin']::public.app_role[]), false))
  THEN RAISE EXCEPTION 'Ação não permitida'; END IF;
  RETURN QUERY SELECT r.capture_id, r.modo, r.bloqueios, r.avisos, r.motivos_gestor, r.destino_previsto,
      r.enviado_por_escolha, r.decisao_final, r.criado_em
    FROM public.exclusive_auto_registro r
   WHERE r.organization_id = _org AND r.criado_em >= now() - make_interval(days => greatest(1, least(coalesce(_dias, 30), 366)))
   ORDER BY r.criado_em DESC;
END $function$;

REVOKE ALL ON FUNCTION public.exclusive_auto_modo(uuid), public.exclusive_auto_set_modo(uuid, text),
  public.exclusive_auto_gravar_leitura(uuid, uuid, text, jsonb), public.exclusive_auto_avaliar(uuid),
  public.exclusive_auto_registrar(uuid, boolean), public.exclusive_auto_decisao(uuid, text),
  public.exclusive_auto_registro_lista(int), public.exclusive_auto_norm_nome(text), public.exclusive_auto_par_md5(text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_modo(uuid), public.exclusive_auto_set_modo(uuid, text),
  public.exclusive_auto_avaliar(uuid), public.exclusive_auto_registro_lista(int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_gravar_leitura(uuid, uuid, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.exclusive_auto_registrar(uuid, boolean), public.exclusive_auto_decisao(uuid, text)
  TO mt_1b_definer;

-- 7) exclusive_transition (produção d1694227…) ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.exclusive_transition(_id uuid, _action text, _detail text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _c public.exclusive_captures%ROWTYPE; _i integer;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR NOT public.exclusive_can_view(_id, auth.uid()) THEN RAISE EXCEPTION 'Captação não disponível'; END IF;
  IF _action = 'enviar' AND _c.manual THEN
    -- Cadastro manual: contrato assinado + Plano de Marketing + data de assinatura -> aprovada na hora (PR3b, pergunta 3).
    IF _c.status NOT IN ('rascunho','devolvida') OR NOT public.exclusive_is_editor(_id,auth.uid())
      OR nullif(trim(_c.broker_name),'') IS NULL
    THEN RAISE EXCEPTION 'Ação não permitida'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND kind='assinado')
    THEN RAISE EXCEPTION 'Anexe o contrato assinado antes de enviar'; END IF;
    IF NOT public.exclusive_plano_ok(_c.organization_id, _c.form_data)
    THEN RAISE EXCEPTION 'Marque ao menos 1 ação no Plano de Marketing antes de enviar'; END IF;
    UPDATE public.exclusive_captures SET status='enviada', updated_at=now() WHERE id=_id;
    INSERT INTO public.exclusive_history(capture_id,actor_id,action,detail)
      VALUES (_id,auth.uid(),_action,nullif(trim(coalesce(_detail,'')),''));
    -- t_5e4d5f24 F1: mede o que a aprovação automática com travas faria (modo so_registrar); o envio segue igual.
    PERFORM public.exclusive_auto_registrar(_id, false); -- AUTO_REGISTRA
    PERFORM public.exclusive_aprovar_auto(_id, 'manual');
    RETURN;
  ELSIF _action = 'enviar' THEN
    IF _c.status NOT IN ('rascunho','devolvida') OR NOT public.exclusive_is_editor(_id,auth.uid())
      OR nullif(trim(_c.broker_name),'') IS NULL
      OR NOT public.exclusive_required_fields(_c.form_data,_c.broker_cpf,_c.broker_creci)
    THEN RAISE EXCEPTION 'Preencha todos os campos obrigatórios antes do envio'; END IF;
    -- Cada proprietário da lista (1..N) — t_58effd65.
    FOR _i IN 1..jsonb_array_length(public.exclusive_owner_list(_c.form_data)) LOOP
      IF NOT (EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND owner_index=_i AND kind='cnh')
        OR (EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND owner_index=_i AND kind='rg')
        AND EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND owner_index=_i AND kind='cpf')))
      THEN RAISE EXCEPTION 'Anexe RG e CPF ou CNH de cada proprietário (falta o %º)', _i; END IF;
    END LOOP;
    -- Documentos do imóvel obrigatórios no envio (Denis, 15/10/2026). Comprovante de residência segue opcional.
    IF NOT EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND owner_index=0 AND kind='matricula')
      OR NOT EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND owner_index=0 AND kind='iptu')
    THEN RAISE EXCEPTION 'Anexe a matrícula e o IPTU do imóvel antes de enviar'; END IF;
    IF NOT public.exclusive_plano_ok(_c.organization_id, _c.form_data)
    THEN RAISE EXCEPTION 'Marque ao menos 1 ação no Plano de Marketing antes de enviar'; END IF;
    UPDATE public.exclusive_captures SET status='enviada', updated_at=now() WHERE id=_id;
  ELSIF _action = 'assinatura' THEN
    IF _c.manual OR _c.status <> 'enviada' OR NOT public.exclusive_is_manager(_id,auth.uid())
    THEN RAISE EXCEPTION 'Ação não permitida'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.exclusive_documents WHERE capture_id=_id AND kind='gerado')
    THEN RAISE EXCEPTION 'Gere o contrato antes de enviar para assinatura'; END IF;
    UPDATE public.exclusive_captures SET status='em_assinatura',updated_at=now() WHERE id=_id;
  ELSIF _action = 'aprovar' THEN
    -- PR3b: a aprovação é automática (exclusive_aprovar_auto). Ninguém aprova pelo botão/RPC.
    RAISE EXCEPTION 'Ação não permitida'; -- SEM_APROVAR_MANUAL
  ELSIF _action = 'devolver' AND _c.status = 'aprovada' THEN
    -- Desfazer captação aprovada (PR3b, pergunta 2): só o ADMIN, com motivo e sem venda ativa ligada.
    IF NOT public.exclusive_is_manager(_id,auth.uid())
      OR NOT coalesce(public.has_any_role(auth.uid(), ARRAY['admin','super_admin']::public.app_role[]), false)
    THEN RAISE EXCEPTION 'Só o administrador da imobiliária desfaz uma captação aprovada'; END IF;
    IF _c.archived_at IS NOT NULL
      OR nullif(trim(coalesce(_detail,'')),'') IS NULL OR length(_detail) > 1000
    THEN RAISE EXCEPTION 'Informe o motivo da devolução'; END IF;
    IF public.exclusive_venda_ativa(_id) IS NOT NULL
    THEN RAISE EXCEPTION 'Esta captação tem uma venda ativa ligada. Arquive ou cancele a venda antes de devolver.'; END IF;
    UPDATE public.exclusive_captures SET status='devolvida', signed_on=NULL, updated_at=now() WHERE id=_id;
    -- O contrato assinado fica como histórico; o PDF gerado (sem assinatura) sai para ser refeito.
    DELETE FROM public.exclusive_documents WHERE capture_id=_id AND kind = 'gerado' AND NOT _c.manual;
    INSERT INTO public.exclusive_history(capture_id,actor_id,action,detail)
      VALUES (_id,auth.uid(),'aprovacao_desfeita',
        'Aprovada antes' || coalesce(' (assinada em ' || to_char(_c.signed_on,'DD/MM/YYYY') || ')','')
        || '; contrato assinado mantido como histórico');
    -- t_5e4d5f24 F1: a medição guarda que o admin desfez esta aprovação.
    IF _c.manual THEN PERFORM public.exclusive_auto_decisao(_id, 'desfeita'); END IF; -- AUTO_DESFEITA
  ELSIF _action = 'devolver' THEN
    IF _c.status NOT IN ('enviada','em_assinatura') OR NOT public.exclusive_is_manager(_id,auth.uid())
      OR nullif(trim(coalesce(_detail,'')),'') IS NULL OR length(_detail) > 1000
    THEN RAISE EXCEPTION 'Informe o motivo da devolução'; END IF;
    UPDATE public.exclusive_captures SET status='devolvida',updated_at=now() WHERE id=_id;
    -- Manual: o contrato assinado é a prova do cadastro e fica; só a normal descarta o PDF.
    DELETE FROM public.exclusive_documents WHERE capture_id=_id
      AND (kind = 'gerado' OR (kind = 'assinado' AND NOT _c.manual));
  ELSE RAISE EXCEPTION 'Ação inválida'; END IF;
  INSERT INTO public.exclusive_history(capture_id,actor_id,action,detail)
    VALUES (_id,auth.uid(),_action,nullif(trim(coalesce(_detail,'')),''));
END $function$
;

COMMIT;
