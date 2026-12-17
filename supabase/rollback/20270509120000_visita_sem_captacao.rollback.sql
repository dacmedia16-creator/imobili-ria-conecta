-- Rollback de 20270509120000_visita_sem_captacao.sql (t_ed5bc39b).
-- Visitas pendentes/terceiro (criadas só por esta migration) são apagadas; ligações manuais ficam ligadas
-- (ligacao volta para 'captacao_endereco', valor aceito pela regra anterior).
BEGIN;
DROP FUNCTION IF EXISTS public.visita_sem_captacao_decidir(uuid, text, uuid);
DROP FUNCTION IF EXISTS public.visita_captacoes_buscar(uuid, text);
DROP FUNCTION IF EXISTS public.visitas_pendentes_ligacao(text);
DELETE FROM public.visita_visitas WHERE sem_captacao_estado IS NOT NULL;
UPDATE public.visita_visitas SET ligacao = 'captacao_endereco' WHERE ligacao IN ('manual_corretor', 'sem_captacao');
ALTER TABLE public.visita_visitas DROP CONSTRAINT IF EXISTS visita_visitas_estado_sem_captacao;
ALTER TABLE public.visita_visitas DROP CONSTRAINT IF EXISTS visita_visitas_ligada;
ALTER TABLE public.visita_visitas DROP CONSTRAINT IF EXISTS visita_visitas_ligacao_check;
ALTER TABLE public.visita_visitas ADD CONSTRAINT visita_visitas_ligacao_check
  CHECK (ligacao IN ('lista', 'endereco', 'captacao', 'captacao_endereco'));
ALTER TABLE public.visita_visitas ADD CONSTRAINT visita_visitas_ligada
  CHECK (capture_id IS NOT NULL OR (code IS NOT NULL AND code_key IS NOT NULL));
DROP INDEX IF EXISTS public.visita_visitas_pendentes_idx;
ALTER TABLE public.visita_visitas DROP COLUMN IF EXISTS sem_captacao_estado, DROP COLUMN IF EXISTS endereco_digitado,
  DROP COLUMN IF EXISTS ligada_por, DROP COLUMN IF EXISTS ligada_em;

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

COMMIT;
