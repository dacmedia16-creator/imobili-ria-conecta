-- PR2b da SPEC t_9394be96 (item 5 / D8), cartão t_c20f3723. Aprovado por Denis em 05/12/2026 ("Aprovado tudo").
-- Regra única "captação ativa" = status 'aprovada' E não arquivada E não descartada E não finalizada E NÃO VENDIDA
-- (exclusive_captacao_vendida: venda ativa com contrato assinado/ocorrência; venda cancelada/arquivada devolve a
-- captação) E NÃO VENCIDA (signed_on + form_data.condicoes.prazo_dias_numero < hoje em São Paulo). Sem prazo ou sem
-- signed_on = ativa (pergunta 6).
-- 1) Função nova public.captacao_ativa(exclusive_captures, date): STABLE, SECURITY INVOKER, search_path '', sem anon
--    (nem authenticated: só é chamada por dentro das 3 funções).
-- 2) As 3 funções abaixo trocam SÓ o filtro; corpos de partida = pg_get_functiondef da PRODUÇÃO em 06/12/2026
--    (md5: estoque 11f91c5d5edc5eba81b3eb0dcbd1d034, visita a011cd9a8c30b2dd1c05f88b1e13d5ae, mapa 2010e7efca5a4fa6a056e3e4a5369ced).
--    Atributos (SECURITY DEFINER/INVOKER, STABLE, search_path '', dono e ACL) ficam iguais aos de produção.
--    - metas_imobiliaria_estoque: 'exclusivas_ativas' usa captacao_ativa (continua só para admin; resto igual).
--    - visita_captacao_ativa: candidatas a ligar visita NOVA; vínculo antigo continua (pergunta 7, já garantido por
--      visita_visitas_gravar com "OR c.id = v_old_cap" e pelo endereço igual ao guardado — função não muda).
--    - mapa_captacoes_v2: o WHERE passa a ser captacao_ativa(x) (antes contava vencida e finalizada).
-- 3) GRANT EXECUTE em exclusive_captacao_vendida para mt_1b_definer: mapa_captacoes_v2 é SECURITY DEFINER com dono
--    mt_1b_definer e captacao_ativa é INVOKER, então quem chama exclusive_captacao_vendida dentro do mapa é
--    mt_1b_definer (papel interno; authenticated e anon continuam sem acesso direto).
-- Não toca vendas_comerciais_canonicas/validas, tabelas, políticas nem dados.
-- Rollback: docs/sql/rollback/20270221120000_captacao_ativa_regra_unica.rollback.sql (3 corpos de produção + REVOKE + DROP FUNCTION captacao_ativa).
BEGIN;

CREATE FUNCTION public.captacao_ativa(_c public.exclusive_captures, _hoje date DEFAULT ((now() AT TIME ZONE 'America/Sao_Paulo'::text))::date)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY INVOKER
 SET search_path TO ''
AS $function$
  -- Regra única "captação ativa" (SPEC t_9394be96, PR2b / D8). Espelho TS: src/lib/captacao-ativa.ts (mesmas fixtures).
  -- Sem prazo numérico (1 a 4 dígitos) ou sem signed_on = NÃO vencida (pergunta 6 de Denis).
  SELECT coalesce(
        _c.status = 'aprovada'
    AND _c.archived_at IS NULL
    AND _c.discarded_at IS NULL
    AND _c.finalizada_at IS NULL
    AND NOT public.exclusive_captacao_vendida(_c.id) -- REGRA_NAO_VENDIDA
    AND NOT coalesce(_c.signed_on IS NOT NULL AND coalesce(_c.form_data->'condicoes'->>'prazo_dias_numero', '') ~ '^[0-9]{1,4}$' AND _c.signed_on + (_c.form_data->'condicoes'->>'prazo_dias_numero')::int < _hoje, false) -- REGRA_NAO_VENCIDA
  , false)
$function$;
-- Sem anon e sem authenticated: só as funções que a usam (donos postgres e mt_1b_definer) e o service_role.
-- (authenticated também não executa exclusive_captacao_vendida, então a chamada direta falharia de todo jeito.)
REVOKE ALL ON FUNCTION public.captacao_ativa(public.exclusive_captures, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.captacao_ativa(public.exclusive_captures, date) TO service_role, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.exclusive_captacao_vendida(uuid) TO mt_1b_definer;

CREATE OR REPLACE FUNCTION public.metas_imobiliaria_estoque()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _me uuid := auth.uid(); _org uuid := public.current_org_id(); _caps boolean; _run public.remax_xml_runs;
        _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date; _out jsonb;
BEGIN
  IF _me IS NULL OR _org IS NULL OR NOT coalesce(public.is_active_user(_me), false) THEN
    RAISE EXCEPTION 'Login necessário' USING ERRCODE = '42501';
  END IF;
  IF public.eh_so_locacao(_me) THEN RAISE EXCEPTION 'Sem acesso' USING ERRCODE = '42501'; END IF;
  IF NOT public.metas_direcao_papel(ARRAY['admin', 'super_admin']::public.app_role[]) THEN
    RAISE EXCEPTION 'Só o administrador da imobiliária vê o estoque da imobiliária' USING ERRCODE = '42501';
  END IF;
  _caps := EXISTS (SELECT 1 FROM public.organization_modules om
                    WHERE om.organization_id = _org AND om.module = 'captacao_exclusiva' AND om.enabled);
  _run := public.remax_xml_last_ok(_org);
  SELECT jsonb_build_object(
    'captacoes_ligadas', _caps,
    'exclusivas_ativas', CASE WHEN _caps THEN (
       -- PR2b (t_c20f3723): regra única captacao_ativa (aprovada, não arquivada/descartada/finalizada,
       -- não vendida, não vencida). Antes contava também vendida e vencida.
       SELECT count(*) FROM public.exclusive_captures c
        WHERE c.organization_id = _org AND public.captacao_ativa(c, _hoje))
     END,
    'exclusivas_novas_30d', CASE WHEN _caps THEN (
       SELECT count(*) FROM public.exclusive_captures c
        WHERE c.organization_id = _org AND c.status = 'aprovada' AND c.discarded_at IS NULL
          AND public.exclusive_aprovada_em(c.id) > _hoje - 30)
     END,
    'anuncios_xml', CASE WHEN _run.id IS NOT NULL THEN (
       SELECT count(*) FROM public.remax_xml_listings l WHERE l.organization_id = _org AND l.last_run = _run.id)
     END,
    'xml_em', _run.finished_at)
    INTO _out;
  RETURN _out;
END $function$
;

CREATE OR REPLACE FUNCTION public.visita_captacao_ativa(_c exclusive_captures)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  -- PR2b (t_c20f3723): candidatas a ligar visita NOVA seguem a regra única (sem vendida nem vencida).
  -- Visita já ligada continua ligada: visita_visitas_gravar aceita a captação guardada (c.id = v_old_cap).
  SELECT public.captacao_ativa(_c)
$function$
;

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
         (d.venda_id IS NULL AND public.exclusive_pode_virar_venda(d.id, auth.uid())),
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
END $function$
;

COMMIT;
