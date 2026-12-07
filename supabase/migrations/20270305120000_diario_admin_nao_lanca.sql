-- Gestão Diária (t_3fb22707, spec t_b020837b). Trava D2 — decisão de Denis 07/12, OPÇÃO 2:
-- dono (super_admin) e administrador (admin) que NÃO têm corretor, gestor nem team_leader na MESMA imobiliária do
-- registro só acompanham: o lançamento no diário é recusado com 42501. Quem acumula admin com corretor/gestor/TL
-- continua lançando. Portão único no começo de carreira_diario_validar(); o resto é o corpo de PRODUÇÃO literal
-- (md5(prosrc) de produção = 55d34e5d31fcc5473ff2a12f58f8b941). Atributos copiados: plpgsql, SECURITY DEFINER,
-- search_path='' , VOLATILE; dono, ACL e o trigger trg_carreira_diario_validar (BEFORE INSERT) não mudam.
-- auth.uid() NULL (serviço/importação) passa como hoje. Nenhum dado é lido para alterar, apagado ou editado.
-- Rollback: supabase/rollback/20270305120000_diario_admin_nao_lanca.sql.
CREATE OR REPLACE FUNCTION public.carreira_diario_validar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  -- t_3fb22707 (D2, Denis 07/12, opção 2): admin/super_admin SEM corretor/gestor/TL nesta imobiliária não lançam.
  IF auth.uid() IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.user_roles ur
                  WHERE ur.user_id = auth.uid() AND ur.organization_id = NEW.organization_id
                    AND ur.role IN ('admin', 'super_admin'))
     AND NOT EXISTS (SELECT 1 FROM public.user_roles ur
                      WHERE ur.user_id = auth.uid() AND ur.organization_id = NEW.organization_id
                        AND ur.role IN ('corretor', 'gestor', 'team_leader')) THEN
    RAISE EXCEPTION 'Dono e administrador acompanham os números; não lançam no diário.' USING ERRCODE = '42501';
  END IF;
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
