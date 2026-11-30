-- Rollback de 20270117120000_finalizar_ocorrencia_atomica (t_1223bf29): volta as 4 listas exatamente como estavam em
-- produção em 30/11/2026 (sem o filtro de conta de teste) e apaga as 2 funções novas.
-- Não mexe em dado. A tela antiga (finalizar em várias chamadas) volta com o revert do PR; reverter SÓ o banco com a
-- tela nova no ar faz o botão "Confirmar e finalizar ocorrência" falhar (a função some), sem gravar nada pela metade.
BEGIN;

CREATE OR REPLACE FUNCTION public.list_active_corretores()
 RETURNS TABLE(id uuid, nome text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT p.id, p.nome
  FROM public.profiles p
  WHERE p.ativo = true
    AND public.is_active_user(auth.uid())
    AND EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p.id AND ur.role = 'corretor')
  ORDER BY p.nome;
$function$;

CREATE OR REPLACE FUNCTION public.list_active_gestores()
 RETURNS TABLE(id uuid, nome text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT p.id, p.nome
  FROM public.profiles p
  WHERE p.ativo = true
    AND public.is_active_user(auth.uid())
    AND EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p.id AND ur.role = 'gestor')
  ORDER BY p.nome;
$function$;

CREATE OR REPLACE FUNCTION public.list_active_team_leaders()
 RETURNS TABLE(id uuid, nome text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT DISTINCT p.id, p.nome
  FROM public.profiles p
  WHERE p.ativo = true
    AND public.is_active_user(auth.uid())
    AND EXISTS (SELECT 1 FROM public.teams t WHERE t.lider_id = p.id)
  ORDER BY p.nome;
$function$;

CREATE OR REPLACE FUNCTION public.list_active_users()
 RETURNS TABLE(id uuid, nome text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT p.id, p.nome
  FROM public.profiles p
  WHERE p.ativo = true
    AND public.is_active_user(auth.uid())
  ORDER BY p.nome;
$function$;

DROP FUNCTION IF EXISTS public.finalizar_ocorrencia(uuid, text);
DROP FUNCTION IF EXISTS public.eh_conta_teste(text);

COMMIT;
