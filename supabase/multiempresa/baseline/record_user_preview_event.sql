-- BASELINE (fotografia), NÃO é migration. Lote B1 (t_89181a4f / t_4ad3bce7), A1-05/A1-09.
-- DDL atual de produção lido em 06/12/2026 com pg_get_functiondef (só SELECT). Não existe outra fonte no repo.
-- md5(pg_get_functiondef) = 712d9ed56f6b1f07ed1cc21a7dcfc1b8 | dono: mt_1b_definer | ACL: {mt_1b_definer=X/mt_1b_definer,authenticated=X/mt_1b_definer,service_role=X/mt_1b_definer}
-- Fica fora de supabase/migrations de propósito, para não criar nova divergência no histórico.
-- Ver docs/seguranca/inventario-corpos-funcoes-2026-12.md.

CREATE OR REPLACE FUNCTION public.record_user_preview_event(p_target_user_id uuid, p_action text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null or not exists (
    select 1
    from public.user_roles ur
    where ur.user_id = auth.uid()
      and ur.role = 'super_admin'
  ) then
    raise exception 'Apenas super admin pode registrar visualização de usuário';
  end if;

  if p_target_user_id = auth.uid() then
    raise exception 'Não é permitido visualizar como o próprio usuário';
  end if;

  if p_action not in ('started', 'ended') then
    raise exception 'Ação de auditoria inválida';
  end if;

  if not exists (select 1 from public.profiles p where p.id = p_target_user_id) then
    raise exception 'Usuário alvo não encontrado';
  end if;

  insert into public.user_preview_audit (actor_user_id, target_user_id, action)
  values (auth.uid(), p_target_user_id, p_action);
end;
$function$;
