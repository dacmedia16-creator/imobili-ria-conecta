-- ADM MAX — Lista de Vendas Multiunidade, fatia E1a — cartão t_8cfdb2e2 (tópico 6238) — aprovada por Denis em 17/12/2026.
-- Spec: fabrica-specs/t_84eebb81/SPEC.md §4 D1–D9 e §6.1. SÓ BANCO, tudo DESLIGADO: nenhuma política, nenhuma tela e nenhuma
-- chave ligada. Não altera has_role, has_any_role, mt_ctx_org, current_org_id, org_isolation nem política alguma.
-- Desfazer: supabase/rollback/20270515120000_mu_lista_unificada_e1a.rollback.sql

BEGIN;

-- ============ 1. Chave única por pessoa (lista E sininho ligam juntos) + auditoria só de inserção ============
CREATE TABLE IF NOT EXISTS public.mu_lista_unificada (
  user_id    uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  area       text NOT NULL DEFAULT 'vendas' CHECK (area = 'vendas'),
  ligada     boolean NOT NULL DEFAULT false,
  ligado_por uuid NOT NULL,
  ligado_em  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.mu_lista_unificada ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.mu_lista_unificada FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.mu_lista_unificada TO service_role;

CREATE TABLE IF NOT EXISTS public.mu_lista_unificada_audit (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  acao          text NOT NULL CHECK (acao IN ('LIGAR', 'DESLIGAR')),
  ator_user_id  uuid NOT NULL,
  alvo_user_id  uuid NOT NULL,
  area          text NOT NULL DEFAULT 'vendas',
  em            timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.mu_lista_unificada_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.mu_lista_unificada_audit FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.mu_lista_unificada_audit TO service_role;

-- mu_somente_insercao() já existe (M1): mesmo padrão de organization_member_grants_audit.
DROP TRIGGER IF EXISTS mu_lista_unificada_audit_ro ON public.mu_lista_unificada_audit;
CREATE TRIGGER mu_lista_unificada_audit_ro BEFORE UPDATE OR DELETE ON public.mu_lista_unificada_audit
  FOR EACH ROW EXECUTE FUNCTION public.mu_somente_insercao();
DROP TRIGGER IF EXISTS mu_lista_unificada_audit_ro_t ON public.mu_lista_unificada_audit;
CREATE TRIGGER mu_lista_unificada_audit_ro_t BEFORE TRUNCATE ON public.mu_lista_unificada_audit
  FOR EACH STATEMENT EXECUTE FUNCTION public.mu_somente_insercao();

-- ============ 2. Sigla da imobiliária, GERADA PELO SISTEMA ============
ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS sigla text;
DO $g$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organizations_sigla_check'
                   AND conrelid = 'public.organizations'::regclass) THEN
    ALTER TABLE public.organizations ADD CONSTRAINT organizations_sigla_check CHECK (sigla ~ '^[A-Z0-9]{2,5}$');
  END IF;
END $g$;
CREATE UNIQUE INDEX IF NOT EXISTS organizations_group_sigla_uq ON public.organizations (group_id, sigla) WHERE sigla IS NOT NULL;

-- Gera a sigla (2 a 5 de [A-Z0-9]) a partir do nome: sem acento, ignora palavras de ligação, iniciais + número final
-- ("Única Escolha 3" -> UE3), completa com letras do nome se faltar; em colisão no grupo acrescenta sufixo numérico até
-- ficar única (laço limitado: nunca infinito). Determinística para o mesmo conjunto de siglas do grupo.
CREATE OR REPLACE FUNCTION public.mu_sigla_gerar(_nome text, _group_id uuid)
 RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  _txt text; _all text[]; _w text[]; _num text := ''; _base text := ''; _cand text; _suf text; _i int;
  _stop text[] := ARRAY['DE','DA','DO','DAS','DOS','E','A','O','EM','IMOBILIARIA','IMOBILIARIAS','IMOVEL','IMOVEIS','LTDA','ME','EPP'];
BEGIN
  _txt := upper(translate(coalesce(_nome, ''),
    'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ',
    'aaaaaeeeeiiiiooooouuuucnAAAAAEEEEIIIIOOOOOUUUUCN'));
  _txt := btrim(regexp_replace(_txt, '[^A-Z0-9]+', ' ', 'g'));
  _all := CASE WHEN _txt = '' THEN ARRAY[]::text[] ELSE string_to_array(_txt, ' ') END;
  -- número final (último pedaço só de dígitos): vira o fim da sigla (até 2 dígitos)
  IF cardinality(_all) > 0 AND _all[cardinality(_all)] ~ '^[0-9]+$' THEN
    _num := right(_all[cardinality(_all)], 2);
    _all := _all[1:cardinality(_all) - 1];
  END IF;
  SELECT coalesce(array_agg(x ORDER BY o), ARRAY[]::text[]) INTO _w
    FROM unnest(_all) WITH ORDINALITY t(x, o) WHERE NOT (x = ANY (_stop));
  IF cardinality(_w) = 0 THEN _w := _all; END IF;
  SELECT coalesce(string_agg(left(x, 1), '' ORDER BY o), '') INTO _base FROM unnest(_w) WITH ORDINALITY t(x, o);
  _base := left(_base, 5 - length(_num));
  IF length(_base || _num) < 2 AND cardinality(_w) > 0 THEN   -- completa com letras da 1ª palavra
    _base := _base || substr(_w[1], 2, 2 - length(_base || _num));
  END IF;
  IF length(_base || _num) < 2 THEN _base := rpad(_base, greatest(2 - length(_num), 1), CASE WHEN _base = '' THEN 'I' ELSE 'X' END);
    IF length(_base || _num) < 2 THEN _base := 'IM'; END IF;
  END IF;
  _cand := _base || _num;
  IF NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.group_id IS NOT DISTINCT FROM _group_id AND o.sigla = _cand) THEN
    RETURN _cand;
  END IF;
  FOR _i IN 2..99999 LOOP
    _suf := _i::text;
    _cand := left(_base || _num, greatest(5 - length(_suf), 0)) || _suf;
    IF NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.group_id IS NOT DISTINCT FROM _group_id AND o.sigla = _cand) THEN
      RETURN _cand;
    END IF;
  END LOOP;
  RAISE EXCEPTION 'Sem sigla livre neste grupo' USING ERRCODE = '54000';
END $function$;
REVOKE ALL ON FUNCTION public.mu_sigla_gerar(text, uuid) FROM PUBLIC, anon, authenticated;

-- Gatilho: imobiliária nova sem sigla ganha uma. Trava por grupo para duas criações simultâneas não pegarem a mesma.
CREATE OR REPLACE FUNCTION public.mu_org_sigla_insert()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
  IF NEW.sigla IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('mu_sigla:' || coalesce(NEW.group_id::text, '-'), 0));
    NEW.sigla := public.mu_sigla_gerar(NEW.nome, NEW.group_id);
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.mu_org_sigla_insert() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS mu_org_sigla_insert ON public.organizations;
CREATE TRIGGER mu_org_sigla_insert BEFORE INSERT ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.mu_org_sigla_insert();

-- Entrar num grupo não pode falhar por sigla repetida: se a sigla já existir no grupo novo, gera outra.
CREATE OR REPLACE FUNCTION public.mu_org_sigla_grupo()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
  IF NEW.group_id IS DISTINCT FROM OLD.group_id THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('mu_sigla:' || coalesce(NEW.group_id::text, '-'), 0));
    IF NEW.sigla IS NULL OR EXISTS (SELECT 1 FROM public.organizations o
         WHERE o.group_id IS NOT DISTINCT FROM NEW.group_id AND o.sigla = NEW.sigla AND o.id <> NEW.id) THEN
      NEW.sigla := public.mu_sigla_gerar(NEW.nome, NEW.group_id);
    END IF;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.mu_org_sigla_grupo() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS mu_org_sigla_grupo ON public.organizations;
CREATE TRIGGER mu_org_sigla_grupo BEFORE UPDATE OF group_id ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.mu_org_sigla_grupo();

-- Preenchimento único das existentes, em ordem de criação (estável e repetível; só mexe em quem está sem sigla).
CREATE OR REPLACE FUNCTION public.mu_sigla_backfill()
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE r record; n integer := 0;
BEGIN
  FOR r IN SELECT id, nome, group_id FROM public.organizations WHERE sigla IS NULL ORDER BY created_at, id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('mu_sigla:' || coalesce(r.group_id::text, '-'), 0));
    UPDATE public.organizations SET sigla = public.mu_sigla_gerar(r.nome, r.group_id) WHERE id = r.id AND sigla IS NULL;
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public.mu_sigla_backfill() FROM PUBLIC, anon, authenticated;
DO $b$ BEGIN PERFORM public.mu_sigla_backfill(); END $b$;

-- Edição posterior pelo dono da plataforma.
CREATE OR REPLACE FUNCTION public.plataforma_sigla_definir(_org uuid, _sigla text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  _ator uuid := auth.uid(); _ini timestamptz := clock_timestamp(); _req uuid := gen_random_uuid();
  _s text := upper(btrim(coalesce(_sigla, '')));
BEGIN
  BEGIN
    IF current_setting('role', true) <> 'authenticated' OR _ator IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _ator AND ativo IS TRUE) THEN
      RAISE EXCEPTION 'Entre novamente' USING ERRCODE = '42501';
    END IF;
    IF NOT coalesce(public.is_platform_super_admin(_ator), false) THEN
      RAISE EXCEPTION 'So o dono da plataforma define a sigla' USING ERRCODE = '42501';
    END IF;
    IF _org IS NULL THEN RAISE EXCEPTION 'Imobiliaria invalida' USING ERRCODE = '22023'; END IF;
    UPDATE public.organizations SET sigla = _s WHERE id = _org;   -- formato (23514) e repetição no grupo (23505) vêm do banco
    IF NOT FOUND THEN RAISE EXCEPTION 'Imobiliaria nao encontrada' USING ERRCODE = '22023'; END IF;
    RAISE LOG '%', jsonb_build_object('operacao', 'plataforma_sigla_definir', 'id', _req, 'org', _org, 'resultado', 'ok',
      'codigo', '00000', 'ms', extract(epoch FROM clock_timestamp() - _ini) * 1000);
    RETURN jsonb_build_object('ok', 1, 'organization_id', _org, 'sigla', _s);
  EXCEPTION WHEN OTHERS THEN
    RAISE LOG '%', jsonb_build_object('operacao', 'plataforma_sigla_definir', 'id', _req, 'org', _org, 'resultado', 'erro',
      'codigo', SQLSTATE, 'ms', extract(epoch FROM clock_timestamp() - _ini) * 1000);
    RAISE;
  END;
END $function$;
REVOKE ALL ON FUNCTION public.plataforma_sigla_definir(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.plataforma_sigla_definir(uuid, text) TO authenticated;

-- ============ 3. Quais imobiliárias a pessoa enxerga (D5) ============
-- Chave desligada, menos de 2 vínculos válidos ou contexto de plataforma: só a imobiliária da sessão. Chave ligada: vínculo
-- ativo + imobiliária ativa + perfil ativo, lido na hora (remover o vínculo corta na consulta seguinte).
CREATE OR REPLACE FUNCTION public.mu_orgs_visiveis(_area text)
 RETURNS uuid[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _ctx uuid := public.current_org_id(); _orgs uuid[];
BEGIN
  IF _area IS DISTINCT FROM 'vendas' OR _uid IS NULL OR public.mt_pc_context_org() IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM public.mu_lista_unificada l WHERE l.user_id = _uid AND l.area = _area AND l.ligada) THEN
    RETURN CASE WHEN _ctx IS NULL THEN ARRAY[]::uuid[] ELSE ARRAY[_ctx] END;
  END IF;
  SELECT coalesce(array_agg(m.organization_id ORDER BY m.organization_id), ARRAY[]::uuid[]) INTO _orgs
    FROM public.organization_members m
    JOIN public.organizations o ON o.id = m.organization_id AND o.status = 'ativa'
    JOIN public.profiles p ON p.id = m.user_id AND p.ativo IS TRUE
   WHERE m.user_id = _uid AND m.ativo;
  IF cardinality(_orgs) < 2 THEN
    RETURN CASE WHEN _ctx IS NULL THEN ARRAY[]::uuid[] ELSE ARRAY[_ctx] END;
  END IF;
  RETURN _orgs;
END $function$;
REVOKE ALL ON FUNCTION public.mu_orgs_visiveis(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mu_orgs_visiveis(text) TO authenticated, service_role;

-- Papel conferido NA imobiliária da linha, nunca na da sessão. Só responde sobre a própria pessoa (quem chama), para não
-- virar consulta de papel alheio; serviço e banco podem perguntar por qualquer pessoa.
CREATE OR REPLACE FUNCTION public.mu_tem_papel_na_org(_user uuid, _org uuid, _roles public.app_role[])
 RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _c uuid := public.mt_ctx_org(true); _uid uuid := auth.uid();
BEGIN
  IF _user IS NULL OR _org IS NULL OR coalesce(cardinality(_roles), 0) = 0 THEN RETURN false; END IF;
  IF current_setting('mt.ctx_pc', true) = '1' AND _user = _uid THEN   -- contexto de plataforma: regra de has_any_role, só na ctx
    RETURN public.mt_1b_gate() AND coalesce(public.mt_in_ctx_org(_user), false) AND _org = _c;
  END IF;
  IF _uid IS NULL THEN
    IF NOT (current_setting('role', true) = 'service_role'
            OR (current_setting('role', true) = 'none' AND session_user IN ('supabase_admin', 'postgres'))) THEN
      RETURN false;
    END IF;
  ELSIF _user IS DISTINCT FROM _uid THEN
    RETURN false;
  END IF;
  RETURN EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _user AND p.ativo IS TRUE)
     AND EXISTS (SELECT 1 FROM public.organization_members m
                   JOIN public.organizations o ON o.id = m.organization_id AND o.status = 'ativa'
                  WHERE m.user_id = _user AND m.organization_id = _org AND m.ativo)
     AND EXISTS (SELECT 1 FROM public.user_roles r
                  WHERE r.user_id = _user AND r.organization_id = _org AND r.role = ANY (_roles));
END $function$;
REVOKE ALL ON FUNCTION public.mu_tem_papel_na_org(uuid, uuid, public.app_role[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mu_tem_papel_na_org(uuid, uuid, public.app_role[]) TO authenticated, service_role;

-- ============ 4. Ligar/desligar (só o dono da plataforma) e estado próprio ============
CREATE OR REPLACE FUNCTION public.mu_lista_unificada_definir(_user uuid, _ligar boolean)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  _ator uuid := auth.uid(); _ini timestamptz := clock_timestamp(); _req uuid := gen_random_uuid(); _n integer;
BEGIN
  BEGIN
    IF current_setting('role', true) <> 'authenticated' OR _ator IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _ator AND ativo IS TRUE) THEN
      RAISE EXCEPTION 'Entre novamente' USING ERRCODE = '42501';
    END IF;
    IF public.mt_pc_context_org() IS NOT NULL THEN
      RAISE EXCEPTION 'Saia do contexto de imobiliaria da plataforma' USING ERRCODE = '42501';
    END IF;
    IF NOT coalesce(public.is_platform_super_admin(_ator), false) THEN   -- não consulta admins_liberam
      RAISE EXCEPTION 'So o dono da plataforma liga a lista unificada' USING ERRCODE = '42501';
    END IF;
    IF _user IS NULL OR _ligar IS NULL THEN RAISE EXCEPTION 'Informe a pessoa' USING ERRCODE = '22023'; END IF;
    IF _ligar THEN
      IF (SELECT count(DISTINCT m.organization_id) FROM public.organization_members m
            JOIN public.organizations o ON o.id = m.organization_id AND o.status = 'ativa'
            JOIN public.profiles p ON p.id = m.user_id AND p.ativo IS TRUE
           WHERE m.user_id = _user AND m.ativo) < 2 THEN
        RAISE EXCEPTION 'A pessoa precisa de ao menos 2 imobiliarias ativas' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.mu_lista_unificada (user_id, area, ligada, ligado_por, ligado_em)
      VALUES (_user, 'vendas', true, _ator, now())
      ON CONFLICT (user_id) DO UPDATE SET ligada = true, ligado_por = _ator, ligado_em = now()
        WHERE NOT public.mu_lista_unificada.ligada;
    ELSE
      UPDATE public.mu_lista_unificada SET ligada = false, ligado_por = _ator, ligado_em = now()
       WHERE user_id = _user AND ligada;
    END IF;
    GET DIAGNOSTICS _n = ROW_COUNT;
    IF _n > 0 THEN   -- já estar no estado pedido não gera erro nem auditoria repetida
      INSERT INTO public.mu_lista_unificada_audit (acao, ator_user_id, alvo_user_id, area)
      VALUES (CASE WHEN _ligar THEN 'LIGAR' ELSE 'DESLIGAR' END, _ator, _user, 'vendas');
      PERFORM set_config('mt.ctx', '', false);
      PERFORM set_config('mt.ctx_m', '', false);
    END IF;
    RAISE LOG '%', jsonb_build_object('operacao', 'mu_lista_unificada_definir', 'id', _req, 'org', NULL::uuid,
      'resultado', CASE WHEN _n > 0 THEN 'ok' ELSE 'sem_mudanca' END, 'codigo', '00000',
      'ms', extract(epoch FROM clock_timestamp() - _ini) * 1000);
    RETURN jsonb_build_object('ok', 1, 'ligada', _ligar, 'alterado', _n > 0);
  EXCEPTION WHEN OTHERS THEN
    RAISE LOG '%', jsonb_build_object('operacao', 'mu_lista_unificada_definir', 'id', _req, 'org', NULL::uuid,
      'resultado', 'erro', 'codigo', SQLSTATE, 'ms', extract(epoch FROM clock_timestamp() - _ini) * 1000);
    RAISE;
  END;
END $function$;
REVOKE ALL ON FUNCTION public.mu_lista_unificada_definir(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mu_lista_unificada_definir(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.mu_lista_unificada_estado()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _uid uuid := auth.uid(); _orgs uuid[];
BEGIN
  IF current_setting('role', true) <> 'authenticated' OR _uid IS NULL THEN
    RAISE EXCEPTION 'Entre novamente' USING ERRCODE = '42501';
  END IF;
  _orgs := public.mu_orgs_visiveis('vendas');
  RETURN jsonb_build_object(
    'ligada', coalesce((SELECT l.ligada FROM public.mu_lista_unificada l WHERE l.user_id = _uid AND l.area = 'vendas'), false),
    'imobiliarias', coalesce((SELECT jsonb_agg(jsonb_build_object('organization_id', o.id, 'sigla', o.sigla, 'nome', o.nome)
                                               ORDER BY o.sigla, o.id)
                                FROM public.organizations o WHERE o.id = ANY (_orgs)), '[]'::jsonb));
END $function$;
REVOKE ALL ON FUNCTION public.mu_lista_unificada_estado() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mu_lista_unificada_estado() TO authenticated;

COMMIT;
