-- Entre o rollback e a reaplicação da migration (lista do runner): guarda md5 e atributos depois do ROLLBACK, para
-- o R15 comparar com o corpo da 20270327120000 / produção.
CREATE TEMP TABLE _rb AS
  SELECT p.proname::text AS nome, md5(pg_get_functiondef(p.oid)) AS m,
         pg_get_userbyid(p.proowner) || ':' || p.prosecdef::text || ':' || coalesce(p.proconfig::text, '') || ':'
           || coalesce(p.proacl::text, '') AS atrib
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace
     AND p.proname IN ('exclusive_auto_enviar_gestor', 'exclusive_auto_portao', 'exclusive_auto_enviar');
