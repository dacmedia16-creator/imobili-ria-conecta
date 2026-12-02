DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='mt_1b_definer') THEN CREATE ROLE mt_1b_definer NOLOGIN; END IF; END $$;
-- pg_dump não leva participação em papéis: igual à migration 20260928010000_mt_fase1b_escopo.sql
ALTER ROLE mt_1b_definer NOINHERIT NOBYPASSRLS;
GRANT authenticated TO mt_1b_definer WITH INHERIT TRUE, SET FALSE;
DROP SCHEMA IF EXISTS auth CASCADE;
DROP SCHEMA IF EXISTS storage CASCADE;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;
