-- Rollback exclusivo da RPC de acesso à Academia; não altera dados ou policies.
DROP FUNCTION IF EXISTS public.academia_has_active_adm_access();
