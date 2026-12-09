-- Rollback de 20270406120000_entrar_como_bloqueios (cartão t_08e59420, F2). Volta ao estado anterior:
--   - auditoria: definição de produção/homologação (md5 13942cbc630fc947873a916114fe358d), literal;
--   - hook do Auth: definição de 20261012170000 (md5 a8d08c7ebe586b9cbfc7c615f5462041), literal;
--   - gatilhos de bloqueio (auth.users, profiles, user_roles) e suas funções removidos;
--   - gatilhos de auditoria criados pela cobertura por regra (marcados por COMMENT) removidos; os 20 de
--     produção ficam;
--   - coluna changed_columns e índice novo removidos (os NOMES de colunas registrados se perdem; nenhum valor
--     de negócio é tocado; linhas de auditoria continuam).
-- Testado: supabase/tests/run-entrar-como-bloqueios.sh (aplica, desfaz, estado igual). Sem BEGIN/COMMIT próprios.

DROP TRIGGER IF EXISTS entrar_como_bloqueio_upd ON auth.users;
DROP TRIGGER IF EXISTS entrar_como_bloqueio_del ON auth.users;
DROP FUNCTION IF EXISTS public.impersonation_bloqueia_auth_users();

DROP TRIGGER IF EXISTS trg_01_entrar_como_bloqueio ON public.profiles;
DROP TRIGGER IF EXISTS trg_01_entrar_como_bloqueio ON public.user_roles;
DROP FUNCTION IF EXISTS public.impersonation_bloqueia_marcada();
-- (a auditoria é recriada abaixo com o corpo de produção, que não usa a regra de vigência)
DROP FUNCTION IF EXISTS public.impersonation_sessao_vigente(public.operational_impersonation_sessions);

DO $cobertura$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT t.tgrelid::regclass AS tabela, t.tgname
      FROM pg_trigger t
     WHERE t.tgname IN ('audit_operational_impersonation', 'audit_operational_impersonation_regra')
       AND NOT t.tgisinternal
       AND obj_description(t.oid, 'pg_trigger') = 'entrar_como_bloqueios 20270406120000'
  LOOP
    EXECUTE format('DROP TRIGGER %I ON %s', r.tgname, r.tabela);
  END LOOP;
END $cobertura$;
DROP FUNCTION IF EXISTS public.impersonation_auditoria_cobrir();

create or replace function public.audit_operational_impersonation_action()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_session public.operational_impersonation_sessions%rowtype;
  v_row jsonb;
begin
  select * into v_session
  from public.operational_impersonation_sessions
  where auth_session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid
    and target_user_id = auth.uid()
    and status = 'active';

  if not found then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;
  v_row := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  insert into public.operational_impersonation_actions
    (impersonation_session_id, actor_user_id, target_user_id, table_name, operation, record_id)
  values
    (v_session.id, v_session.actor_user_id, v_session.target_user_id, tg_table_name, tg_op,
     coalesce(v_row ->> 'id', v_row ->> 'sale_id', v_row ->> 'user_id'));
  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$function$;

DROP INDEX IF EXISTS public.operational_impersonation_auth_session_any_idx;
ALTER TABLE public.operational_impersonation_actions DROP COLUMN IF EXISTS changed_columns;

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
  return jsonb_build_object('claims', event->'claims');
exception when others then
  -- Falha inesperada nunca tranca todo mundo: segue o comportamento padrão.
  return jsonb_build_object('claims', event->'claims');
end;
$$;
grant execute on function public.login_so_google_hook(jsonb) to supabase_auth_admin;
revoke execute on function public.login_so_google_hook(jsonb) from authenticated, anon, public;
