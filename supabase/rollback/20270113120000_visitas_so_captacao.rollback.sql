-- Reversão da 20270113120000_visitas_so_captacao (t_a86cb8b7). Volta a ligação pelo ANÚNCIO (20270111130000).
--
-- Emergência (parar de trazer, sem mexer em nada): UPDATE public.sync_org_map SET visita_visitas = false;
--
-- Reversão completa, nesta ordem (lição t_ec2962bd: tirar a trava NOVA antes de consertar os dados):
--  1) tira a trava visita_visitas_ligada e o CHECK novo de ligacao;
--  2) APAGA só as cópias ligadas SÓ pela captação (code vazio). Os originais continuam no Visita; para
--     reenviá-las, a reversão do Visita (20261130120000) zera a versão enviada dessas fichas.
--     As 50 antigas (com código) NÃO são apagadas: só perdem a coluna capture_id.
--  3) volta as 3 funções da 20270111130000 (texto literal) e tira as funções novas;
--  4) tira a coluna capture_id e o índice, volta NOT NULL em code/code_key e o CHECK antigo;
--  5) apaga o registro 20270113120000 do histórico de migrations.
BEGIN;
ALTER TABLE public.visita_visitas DROP CONSTRAINT IF EXISTS visita_visitas_ligada;
ALTER TABLE public.visita_visitas DROP CONSTRAINT IF EXISTS visita_visitas_ligacao_check;
DELETE FROM public.visita_visitas WHERE code IS NULL OR code_key IS NULL;
UPDATE public.visita_visitas SET ligacao = 'endereco' WHERE ligacao NOT IN ('lista', 'endereco');
ALTER TABLE public.visita_visitas ADD CONSTRAINT visita_visitas_ligacao_check CHECK (ligacao IN ('lista', 'endereco'));

-- 3) ligação pelo endereço: rua + número com UM único anúncio de venda (última coleta boa do XML) -----------
CREATE OR REPLACE FUNCTION public.visita_visitas_anuncio_por_endereco(_org uuid, _rua text, _numero text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  WITH run AS (SELECT (public.remax_xml_last_ok(_org)).id AS id),
  alvo AS (SELECT public.remax_norm_rua(_rua) AS rua,
                  nullif(ltrim(substring(coalesce(_numero, '') FROM '^\s*([0-9]{1,6})'), '0'), '') AS num),
  c AS (
    SELECT l.code_key, l.code FROM public.remax_xml_listings l, run, alvo
     WHERE alvo.rua IS NOT NULL AND alvo.num IS NOT NULL
       AND l.organization_id = _org AND l.last_run = run.id AND l.negocio = 'venda'
       AND public.remax_norm_rua(l.rua) = alvo.rua
       AND nullif(ltrim(substring(coalesce(l.numero, '') FROM '^\s*([0-9]{1,6})'), '0'), '') = alvo.num)
  SELECT CASE WHEN count(DISTINCT c.code_key) = 1 THEN min(c.code) END FROM c
$$;
REVOKE ALL ON FUNCTION public.visita_visitas_anuncio_por_endereco(uuid, text, text) FROM PUBLIC, anon, authenticated;

-- 4) gravação do lote (só service_role: sync-satelites) ----------------------------------------------------
-- Devolve contagens e a lista {ficha_id, versao} para confirmar no Visita (inclusive as que não ligaram,
-- para não voltarem a cada rodada). Item inválido é ignorado e não confirmado.
CREATE OR REPLACE FUNCTION public.visita_visitas_gravar(_org uuid, _itens jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  i jsonb; v_ficha uuid; v_ver bigint; v_code text; v_lig text; v_broker uuid; v_n jsonb;
  v_data timestamptz; v_resp timestamptz; v_remover boolean;
  g int := 0; rm int := 0; sem int := 0; rep int := 0; inv int := 0; conf jsonb := '[]'::jsonb;
  ts constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}';
BEGIN
  IF _org IS NULL OR jsonb_typeof(_itens) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'visita_visitas_gravar: org e itens (lista) são obrigatórios';
  END IF;
  IF jsonb_array_length(_itens) > 200 THEN RAISE EXCEPTION 'visita_visitas_gravar: no máximo 200 itens'; END IF;
  FOR i IN SELECT e FROM jsonb_array_elements(_itens) e LOOP
    IF jsonb_typeof(i) <> 'object'
       OR coalesce(i->>'ficha_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR coalesce(i->>'versao', '') !~ '^[1-9][0-9]{0,17}$' THEN
      inv := inv + 1; CONTINUE;
    END IF;
    v_ficha := (i->>'ficha_id')::uuid; v_ver := (i->>'versao')::bigint;
    -- Já tenho esta versão (ou mais nova): só confirma de novo.
    IF EXISTS (SELECT 1 FROM public.visita_visitas WHERE organization_id = _org AND visita_ficha_id = v_ficha
                AND versao >= v_ver) THEN
      rep := rep + 1; conf := conf || jsonb_build_object('ficha_id', v_ficha, 'versao', v_ver); CONTINUE;
    END IF;
    v_remover := coalesce(i->>'remover', '') = 'true';
    v_code := NULL; v_lig := NULL;
    v_data := CASE WHEN coalesce(i->>'data_visita', '') ~ ts THEN (i->>'data_visita')::timestamptz END;
    IF NOT v_remover AND v_data IS NOT NULL THEN
      IF coalesce(i->>'remax_codigo', '') ~ '^[0-9]{9}-[0-9]{1,6}$' THEN
        v_code := i->>'remax_codigo'; v_lig := 'lista';
      ELSIF jsonb_typeof(i->'endereco_chave') = 'object' THEN
        v_code := public.visita_visitas_anuncio_por_endereco(_org, i->'endereco_chave'->>'rua', i->'endereco_chave'->>'numero');
        IF v_code IS NOT NULL THEN v_lig := 'endereco'; END IF;
      END IF;
    END IF;
    IF v_code IS NULL THEN
      -- Removida no Visita, ou deixou de ligar (ex.: endereço editado): sai daqui também.
      DELETE FROM public.visita_visitas WHERE organization_id = _org AND visita_ficha_id = v_ficha AND versao < v_ver;
      IF FOUND THEN rm := rm + 1; ELSE sem := sem + 1; END IF;
      conf := conf || jsonb_build_object('ficha_id', v_ficha, 'versao', v_ver); CONTINUE;
    END IF;
    SELECT p.id INTO v_broker FROM public.profiles p
     WHERE p.id::text = coalesce(i->>'adm_user_id', '') AND p.organization_id = _org;
    v_n := CASE WHEN jsonb_typeof(i->'notas') = 'object' THEN i->'notas' ELSE '{}'::jsonb END;
    v_resp := CASE WHEN coalesce(i->>'respondida_em', '') ~ ts THEN (i->>'respondida_em')::timestamptz END;
    INSERT INTO public.visita_visitas AS t (organization_id, visita_ficha_id, versao, code, code_key, ligacao, broker_id,
      data_visita, situacao, nota_localizacao, nota_tamanho, nota_planta, nota_acabamento, nota_conservacao,
      nota_areas_comuns, nota_preco, nota_corretor, respondida_em, comentario, recebido_em)
    VALUES (_org, v_ficha, v_ver, v_code, public.portal_code_key(v_code), v_lig, v_broker, v_data,
      left(coalesce(i->>'situacao', ''), 40),
      CASE WHEN v_n->>'localizacao' ~ '^[1-5]$' THEN (v_n->>'localizacao')::smallint END,
      CASE WHEN v_n->>'tamanho' ~ '^[1-5]$' THEN (v_n->>'tamanho')::smallint END,
      CASE WHEN v_n->>'planta' ~ '^[1-5]$' THEN (v_n->>'planta')::smallint END,
      CASE WHEN v_n->>'acabamento' ~ '^[1-5]$' THEN (v_n->>'acabamento')::smallint END,
      CASE WHEN v_n->>'conservacao' ~ '^[1-5]$' THEN (v_n->>'conservacao')::smallint END,
      CASE WHEN v_n->>'areas_comuns' ~ '^[1-5]$' THEN (v_n->>'areas_comuns')::smallint END,
      CASE WHEN v_n->>'preco' ~ '^[1-5]$' THEN (v_n->>'preco')::smallint END,
      CASE WHEN v_n->>'corretor' ~ '^[1-5]$' THEN (v_n->>'corretor')::smallint END,
      v_resp, nullif(left(btrim(coalesce(i->>'comentario', '')), 500), ''), now())
    ON CONFLICT (organization_id, visita_ficha_id) DO UPDATE SET
      versao = EXCLUDED.versao, code = EXCLUDED.code, code_key = EXCLUDED.code_key, ligacao = EXCLUDED.ligacao,
      broker_id = EXCLUDED.broker_id, data_visita = EXCLUDED.data_visita, situacao = EXCLUDED.situacao,
      nota_localizacao = EXCLUDED.nota_localizacao, nota_tamanho = EXCLUDED.nota_tamanho,
      nota_planta = EXCLUDED.nota_planta, nota_acabamento = EXCLUDED.nota_acabamento,
      nota_conservacao = EXCLUDED.nota_conservacao, nota_areas_comuns = EXCLUDED.nota_areas_comuns,
      nota_preco = EXCLUDED.nota_preco, nota_corretor = EXCLUDED.nota_corretor,
      respondida_em = EXCLUDED.respondida_em, comentario = EXCLUDED.comentario, recebido_em = now()
     WHERE t.versao < EXCLUDED.versao;
    g := g + 1; conf := conf || jsonb_build_object('ficha_id', v_ficha, 'versao', v_ver);
  END LOOP;
  RETURN jsonb_build_object('gravadas', g, 'removidas', rm, 'sem_ligacao', sem, 'repetidas', rep,
                            'invalidas', inv, 'confirmar', conf);
END $$;
REVOKE ALL ON FUNCTION public.visita_visitas_gravar(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.visita_visitas_gravar(uuid, jsonb) TO service_role;

-- 5) leitura no Feedback (mesma permissão da tela) -----------------------------------------------------
-- Pode ver: quem pode cuidar do feedback do código (owner_feedback_can_edit: admin, responsável pela
-- captação/coleta, gestor/TL dele) ou quem recebe o anúncio na lista base do XML (feedback_xml_base).
-- Devolve uma linha por visita presencial no período, SEM corretor nem visitante.
CREATE OR REPLACE FUNCTION public.owner_feedback_visitas(_code text, _de date, _ate date)
RETURNS TABLE(data_visita date, respondida boolean, nota_localizacao smallint, nota_tamanho smallint,
  nota_planta smallint, nota_acabamento smallint, nota_conservacao smallint, nota_areas_comuns smallint,
  nota_preco smallint, nota_corretor smallint, comentario text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _org uuid := public.current_org_id(); _key text := public.portal_code_key(_code); _ok boolean;
BEGIN
  IF auth.uid() IS NULL OR _org IS NULL OR NOT coalesce(public.owner_feedback_enabled(), false) THEN RETURN; END IF;
  IF _de IS NULL OR _ate IS NULL OR _ate < _de OR _ate - _de > 400 THEN RETURN; END IF;
  _ok := public.owner_feedback_can_edit(_code);
  IF NOT _ok THEN
    BEGIN
      _ok := EXISTS (SELECT 1 FROM public.feedback_xml_base() b WHERE b.code_key = _key);
    EXCEPTION WHEN insufficient_privilege THEN _ok := false;
    END;
  END IF;
  IF NOT _ok THEN RETURN; END IF;
  RETURN QUERY
  SELECT (v.data_visita AT TIME ZONE 'America/Sao_Paulo')::date, v.respondida_em IS NOT NULL,
         v.nota_localizacao, v.nota_tamanho, v.nota_planta, v.nota_acabamento, v.nota_conservacao,
         v.nota_areas_comuns, v.nota_preco, v.nota_corretor, v.comentario
    FROM public.visita_visitas v
   WHERE v.organization_id = _org AND v.code_key = _key
     AND (v.data_visita AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _de AND _ate
   ORDER BY v.data_visita DESC;
END $$;
REVOKE ALL ON FUNCTION public.owner_feedback_visitas(text, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_feedback_visitas(text, date, date) TO authenticated;

DROP FUNCTION IF EXISTS public.visita_captacoes_lista(uuid);
DROP FUNCTION IF EXISTS public.visita_captacao_por_endereco(uuid, text, text);
DROP FUNCTION IF EXISTS public.visita_captacao_ativa(public.exclusive_captures);
DROP FUNCTION IF EXISTS public.visita_endereco_chave(text);
DROP FUNCTION IF EXISTS public.visita_endereco_curto(text);
DROP INDEX IF EXISTS public.visita_visitas_capture_idx;
ALTER TABLE public.visita_visitas DROP COLUMN IF EXISTS capture_id;
ALTER TABLE public.visita_visitas ALTER COLUMN code SET NOT NULL;
ALTER TABLE public.visita_visitas ALTER COLUMN code_key SET NOT NULL;
DELETE FROM supabase_migrations.schema_migrations WHERE version = '20270113120000';
COMMIT;
