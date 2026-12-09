-- 20270331120000_entrar_como_bloqueios (cartão t_08e59420, fatia F2 da SPEC t_00bd5f3c "Entrar como" para
-- Gestor e Team Leader). SÓ BANCO. Depende da F1 (20270329120000: expires_at, legado, status 'expired',
-- impersonation_pode_entrar).
--   D6  Bloqueios no próprio banco:
--       - auth.users: BEFORE UPDATE (email, phone, encrypted_password, email_change*, phone_change*) e
--         BEFORE DELETE recusados (42501 'entrar_como_bloqueado') enquanto o alvo tem sessão "entrar como"
--         pending/active. Olha a TABELA de sessões, não o JWT (o GoTrue grava sem JWT). last_sign_in_at,
--         tokens de confirmação/recuperação, raw_* etc. ficam FORA (o login por magic link segue igual).
--         "Aberta" = o mesmo critério da F1 (impersonation_sessao_validade): com validade, expires_at no
--         futuro; legado sem validade, só nos primeiros 30 min; sessão nova da plataforma, até encerrar.
--       - profiles (telefone, email) e user_roles (insert/update/delete): recusados (42501
--         'entrar_como_bloqueado') quando o session_id do JWT é de uma sessão "entrar como" (qualquer status).
--   D7  Auditoria "feito por X em nome de Y" (reaproveita operational_impersonation_actions):
--       (a) cobertura por REGRA: toda tabela pública gravável por authenticated (grant de escrita e RLS
--           desligada ou política permissiva de INSERT/UPDATE/DELETE/ALL para authenticated/PUBLIC) recebe
--           o gatilho audit_operational_impersonation;
--       (b) changed_columns text[]: só NOMES de colunas (INSERT = colunas não nulas; UPDATE = colunas que
--           mudaram; DELETE = vazio). Nunca valores;
--       (c) escrita com sessão vencida, encerrada ou cujo líder perdeu o direito (reavalia
--           impersonation_pode_entrar, SPEC §10) -> 42501 'sessao_como_expirada'. Sessão da plataforma: só
--           o status conta (como hoje, sem validade).
--   D5  Hook do Auth (login_so_google_hook): recusa renovar sessão "entrar como" encerrada/vencida
--       (403). O resto da função é o de produção, literal (senha recusada, lista de emergência,
--       exceção => segue o padrão).
-- Fora da sessão, o gatilho de auditoria sai na 1ª leitura (sem session_id no JWT ou sem sessão marcada).
-- Rollback: supabase/rollback/20270331120000_entrar_como_bloqueios.sql (testado).
-- NÃO aplicar em produção sem o "sim" de Denis (R6: gatilho em auth.users e hook). Sem BEGIN/COMMIT próprios.

-- 1) Coluna nova da auditoria (só nomes de colunas).
ALTER TABLE public.operational_impersonation_actions ADD COLUMN IF NOT EXISTS changed_columns text[];

-- 2) Busca da sessão pelo session_id do JWT em qualquer status (o índice existente cobre só 'active').
CREATE INDEX IF NOT EXISTS operational_impersonation_auth_session_any_idx
  ON public.operational_impersonation_sessions (auth_session_id)
  WHERE auth_session_id IS NOT NULL;

-- 3) Auditoria (D7). Mesmo nome e atributos de produção (SECURITY DEFINER, search_path public, VOLATILE).
--    CREATE OR REPLACE mantém dono e permissões (EXECUTE) como estão; nada de grant novo.
CREATE OR REPLACE FUNCTION public.audit_operational_impersonation_action()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_sid uuid;
  v_session public.operational_impersonation_sessions%rowtype;
  v_row jsonb;
  v_old jsonb;
  v_cols text[];
begin
  v_sid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  if v_sid is null then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;
  select * into v_session
  from public.operational_impersonation_sessions
  where auth_session_id = v_sid
    and target_user_id = auth.uid()
  order by (status = 'active') desc, requested_at desc
  limit 1;

  if not found then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;

  -- Escrita com sessão encerrada/vencida, ou de líder que perdeu o direito (SPEC §10): recusada.
  if v_session.status <> 'active'
     or (v_session.expires_at is not null and v_session.expires_at <= now())
     or (not exists (select 1 from public.platform_admins pa where pa.user_id = v_session.actor_user_id)
         and not coalesce(public.impersonation_pode_entrar(v_session.actor_user_id, v_session.target_user_id), false)) then
    raise exception 'sessao_como_expirada' using errcode = '42501';
  end if;

  v_row := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  if tg_op = 'UPDATE' then
    v_old := to_jsonb(old);
    select coalesce(array_agg(n.key order by n.key), '{}') into v_cols
      from jsonb_each(v_row) n where n.value is distinct from (v_old -> n.key);
  elsif tg_op = 'INSERT' then
    select coalesce(array_agg(n.key order by n.key), '{}') into v_cols
      from jsonb_each(v_row) n where n.value <> 'null'::jsonb;
  else
    v_cols := '{}';
  end if;
  insert into public.operational_impersonation_actions
    (impersonation_session_id, actor_user_id, target_user_id, table_name, operation, record_id, changed_columns)
  values
    (v_session.id, v_session.actor_user_id, v_session.target_user_id, tg_table_name, tg_op,
     coalesce(v_row ->> 'id', v_row ->> 'sale_id', v_row ->> 'user_id'), v_cols);
  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$function$;

-- 4) Cobertura por regra (D7a): liga o gatilho em toda tabela gravável por authenticated que ainda não o tem.
DO $cobertura$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.oid::regclass AS tabela
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
       AND c.relname NOT IN ('operational_impersonation_sessions', 'operational_impersonation_actions')
       AND (has_table_privilege('authenticated', c.oid, 'INSERT')
            OR has_table_privilege('authenticated', c.oid, 'UPDATE')
            OR has_table_privilege('authenticated', c.oid, 'DELETE'))
       AND (NOT c.relrowsecurity
            OR EXISTS (SELECT 1 FROM pg_policy p
                        WHERE p.polrelid = c.oid AND p.polpermissive AND p.polcmd IN ('a', 'w', 'd', '*')
                          AND (p.polroles @> ARRAY[0::oid] OR p.polroles @> ARRAY['authenticated'::regrole::oid])))
       AND NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_proc f ON f.oid = t.tgfoid
                        WHERE t.tgrelid = c.oid AND NOT t.tgisinternal
                          AND f.oid = 'public.audit_operational_impersonation_action()'::regprocedure)
     ORDER BY 1::text
  LOOP
    EXECUTE format('CREATE TRIGGER audit_operational_impersonation AFTER INSERT OR UPDATE OR DELETE ON %s '
                   'FOR EACH ROW EXECUTE FUNCTION public.audit_operational_impersonation_action()', r.tabela);
    -- Marca: o rollback remove só os gatilhos que ESTA migration criou (os 20 de produção ficam).
    EXECUTE format('COMMENT ON TRIGGER audit_operational_impersonation ON %s IS %L', r.tabela,
                   'entrar_como_bloqueios 20270331120000');
  END LOOP;
END $cobertura$;

-- 5) D6 em auth.users: olha a tabela de sessões (o GoTrue grava sem JWT).
CREATE OR REPLACE FUNCTION public.impersonation_bloqueia_auth_users()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM public.operational_impersonation_sessions s
              WHERE s.target_user_id = OLD.id AND s.status IN ('pending', 'active')
                AND CASE WHEN s.expires_at IS NOT NULL THEN s.expires_at > now()
                         WHEN s.legado THEN s.requested_at > now() - interval '30 minutes'
                         ELSE true END) THEN
    RAISE EXCEPTION 'entrar_como_bloqueado' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $function$;
ALTER FUNCTION public.impersonation_bloqueia_auth_users() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.impersonation_bloqueia_auth_users() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS entrar_como_bloqueio_upd ON auth.users;
CREATE TRIGGER entrar_como_bloqueio_upd
  BEFORE UPDATE ON auth.users
  FOR EACH ROW
  WHEN (coalesce(OLD.email, '') IS DISTINCT FROM coalesce(NEW.email, '')
     OR coalesce(OLD.phone, '') IS DISTINCT FROM coalesce(NEW.phone, '')
     OR coalesce(OLD.encrypted_password, '') IS DISTINCT FROM coalesce(NEW.encrypted_password, '')
     OR coalesce(OLD.email_change, '') IS DISTINCT FROM coalesce(NEW.email_change, '')
     OR coalesce(OLD.email_change_token_new, '') IS DISTINCT FROM coalesce(NEW.email_change_token_new, '')
     OR coalesce(OLD.email_change_token_current, '') IS DISTINCT FROM coalesce(NEW.email_change_token_current, '')
     OR coalesce(OLD.email_change_confirm_status, 0) IS DISTINCT FROM coalesce(NEW.email_change_confirm_status, 0)
     OR OLD.email_change_sent_at IS DISTINCT FROM NEW.email_change_sent_at
     OR coalesce(OLD.phone_change, '') IS DISTINCT FROM coalesce(NEW.phone_change, '')
     OR coalesce(OLD.phone_change_token, '') IS DISTINCT FROM coalesce(NEW.phone_change_token, '')
     OR OLD.phone_change_sent_at IS DISTINCT FROM NEW.phone_change_sent_at)
  EXECUTE FUNCTION public.impersonation_bloqueia_auth_users();

DROP TRIGGER IF EXISTS entrar_como_bloqueio_del ON auth.users;
CREATE TRIGGER entrar_como_bloqueio_del
  BEFORE DELETE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.impersonation_bloqueia_auth_users();

-- 6) D6 em profiles (telefone, e-mail) e user_roles (tudo), pela marca da sessão (session_id do JWT).
CREATE OR REPLACE FUNCTION public.impersonation_bloqueia_marcada()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _sid uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
BEGIN
  IF _sid IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.operational_impersonation_sessions s WHERE s.auth_session_id = _sid) THEN
    RAISE EXCEPTION 'entrar_como_bloqueado' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $function$;
ALTER FUNCTION public.impersonation_bloqueia_marcada() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.impersonation_bloqueia_marcada() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_01_entrar_como_bloqueio ON public.profiles;
CREATE TRIGGER trg_01_entrar_como_bloqueio
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  WHEN (OLD.telefone IS DISTINCT FROM NEW.telefone OR OLD.email IS DISTINCT FROM NEW.email)
  EXECUTE FUNCTION public.impersonation_bloqueia_marcada();

DROP TRIGGER IF EXISTS trg_01_entrar_como_bloqueio ON public.user_roles;
CREATE TRIGGER trg_01_entrar_como_bloqueio
  BEFORE INSERT OR UPDATE OR DELETE ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION public.impersonation_bloqueia_marcada();

-- 7) Hook do Auth (D5). Corpo de produção literal + um bloco: renovação de sessão "entrar como"
--    encerrada/vencida é recusada (403). Mesmos atributos (STABLE, SECURITY DEFINER, search_path '').
create or replace function public.login_so_google_hook(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  amr jsonb := event->'claims'->'amr';
  usa_senha boolean;
begin
  usa_senha := coalesce(event->>'authentication_method', '') = 'password'
    or (jsonb_typeof(amr) = 'array' and exists (
          select 1 from jsonb_array_elements(amr) a
          where jsonb_typeof(a) = 'object' and a->>'method' = 'password'));
  if usa_senha and not exists (
       select 1 from public.login_senha_emergencia e where e.user_id = (event->>'user_id')::uuid) then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 403,
      'message', 'Entrada por senha desativada. Use o botão Entrar com Google.'));
  end if;
  -- Entrar como (F2): sessão do alvo já encerrada ou vencida não renova.
  if exists (
       select 1 from public.operational_impersonation_sessions s
        where s.auth_session_id = nullif(event->'claims'->>'session_id', '')::uuid
          and s.target_user_id = (event->>'user_id')::uuid
          and (s.status in ('ended', 'expired', 'failed')
               or (s.expires_at is not null and s.expires_at <= now()))) then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 403,
      'message', 'Acesso encerrado. Entre de novo.'));
  end if;
  return jsonb_build_object('claims', event->'claims');
exception when others then
  -- Falha inesperada nunca tranca todo mundo: segue o comportamento padrão.
  return jsonb_build_object('claims', event->'claims');
end;
$$;

grant usage on schema public to supabase_auth_admin;
grant execute on function public.login_so_google_hook(jsonb) to supabase_auth_admin;
revoke execute on function public.login_so_google_hook(jsonb) from authenticated, anon, public;
