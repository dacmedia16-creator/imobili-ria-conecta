-- t_0602913e: roda ANTES da migration (dentro da transação do runner do kit, desfeita no fim).
-- 1) Confere que o laboratório tem o corpo de PRODUÇÃO de lead_c2s_receber e guarda uma cópia dele em
--    pg_temp.receber_antes, para provar "chave desligada = comportamento de hoje" comparando os dois.
-- 2) Fotografa o catálogo que o rollback tem de devolver.
DO $a$
DECLARE d text;
BEGIN
  IF EXISTS (SELECT FROM public.organizations) THEN RAISE EXCEPTION 'laboratorio com dados: use o clone vazio'; END IF;
  d := pg_get_functiondef('public.lead_c2s_receber(text,jsonb)'::regprocedure);
  IF md5(d) <> '463b3958228927c65d47702e731bcc13' THEN RAISE EXCEPTION 'laboratorio sem o corpo de producao'; END IF;
  EXECUTE replace(d, 'CREATE OR REPLACE FUNCTION public.lead_c2s_receber(', 'CREATE FUNCTION pg_temp.receber_antes(');
END $a$;
CREATE TEMP TABLE ensaio (caso text PRIMARY KEY, ok boolean NOT NULL);
CREATE TEMP TABLE foto_antes AS
SELECT md5(pg_get_functiondef('public.lead_c2s_receber(text,jsonb)'::regprocedure)) AS receber,
       md5(pg_get_functiondef('public.lead_origens_painel()'::regprocedure)) AS painel,
       (SELECT pg_get_expr(polqual, polrelid) FROM pg_policy WHERE polrelid = 'public.leads'::regclass AND polname = 'leads_read') AS pol,
       (SELECT string_agg(p.oid::regprocedure::text || ':' || coalesce(p.proacl::text, ''), ',' ORDER BY p.oid::regprocedure::text)
          FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'lead%') AS acl_funcoes;
