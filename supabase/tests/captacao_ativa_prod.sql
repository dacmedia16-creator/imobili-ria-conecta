-- Estado de PRODUÇÃO (06/12/2026) que a homologação ainda não tem e que run-captacao-ativa.sh usa como ponto de
-- partida. Só roda na homologação, dentro da transação DESFEITA do runner. Corpos = pg_get_functiondef da produção;
-- ACL = proacl da produção. As 3 funções alteradas pelo PR2b vêm do arquivo de rollback (texto de produção).
-- Colunas de finalização da captação (produção: 20270112120000) e tabela visita_visitas (produção, DDL lida do catálogo).
ALTER TABLE public.exclusive_captures ADD COLUMN IF NOT EXISTS finalizada_at timestamptz,
  ADD COLUMN IF NOT EXISTS finalizada_by uuid, ADD COLUMN IF NOT EXISTS finalizada_motivo text,
  ADD COLUMN IF NOT EXISTS finalizada_descricao text;
CREATE TABLE IF NOT EXISTS public.visita_visitas (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE, visita_ficha_id uuid NOT NULL,
  versao bigint NOT NULL CHECK (versao >= 1), code text CHECK (code ~ '^[0-9]{9}-[0-9]{1,6}$'), code_key text,
  ligacao text NOT NULL CHECK (ligacao = ANY (ARRAY['lista','endereco','captacao','captacao_endereco'])),
  broker_id uuid, data_visita timestamptz NOT NULL, situacao text NOT NULL CHECK (char_length(situacao) <= 40),
  nota_localizacao smallint, nota_tamanho smallint, nota_planta smallint, nota_acabamento smallint,
  nota_conservacao smallint, nota_areas_comuns smallint, nota_preco smallint, nota_corretor smallint,
  respondida_em timestamptz, comentario text CHECK (char_length(comentario) <= 500),
  recebido_em timestamptz NOT NULL DEFAULT now(), capture_id uuid,
  CONSTRAINT visita_visitas_pkey PRIMARY KEY (organization_id, visita_ficha_id),
  CONSTRAINT visita_visitas_ligada CHECK (capture_id IS NOT NULL OR (code IS NOT NULL AND code_key IS NOT NULL)));
DROP FUNCTION IF EXISTS public.mapa_captacoes_v2();  -- homologação tem retorno antigo (sem codigo_remax)

CREATE OR REPLACE FUNCTION public.exclusive_captacao_vendida(_capture uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- Mesma regra do selo "Vendida" (venda_situacao_captacao = 'vendida'): venda ATIVA ligada à captação
  -- com contrato assinado ou em ocorrência. Venda arquivada/cancelada (distrato) não conta: a captação volta a ativa.
  SELECT EXISTS (SELECT 1 FROM public.sales s
                  WHERE s.exclusive_capture_id = _capture
                    AND public.venda_situacao_captacao(s.status) = 'vendida')
$function$;

CREATE OR REPLACE FUNCTION public.metas_direcao_papel(_roles app_role[])
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT auth.uid() IS NOT NULL AND public.current_org_id() IS NOT NULL
     AND coalesce(public.is_active_user(auth.uid()), false)
     AND (coalesce(public.is_platform_super_admin(auth.uid()), false)
          OR (coalesce(public.has_any_role(auth.uid(), _roles), false)
              AND EXISTS (SELECT 1 FROM public.user_roles r
                           WHERE r.user_id = auth.uid() AND r.organization_id = public.current_org_id()
                             AND r.role = ANY (_roles))))
$function$;

CREATE OR REPLACE FUNCTION public.mapa_captacoes_codigos_remax(_org uuid)
 RETURNS TABLE(capture_id uuid, codigo text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT DISTINCT ON (l.capture_id) l.capture_id, nullif(btrim(l.listing_code), '')
  FROM public.exclusive_listing_links l
  WHERE l.organization_id = _org AND l.status IN ('ativo', 'aguardando_gestor')
  ORDER BY l.capture_id, (l.status = 'ativo') DESC, l.linked_at DESC
$function$;

CREATE OR REPLACE FUNCTION public.visita_endereco_chave(_endereco text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  WITH p AS (SELECT btrim(split_part(coalesce(_endereco, ''), ',', 1)) AS s1,
                    btrim(split_part(coalesce(_endereco, ''), ',', 2)) AS s2),
  q AS (SELECT nullif(ltrim(coalesce(substring(s2 FROM '^(?:[Nn][º°oO.]?\s*)?([0-9]{1,6})(?:\D|$)'),
                                     substring(s1 FROM '\s[Nn]?[º°oO.]?\s*([0-9]{1,6})\s*$')), '0'), '') AS num,
               public.remax_norm_rua(btrim(split_part(split_part(
                 btrim(regexp_replace(s1, '\s[Nn]?[º°oO.]?\s*[0-9]{1,6}\s*$', '')), '(', 1), ' - ', 1))) AS rua
          FROM p)
  SELECT CASE WHEN num IS NOT NULL AND char_length(coalesce(rua, '')) >= 3 THEN rua || '|' || num END FROM q
$function$;

CREATE OR REPLACE FUNCTION public.visita_endereco_curto(_endereco text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  WITH p AS (SELECT btrim(split_part(coalesce(_endereco, ''), ',', 1)) AS s1,
                    btrim(split_part(coalesce(_endereco, ''), ',', 2)) AS s2),
  q AS (SELECT nullif(ltrim(coalesce(substring(s2 FROM '^(?:[Nn][º°oO.]?\s*)?([0-9]{1,6})(?:\D|$)'),
                                     substring(s1 FROM '\s[Nn]?[º°oO.]?\s*([0-9]{1,6})\s*$')), '0'), '') AS num,
               left(btrim(split_part(split_part(
                 btrim(regexp_replace(s1, '\s[Nn]?[º°oO.]?\s*[0-9]{1,6}\s*$', '')), '(', 1), ' - ', 1)), 120) AS rua
          FROM p)
  SELECT CASE WHEN char_length(coalesce(rua, '')) < 3 THEN NULL
              WHEN num IS NULL THEN rua ELSE rua || ', ' || num END FROM q
$function$;

REVOKE ALL ON FUNCTION public.exclusive_captacao_vendida(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.exclusive_captacao_vendida(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.metas_direcao_papel(public.app_role[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.metas_direcao_papel(public.app_role[]) TO service_role;

REVOKE ALL ON FUNCTION public.mapa_captacoes_codigos_remax(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mapa_captacoes_codigos_remax(uuid) TO service_role, mt_1b_definer;

REVOKE ALL ON FUNCTION public.visita_endereco_chave(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.visita_endereco_chave(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.visita_endereco_curto(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.visita_endereco_curto(text) TO authenticated, service_role;
