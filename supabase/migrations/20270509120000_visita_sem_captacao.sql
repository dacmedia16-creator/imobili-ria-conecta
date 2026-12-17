-- Visita do Visita MAX SEM captação: guardar como "pendente de ligação" e ligar em 1 clique (Denis 17/12/2026, tópico 6238,
-- t_ed5bc39b: "Pode fazer"). Só o ADM muda (o Visita já manda endereco_chave).
--  1) Antes (20270113120000) a ficha sem captação era descartada/apagada. Agora fica em visita_visitas com
--     sem_captacao_estado = 'pendente' (ou 'terceiro' = "não é captação nossa"), capture_id NULL. Só data, endereço curto
--     digitado ("rua, número"), corretor, notas e comentário: nada de visitante. NÃO entra no Feedback do proprietário
--     (owner_feedback_visitas, nota_imovel e visitas_resumo filtram por capture_id).
--  2) Quem vê/age: o corretor da visita e o líder dele (is_lead_of). Admin só se for o corretor ou o líder.
--     Respeita sync_org_map.visita_visitas (desligada = nada aparece) e o módulo de captação.
--  3) RPCs (SECURITY DEFINER, authenticated): visitas_pendentes_ligacao, visita_captacoes_buscar (sugestão por rua +
--     busca por endereço/bairro/código, só captações ATIVAS da imobiliária) e visita_sem_captacao_decidir
--     (ligar | terceiro | reabrir). Ligar grava capture_id, ligacao = 'manual_corretor', ligada_por/ligada_em e uma linha
--     em exclusive_history (visita_ligada / visita_desligada).
--  4) Sync idempotente: ligação manual nunca é desfeita por nova versão da ficha. Se o Visita mandar OUTRA captação,
--     vale a manual; se mandar a MESMA, segue como manual. Sem ligação manual, a captação do Visita prevalece (e tira do
--     pendente/terceiro). Reabrir (desfazer) é uma ação do corretor/líder, nunca do sync.
-- Rollback: supabase/rollback/20270509120000_visita_sem_captacao.rollback.sql
BEGIN;

ALTER TABLE public.visita_visitas
  ADD COLUMN IF NOT EXISTS sem_captacao_estado text CHECK (sem_captacao_estado IN ('pendente', 'terceiro')),
  ADD COLUMN IF NOT EXISTS endereco_digitado text CHECK (char_length(endereco_digitado) <= 150),
  ADD COLUMN IF NOT EXISTS ligada_por uuid,
  ADD COLUMN IF NOT EXISTS ligada_em timestamptz;
COMMENT ON COLUMN public.visita_visitas.sem_captacao_estado IS
  'pendente = visita sem captação esperando o corretor ligar; terceiro = corretor marcou "não é captação nossa". NULL = ligada.';

ALTER TABLE public.visita_visitas DROP CONSTRAINT IF EXISTS visita_visitas_ligacao_check;
ALTER TABLE public.visita_visitas ADD CONSTRAINT visita_visitas_ligacao_check
  CHECK (ligacao IN ('lista', 'endereco', 'captacao', 'captacao_endereco', 'manual_corretor', 'sem_captacao'));
ALTER TABLE public.visita_visitas DROP CONSTRAINT IF EXISTS visita_visitas_ligada;
ALTER TABLE public.visita_visitas ADD CONSTRAINT visita_visitas_ligada
  CHECK (capture_id IS NOT NULL OR (code IS NOT NULL AND code_key IS NOT NULL) OR sem_captacao_estado IS NOT NULL);
ALTER TABLE public.visita_visitas DROP CONSTRAINT IF EXISTS visita_visitas_estado_sem_captacao;
ALTER TABLE public.visita_visitas ADD CONSTRAINT visita_visitas_estado_sem_captacao
  CHECK (sem_captacao_estado IS NULL OR capture_id IS NULL);
CREATE INDEX IF NOT EXISTS visita_visitas_pendentes_idx
  ON public.visita_visitas (organization_id, broker_id, data_visita) WHERE sem_captacao_estado IS NOT NULL;

-- Sync: guarda a visita sem captação como pendente -------------------------------------------------------
CREATE OR REPLACE FUNCTION public.visita_visitas_gravar(_org uuid, _itens jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  i jsonb; v_ficha uuid; v_ver bigint; v_cap uuid; v_lig text; v_broker uuid; v_n jsonb;
  v_data timestamptz; v_resp timestamptz; v_remover boolean; v_hist boolean;
  v_old_cap uuid; v_old_lig text; v_old_code text; v_old_est text; v_est text; v_end text; pend int := 0;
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
    v_cap := NULL; v_lig := NULL; v_old_cap := NULL; v_old_lig := NULL; v_old_code := NULL; v_old_est := NULL;
    SELECT t.capture_id, t.ligacao, t.code, t.sem_captacao_estado INTO v_old_cap, v_old_lig, v_old_code, v_old_est
      FROM public.visita_visitas t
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
    -- t_ed5bc39b: ligação manual do corretor NUNCA é desfeita por nova versão da ficha. Se o Visita mandar outra
    -- captação, vale a manual; se mandar a mesma, continua marcada como manual (quem ligou fica no histórico).
    IF NOT v_remover AND v_data IS NOT NULL AND v_old_lig = 'manual_corretor' AND v_old_cap IS NOT NULL THEN
      v_cap := v_old_cap; v_lig := 'manual_corretor';
    END IF;
    -- Histórico: ficha antiga ligada a anúncio que voltou sem captação (ex.: pesquisa respondida depois).
    v_hist := v_cap IS NULL AND v_old_code IS NOT NULL;
    IF v_cap IS NULL AND NOT v_hist AND (v_remover OR v_data IS NULL) THEN
      -- Removida/desfeita no Visita: sai daqui também. (Sem captação mas viva = fica PENDENTE de ligação, abaixo.)
      DELETE FROM public.visita_visitas WHERE organization_id = _org AND visita_ficha_id = v_ficha AND versao < v_ver;
      IF FOUND THEN rm := rm + 1; ELSE sem := sem + 1; END IF;
      conf := conf || jsonb_build_object('ficha_id', v_ficha, 'versao', v_ver); CONTINUE;
    END IF;
    -- Visita viva sem captação: guarda como PENDENTE (ou 'terceiro', se o corretor já marcou). Só data, endereço curto
    -- digitado, corretor, notas e comentário (nada de visitante). Não entra no Feedback (ele filtra por capture_id).
    IF v_cap IS NULL AND NOT v_hist THEN
      v_est := coalesce(v_old_est, 'pendente'); v_lig := 'sem_captacao';
      v_end := nullif(left(btrim(coalesce(public.visita_endereco_curto(coalesce(
                 nullif(btrim(concat_ws(', ', i->'endereco_chave'->>'rua', i->'endereco_chave'->>'numero')), ''),
                 i->>'endereco')), '')), 150), '');
      pend := pend + 1;
    ELSE
      v_est := NULL; v_end := NULL;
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
      nota_conservacao, nota_areas_comuns, nota_preco, nota_corretor, respondida_em, comentario, recebido_em,
      sem_captacao_estado, endereco_digitado)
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
      v_resp, nullif(left(btrim(coalesce(i->>'comentario', '')), 500), ''), now(), v_est, v_end)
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
      respondida_em = EXCLUDED.respondida_em, comentario = EXCLUDED.comentario, recebido_em = now(),
      sem_captacao_estado = EXCLUDED.sem_captacao_estado, endereco_digitado = EXCLUDED.endereco_digitado
     WHERE t.versao < EXCLUDED.versao;
    g := g + 1;
    conf := conf || jsonb_build_object('ficha_id', v_ficha, 'versao', v_ver);
  END LOOP;
  RETURN jsonb_build_object('gravadas', g, 'historico', hist, 'removidas', rm, 'sem_ligacao', sem,
                            'repetidas', rep, 'invalidas', inv, 'pendentes', pend, 'confirmar', conf);
END $$;
REVOKE ALL ON FUNCTION public.visita_visitas_gravar(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.visita_visitas_gravar(uuid, jsonb) TO service_role;

-- Lista as visitas do corretor logado e dos liderados dele ---------------------------------------------------
CREATE OR REPLACE FUNCTION public.visitas_pendentes_ligacao(_estado text DEFAULT 'pendente')
RETURNS TABLE(ficha_id uuid, data_visita date, endereco text, corretor_id uuid, corretor_nome text, minha boolean, estado text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _me uuid := auth.uid(); _org uuid := public.current_org_id();
BEGIN
  IF _me IS NULL THEN RAISE EXCEPTION 'Login necessário' USING ERRCODE = '42501'; END IF;
  IF _estado IS NULL OR _estado NOT IN ('pendente', 'terceiro') THEN
    RAISE EXCEPTION 'Estado inválido' USING ERRCODE = '22023';
  END IF;
  IF _org IS NULL OR NOT coalesce(public.exclusive_capture_enabled(), false)
     OR NOT EXISTS (SELECT 1 FROM public.sync_org_map m WHERE m.adm_org_id = _org AND m.visita_visitas) THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT v.visita_ficha_id, (v.data_visita AT TIME ZONE 'America/Sao_Paulo')::date, v.endereco_digitado,
         v.broker_id, nullif(btrim(p.nome), ''), v.broker_id = _me, v.sem_captacao_estado
    FROM public.visita_visitas v
    LEFT JOIN public.profiles p ON p.id = v.broker_id AND p.organization_id = v.organization_id
   WHERE v.organization_id = _org AND v.sem_captacao_estado = _estado AND v.broker_id IS NOT NULL
     AND (v.broker_id = _me OR public.is_lead_of(_me, v.broker_id))
   ORDER BY v.data_visita DESC, v.visita_ficha_id
   LIMIT 200;
END $$;
REVOKE ALL ON FUNCTION public.visitas_pendentes_ligacao(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.visitas_pendentes_ligacao(text) TO authenticated;

-- Busca da captação ativa para ligar (sem pedir ID): sugestão pela rua + busca por endereço/bairro/código ----------
CREATE OR REPLACE FUNCTION public.visita_captacoes_buscar(_ficha uuid, _q text DEFAULT NULL)
RETURNS TABLE(captacao_id uuid, endereco text, bairro text, codigo text, sugerida boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _me uuid := auth.uid(); _org uuid := public.current_org_id(); _v public.visita_visitas%ROWTYPE;
  _rua text; _num text; _q text := nullif(left(btrim(coalesce(_q, '')), 60), ''); _qn text; _pat text;
BEGIN
  IF _me IS NULL THEN RAISE EXCEPTION 'Login necessário' USING ERRCODE = '42501'; END IF;
  SELECT * INTO _v FROM public.visita_visitas t WHERE t.organization_id = _org AND t.visita_ficha_id = _ficha;
  IF _v.visita_ficha_id IS NULL OR _v.sem_captacao_estado IS NULL OR _v.broker_id IS NULL
     OR NOT (_v.broker_id = _me OR public.is_lead_of(_me, _v.broker_id))
     OR NOT coalesce(public.exclusive_capture_enabled(), false) THEN
    RAISE EXCEPTION 'Sem acesso a esta visita' USING ERRCODE = '42501';
  END IF;
  _rua := public.remax_norm_rua(split_part(coalesce(_v.endereco_digitado, ''), ',', 1));
  _num := nullif(ltrim(substring(coalesce(_v.endereco_digitado, '') FROM ',\s*([0-9]{1,6})'), '0'), '');
  _qn := public.remax_norm_rua(_q);
  _pat := '%' || replace(replace(replace(coalesce(_q, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  RETURN QUERY
  WITH c AS (
    SELECT x.id, public.visita_endereco_curto(x.form_data->'imovel'->>'endereco') AS ender,
           nullif(left(btrim(coalesce(x.form_data->'imovel'->>'bairro', '')), 80), '') AS bai,
           (SELECT l.listing_code FROM public.exclusive_listing_links l
             WHERE l.capture_id = x.id AND l.organization_id = x.organization_id AND l.status = 'ativo'
             ORDER BY l.linked_at DESC LIMIT 1) AS cod
      FROM public.exclusive_captures x
     WHERE x.organization_id = _org AND public.visita_captacao_ativa(x)),
  d AS (
    SELECT c.*, public.remax_norm_rua(split_part(coalesce(c.ender, ''), ',', 1)) AS rua_n,
           nullif(ltrim(substring(coalesce(c.ender, '') FROM ',\s*([0-9]{1,6})'), '0'), '') AS num_n FROM c),
  e AS (
    SELECT d.*, (_rua IS NOT NULL AND d.rua_n IS NOT NULL
                 AND (d.rua_n = _rua OR d.rua_n LIKE '%' || _rua || '%' OR _rua LIKE '%' || d.rua_n || '%')) AS sug FROM d)
  SELECT e.id, e.ender, e.bai, e.cod, e.sug FROM e
   WHERE CASE WHEN _q IS NULL THEN e.sug
              ELSE coalesce(e.ender, '') ILIKE _pat ESCAPE '\' OR coalesce(e.bai, '') ILIKE _pat ESCAPE '\'
                   OR coalesce(e.cod, '') ILIKE _pat ESCAPE '\'
                   OR (_qn IS NOT NULL AND coalesce(e.rua_n, '') LIKE '%' || _qn || '%') END
   ORDER BY e.sug DESC, (e.sug AND _num IS NOT NULL AND e.num_n = _num) DESC, e.ender NULLS LAST
   LIMIT 20;
END $$;
REVOKE ALL ON FUNCTION public.visita_captacoes_buscar(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.visita_captacoes_buscar(uuid, text) TO authenticated;

-- Ligar | marcar "não é captação nossa" | reabrir (desfazer). Só o corretor da visita ou o líder dele ---------------
CREATE OR REPLACE FUNCTION public.visita_sem_captacao_decidir(_ficha uuid, _acao text, _captacao uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _me uuid := auth.uid(); _org uuid := public.current_org_id(); _v public.visita_visitas%ROWTYPE; _dia text;
BEGIN
  IF _me IS NULL THEN RAISE EXCEPTION 'Login necessário' USING ERRCODE = '42501'; END IF;
  IF _acao IS NULL OR _acao NOT IN ('ligar', 'terceiro', 'reabrir') THEN
    RAISE EXCEPTION 'Ação inválida' USING ERRCODE = '22023';
  END IF;
  IF _org IS NULL OR NOT coalesce(public.exclusive_capture_enabled(), false) THEN
    RAISE EXCEPTION 'Sem acesso a esta visita' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _v FROM public.visita_visitas t
   WHERE t.organization_id = _org AND t.visita_ficha_id = _ficha FOR UPDATE;
  IF _v.visita_ficha_id IS NULL OR _v.broker_id IS NULL OR NOT (_v.broker_id = _me OR public.is_lead_of(_me, _v.broker_id)) THEN
    RAISE EXCEPTION 'Sem acesso a esta visita' USING ERRCODE = '42501';
  END IF;
  _dia := to_char(_v.data_visita AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY');

  IF _acao = 'ligar' THEN
    IF _captacao IS NULL OR NOT EXISTS (SELECT 1 FROM public.exclusive_captures c
        WHERE c.id = _captacao AND c.organization_id = _org AND public.visita_captacao_ativa(c)) THEN
      RAISE EXCEPTION 'Escolha uma captação ativa da imobiliária' USING ERRCODE = '22023';
    END IF;
    IF _v.capture_id = _captacao AND _v.ligacao = 'manual_corretor' THEN  -- repetido: nada muda
      RETURN jsonb_build_object('ok', true, 'capture_id', _captacao, 'repetido', true);
    END IF;
    IF _v.sem_captacao_estado IS NULL THEN
      RAISE EXCEPTION 'Esta visita já está ligada a uma captação' USING ERRCODE = '55000';
    END IF;
    UPDATE public.visita_visitas t SET capture_id = _captacao, ligacao = 'manual_corretor', sem_captacao_estado = NULL,
           ligada_por = _me, ligada_em = now()
     WHERE t.organization_id = _org AND t.visita_ficha_id = _ficha;
    INSERT INTO public.exclusive_history(organization_id, capture_id, actor_id, action, detail)
    VALUES (_org, _captacao, _me, 'visita_ligada', 'Visita de ' || _dia || ' ligada à captação');
    RETURN jsonb_build_object('ok', true, 'capture_id', _captacao);

  ELSIF _acao = 'terceiro' THEN
    IF _v.sem_captacao_estado IS NULL THEN
      RAISE EXCEPTION 'Esta visita já está ligada a uma captação; desfaça a ligação antes' USING ERRCODE = '55000';
    END IF;
    UPDATE public.visita_visitas t SET sem_captacao_estado = 'terceiro'
     WHERE t.organization_id = _org AND t.visita_ficha_id = _ficha;
    RETURN jsonb_build_object('ok', true, 'estado', 'terceiro');

  ELSE  -- reabrir: volta a ficar pendente (terceiro ou ligação manual)
    IF _v.sem_captacao_estado = 'pendente' THEN
      RETURN jsonb_build_object('ok', true, 'estado', 'pendente', 'repetido', true);
    END IF;
    IF _v.sem_captacao_estado IS NULL AND _v.ligacao <> 'manual_corretor' THEN
      RAISE EXCEPTION 'Só ligação feita pelo corretor pode ser desfeita aqui' USING ERRCODE = '55000';
    END IF;
    UPDATE public.visita_visitas t SET capture_id = NULL, ligacao = 'sem_captacao', sem_captacao_estado = 'pendente',
           ligada_por = NULL, ligada_em = NULL
     WHERE t.organization_id = _org AND t.visita_ficha_id = _ficha;
    IF _v.capture_id IS NOT NULL THEN
      INSERT INTO public.exclusive_history(organization_id, capture_id, actor_id, action, detail)
      VALUES (_org, _v.capture_id, _me, 'visita_desligada', 'Ligação da visita de ' || _dia || ' desfeita');
    END IF;
    RETURN jsonb_build_object('ok', true, 'estado', 'pendente');
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.visita_sem_captacao_decidir(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.visita_sem_captacao_decidir(uuid, text, uuid) TO authenticated;

COMMIT;
