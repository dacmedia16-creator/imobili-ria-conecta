-- Visitas e pesquisas do Visita MAX no Feedback ao Proprietário (fase 1, Denis 29/11, tópico 6238, t_d3ea95ad).
--
-- Caminho B (cópia por evento): o Visita enfileira a ficha quando a visita é concluída ou a pesquisa respondida
-- (migration 20261129120000 do Visita). O sync-satelites do ADM busca o lote pelo MESMO canal HMAC do cadastro
-- (acao 'visitas_lote' no adm-sync-apply), grava aqui e confirma a versão (acao 'visitas_confirmar').
-- Idempotente: chave = (imobiliária, ficha do Visita) + versão; versão igual ou menor não muda nada.
--
-- O que chega do Visita: corretor (adm_user_id), data, situação, código do anúncio (escolhido na lista) OU só
-- rua + número do endereço digitado, as 8 notas e o comentário JÁ REVISADO pelo corretor. Nunca nome,
-- telefone, CPF ou e-mail de quem visitou.
-- Ligação com o anúncio (Denis 29/11): código da lista = liga; endereço digitado = liga SÓ quando rua + número
--   batem com UM ÚNICO anúncio de venda da última coleta boa do XML RE/MAX da imobiliária. Ambíguo (mesmo
--   prédio, vários anúncios) ou sem correspondência = não grava (a visita fica só no Visita, como hoje).
--   Vale também para as visitas antigas (carga inicial).
-- Liga/desliga por imobiliária: sync_org_map.visita_visitas (padrão false). Com false nada é buscado.
-- Leitura: owner_feedback_visitas(code, de, ate) com a mesma permissão do Feedback (admin, responsável,
--   gestor/TL dele). Sem identificar quem visitou.
-- Rollback: supabase/rollback/20270111130000_visitas_visita_feedback.rollback.sql
BEGIN;

-- 1) chave por imobiliária ------------------------------------------------------------------------------
ALTER TABLE public.sync_org_map ADD COLUMN IF NOT EXISTS visita_visitas boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.sync_org_map.visita_visitas IS
  'Visitas/pesquisas do Visita MAX vêm para o Feedback ao Proprietário (t_d3ea95ad). Padrão desligado.';

-- 2) cópia das visitas ------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.visita_visitas (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  visita_ficha_id uuid NOT NULL,
  versao bigint NOT NULL CHECK (versao >= 1),
  code text NOT NULL CHECK (code ~ '^[0-9]{9}-[0-9]{1,6}$'),
  code_key text NOT NULL,
  ligacao text NOT NULL CHECK (ligacao IN ('lista', 'endereco')),
  broker_id uuid,
  data_visita timestamptz NOT NULL,
  situacao text NOT NULL CHECK (char_length(situacao) <= 40),
  nota_localizacao smallint CHECK (nota_localizacao BETWEEN 1 AND 5),
  nota_tamanho smallint CHECK (nota_tamanho BETWEEN 1 AND 5),
  nota_planta smallint CHECK (nota_planta BETWEEN 1 AND 5),
  nota_acabamento smallint CHECK (nota_acabamento BETWEEN 1 AND 5),
  nota_conservacao smallint CHECK (nota_conservacao BETWEEN 1 AND 5),
  nota_areas_comuns smallint CHECK (nota_areas_comuns BETWEEN 1 AND 5),
  nota_preco smallint CHECK (nota_preco BETWEEN 1 AND 5),
  nota_corretor smallint CHECK (nota_corretor BETWEEN 1 AND 5),
  respondida_em timestamptz,
  comentario text CHECK (char_length(comentario) <= 500),
  recebido_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, visita_ficha_id)
);
CREATE INDEX IF NOT EXISTS visita_visitas_code_idx ON public.visita_visitas (organization_id, code_key, data_visita);
ALTER TABLE public.visita_visitas ENABLE ROW LEVEL SECURITY;  -- sem policy: só pelas funções abaixo
REVOKE ALL ON public.visita_visitas FROM anon, authenticated;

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

-- 6) disparo: nova ação 'visitas' (só chama a função quando alguma imobiliária está ligada) ------------------
CREATE OR REPLACE FUNCTION public.sync_disparar(p_acao text DEFAULT 'processar'::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_url text;
  v_secret text;
begin
  if p_acao not in ('processar', 'reconciliar', 'visitas') then return 'acao_invalida'; end if;
  if p_acao = 'processar' then
    if coalesce((select mode from public.sync_config where id), 'off') = 'off' then return 'off'; end if;
    if not exists (select 1 from public.sync_outbox where status = 'pendente' and proxima_tentativa_em <= now())
       and not (coalesce((select provision_mode from public.sync_config where id), 'off') <> 'off'
                and exists (select 1 from public.sync_org_provision where status = 'pendente' and proxima_tentativa_em <= now())) then
      return 'sem_pendencia';
    end if;
  end if;
  -- t_d3ea95ad: visitas do Visita MAX, só com alguma imobiliária ligada (sync_org_map.visita_visitas).
  if p_acao = 'visitas' then
    if coalesce((select mode from public.sync_config where id), 'off') = 'off' then return 'off'; end if;
    if not exists (select 1 from public.sync_org_map m where m.visita_visitas and m.visita_enabled
                    and m.visita_imobiliaria_id is not null and m.mode <> 'off') then
      return 'sem_visitas';
    end if;
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'sync_satelites_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'sync_internal_secret';
  if v_url is null or v_secret is null then return 'sem_configuracao'; end if;
  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-sync-internal', v_secret),
    body := jsonb_build_object('acao', p_acao),
    timeout_milliseconds := 55000
  );
  return 'disparado';
end $function$;

-- A cada 2 minutos. Com todas as imobiliárias desligadas, para no 'sem_visitas' (sem chamar a função).
SELECT cron.schedule('sync-visitas', '*/2 * * * *', $$select public.sync_disparar('visitas')$$);

COMMIT;
