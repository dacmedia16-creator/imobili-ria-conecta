-- t_15752e22 (F4a C2S chave por imobiliária): cofre da chave de API do C2S por imobiliária (Supabase Vault).
-- Empilhada sobre a F1 (20270430130000, PR #648): usa o corpo de lead_origens_painel() que a F1 deixou.
-- Rollback: docs/sql/rollback/20270430140000_leads_c2s_chave_org.rollback.sql
--   Rollback operacional (sem SQL): remover a chave da imobiliária (server function) — volta ao caminho da chave do
--   servidor (só quem tinha c2s_busca_api antes) ou a "não busca" (400, como hoje sem token).
--
-- O que muda:
--  1) lead_config: c2s_api_secret_id (id do Vault), c2s_api_set_at, c2s_api_set_por, c2s_chave_servidor (marca quem JÁ
--     usava a chave global: exatamente as imobiliárias com c2s_busca_api = true antes desta migration), c2s_api_invalida,
--     c2s_assinaturas, c2s_assinado_em. Nenhum valor de chave em tabela: só o id do segredo no Vault.
--  2) Auditoria sem valor: lead_c2s_chave_log (quem, quando, o quê) — só service_role.
--  3) RPCs (service_role; REVOKE de PUBLIC/anon/authenticated): lead_c2s_chave_gravar / _remover / _status /
--     _obter(token) / _da_org(org) / lead_c2s_token_definir / lead_c2s_assinatura_registrar.
--     Única exceção, para a server function validar o papel com o JWT do usuário: lead_c2s_chave_autorizar() (authenticated).
--  4) lead_origens_painel(): corpo da F1 + c2s_chave_configurada / _em / _por / _invalida (nunca o valor).
-- LGPD/segredo: a chave nunca aparece em log, auditoria, evento, resposta de RPC de status ou erro.
BEGIN;

DO $c$
BEGIN
  IF md5(pg_get_functiondef('public.lead_origens_painel()'::regprocedure)) <> '6cbb36f7e43145641bdd969fdb6df1cd' THEN
    RAISE EXCEPTION 'Base diferente da F1 (t_0602913e) em lead_origens_painel: aplique antes a migration 20270430130000';
  END IF;
  IF to_regprocedure('vault.create_secret(text,text,text,uuid)') IS NULL THEN
    RAISE EXCEPTION 'Supabase Vault indisponível';
  END IF;
END $c$;

-- 1) Colunas -------------------------------------------------------------------------------------------------------
ALTER TABLE public.lead_config ADD COLUMN IF NOT EXISTS c2s_api_secret_id uuid;
ALTER TABLE public.lead_config ADD COLUMN IF NOT EXISTS c2s_api_set_at timestamptz;
ALTER TABLE public.lead_config ADD COLUMN IF NOT EXISTS c2s_api_set_por uuid REFERENCES public.profiles(id) ON DELETE SET NULL;
ALTER TABLE public.lead_config ADD COLUMN IF NOT EXISTS c2s_chave_servidor boolean NOT NULL DEFAULT false;
ALTER TABLE public.lead_config ADD COLUMN IF NOT EXISTS c2s_api_invalida boolean NOT NULL DEFAULT false;
ALTER TABLE public.lead_config ADD COLUMN IF NOT EXISTS c2s_assinaturas text[] NOT NULL DEFAULT '{}';
ALTER TABLE public.lead_config ADD COLUMN IF NOT EXISTS c2s_assinado_em timestamptz;
-- Quem já buscava lead com a chave do servidor continua exatamente assim (sem citar cliente).
UPDATE public.lead_config SET c2s_chave_servidor = true WHERE c2s_busca_api = true AND NOT c2s_chave_servidor;
-- authenticated só lê as colunas liberadas por GRANT de coluna (20261025170000); as novas NÃO entram: o navegador não lê
-- nem o id do segredo. O painel recebe só o status por lead_origens_painel().

-- 2) Auditoria (sem valor) -----------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lead_c2s_chave_log (
  id bigserial PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  acao text NOT NULL CHECK (acao IN ('gravada', 'trocada', 'removida', 'link_gerado', 'assinatura_ok', 'assinatura_parcial', 'chave_invalida')),
  detalhe jsonb NOT NULL DEFAULT '{}'::jsonb,
  em timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.lead_c2s_chave_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lead_c2s_chave_log FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.lead_c2s_chave_log TO service_role;
REVOKE ALL ON SEQUENCE public.lead_c2s_chave_log_id_seq FROM PUBLIC, anon, authenticated;
GRANT ALL ON SEQUENCE public.lead_c2s_chave_log_id_seq TO service_role;

-- 3) RPCs ----------------------------------------------------------------------------------------------------------
-- Ator tem de ser administrador DESTA imobiliária (defesa em profundidade: a server function já validou pelo JWT).
CREATE OR REPLACE FUNCTION public.lead_c2s_ator_admin(_org uuid, _actor uuid) RETURNS void
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
  IF _org IS NULL OR _actor IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.user_roles r
        WHERE r.user_id = _actor AND r.organization_id = _org AND r.role IN ('admin'::public.app_role, 'super_admin'::public.app_role)
     ) OR NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = _org) THEN
    RAISE EXCEPTION 'Apenas o administrador da imobiliária mexe na chave do C2S' USING ERRCODE = '42501';
  END IF;
END $function$;

-- Chamada com o JWT do usuário (server function): devolve a imobiliária do contexto só se for administrador.
CREATE OR REPLACE FUNCTION public.lead_c2s_chave_autorizar() RETURNS uuid
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
  IF NOT public.leads_admin() THEN
    RAISE EXCEPTION 'Apenas o administrador mexe na chave do C2S' USING ERRCODE = '42501';
  END IF;
  RETURN public.lead_ctx();
END $function$;

CREATE OR REPLACE FUNCTION public.lead_c2s_chave_gravar(_org uuid, _actor uuid, _valor text) RETURNS void
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _sid uuid; _tinha boolean;
BEGIN
  PERFORM public.lead_c2s_ator_admin(_org, _actor);
  IF _valor IS NULL OR length(_valor) NOT BETWEEN 16 AND 512 OR _valor ~ '\s' THEN
    RAISE EXCEPTION 'Chave inválida' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.lead_config (organization_id) VALUES (_org) ON CONFLICT (organization_id) DO NOTHING;
  SELECT c.c2s_api_secret_id INTO _sid FROM public.lead_config c WHERE c.organization_id = _org FOR UPDATE;
  _tinha := _sid IS NOT NULL;
  IF _tinha THEN
    PERFORM vault.update_secret(_sid, _valor);
  ELSE
    _sid := vault.create_secret(_valor, 'c2s_api_' || _org::text, 'Chave de API do C2S (ADM MAX)');
  END IF;
  -- c2s_busca_api = "esta imobiliária pode ter lead buscado pela API" (a RPC de recebimento já exige isso).
  UPDATE public.lead_config SET c2s_api_secret_id = _sid, c2s_api_set_at = now(), c2s_api_set_por = _actor,
         c2s_api_invalida = false, c2s_busca_api = true, updated_at = now()
   WHERE organization_id = _org;
  INSERT INTO public.lead_c2s_chave_log (organization_id, user_id, acao)
    VALUES (_org, _actor, CASE WHEN _tinha THEN 'trocada' ELSE 'gravada' END);
END $function$;

CREATE OR REPLACE FUNCTION public.lead_c2s_chave_remover(_org uuid, _actor uuid) RETURNS boolean
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _sid uuid;
BEGIN
  PERFORM public.lead_c2s_ator_admin(_org, _actor);
  SELECT c.c2s_api_secret_id INTO _sid FROM public.lead_config c WHERE c.organization_id = _org FOR UPDATE;
  IF _sid IS NULL THEN RETURN false; END IF;
  UPDATE public.lead_config SET c2s_api_secret_id = NULL, c2s_api_set_at = NULL, c2s_api_set_por = NULL,
         c2s_api_invalida = false, c2s_busca_api = c2s_chave_servidor, updated_at = now()
   WHERE organization_id = _org;
  DELETE FROM vault.secrets WHERE id = _sid;
  INSERT INTO public.lead_c2s_chave_log (organization_id, user_id, acao) VALUES (_org, _actor, 'removida');
  RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION public.lead_c2s_chave_status(_org uuid) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT jsonb_build_object(
    'configurada', c.c2s_api_secret_id IS NOT NULL,
    'em', c.c2s_api_set_at,
    'por', (SELECT p.nome FROM public.profiles p WHERE p.id = c.c2s_api_set_por),
    'chave_invalida', c.c2s_api_invalida,
    'link_ativo', c.c2s_token_hash IS NOT NULL,
    'assinaturas', to_jsonb(c.c2s_assinaturas),
    'assinado_em', c.c2s_assinado_em)
  FROM (SELECT 1) x LEFT JOIN public.lead_config c ON c.organization_id = _org
$function$;

-- Escolha da chave no GET /leads/:id: pela imobiliária dona do token do webhook (hash, como hoje).
--   propria  → {fonte, chave}; servidor → {fonte} (usa a chave global); nenhuma → {fonte} (não busca).
CREATE OR REPLACE FUNCTION public.lead_c2s_chave_obter(_token text) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _c public.lead_config; _k text;
BEGIN
  IF _token IS NULL OR _token !~ '^[A-Za-z0-9_-]{40,64}$' THEN RETURN jsonb_build_object('fonte', 'nenhuma'); END IF;
  SELECT c.* INTO _c FROM public.lead_config c WHERE c.c2s_token_hash = encode(extensions.digest(_token, 'sha256'), 'hex');
  IF _c.organization_id IS NULL THEN RETURN jsonb_build_object('fonte', 'nenhuma'); END IF;
  IF _c.c2s_api_secret_id IS NOT NULL THEN
    SELECT s.decrypted_secret INTO _k FROM vault.decrypted_secrets s WHERE s.id = _c.c2s_api_secret_id;
    IF _k IS NOT NULL THEN RETURN jsonb_build_object('fonte', 'propria', 'chave', _k); END IF;
  END IF;
  IF _c.c2s_chave_servidor THEN RETURN jsonb_build_object('fonte', 'servidor'); END IF;
  RETURN jsonb_build_object('fonte', 'nenhuma');
END $function$;

-- Para a assinatura (POST /subscribe): chave da imobiliária já validada como administradora pelo servidor.
CREATE OR REPLACE FUNCTION public.lead_c2s_chave_da_org(_org uuid, _actor uuid) RETURNS text
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _k text;
BEGIN
  PERFORM public.lead_c2s_ator_admin(_org, _actor);
  SELECT s.decrypted_secret INTO _k FROM public.lead_config c
    JOIN vault.decrypted_secrets s ON s.id = c.c2s_api_secret_id WHERE c.organization_id = _org;
  RETURN _k;
END $function$;

-- Grava o hash do link novo (o servidor gerou o token e já assinou no C2S). Mantém c2s_desde de um link que já existia.
CREATE OR REPLACE FUNCTION public.lead_c2s_token_definir(_org uuid, _actor uuid, _hash text) RETURNS void
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
  PERFORM public.lead_c2s_ator_admin(_org, _actor);
  IF _hash IS NULL OR _hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Link inválido' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.lead_config (organization_id) VALUES (_org) ON CONFLICT (organization_id) DO NOTHING;
  UPDATE public.lead_config SET c2s_token_hash = _hash, c2s_desde = coalesce(c2s_desde, now()),
         c2s_busca_api = (c2s_api_secret_id IS NOT NULL OR c2s_chave_servidor), updated_at = now()
   WHERE organization_id = _org;
  INSERT INTO public.lead_c2s_chave_log (organization_id, user_id, acao) VALUES (_org, _actor, 'link_gerado');
END $function$;

-- Resultado da assinatura (só nomes de ação e rótulo; nunca chave nem link).
CREATE OR REPLACE FUNCTION public.lead_c2s_assinatura_registrar(_org uuid, _actor uuid, _acoes text[], _resultado text) RETURNS void
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
  PERFORM public.lead_c2s_ator_admin(_org, _actor);
  IF _resultado IS NULL OR _resultado NOT IN ('ok', 'parcial', 'chave_invalida') THEN
    RAISE EXCEPTION 'Resultado inválido' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(coalesce(_acoes, '{}')) a WHERE a NOT IN ('on_create_lead', 'on_update_lead', 'on_close_lead')) THEN
    RAISE EXCEPTION 'Ação inválida' USING ERRCODE = '22023';
  END IF;
  IF _resultado = 'chave_invalida' THEN
    UPDATE public.lead_config SET c2s_api_invalida = true, updated_at = now() WHERE organization_id = _org;
  ELSE
    UPDATE public.lead_config SET c2s_assinaturas = coalesce(_acoes, '{}'), c2s_assinado_em = now(), c2s_api_invalida = false,
           updated_at = now() WHERE organization_id = _org;
  END IF;
  INSERT INTO public.lead_c2s_chave_log (organization_id, user_id, acao, detalhe)
    VALUES (_org, _actor, CASE _resultado WHEN 'ok' THEN 'assinatura_ok' WHEN 'parcial' THEN 'assinatura_parcial' ELSE 'chave_invalida' END,
            jsonb_build_object('acoes', to_jsonb(coalesce(_acoes, '{}'))));
END $function$;

REVOKE ALL ON FUNCTION public.lead_c2s_ator_admin(uuid, uuid), public.lead_c2s_chave_gravar(uuid, uuid, text),
  public.lead_c2s_chave_remover(uuid, uuid), public.lead_c2s_chave_status(uuid), public.lead_c2s_chave_obter(text),
  public.lead_c2s_chave_da_org(uuid, uuid), public.lead_c2s_token_definir(uuid, uuid, text),
  public.lead_c2s_assinatura_registrar(uuid, uuid, text[], text), public.lead_c2s_chave_autorizar()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lead_c2s_ator_admin(uuid, uuid), public.lead_c2s_chave_gravar(uuid, uuid, text),
  public.lead_c2s_chave_remover(uuid, uuid), public.lead_c2s_chave_status(uuid), public.lead_c2s_chave_obter(text),
  public.lead_c2s_chave_da_org(uuid, uuid), public.lead_c2s_token_definir(uuid, uuid, text),
  public.lead_c2s_assinatura_registrar(uuid, uuid, text[], text) TO service_role;
GRANT EXECUTE ON FUNCTION public.lead_c2s_chave_autorizar() TO authenticated, service_role;

-- 4) Painel: corpo da F1 + status da chave (nunca o valor) -----------------------------------------------------------
DO $f2$
DECLARE d text; a text := $antes$'c2s_acompanhar_em', _c.c2s_acompanhar_em);$antes$;
BEGIN
  d := pg_get_functiondef('public.lead_origens_painel()'::regprocedure);
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'Trecho do painel não encontrado'; END IF;
  EXECUTE replace(d, a, $depois$'c2s_acompanhar_em', _c.c2s_acompanhar_em,
                            'c2s_chave_configurada', _c.c2s_api_secret_id IS NOT NULL,
                            'c2s_chave_em', _c.c2s_api_set_at,
                            'c2s_chave_por', (SELECT p.nome FROM public.profiles p WHERE p.id = _c.c2s_api_set_por),
                            'c2s_chave_invalida', coalesce(_c.c2s_api_invalida, false));$depois$);
  IF md5(pg_get_functiondef('public.lead_origens_painel()'::regprocedure)) <> '59f18f2aa823602378bb09320c7a1770' THEN
    RAISE EXCEPTION 'Destino divergente em lead_origens_painel';
  END IF;
END $f2$;

COMMIT;
