-- Reversão da 20270110140000_visitas_visita_feedback (t_d3ea95ad).
--
-- Emergência (parar de trazer, sem apagar nada): UPDATE public.sync_org_map SET visita_visitas = false;
--   (o Feedback continua mostrando o que já chegou; para esconder, rode a reversão completa)
--
-- Reversão completa: tira o agendamento, APAGA a cópia das visitas (os dados originais continuam no Visita),
-- tira a coluna visita_visitas do mapa e volta o sync_disparar ao estado anterior.
BEGIN;
SELECT cron.unschedule('sync-visitas') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'sync-visitas');
DROP FUNCTION IF EXISTS public.owner_feedback_visitas(text, date, date);
DROP FUNCTION IF EXISTS public.visita_visitas_gravar(uuid, jsonb);
DROP FUNCTION IF EXISTS public.visita_visitas_anuncio_por_endereco(uuid, text, text);
DROP TABLE IF EXISTS public.visita_visitas;
ALTER TABLE public.sync_org_map DROP COLUMN IF EXISTS visita_visitas;

CREATE OR REPLACE FUNCTION public.sync_disparar(p_acao text DEFAULT 'processar'::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_url text;
  v_secret text;
begin
  if p_acao not in ('processar', 'reconciliar') then return 'acao_invalida'; end if;
  if p_acao = 'processar' then
    if coalesce((select mode from public.sync_config where id), 'off') = 'off' then return 'off'; end if;
    if not exists (select 1 from public.sync_outbox where status = 'pendente' and proxima_tentativa_em <= now())
       and not (coalesce((select provision_mode from public.sync_config where id), 'off') <> 'off'
                and exists (select 1 from public.sync_org_provision where status = 'pendente' and proxima_tentativa_em <= now())) then
      return 'sem_pendencia';
    end if;
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'sync_satelites_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'sync_internal_secret';
  if v_url is null or v_secret is null then return 'sem_configuracao'; end if;
  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-sync-internal', v_secret),
    body := jsonb_build_object('acao', p_acao),
    timeout_milliseconds := 55000
  );
  return 'disparado';
end $function$;
DELETE FROM supabase_migrations.schema_migrations WHERE version = '20270110140000';
COMMIT;
