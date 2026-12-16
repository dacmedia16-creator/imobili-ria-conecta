-- Recorte sintético dos módulos vizinhos para a imagem Supabase PG17 offline.
-- As tabelas, ACLs, RPCs e triggers da Locação vêm das migrations originais.
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
-- Catálogo fictício para o SELECT das RPCs de registro; nenhum objeto ou API real.
create table storage.objects(bucket_id text, name text, metadata jsonb, primary key(bucket_id,name));
grant select,insert on storage.objects to postgres;
create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb $$;
create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
create role mt_1b_definer;
grant select,insert,update on auth.sessions to postgres;
grant usage on schema storage,auth to postgres,authenticated,anon,service_role;
grant all on storage.buckets to postgres;
set role postgres;
create extension if not exists pgcrypto with schema extensions;
create type public.app_role as enum ('admin','super_admin','staff','juridico','financeiro','gestor','team_leader','corretor','fotografo','locacao','coordenador');
create table organizations(id uuid primary key, status text default 'ativa', nome text);
create table organization_modules(organization_id uuid, module text constraint organization_modules_module_check check(module<>''), enabled boolean, primary key(organization_id,module));
create table profiles(id uuid primary key, organization_id uuid, nome text, ativo boolean default true, telefone text, email text, creci text);
create table organization_members(user_id uuid, organization_id uuid, ativo boolean default true, primary key(user_id,organization_id));
create table user_roles(user_id uuid,organization_id uuid,role app_role,notificar_whatsapp boolean default true,primary key(user_id,organization_id,role));
create table operational_impersonation_sessions(auth_session_id uuid);
create table user_org_last_used(user_id uuid, organization_id uuid);
create table teams(id uuid primary key,organization_id uuid,lider_id uuid,parent_team_id uuid,nome text, created_at timestamptz default now());
create table team_members(team_id uuid,organization_id uuid,membro_id uuid,created_at timestamptz default now());
create table team_co_leaders(team_id uuid,organization_id uuid,user_id uuid,created_at timestamptz default now());
create table clientes(id uuid primary key default gen_random_uuid(),organization_id uuid, unique(id,organization_id),tipo_pessoa text,nome text,razao_social text,cnpj text,cpf_cnpj text,cpf_cnpj_normalizado text generated always as (regexp_replace(cpf_cnpj,'[^0-9]','','g')) stored,rg text,profissao text,email text,telefone text,endereco text,created_by uuid,updated_by uuid);
create table platform_admins(user_id uuid);
create table platform_org_context_sessions(id uuid,organization_id uuid,actor_user_id uuid,auth_session_id uuid,ended_at timestamptz,expires_at timestamptz);
create table user_org_context_sessions(user_id uuid,organization_id uuid,auth_session_id uuid,started_at timestamptz,ended_at timestamptz);
