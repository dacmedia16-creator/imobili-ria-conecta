UPDATE photo_settings SET agenda_automatica=true;
CREATE FUNCTION pg_temp.id(i int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5(i::text)::uuid $$;
CREATE FUNCTION pg_temp.login(i int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('mt.ctx','',true);
  PERFORM pg_temp.as_user(pg_temp.id(i));
  IF i IS NULL THEN SET LOCAL ROLE anon; END IF;
END $$;
CREATE FUNCTION pg_temp.estado() RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
 SELECT md5(jsonb_build_array((SELECT jsonb_agg(t ORDER BY id) FROM photo_sessions t),
 (SELECT jsonb_agg(t ORDER BY id) FROM photo_vouchers t),(SELECT jsonb_agg(t ORDER BY id) FROM photo_history t),
 (SELECT jsonb_agg(t ORDER BY id) FROM notifications t),(SELECT jsonb_agg(t ORDER BY id) FROM photo_agenda t),
 (SELECT jsonb_agg(t ORDER BY organization_id) FROM photo_settings t),(SELECT jsonb_agg(t ORDER BY corretor_id) FROM photo_penalidades t))::text)
$$;
CREATE FUNCTION pg_temp.nega(q text,c text DEFAULT '42501') RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE antes text:=pg_temp.estado(); e text;
BEGIN
 e:=pg_temp.err('SELECT '||q);
 RETURN e IS NOT DISTINCT FROM c AND antes=pg_temp.estado();
END $$;
CREATE FUNCTION pg_temp.pedir(i int,t timestamptz,v uuid DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE s uuid;
BEGIN
 PERFORM pg_temp.login(CASE WHEN i=39 THEN 6 ELSE 1+i%2 END);
 s:=photo_agendar(pg_temp.id(i),t,v);
 RESET ROLE;
 RETURN s;
END $$;
CREATE FUNCTION pg_temp.campos(j jsonb,esperado text) RETURNS bool LANGUAGE sql AS $$
 SELECT j ?& string_to_array(esperado,' ') AND (j-string_to_array(esperado,' '))='{}'
$$;
-- Subtransações só isolam as ações: não esconder falha inesperada.
CREATE FUNCTION pg_temp.exige(b bool, rotulo text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF b IS NOT TRUE THEN RAISE EXCEPTION 'Falha: %',rotulo; END IF; END $$;
