-- Lote B2 (t_2566b491): a homologação está atrás da produção nestas funções. Este arquivo copia (verbatim,
-- pg_get_functiondef de PRODUÇÃO em 06/12/2026, só leitura) corpo, dono e EXECUTE, DENTRO da transação da
-- suíte (ROLLBACK no fim). Não é migration. Sem ele, is_sale_* da homologação (dono postgres, corpo novo)
-- não reproduziriam a herança mt_1b_definer + org_isolation de produção.
GRANT CREATE ON SCHEMA public TO mt_1b_definer;
-- public.mt_ctx_org(_current boolean): md5 prod 90c74409f57f8734598167e4bd214c80, dono postgres, acl {postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.mt_ctx_org(_current boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  _key text := statement_timestamp()::text || '|' || md5(coalesce(current_setting('request.jwt.claims', true), '-'));
  _val text := current_setting('mt.ctx', true);
  _uid uuid; _u uuid; _c uuid; _override uuid; _orgs uuid[];
BEGIN
  IF _val IS NOT NULL AND split_part(_val, '#', 1) = _key THEN
    RETURN nullif(split_part(_val, '#', CASE WHEN _current THEN 3 ELSE 2 END), '')::uuid;
  END IF;
  _uid := auth.uid();
  IF _uid IS NOT NULL THEN
    _override := public.mt_pc_context_org();
    IF _override IS NOT NULL THEN
      _u := _override; _c := _override;
    ELSE
      SELECT array_agg(m.organization_id) INTO _orgs FROM public.organization_members m
        JOIN public.organizations o ON o.id = m.organization_id
       WHERE m.user_id = _uid AND m.ativo AND o.status = 'ativa';
      IF cardinality(_orgs) = 1 THEN
        _u := _orgs[1];
      ELSIF cardinality(_orgs) > 1 THEN
        -- M7 multiunidade: escolhida nesta sessão -> última usada -> unidade de origem. Só vale com vínculo
        -- ativo; senão NULL (barra tudo). Nunca "qualquer uma".
        _u := public.mu_sessao_org();
        IF _u IS NULL OR NOT (_u = ANY (_orgs)) THEN
          SELECT l.organization_id INTO _u FROM public.user_org_last_used l WHERE l.user_id = _uid;
        END IF;
        IF _u IS NULL OR NOT (_u = ANY (_orgs)) THEN
          SELECT p.organization_id INTO _u FROM public.profiles p WHERE p.id = _uid;
        END IF;
        IF _u IS NOT NULL AND NOT (_u = ANY (_orgs)) THEN _u := NULL; END IF;
      END IF;
      IF _u IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles WHERE id = _uid AND ativo IS TRUE) THEN
        _c := _u;
      END IF;
    END IF;
  END IF;
  PERFORM set_config('mt.ctx', _key || '#' || coalesce(_u::text, '') || '#' || coalesce(_c::text, ''), false);
  PERFORM set_config('mt.ctx_pc', CASE WHEN _override IS NOT NULL THEN '1' ELSE '0' END, false);
  PERFORM set_config('mt.ctx_m', _key || '#', false);
  RETURN CASE WHEN _current THEN _c ELSE _u END;
END $function$;
ALTER FUNCTION public.mt_ctx_org(_current boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.mt_ctx_org(_current boolean) FROM PUBLIC, anon, authenticated, service_role, postgres, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.mt_ctx_org(_current boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mt_ctx_org(_current boolean) TO service_role;
-- public.eh_so_locacao(_uid uuid): md5 prod 8b87b9bac8ba1a5665cd23a547f126a0, dono postgres, acl {postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres,mt_1b_definer=X/postgres}
CREATE OR REPLACE FUNCTION public.eh_so_locacao(_uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT _uid IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _uid AND r.role = 'locacao' AND r.organization_id = coalesce(public.mt_ctx_org(true), r.organization_id))
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _uid AND r.role NOT IN ('locacao', 'fotografo') AND r.organization_id = coalesce(public.mt_ctx_org(true), r.organization_id))
$function$;
ALTER FUNCTION public.eh_so_locacao(_uid uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.eh_so_locacao(_uid uuid) FROM PUBLIC, anon, authenticated, service_role, postgres, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.eh_so_locacao(_uid uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.eh_so_locacao(_uid uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.eh_so_locacao(_uid uuid) TO mt_1b_definer;
-- public.sale_corretores(_sale_id uuid): md5 prod aa32e074a06d56c4262b1fa37a7d2d48, dono mt_1b_definer, acl {mt_1b_definer=X/mt_1b_definer,service_role=X/mt_1b_definer}
CREATE OR REPLACE FUNCTION public.sale_corretores(_sale_id uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH p AS (
    SELECT s.corretor_captador_id AS uid FROM public.sales s WHERE s.id = _sale_id
    UNION
    SELECT s.corretor_vendedor_id FROM public.sales s WHERE s.id = _sale_id
    UNION
    SELECT e.user_id FROM public.sale_commission_extras e
    WHERE e.sale_id = _sale_id AND e.papel IN ('corretor_captador', 'corretor_vendedor')
  )
  SELECT uid FROM p WHERE uid IS NOT NULL
  UNION
  SELECT s.corretor_id FROM public.sales s
  WHERE s.id = _sale_id AND NOT EXISTS (SELECT 1 FROM p WHERE p.uid IS NOT NULL)
$function$;
ALTER FUNCTION public.sale_corretores(_sale_id uuid) OWNER TO mt_1b_definer;
REVOKE ALL ON FUNCTION public.sale_corretores(_sale_id uuid) FROM PUBLIC, anon, authenticated, service_role, postgres, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.sale_corretores(_sale_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.sale_corretores(_sale_id uuid) TO mt_1b_definer;
-- public.sale_responsaveis(_sale_id uuid): md5 prod e4ec1b705ad0df3e6d2eab64f6f719e1, dono mt_1b_definer, acl {mt_1b_definer=X/mt_1b_definer,service_role=X/mt_1b_definer}
CREATE OR REPLACE FUNCTION public.sale_responsaveis(_sale_id uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT s.corretor_id FROM public.sales s
  WHERE s.id = _sale_id AND s.modalidade::text = 'lancamento'
  UNION
  SELECT c FROM public.sales s, public.sale_corretores(s.id) c
  WHERE s.id = _sale_id AND s.modalidade::text IS DISTINCT FROM 'lancamento'
$function$;
ALTER FUNCTION public.sale_responsaveis(_sale_id uuid) OWNER TO mt_1b_definer;
REVOKE ALL ON FUNCTION public.sale_responsaveis(_sale_id uuid) FROM PUBLIC, anon, authenticated, service_role, postgres, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.sale_responsaveis(_sale_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.sale_responsaveis(_sale_id uuid) TO mt_1b_definer;
-- public.is_sale_corretor(_user uuid, _sale_id uuid): md5 prod 214748591cb5364f5cc2d0edc7dcd7fa, dono mt_1b_definer, acl {mt_1b_definer=X/mt_1b_definer,authenticated=X/mt_1b_definer,service_role=X/mt_1b_definer}
CREATE OR REPLACE FUNCTION public.is_sale_corretor(_user uuid, _sale_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT _user IS NOT NULL AND EXISTS (SELECT 1 FROM public.sale_corretores(_sale_id) c WHERE c = _user)
$function$;
ALTER FUNCTION public.is_sale_corretor(_user uuid, _sale_id uuid) OWNER TO mt_1b_definer;
REVOKE ALL ON FUNCTION public.is_sale_corretor(_user uuid, _sale_id uuid) FROM PUBLIC, anon, authenticated, service_role, postgres, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.is_sale_corretor(_user uuid, _sale_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_sale_corretor(_user uuid, _sale_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.is_sale_corretor(_user uuid, _sale_id uuid) TO mt_1b_definer;
-- public.is_sale_responsavel(_user uuid, _sale_id uuid): md5 prod 6610d53263c7bbdf85e499053eebab64, dono mt_1b_definer, acl {mt_1b_definer=X/mt_1b_definer,authenticated=X/mt_1b_definer,service_role=X/mt_1b_definer}
CREATE OR REPLACE FUNCTION public.is_sale_responsavel(_user uuid, _sale_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT _user IS NOT NULL AND EXISTS (SELECT 1 FROM public.sale_responsaveis(_sale_id) c WHERE c = _user)
$function$;
ALTER FUNCTION public.is_sale_responsavel(_user uuid, _sale_id uuid) OWNER TO mt_1b_definer;
REVOKE ALL ON FUNCTION public.is_sale_responsavel(_user uuid, _sale_id uuid) FROM PUBLIC, anon, authenticated, service_role, postgres, mt_1b_definer;
GRANT EXECUTE ON FUNCTION public.is_sale_responsavel(_user uuid, _sale_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_sale_responsavel(_user uuid, _sale_id uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.is_sale_responsavel(_user uuid, _sale_id uuid) TO mt_1b_definer;
REVOKE CREATE ON SCHEMA public FROM mt_1b_definer;
