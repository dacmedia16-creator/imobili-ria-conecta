-- Rollback de 20270124120000_leads_aquecer_lembrete_horas (t_763ba6d7). Volta lead_aquecer_preparar_chips e
-- lead_aquecer_config aos corpos de produção de 01/12/2026 (lembrete e frio por aquecer_lembrete_dias), tira a
-- versão nova de lead_aquecer_salvar e as 2 colunas. O frio volta a usar aquecer_lembrete_dias (copiado de volta).
-- Atenção: depois do rollback, os lembretes voltam a esperar aquecer_lembrete_dias (3 dias).
BEGIN;

CREATE OR REPLACE FUNCTION public.lead_aquecer_preparar_chips(_chips text[] DEFAULT NULL::text[], _agora timestamp with time zone DEFAULT now())
 RETURNS TABLE(envio_id uuid, lead_id uuid, telefone text, texto text, modo_real boolean, chip_numero text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
DECLARE _c public.lead_config; _a public.lead_aquecer; _l public.leads; _cv public.lead_conversas;
  _txt text; _org text; _ia text; _frase text; _env uuid; _n integer := 0; _k record; _ks text[]; _chip text;
  _real boolean; _tem_chip boolean; _hoje date := (_agora AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  IF _chips IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(_chips) x WHERE x IS NULL OR x !~ '^[0-9]{10,11}$') THEN
    RAISE EXCEPTION 'Chip invalido' USING ERRCODE = '22023';
  END IF;
  FOR _c IN
    SELECT c.* FROM public.lead_config c
      JOIN public.organizations o ON o.id = c.organization_id AND o.status = 'ativa'
      JOIN public.organization_modules m ON m.organization_id = c.organization_id AND m.module = 'leads' AND m.enabled
     WHERE c.aquecer_ativo AND c.aquecer_pausado_em IS NULL AND c.ia_ativa
       AND public.lead_aquecer_horario(c.ia_domingo, _agora)
     ORDER BY c.aquecer_proximo_em NULLS FIRST
     LIMIT 10
     FOR UPDATE OF c SKIP LOCKED
  LOOP
    EXIT WHEN _n >= 10;
    _tem_chip := EXISTS (SELECT 1 FROM public.lead_aquecer_chips k WHERE k.organization_id = _c.organization_id);
    -- Imobiliária com chip cadastrado e envio real desligado no servidor: nada (simulação gastaria o contato por 7 dias).
    CONTINUE WHEN _tem_chip AND _chips IS NULL;
    -- Limpeza da imobiliária (igual à versão anterior).
    UPDATE public.lead_aquecer a SET estado = 'optout', finalizado_em = now(), updated_at = now()
      FROM public.leads l
     WHERE a.organization_id = _c.organization_id AND a.estado IN ('enviado', 'lembrete') AND l.id = a.lead_id
       AND EXISTS (SELECT 1 FROM public.lead_ia_optouts op WHERE op.organization_id = a.organization_id
                    AND op.contato = ANY (public.lead_ia_contatos(l.telefone, l.email)));
    WITH f AS (
      UPDATE public.lead_aquecer a SET estado = 'frio', finalizado_em = now(), updated_at = now()
       WHERE a.organization_id = _c.organization_id
         AND ((a.estado = 'lembrete' AND a.lembrete_em <= now() - make_interval(days => _c.aquecer_lembrete_dias))
           OR (a.estado = 'enviado' AND a.enviado_em <= now() - make_interval(days => 2 * _c.aquecer_lembrete_dias)))
      RETURNING a.organization_id, a.lead_id, a.modo_real)
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota)
    SELECT f.organization_id, f.lead_id, 'ia', 'aquecer_frio',
           'Aquecimento: o cliente não respondeu à mensagem nem ao lembrete. Marcado como frio.'
           || CASE WHEN f.modo_real THEN '' ELSE ' (modo teste)' END
      FROM f;
    _org := public.lead_ia_org_nome(_c.organization_id);
    _ia := coalesce(nullif(btrim(_c.ia_nome), ''), 'Victoria');
    IF _tem_chip THEN
      -- Chips livres da imobiliária, o menos usado hoje primeiro (divide os envios).
      SELECT array_agg(k.numero ORDER BY (SELECT count(*) FROM public.lead_aquecer_envios e WHERE e.modo_real
                AND e.chip_numero = k.numero AND (e.created_at AT TIME ZONE 'America/Sao_Paulo')::date = _hoje), random())
        INTO _ks
        FROM public.lead_aquecer_chips k
       WHERE k.organization_id = _c.organization_id AND k.numero = ANY (_chips) AND k.pausado_em IS NULL
         AND (k.proximo_em IS NULL OR k.proximo_em <= now())
         AND NOT EXISTS (SELECT 1 FROM public.lead_aquecer_envios e WHERE e.modo_real AND e.chip_numero = k.numero
                          AND e.created_at > now() - make_interval(secs => _c.aquecer_intervalo_min_s))
         AND (SELECT count(*) FROM public.lead_aquecer_envios e WHERE e.modo_real AND e.chip_numero = k.numero
                AND (e.created_at AT TIME ZONE 'America/Sao_Paulo')::date = _hoje)
             < least(_c.aquecer_limite_dia, _c.aquecer_rampa_inicio + _c.aquecer_rampa_passo
                      * greatest(0, _hoje - coalesce(k.rampa_desde, _hoje)));
      _real := true;
    ELSE
      CONTINUE WHEN _c.aquecer_proximo_em IS NOT NULL AND _c.aquecer_proximo_em > now();
      CONTINUE WHEN public.lead_aquecer_enviados_hoje(_c.organization_id, NULL, _agora) >= public.lead_aquecer_limite_hoje(_c, _agora);
      _ks := ARRAY[NULL::text];
      _real := false;
    END IF;
    CONTINUE WHEN _ks IS NULL;
    FOREACH _chip IN ARRAY _ks LOOP
      _a := NULL; _txt := NULL; _l := NULL; _env := NULL;
      -- a) Lembrete (1 só), pelo MESMO chip da 1ª mensagem.
      SELECT a.* INTO _a FROM public.lead_aquecer a JOIN public.leads l ON l.id = a.lead_id
       WHERE a.organization_id = _c.organization_id AND a.estado = 'enviado' AND a.respondeu_em IS NULL
         AND a.modo_real = _real AND a.chip_numero IS NOT DISTINCT FROM _chip
         AND a.enviado_em <= now() - make_interval(days => _c.aquecer_lembrete_dias)
         AND NOT l.simulado AND l.etapa NOT IN ('ganho', 'perdido') AND l.sale_id IS NULL
         AND l.arquivado_em IS NULL -- t_8be64394: arquivado não recebe lembrete
         AND (public.lead_aquecer_na_lista(_c, l.telefone) OR (_c.aquecer_reativacao AND public.lead_aquecer_reativacao_lead(l)))
         AND (l.proximo_contato_em IS NULL OR l.proximo_contato_em <= now())
         AND NOT EXISTS (SELECT 1 FROM public.lead_ia_optouts op WHERE op.organization_id = l.organization_id
                          AND op.contato = ANY (public.lead_ia_contatos(l.telefone, l.email)))
         AND NOT EXISTS (SELECT 1 FROM public.lead_eventos e WHERE e.lead_id = l.id AND e.autor_id IS NOT NULL
                          AND e.created_at > a.enviado_em)
       ORDER BY a.enviado_em
       LIMIT 1
       FOR UPDATE OF a SKIP LOCKED;
      IF _a.id IS NOT NULL THEN
        SELECT * INTO _l FROM public.leads WHERE id = _a.lead_id;
        _txt := public.lead_aquecer_texto(CASE WHEN _c.aquecer_reativacao THEN 'lembrete_reativacao' ELSE 'lembrete' END,
                 public.lead_aquecer_nome(_l.nome), NULL, _ia, _org, _l.id::text || ':l');
        INSERT INTO public.lead_aquecer_envios (organization_id, aquecer_id, tipo, texto, modo_real, chip_numero)
        VALUES (_c.organization_id, _a.id, 'lembrete', _txt, _real, _chip) RETURNING id INTO _env;
        UPDATE public.lead_aquecer SET estado = 'lembrete', lembrete_em = now(), updated_at = now() WHERE id = _a.id;
      ELSE
        SELECT l.* INTO _l FROM public.leads l
         WHERE l.organization_id = _c.organization_id AND NOT l.simulado AND l.etapa NOT IN ('ganho', 'perdido')
           AND l.funil = 'venda' AND l.telefone IS NOT NULL
           -- t_5fcada08: no modo reativação, SÓ os leads da importação (nunca os leads dos corretores) e sem a lista de 20.
           AND CASE WHEN _c.aquecer_reativacao THEN public.lead_aquecer_reativacao_lead(l) AND l.responsavel_id IS NULL
                      -- mesmo telefone com outro lead aberto na imobiliária (ex.: voltou pela C2S com corretor): não escreve.
                      AND NOT EXISTS (SELECT 1 FROM public.leads l3 WHERE l3.organization_id = l.organization_id AND l3.id <> l.id
                                       AND l3.etapa NOT IN ('ganho', 'perdido') AND l3.telefone IS NOT NULL
                                       -- t_8be64394: o arquivado só deixa de travar o lead que Denis importou DEPOIS de
                                       -- arquivar (entrada manual). Arquivar nunca destrava sozinho um envio já na fila.
                                       AND NOT (l3.arquivado_em IS NOT NULL AND l3.arquivado_em < l.created_at)
                                       AND public.lead_ia_contatos(l3.telefone, NULL) && public.lead_ia_contatos(l.telefone, NULL))
                      -- SAIR ou aquecimento em QUALQUER imobiliária (piloto, ZZ): nunca escreve de novo.
                      AND NOT EXISTS (SELECT 1 FROM public.lead_ia_optouts op WHERE op.contato = ANY (public.lead_ia_contatos(l.telefone, NULL)))
                      AND NOT EXISTS (SELECT 1 FROM public.lead_aquecer a4 JOIN public.leads l4 ON l4.id = a4.lead_id
                                       WHERE a4.organization_id <> l.organization_id
                                         AND public.lead_ia_contatos(l4.telefone, NULL) && public.lead_ia_contatos(l.telefone, NULL))
                    ELSE public.lead_aquecer_na_lista(_c, l.telefone) END
           AND l.created_at <= now() - make_interval(days => _c.aquecer_dias)
           AND coalesce(l.ultima_interacao_em, l.created_at) <= now() - make_interval(days => _c.aquecer_dias)
           AND public.lead_aquecer_elegivel(l, _c.aquecer_dias)
           AND (_real OR NOT EXISTS (SELECT 1 FROM public.lead_conversas cv0 WHERE cv0.lead_id = l.id AND cv0.estado = 'ativa'))
         ORDER BY public.lead_aquecer_ultima_interacao(l) DESC, l.id
         LIMIT 1
         FOR UPDATE OF l SKIP LOCKED;
        CONTINUE WHEN _l.id IS NULL;
        _frase := public.lead_aquecer_frase(_l);
        _txt := public.lead_aquecer_texto(CASE WHEN _c.aquecer_reativacao THEN 'primeira_reativacao' ELSE 'primeira' END,
                 public.lead_aquecer_nome(_l.nome), _frase, _ia, _org, _l.id::text);
        IF NOT public.lead_aquecer_texto_ok(_txt, _org) THEN
          _txt := public.lead_aquecer_texto(CASE WHEN _c.aquecer_reativacao THEN 'primeira_reativacao' ELSE 'primeira' END,
                   public.lead_aquecer_nome(_l.nome), NULL, _ia, _org, _l.id::text);
        END IF;
        CONTINUE WHEN NOT public.lead_aquecer_texto_ok(_txt, _org);
        SELECT * INTO _cv FROM public.lead_conversas WHERE lead_id = _l.id FOR UPDATE;
        IF _cv.id IS NULL THEN
          INSERT INTO public.lead_conversas (organization_id, lead_id, canal, estado, passo, encerrada_em, resumo)
          VALUES (_l.organization_id, _l.id, CASE WHEN _real THEN 'ziontalk' ELSE 'teste' END, 'parada', 'fim', now(),
                  'Conversa aberta pelo aquecimento de lead parado.')
          RETURNING * INTO _cv;
        ELSIF _cv.estado = 'ativa' THEN
          UPDATE public.lead_conversas SET estado = 'parada', passo = 'fim', encerrada_em = now(), updated_at = now(),
                 resumo = left(coalesce(resumo || ' ', '') || 'IA pausada: aquecimento de lead parado.', 1000)
           WHERE id = _cv.id;
        END IF;
        INSERT INTO public.lead_aquecer (organization_id, lead_id, conversa_id, estado, modo_real, chip_numero)
        VALUES (_l.organization_id, _l.id, _cv.id, 'enviando', _real, _chip) RETURNING * INTO _a;
        INSERT INTO public.lead_aquecer_envios (organization_id, aquecer_id, tipo, texto, modo_real, chip_numero)
        VALUES (_c.organization_id, _a.id, 'primeira', _txt, _real, _chip) RETURNING id INTO _env;
      END IF;
      IF _real THEN
        UPDATE public.lead_aquecer_chips
           SET proximo_em = now() + make_interval(secs => _c.aquecer_intervalo_min_s
                              + floor(random() * (_c.aquecer_intervalo_max_s - _c.aquecer_intervalo_min_s + 1))),
               rampa_desde = coalesce(rampa_desde, _hoje), updated_at = now()
         WHERE numero = _chip;
      END IF;
      UPDATE public.lead_config
         SET aquecer_proximo_em = now() + make_interval(secs => _c.aquecer_intervalo_min_s
                                   + floor(random() * (_c.aquecer_intervalo_max_s - _c.aquecer_intervalo_min_s + 1))),
             aquecer_rampa_desde = coalesce(aquecer_rampa_desde, _hoje)
       WHERE organization_id = _c.organization_id;
      envio_id := _env; lead_id := _l.id; telefone := _l.telefone; texto := _txt; modo_real := _real; chip_numero := _chip;
      _n := _n + 1;
      RETURN NEXT;
    END LOOP;
  END LOOP;
END $function$;

CREATE OR REPLACE FUNCTION public.lead_aquecer_config()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.lead_ctx(); _c public.lead_config; _eleg integer; _chips jsonb;
  _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  IF NOT public.leads_gestor() THEN RAISE EXCEPTION 'Apenas gestor ou administrador' USING ERRCODE = '42501'; END IF;
  SELECT * INTO _c FROM public.lead_config WHERE organization_id = _org;
  IF _c.organization_id IS NULL THEN
    SELECT * INTO _c FROM jsonb_populate_record(NULL::public.lead_config, jsonb_build_object('organization_id', _org));
    _c.aquecer_ativo := false; _c.aquecer_dias := 30; _c.aquecer_limite_dia := 15; _c.aquecer_rampa_inicio := 5;
    _c.aquecer_rampa_passo := 2; _c.aquecer_lembrete_dias := 3; _c.ia_nome := 'Victoria'; _c.ia_ativa := false;
  END IF;
  SELECT count(*) INTO _eleg FROM (
    SELECT 1 FROM public.leads l
     WHERE l.organization_id = _org AND NOT l.simulado AND l.etapa NOT IN ('ganho', 'perdido') AND l.funil = 'venda'
       AND l.telefone IS NOT NULL AND l.created_at <= now() - make_interval(days => _c.aquecer_dias)
       AND coalesce(l.ultima_interacao_em, l.created_at) <= now() - make_interval(days => _c.aquecer_dias)
       AND public.lead_aquecer_elegivel(l, _c.aquecer_dias)
     LIMIT 500) x;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', k.id,
           'chip', '(' || left(k.numero, 2) || ') ****-' || right(k.numero, 4),
           'pausado_em', k.pausado_em, 'pausa_motivo', k.pausa_motivo, 'retorno_em', k.retorno_token_em,
           'enviados_hoje', (SELECT count(*) FROM public.lead_aquecer_envios e WHERE e.modo_real AND e.chip_numero = k.numero
                              AND (e.created_at AT TIME ZONE 'America/Sao_Paulo')::date = _hoje),
           'limite_hoje', least(_c.aquecer_limite_dia, _c.aquecer_rampa_inicio + _c.aquecer_rampa_passo
                                 * greatest(0, _hoje - coalesce(k.rampa_desde, _hoje))),
           'ultimo_envio', (SELECT max(e.created_at) FROM public.lead_aquecer_envios e WHERE e.modo_real AND e.chip_numero = k.numero))
           ORDER BY k.created_at), '[]'::jsonb)
    INTO _chips FROM public.lead_aquecer_chips k WHERE k.organization_id = _org;
  RETURN jsonb_build_object(
    'ativo', _c.aquecer_ativo, 'dias', _c.aquecer_dias, 'limite_dia', _c.aquecer_limite_dia,
    'rampa_inicio', _c.aquecer_rampa_inicio, 'rampa_passo', _c.aquecer_rampa_passo, 'lembrete_dias', _c.aquecer_lembrete_dias,
    'pausado_em', _c.aquecer_pausado_em, 'pausa_motivo', _c.aquecer_pausa_motivo,
    'limite_hoje', public.lead_aquecer_limite_hoje(_c, now()),
    'enviados_hoje', public.lead_aquecer_enviados_hoje(_org, NULL, now()),
    'chip', CASE WHEN _c.aquecer_chip_numero IS NULL THEN NULL
                 ELSE '(' || left(_c.aquecer_chip_numero, 2) || ') ****-' || right(_c.aquecer_chip_numero, 4) END,
    'retorno_em', _c.aquecer_retorno_token_em, 'ia_ativa', coalesce(_c.ia_ativa, false), 'ia_nome', coalesce(_c.ia_nome, 'Victoria'),
    'elegiveis', _eleg, 'chips', _chips);
END $function$;

UPDATE public.lead_config SET aquecer_lembrete_dias = aquecer_frio_dias WHERE aquecer_lembrete_dias <> aquecer_frio_dias;
DROP FUNCTION IF EXISTS public.lead_aquecer_salvar(boolean, integer, integer, integer, integer, integer, integer);
ALTER TABLE public.lead_config DROP COLUMN IF EXISTS aquecer_lembrete_horas, DROP COLUMN IF EXISTS aquecer_frio_dias;

COMMIT;
