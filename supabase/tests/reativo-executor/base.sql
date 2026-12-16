-- F2 · complemento do recorte sintético da F1 (só colunas que as entradas legadas usam).
-- Nenhum dado real; a imobiliária histórica e a outra são as mesmas fixtures da F1.
alter table lead_config add column ia_primeira_auto bool default false, add column ia_canal text default 'ziontalk',
  add column ia_envio_desde timestamptz, add column ia_envio_limite_dia int default 50;
alter table lead_mensagens add column id uuid primary key default gen_random_uuid(), add column organization_id uuid,
  add column autor text, add column texto text, add column status text;
alter table lead_aquecer add column retomado_em timestamptz, add column saida_msg_id uuid;
alter table lead_aquecer_envios add column erro text, add column resultado_em timestamptz;
alter table lead_config add column aquecer_freio_min int default 10, add column aquecer_freio_taxa numeric default 0.3,
  add column aquecer_sair_taxa numeric, add column aquecer_sair_min int;
create unique index on lead_conversas(lead_id);
create function public.lead_ia_primeira_msg(leads,lead_config,text) returns text language sql as $$select 'Oi'::text$$;
create function public.lead_ia_status_saida(uuid) returns text language sql as $$select 'pendente'::text$$;
