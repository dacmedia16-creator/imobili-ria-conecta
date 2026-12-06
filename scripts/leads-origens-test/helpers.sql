-- Ajudantes da suíte leads-origens (t_badc5082). Só existem na sessão (pg_temp) e na transação desfeita.
CREATE TEMP TABLE _t (n serial, nome text, ok boolean, info text);
CREATE OR REPLACE FUNCTION pg_temp.ok(_nome text, _ok boolean, _info text DEFAULT 'ok') RETURNS void LANGUAGE sql AS
  $c$ INSERT INTO _t (nome, ok, info) VALUES (_nome, coalesce(_ok, false), coalesce(_info, '(nulo)')) $c$;
-- Sessão como usuário logado (claims do PostgREST).
CREATE OR REPLACE FUNCTION pg_temp.como(_uid uuid) RETURNS void LANGUAGE plpgsql AS $c$ BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', _uid::text, true); PERFORM set_config('mt.ctx', '', true); END $c$;
-- Sem login (como o servidor com service_role chama as recepções).
CREATE OR REPLACE FUNCTION pg_temp.sem_login() RETURNS void LANGUAGE plpgsql AS $c$ BEGIN
  PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('mt.ctx', '', true); END $c$;
-- Chama _sql como authenticated (ou anon) e devolve o resultado em texto, ou 'ERRO:<sqlstate>'.
CREATE OR REPLACE FUNCTION pg_temp.chamar(_uid uuid, _sql text, _papel text DEFAULT 'authenticated') RETURNS text
LANGUAGE plpgsql AS $c$
DECLARE _r text;
BEGIN
  IF _uid IS NULL THEN PERFORM pg_temp.sem_login(); ELSE PERFORM pg_temp.como(_uid); END IF;
  EXECUTE format('SET LOCAL ROLE %I', _papel);
  BEGIN EXECUTE _sql INTO _r; EXCEPTION WHEN OTHERS THEN _r := 'ERRO:' || SQLSTATE; END;
  RESET ROLE;
  PERFORM pg_temp.sem_login();
  RETURN _r;
END $c$;
-- Lead fictício do Grupo ZAP (formato do Canal Pro).
CREATE OR REPLACE FUNCTION pg_temp.zap(_tok text, _ext text, _tel text, _extra jsonb DEFAULT '{}') RETURNS text
LANGUAGE plpgsql AS $c$ BEGIN
  PERFORM pg_temp.sem_login();
  RETURN public.lead_grupo_olx_receber(_tok, jsonb_build_object('originLeadId', _ext, 'name', 'Cliente Ficticio ' || _ext,
           'ddd', left(_tel, 2), 'phone', substr(_tel, 3), 'message', 'Mensagem ficticia', 'clientListingId', 'REF-' || _ext,
           'transactionType', 'SELL') || _extra)->>'r';
END $c$;
-- Lead fictício do C2S (on_create_lead).
CREATE OR REPLACE FUNCTION pg_temp.c2s(_tok text, _ext text, _tel text, _seller text, _criado timestamptz DEFAULT now())
RETURNS text LANGUAGE plpgsql AS $c$ BEGIN
  PERFORM pg_temp.sem_login();
  RETURN public.lead_c2s_receber(_tok, jsonb_build_object('data', jsonb_build_object('id', _ext, 'attributes', jsonb_build_object(
           'created_at', to_char(_criado AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
           'customer', jsonb_build_object('name', 'Cliente Ficticio ' || _ext, 'phone', _tel),
           'seller', jsonb_build_object('email', _seller)))))->>'r';
END $c$;
