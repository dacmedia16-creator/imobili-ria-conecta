-- Visitas do Visita MAX ligadas SÓ pela CAPTAÇÃO (Denis 29/11, tópico 6238, t_a86cb8b7: "só captação").
--
-- Antes (20270111130000): a visita ligava ao ANÚNCIO (código da lista do site RE/MAX ou rua + número com um
-- único anúncio do XML). Agora os anúncios deixam de ser fonte e NÃO ficam como reserva:
--  1) visita_captacoes_lista(org): captações ATIVAS da imobiliária (aprovadas, não finalizadas, não arquivadas,
--     não descartadas). O sync-satelites manda essa lista ao Visita (mesmo canal HMAC), e a Nova Ficha mostra
--     só ela. Sai: id, captador, código do anúncio ligado (só para busca), tipo, "rua, número" (sem
--     complemento), bairro e cidade. Nunca proprietário, CPF, telefone ou valores.
--     Captação finalizada/arquivada/descartada some da lista e não pode mais ser escolhida.
--     Visita já ligada não é apagada quando a captação é finalizada depois (pesquisa respondida mais tarde).
--  2) visita_visitas_gravar liga pela captação escolhida na lista (adm_captacao_id, da MESMA imobiliária) ou,
--     no modo manual, por rua + número que batam com UMA ÚNICA captação ativa. Ambíguo = não liga.
--     O código de anúncio (remax_codigo) que ainda chegar é IGNORADO.
--  3) Visitas antigas (ligadas a anúncio): NADA é apagado. Ficam como histórico, com o código. Quando o código
--     está ligado a uma captação (mesma regra do Feedback: owner_feedback_captura), a migration guarda a
--     captação nelas (idempotente: só onde capture_id ainda está vazio). Se a ficha antiga voltar do Visita
--     (pesquisa respondida depois) sem ligar a captação, as notas são atualizadas e o código antigo fica.
--     O código antigo nunca é apagado, nem quando a ficha passa a ligar por captação.
--  4) owner_feedback_visitas(código): mostra SÓ as visitas ligadas à captação do imóvel (owner_feedback_captura).
--     Antiga sem captação correspondente fica guardada (histórico), mas não aparece no Feedback.
-- Mantém: idempotência por versão, isolamento por imobiliária, nada de nome/telefone de visitante, e a chave
-- sync_org_map.visita_visitas (desligada = nada é buscado nem enviado).
-- Rollback: supabase/rollback/20270113120000_visitas_so_captacao.rollback.sql
BEGIN;

-- 1) colunas novas --------------------------------------------------------------------------------------
ALTER TABLE public.visita_visitas ADD COLUMN IF NOT EXISTS capture_id uuid;
ALTER TABLE public.visita_visitas ALTER COLUMN code DROP NOT NULL;
ALTER TABLE public.visita_visitas ALTER COLUMN code_key DROP NOT NULL;
ALTER TABLE public.visita_visitas DROP CONSTRAINT IF EXISTS visita_visitas_ligacao_check;
ALTER TABLE public.visita_visitas ADD CONSTRAINT visita_visitas_ligacao_check
  CHECK (ligacao IN ('lista', 'endereco', 'captacao', 'captacao_endereco'));
-- Toda linha tem captação ou (histórico) código de anúncio.
ALTER TABLE public.visita_visitas DROP CONSTRAINT IF EXISTS visita_visitas_ligada;
ALTER TABLE public.visita_visitas ADD CONSTRAINT visita_visitas_ligada
  CHECK (capture_id IS NOT NULL OR (code IS NOT NULL AND code_key IS NOT NULL));
CREATE INDEX IF NOT EXISTS visita_visitas_capture_idx
  ON public.visita_visitas (organization_id, capture_id, data_visita) WHERE capture_id IS NOT NULL;
COMMENT ON COLUMN public.visita_visitas.capture_id IS
  'Captação (exclusive_captures) da visita. Fonte única desde t_a86cb8b7; code/code_key ficam só no histórico.';

-- 2) chave de endereço: rua normalizada + número (mesmo corte do adm_endereco_chave do Visita) ---------------
CREATE OR REPLACE FUNCTION public.visita_endereco_chave(_endereco text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  WITH p AS (SELECT btrim(split_part(coalesce(_endereco, ''), ',', 1)) AS s1,
                    btrim(split_part(coalesce(_endereco, ''), ',', 2)) AS s2),
  q AS (SELECT nullif(ltrim(coalesce(substring(s2 FROM '^(?:[Nn][º°oO.]?\s*)?([0-9]{1,6})(?:\D|$)'),
                                     substring(s1 FROM '\s[Nn]?[º°oO.]?\s*([0-9]{1,6})\s*$')), '0'), '') AS num,
               public.remax_norm_rua(btrim(split_part(split_part(
                 btrim(regexp_replace(s1, '\s[Nn]?[º°oO.]?\s*[0-9]{1,6}\s*$', '')), '(', 1), ' - ', 1))) AS rua
          FROM p)
  SELECT CASE WHEN num IS NOT NULL AND char_length(coalesce(rua, '')) >= 3 THEN rua || '|' || num END FROM q
$$;

-- Endereço que vai para o Visita: SÓ "rua, número" (sem complemento: o texto livre pode ter nome do
-- proprietário, como já visto no ensaio da 20261129 do Visita). Sem número reconhecível = só a rua.
CREATE OR REPLACE FUNCTION public.visita_endereco_curto(_endereco text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  WITH p AS (SELECT btrim(split_part(coalesce(_endereco, ''), ',', 1)) AS s1,
                    btrim(split_part(coalesce(_endereco, ''), ',', 2)) AS s2),
  q AS (SELECT nullif(ltrim(coalesce(substring(s2 FROM '^(?:[Nn][º°oO.]?\s*)?([0-9]{1,6})(?:\D|$)'),
                                     substring(s1 FROM '\s[Nn]?[º°oO.]?\s*([0-9]{1,6})\s*$')), '0'), '') AS num,
               left(btrim(split_part(split_part(
                 btrim(regexp_replace(s1, '\s[Nn]?[º°oO.]?\s*[0-9]{1,6}\s*$', '')), '(', 1), ' - ', 1)), 120) AS rua
          FROM p)
  SELECT CASE WHEN char_length(coalesce(rua, '')) < 3 THEN NULL
              WHEN num IS NULL THEN rua ELSE rua || ', ' || num END FROM q
$$;

-- Captação ativa = aprovada, não finalizada, não arquivada e não descartada.
CREATE OR REPLACE FUNCTION public.visita_captacao_ativa(_c public.exclusive_captures)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT _c.status = 'aprovada' AND _c.finalizada_at IS NULL AND _c.archived_at IS NULL AND _c.discarded_at IS NULL
$$;

-- Manual: rua + número com UMA ÚNICA captação ativa da imobiliária. Prédio com várias captações = NULL.
CREATE OR REPLACE FUNCTION public.visita_captacao_por_endereco(_org uuid, _rua text, _numero text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  WITH alvo AS (
    SELECT public.remax_norm_rua(_rua) AS rua,
           nullif(ltrim(substring(coalesce(_numero, '') FROM '^\s*([0-9]{1,6})'), '0'), '') AS num),
  c AS (
    SELECT c.id FROM public.exclusive_captures c, alvo
     WHERE alvo.rua IS NOT NULL AND alvo.num IS NOT NULL AND char_length(alvo.rua) >= 3
       AND c.organization_id = _org AND public.visita_captacao_ativa(c)
       AND public.visita_endereco_chave(c.form_data->'imovel'->>'endereco') = alvo.rua || '|' || alvo.num)
  SELECT CASE WHEN count(*) = 1 THEN min(c.id::text)::uuid END FROM c
$$;
REVOKE ALL ON FUNCTION public.visita_captacao_por_endereco(uuid, text, text) FROM PUBLIC, anon, authenticated;

-- 3) lista para a Nova Ficha do Visita (só service_role: sync-satelites) ----------------------------------
CREATE OR REPLACE FUNCTION public.visita_captacoes_lista(_org uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce(jsonb_agg(x.item ORDER BY x.criado), '[]'::jsonb) FROM (
    SELECT c.created_at AS criado, jsonb_strip_nulls(jsonb_build_object(
      'captacao_id', c.id,
      'adm_captor_id', c.captor_id,
      'codigo', (SELECT l.listing_code FROM public.exclusive_listing_links l
                  WHERE l.capture_id = c.id AND l.organization_id = c.organization_id AND l.status = 'ativo'
                  ORDER BY l.linked_at DESC LIMIT 1),
      'tipo', nullif(left(btrim(coalesce(c.form_data->'imovel'->>'tipo_imovel', '')), 60), ''),
      'endereco', public.visita_endereco_curto(c.form_data->'imovel'->>'endereco'),
      'bairro', nullif(left(btrim(coalesce(c.form_data->'imovel'->>'bairro', '')), 80), ''),
      'cidade', nullif(left(btrim(coalesce(c.form_data->'imovel'->>'cidade', c.form_data->'imovel'->>'municipio', '')), 80), '')
    )) AS item
      FROM public.exclusive_captures c
     WHERE _org IS NOT NULL AND c.organization_id = _org AND public.visita_captacao_ativa(c)
     ORDER BY c.created_at DESC
     LIMIT 1500
  ) x
$$;
REVOKE ALL ON FUNCTION public.visita_captacoes_lista(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.visita_captacoes_lista(uuid) TO service_role;

-- 4) gravação: liga SÓ pela captação --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.visita_visitas_gravar(_org uuid, _itens jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  i jsonb; v_ficha uuid; v_ver bigint; v_cap uuid; v_lig text; v_broker uuid; v_n jsonb;
  v_data timestamptz; v_resp timestamptz; v_remover boolean; v_hist boolean;
  v_old_cap uuid; v_old_lig text; v_old_code text;
  g int := 0; rm int := 0; sem int := 0; rep int := 0; inv int := 0; hist int := 0; conf jsonb := '[]'::jsonb;
  ts constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}';
  uu constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  IF _org IS NULL OR jsonb_typeof(_itens) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'visita_visitas_gravar: org e itens (lista) são obrigatórios';
  END IF;
  IF jsonb_array_length(_itens) > 200 THEN RAISE EXCEPTION 'visita_visitas_gravar: no máximo 200 itens'; END IF;
  FOR i IN SELECT e FROM jsonb_array_elements(_itens) e LOOP
    IF jsonb_typeof(i) <> 'object'
       OR coalesce(i->>'ficha_id', '') !~* uu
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
    v_cap := NULL; v_lig := NULL; v_old_cap := NULL; v_old_lig := NULL; v_old_code := NULL;
    SELECT t.capture_id, t.ligacao, t.code INTO v_old_cap, v_old_lig, v_old_code FROM public.visita_visitas t
     WHERE t.organization_id = _org AND t.visita_ficha_id = v_ficha;
    v_data := CASE WHEN coalesce(i->>'data_visita', '') ~ ts THEN (i->>'data_visita')::timestamptz END;
    -- Visita antiga (com código de anúncio): NUNCA é apagada aqui (exclusão só com aprovação de Denis).
    -- Removida/desfeita no Visita: só avança a versão e fica como histórico.
    IF v_old_code IS NOT NULL AND (v_remover OR v_data IS NULL) THEN
      -- Removida/cancelada no Visita: não apaga (histórico), mas tira do Feedback do proprietário.
      UPDATE public.visita_visitas t SET versao = v_ver, capture_id = NULL WHERE t.organization_id = _org AND t.visita_ficha_id = v_ficha
         AND t.versao < v_ver;
      hist := hist + 1; conf := conf || jsonb_build_object('ficha_id', v_ficha, 'versao', v_ver); CONTINUE;
    END IF;
    IF NOT v_remover AND v_data IS NOT NULL THEN
      -- a) captação escolhida na lista: da MESMA imobiliária e ativa (ou a mesma já guardada nesta visita, para
      --    a pesquisa respondida depois não apagar a visita quando a captação já foi finalizada).
      IF coalesce(i->>'adm_captacao_id', '') ~* uu THEN
        SELECT c.id INTO v_cap FROM public.exclusive_captures c
         WHERE c.id = (i->>'adm_captacao_id')::uuid AND c.organization_id = _org
           AND (public.visita_captacao_ativa(c) OR c.id = v_old_cap);
        IF v_cap IS NOT NULL THEN v_lig := 'captacao'; END IF;
      END IF;
      -- b) modo manual: rua + número com UMA única captação ativa. (remax_codigo é ignorado.)
      --    Endereço igual ao da captação já guardada = mantém (mesmo se ela foi finalizada ou ficou ambígua);
      --    endereço editado = liga de novo pela regra (outra captação única, ou nenhuma).
      IF v_cap IS NULL AND jsonb_typeof(i->'endereco_chave') = 'object' THEN
        IF v_old_cap IS NOT NULL AND public.visita_endereco_chave(
             (SELECT c.form_data->'imovel'->>'endereco' FROM public.exclusive_captures c
               WHERE c.id = v_old_cap AND c.organization_id = _org))
           = public.remax_norm_rua(i->'endereco_chave'->>'rua') || '|'
             || nullif(ltrim(substring(coalesce(i->'endereco_chave'->>'numero', '') FROM '^\s*([0-9]{1,6})'), '0'), '') THEN
          v_cap := v_old_cap; v_lig := coalesce(v_old_lig, 'captacao_endereco');
        ELSE
          v_cap := public.visita_captacao_por_endereco(_org, i->'endereco_chave'->>'rua', i->'endereco_chave'->>'numero');
          IF v_cap IS NOT NULL THEN v_lig := 'captacao_endereco'; END IF;
        END IF;
      END IF;
    END IF;
    -- Histórico: ficha antiga ligada a anúncio que voltou sem captação (ex.: pesquisa respondida depois).
    v_hist := v_cap IS NULL AND v_old_code IS NOT NULL;
    IF v_cap IS NULL AND NOT v_hist THEN
      -- Removida no Visita, ou deixou de ligar (ex.: endereço editado): sai daqui também.
      DELETE FROM public.visita_visitas WHERE organization_id = _org AND visita_ficha_id = v_ficha AND versao < v_ver;
      IF FOUND THEN rm := rm + 1; ELSE sem := sem + 1; END IF;
      conf := conf || jsonb_build_object('ficha_id', v_ficha, 'versao', v_ver); CONTINUE;
    END IF;
    SELECT p.id INTO v_broker FROM public.profiles p
     WHERE p.id::text = coalesce(i->>'adm_user_id', '') AND p.organization_id = _org;
    v_n := CASE WHEN jsonb_typeof(i->'notas') = 'object' THEN i->'notas' ELSE '{}'::jsonb END;
    v_resp := CASE WHEN coalesce(i->>'respondida_em', '') ~ ts THEN (i->>'respondida_em')::timestamptz END;
    IF v_hist THEN
      -- Só atualiza notas/data/situação; mantém código e ligação. Se o código ganhou captação depois da
      -- migration, religa agora (idempotente).
      UPDATE public.visita_visitas t SET versao = v_ver, broker_id = v_broker, data_visita = v_data,
        capture_id = coalesce(t.capture_id, public.owner_feedback_captura(_org, t.code)),
        situacao = left(coalesce(i->>'situacao', ''), 40),
        nota_localizacao = CASE WHEN v_n->>'localizacao' ~ '^[1-5]$' THEN (v_n->>'localizacao')::smallint END,
        nota_tamanho = CASE WHEN v_n->>'tamanho' ~ '^[1-5]$' THEN (v_n->>'tamanho')::smallint END,
        nota_planta = CASE WHEN v_n->>'planta' ~ '^[1-5]$' THEN (v_n->>'planta')::smallint END,
        nota_acabamento = CASE WHEN v_n->>'acabamento' ~ '^[1-5]$' THEN (v_n->>'acabamento')::smallint END,
        nota_conservacao = CASE WHEN v_n->>'conservacao' ~ '^[1-5]$' THEN (v_n->>'conservacao')::smallint END,
        nota_areas_comuns = CASE WHEN v_n->>'areas_comuns' ~ '^[1-5]$' THEN (v_n->>'areas_comuns')::smallint END,
        nota_preco = CASE WHEN v_n->>'preco' ~ '^[1-5]$' THEN (v_n->>'preco')::smallint END,
        nota_corretor = CASE WHEN v_n->>'corretor' ~ '^[1-5]$' THEN (v_n->>'corretor')::smallint END,
        respondida_em = v_resp, comentario = nullif(left(btrim(coalesce(i->>'comentario', '')), 500), ''),
        recebido_em = now()
       WHERE t.organization_id = _org AND t.visita_ficha_id = v_ficha AND t.versao < v_ver;
      hist := hist + 1; conf := conf || jsonb_build_object('ficha_id', v_ficha, 'versao', v_ver); CONTINUE;
    END IF;
    INSERT INTO public.visita_visitas AS t (organization_id, visita_ficha_id, versao, capture_id, code, code_key,
      ligacao, broker_id, data_visita, situacao, nota_localizacao, nota_tamanho, nota_planta, nota_acabamento,
      nota_conservacao, nota_areas_comuns, nota_preco, nota_corretor, respondida_em, comentario, recebido_em)
    VALUES (_org, v_ficha, v_ver, v_cap, NULL, NULL, v_lig, v_broker, v_data,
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
      -- A captação já foi decidida acima (lista, endereço igual ou endereço editado). O código antigo fica.
      -- Linha antiga (com código) mantém a ligação original ('lista'/'endereco'), para o rollback voltar igual.
      versao = EXCLUDED.versao, capture_id = EXCLUDED.capture_id,
      ligacao = CASE WHEN t.code IS NOT NULL THEN t.ligacao ELSE EXCLUDED.ligacao END,
      broker_id = EXCLUDED.broker_id, data_visita = EXCLUDED.data_visita, situacao = EXCLUDED.situacao,
      nota_localizacao = EXCLUDED.nota_localizacao, nota_tamanho = EXCLUDED.nota_tamanho,
      nota_planta = EXCLUDED.nota_planta, nota_acabamento = EXCLUDED.nota_acabamento,
      nota_conservacao = EXCLUDED.nota_conservacao, nota_areas_comuns = EXCLUDED.nota_areas_comuns,
      nota_preco = EXCLUDED.nota_preco, nota_corretor = EXCLUDED.nota_corretor,
      respondida_em = EXCLUDED.respondida_em, comentario = EXCLUDED.comentario, recebido_em = now()
     WHERE t.versao < EXCLUDED.versao;
    g := g + 1;
    conf := conf || jsonb_build_object('ficha_id', v_ficha, 'versao', v_ver);
  END LOOP;
  RETURN jsonb_build_object('gravadas', g, 'historico', hist, 'removidas', rm, 'sem_ligacao', sem,
                            'repetidas', rep, 'invalidas', inv, 'confirmar', conf);
END $$;
REVOKE ALL ON FUNCTION public.visita_visitas_gravar(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.visita_visitas_gravar(uuid, jsonb) TO service_role;

-- O anúncio deixa de ser fonte: a ligação por endereço→anúncio sai.
DROP FUNCTION IF EXISTS public.visita_visitas_anuncio_por_endereco(uuid, text, text);

-- 5) leitura no Feedback: visitas da captação do imóvel + histórico do código -----------------------------
CREATE OR REPLACE FUNCTION public.owner_feedback_visitas(_code text, _de date, _ate date)
RETURNS TABLE(data_visita date, respondida boolean, nota_localizacao smallint, nota_tamanho smallint,
  nota_planta smallint, nota_acabamento smallint, nota_conservacao smallint, nota_areas_comuns smallint,
  nota_preco smallint, nota_corretor smallint, comentario text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _org uuid := public.current_org_id(); _key text := public.portal_code_key(_code); _ok boolean; _cap uuid;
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
  -- Só pela captação do imóvel (anúncio não é reserva). Sem captação ligada ao código = sem visitas.
  _cap := public.owner_feedback_captura(_org, _code);
  IF _cap IS NULL THEN RETURN; END IF;
  RETURN QUERY
  SELECT (v.data_visita AT TIME ZONE 'America/Sao_Paulo')::date, v.respondida_em IS NOT NULL,
         v.nota_localizacao, v.nota_tamanho, v.nota_planta, v.nota_acabamento, v.nota_conservacao,
         v.nota_areas_comuns, v.nota_preco, v.nota_corretor, v.comentario
    FROM public.visita_visitas v
   WHERE v.organization_id = _org
     AND v.capture_id = _cap
     AND (v.data_visita AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _de AND _ate
   ORDER BY v.data_visita DESC;
END $$;
REVOKE ALL ON FUNCTION public.owner_feedback_visitas(text, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_feedback_visitas(text, date, date) TO authenticated;

-- 6) visitas antigas: guarda a captação ligada ao código (idempotente; nada é apagado) ---------------------
UPDATE public.visita_visitas v SET capture_id = public.owner_feedback_captura(v.organization_id, v.code)
 WHERE v.capture_id IS NULL AND v.code IS NOT NULL
   AND public.owner_feedback_captura(v.organization_id, v.code) IS NOT NULL;

COMMIT;
