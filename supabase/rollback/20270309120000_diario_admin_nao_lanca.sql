-- ROLLBACK de 20270309120000 (t_3fb22707): volta o corpo de PRODUÇÃO literal de carreira_diario_validar()
-- (pg_get_functiondef de 07/12/2026, md5(prosrc) = 55d34e5d31fcc5473ff2a12f58f8b941). Nenhum dado é tocado; só a linha 20270309120000
-- de supabase_migrations.schema_migrations é removida.
-- Aborta se o corpo, o search_path ou o SECURITY DEFINER não voltarem iguais aos de produção.
BEGIN;
CREATE OR REPLACE FUNCTION public.carreira_diario_validar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT coalesce(public.is_active_user(auth.uid()), false) THEN
    RAISE EXCEPTION 'Usuário inativo' USING ERRCODE = '42501';
  END IF;
  IF NEW.dia > _hoje OR NEW.dia < _hoje - 31 THEN
    RAISE EXCEPTION 'Registre atividades de hoje até 31 dias atrás.' USING ERRCODE = '22023';
  END IF;
  -- Decisão de Denis (08/11): "Visita" deu lugar a V1, V2 e Visita com comprador — só onde o Meu Plano 2027
  -- está ligado. Nas outras imobiliárias o diário segue com ligação/visita/ACM (o gestor lá usa
  -- carreira_diario_equipe, que não conhece os tipos novos).
  IF public.meu_plano_modulo_ligado(NEW.organization_id) THEN
    IF NEW.tipo = 'visita' THEN
      RAISE EXCEPTION 'Registre como V1, V2 ou Visita com comprador.' USING ERRCODE = '22023';
    END IF;
  ELSIF NEW.tipo IN ('v1', 'v2', 'visita_comprador') THEN
    RAISE EXCEPTION 'Registre como Ligação, Visita ou ACM.' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $function$;
DO $$ BEGIN
  IF md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.carreira_diario_validar()'::regprocedure)) <> '55d34e5d31fcc5473ff2a12f58f8b941'
     OR (SELECT proconfig::text FROM pg_proc WHERE oid = 'public.carreira_diario_validar()'::regprocedure) <> '{"search_path=\"\""}'
     OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.carreira_diario_validar()'::regprocedure) THEN
    RAISE EXCEPTION 'rollback não restaurou o corpo/atributos de produção de carreira_diario_validar()';
  END IF;
END $$;
DO $h$ BEGIN
  IF to_regclass('supabase_migrations.schema_migrations') IS NOT NULL THEN
    DELETE FROM supabase_migrations.schema_migrations WHERE version = '20270309120000';
  END IF;
END $h$;
COMMIT;
