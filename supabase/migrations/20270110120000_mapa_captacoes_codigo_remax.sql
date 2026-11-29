-- Mapa de captações: código do anúncio RE/MAX no lugar do nº interno (t_5b3078d4, Denis 29/11, "A- em
-- aprovação tb"). Recria mapa_captacoes_v2 (última versão: 20261008190000, igual à produção, md5
-- ace29e94d96b49c07ff6ffb3cd830d55) com UMA coluna nova no fim: codigo_remax = listing_code do vínculo
-- vigente em exclusive_listing_links (status ativo ou aguardando_gestor; no máximo 1 por captação pelo
-- índice exclusive_listing_links_capture_uniq). Demais colunas, filtros, dono e permissões iguais.
-- Nenhuma policy muda. DROP + CREATE porque o tipo de retorno muda. Auxiliar novo:
-- mapa_captacoes_codigos_remax(_org), sem acesso para authenticated/anon.
-- Rollback: docs/sql/rollback/20270110120000_mapa_captacoes_codigo_remax.rollback.sql
BEGIN;

-- Códigos RE/MAX vigentes da imobiliária. exclusive_listing_links tem RLS só para authenticated
-- (captador/líder/admin) e o dono do mapa (mt_1b_definer) não tem policy nela; em vez de mexer em policy,
-- este auxiliar (dono postgres, mesmo padrão de exclusive_tem_assinado_valido) só é executável pelo
-- mt_1b_definer e pelo service_role. Devolve só capture_id + código, nunca dado do proprietário.
CREATE FUNCTION public.mapa_captacoes_codigos_remax(_org uuid)
 RETURNS TABLE (capture_id uuid, codigo text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT DISTINCT ON (l.capture_id) l.capture_id, nullif(btrim(l.listing_code), '')
  FROM public.exclusive_listing_links l
  WHERE l.organization_id = _org AND l.status IN ('ativo', 'aguardando_gestor')
  ORDER BY l.capture_id, (l.status = 'ativo') DESC, l.linked_at DESC
$function$;
REVOKE ALL ON FUNCTION public.mapa_captacoes_codigos_remax(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mapa_captacoes_codigos_remax(uuid) TO service_role, mt_1b_definer;

DROP FUNCTION public.mapa_captacoes_v2();
CREATE FUNCTION public.mapa_captacoes_v2()
 RETURNS TABLE (
  id uuid,
  codigo text,
  tipo_imovel text,
  bairro text,
  cidade text,
  captador text,
  geo_lat double precision,
  geo_lon double precision,
  detalhe boolean,
  pode_abrir boolean,
  endereco text,
  status text,
  signed_on date,
  prazo_dias text,
  estado text,
  geo_key text,
  valor_imovel text,
  captador_id uuid,
  captador_telefone text,
  captador_email text,
  equipe text,
  negociacao boolean,
  negociacao_desde date,
  pode_virar_venda boolean,
  codigo_remax text
 )
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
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
    WHERE x.organization_id = _org AND x.status = 'aprovada'
      AND x.discarded_at IS NULL AND x.archived_at IS NULL
      -- vendida (contrato da venda assinado) sai do mapa
      AND (v.id IS NULL OR public.venda_situacao_captacao(v.status) <> 'vendida')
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
END $function$;

GRANT CREATE ON SCHEMA public TO mt_1b_definer;
ALTER FUNCTION public.mapa_captacoes_v2() OWNER TO mt_1b_definer;
REVOKE CREATE ON SCHEMA public FROM mt_1b_definer;
REVOKE ALL ON FUNCTION public.mapa_captacoes_v2() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mapa_captacoes_v2() TO authenticated, service_role;

COMMIT;
