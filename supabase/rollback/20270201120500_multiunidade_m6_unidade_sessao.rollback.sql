-- ADM MAX — Multiunidade Fase 1 (M6 — DESFAZER) — t_3279eaa2 — aprovado por Denis em 02/12/2026 ("1 sim / 2 sim").
-- Gerado de definições lidas da cópia restaurada de produção (02/12/2026 14:14 UTC). Desfazer: supabase/rollback/20270201120500_multiunidade_m6_unidade_sessao.rollback.sql

BEGIN;
DROP FUNCTION IF EXISTS public.trocar_unidade(uuid);
DROP FUNCTION IF EXISTS public.unidade_atual();
DROP FUNCTION IF EXISTS public.minhas_unidades();
DROP FUNCTION IF EXISTS public.mu_sessao_org();
DROP TABLE IF EXISTS public.user_org_last_used;
DROP TABLE IF EXISTS public.user_org_context_actions;
DROP TABLE IF EXISTS public.user_org_context_sessions;
COMMIT;
