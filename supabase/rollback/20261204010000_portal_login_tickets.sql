-- Reverte APENAS o fluxo de janela efêmera; não toca snapshots nem a coleta existente.
DROP FUNCTION IF EXISTS public.portal_login_ingest(uuid,text,jsonb,integer);
DROP FUNCTION IF EXISTS public.portal_login_finish(uuid,text,integer);
DROP FUNCTION IF EXISTS public.portal_login_revoke(uuid);
DROP FUNCTION IF EXISTS public.portal_login_claim(text);
DROP FUNCTION IF EXISTS public.portal_login_issue(text);
DROP TABLE IF EXISTS public.portal_login_tickets;
