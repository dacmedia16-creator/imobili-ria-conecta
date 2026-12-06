-- Rollback da migration 20261206120100_revoke_rpcs_publicas_antigas (Lote B2, t_2566b491).
-- Devolve o EXECUTE exatamente como estava em produção em 06/12/2026 (pg_proc.proacl, só leitura).
BEGIN;
-- public.list_public_specialists(text, bigint) antes: {postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
REVOKE ALL ON FUNCTION public.list_public_specialists(text, bigint) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_public_specialists(text, bigint) TO anon;
GRANT EXECUTE ON FUNCTION public.list_public_specialists(text, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_public_specialists(text, bigint) TO service_role;
-- public.list_public_positioning_regions() antes: {postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
REVOKE ALL ON FUNCTION public.list_public_positioning_regions() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_public_positioning_regions() TO anon;
GRANT EXECUTE ON FUNCTION public.list_public_positioning_regions() TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_public_positioning_regions() TO service_role;
COMMIT;
