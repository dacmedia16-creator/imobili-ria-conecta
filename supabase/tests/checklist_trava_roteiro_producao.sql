-- Roteiro de ensaio no BANCO REAL (cartão t_9e3e573d) para o MAX Tecnologia rodar ANTES de aplicar a migration
-- 20270424120000. Tudo dentro de BEGIN … ROLLBACK: nada fica gravado. Saída SÓ de contagens (nenhum código, id, nome
-- ou telefone). Rodar com: psql "<conexão de produção>" -X -qAt -v ON_ERROR_STOP=1 -f <este arquivo>
--   ATENÇÃO: o programador NÃO rodou isto em produção (cartão proíbe aplicar migration em produção). O mesmo ensaio,
--   com o bloqueio real das escritas, foi feito numa cópia descartável do backup de 13/12 (checklist_trava_copia_ensaio.sh).
-- Por que só contagens aqui: a conexão direta usa o login "postgres", que é a exceção de manutenção da trava; então
-- uma escrita feita por este psql PASSARIA (é o comportamento aprovado). O bloqueio de quem usa o app (authenticator
-- -> authenticated/service_role) foi provado na cópia. Aqui se confere que a função enxerga o mesmo recorte e que nada
-- muda nas marcações.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';
SET LOCAL client_min_messages = warning;
CREATE TEMP TABLE antes ON COMMIT DROP AS SELECT count(*) AS n,
  md5(coalesce(string_agg(id::text || action_id::text || done_at::text, ',' ORDER BY id), '')) AS h
  FROM public.owner_feedback_action_done;

-- >>> colar aqui o CORPO da migration (linhas BEGIN; e COMMIT; removidas) <<<

SELECT 'real marcas_total=' || (SELECT n FROM antes);
SELECT 'real marcas_checklist=' || count(*) FILTER (WHERE a.list = 'checklist')
    || ' marcas_checklist_travadas=' || count(*) FILTER (WHERE a.list = 'checklist'
         AND public.owner_feedback_checklist_travado(d.organization_id, d.listing_code))
  FROM public.owner_feedback_action_done d JOIN public.owner_feedback_actions a ON a.id = d.action_id;
SELECT 'real gatilho_instalado=' || count(*) FROM pg_trigger
 WHERE tgrelid = 'public.owner_feedback_action_done'::regclass AND tgname = 'owner_feedback_done_trava';
SELECT 'real funcao_sem_execute_para_clientes=' ||
       (NOT has_function_privilege('authenticated', 'public.owner_feedback_checklist_travado(uuid,text)', 'EXECUTE')
        AND NOT has_function_privilege('anon', 'public.owner_feedback_checklist_travado(uuid,text)', 'EXECUTE'))::text;
SELECT 'real marcas_iguais=' ||
       CASE WHEN (SELECT count(*) FROM public.owner_feedback_action_done) = (SELECT n FROM antes)
             AND (SELECT md5(coalesce(string_agg(id::text || action_id::text || done_at::text, ',' ORDER BY id), ''))
                    FROM public.owner_feedback_action_done) = (SELECT h FROM antes) THEN 'sim' ELSE 'nao' END;
ROLLBACK;
-- Esperado (backup de 13/12 01:17): marcas_total=3763, marcas_checklist=1505, marcas_checklist_travadas=86,
-- gatilho_instalado=1, funcao_sem_execute_para_clientes=true, marcas_iguais=sim. Números podem ter mudado desde o
-- backup; o que importa é gatilho=1, sem EXECUTE e marcas_iguais=sim. Depois do ROLLBACK, conferir em NOVA conexão:
--   SELECT count(*) FROM pg_trigger WHERE tgname = 'owner_feedback_done_trava';   -- 0
