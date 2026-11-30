-- t_1223bf29 (Denis 30/11/2026, tópico 6238, "sim" aos itens 2 e 3; caso da venda 630601005-118).
--
-- Item 2: "Confirmar e finalizar ocorrência" vira UMA chamada ao banco (public.finalizar_ocorrencia), tudo ou nada.
--   Antes a tela gravava occurrences.status='concluida' e SÓ DEPOIS sales.status='ocorrencia_concluida', o histórico
--   e o log, cada um numa chamada. Se a venda fosse barrada (ex.: trg_bloquear_participante_sem_cadastro), a ocorrência
--   ficava concluída, a venda não, e a tela escondia o botão.
--   SECURITY INVOKER (padrão): roda com o login de quem clicou, então valem as MESMAS políticas RLS e gatilhos de hoje
--   (occ_write, sales_update_owner_draft, history_insert, log_insert, org_isolation, travas da venda). Se qualquer passo
--   falhar, a transação inteira é desfeita e o erro volta para a tela.
--
-- Item 3: as listas de pessoas da venda (list_active_corretores/gestores/team_leaders/users) deixam de mostrar contas de
--   TESTE. Critério: e-mail no domínio teste.com.br (contas de teste criadas dentro da imobiliária real; Denis já as
--   marcou como "conta de teste" em sync_exclusoes, 11/10/2026). Inativos já ficavam fora (p.ativo = true).
--   Os e-mails fictícios .invalid/.test NÃO entram: só existem nas imobiliárias de teste (demonstração, Conferência MAX,
--   piloto), onde são as pessoas do próprio teste; nas imobiliárias reais não há nenhum (conferido em 30/11/2026).
--
-- Não muda tabela, coluna, policy nem dado.
-- Rollback: docs/sql/rollback/20270117120000_finalizar_ocorrencia_atomica.rollback.sql
BEGIN;

-- ===== Item 3: critério único de conta de teste =====
CREATE OR REPLACE FUNCTION public.eh_conta_teste(_email text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT split_part(lower(btrim(coalesce(_email, ''))), '@', 2) = 'teste.com.br';
$function$;
REVOKE ALL ON FUNCTION public.eh_conta_teste(text) FROM PUBLIC, anon;
-- mt_1b_definer (dono das 4 listas, NOINHERIT) recebe o GRANT explícito, como em eh_so_locacao.
GRANT EXECUTE ON FUNCTION public.eh_conta_teste(text) TO authenticated, service_role, mt_1b_definer;

CREATE OR REPLACE FUNCTION public.list_active_corretores()
 RETURNS TABLE(id uuid, nome text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT p.id, p.nome
  FROM public.profiles p
  WHERE p.ativo = true
    AND NOT public.eh_conta_teste(p.email)
    AND public.is_active_user(auth.uid())
    AND EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p.id AND ur.role = 'corretor')
  ORDER BY p.nome;
$function$;

CREATE OR REPLACE FUNCTION public.list_active_gestores()
 RETURNS TABLE(id uuid, nome text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT p.id, p.nome
  FROM public.profiles p
  WHERE p.ativo = true
    AND NOT public.eh_conta_teste(p.email)
    AND public.is_active_user(auth.uid())
    AND EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p.id AND ur.role = 'gestor')
  ORDER BY p.nome;
$function$;

CREATE OR REPLACE FUNCTION public.list_active_team_leaders()
 RETURNS TABLE(id uuid, nome text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT DISTINCT p.id, p.nome
  FROM public.profiles p
  WHERE p.ativo = true
    AND NOT public.eh_conta_teste(p.email)
    AND public.is_active_user(auth.uid())
    AND EXISTS (SELECT 1 FROM public.teams t WHERE t.lider_id = p.id)
  ORDER BY p.nome;
$function$;

CREATE OR REPLACE FUNCTION public.list_active_users()
 RETURNS TABLE(id uuid, nome text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT p.id, p.nome
  FROM public.profiles p
  WHERE p.ativo = true
    AND NOT public.eh_conta_teste(p.email)
    AND public.is_active_user(auth.uid())
  ORDER BY p.nome;
$function$;

-- ===== Item 2: finalizar a ocorrência numa transação só =====
CREATE OR REPLACE FUNCTION public.finalizar_ocorrencia(p_sale_id uuid, p_justificativa text DEFAULT NULL)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_just text := nullif(btrim(coalesce(p_justificativa, '')), '');
  v_occ public.occurrences%ROWTYPE;
  v_de public.sale_status;
  v_soma numeric;
  v_n int;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Faça login novamente para finalizar a ocorrência.' USING ERRCODE = '42501';
  END IF;
  IF p_sale_id IS NULL THEN
    RAISE EXCEPTION 'Venda não encontrada.' USING ERRCODE = 'P0002';
  END IF;
  IF v_just IS NOT NULL AND char_length(v_just) > 2000 THEN
    RAISE EXCEPTION 'A justificativa pode ter no máximo 2000 caracteres.' USING ERRCODE = '22001';
  END IF;

  -- 1) Ocorrência: só passa para concluída se ainda não estava (duas finalizações ao mesmo tempo: a segunda espera a
  --    trava da linha e cai em "já finalizada"). O UPDATE respeita a RLS de quem clicou.
  UPDATE public.occurrences SET status = 'concluida'
   WHERE sale_id = p_sale_id AND status IS DISTINCT FROM 'concluida'
  RETURNING * INTO v_occ;
  IF NOT FOUND THEN
    IF EXISTS (SELECT 1 FROM public.occurrences WHERE sale_id = p_sale_id AND status = 'concluida') THEN
      RAISE EXCEPTION 'Esta ocorrência já foi finalizada. Recarregue a página.' USING ERRCODE = '23505';
    END IF;
    RAISE EXCEPTION 'Ocorrência não encontrada ou sem permissão para finalizar.' USING ERRCODE = '42501';
  END IF;

  -- 2) Venda: as travas de hoje (participante sem cadastro ativo, transição de status, etc.) rodam aqui. Se barrarem,
  --    o passo 1 também é desfeito.
  SELECT status INTO v_de FROM public.sales WHERE id = p_sale_id FOR UPDATE;
  UPDATE public.sales SET status = 'ocorrencia_concluida' WHERE id = p_sale_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'Sem permissão para concluir esta venda.' USING ERRCODE = '42501';
  END IF;

  -- 3) Histórico e log, com os mesmos textos e campos que a tela gravava.
  INSERT INTO public.sale_status_history (sale_id, de, para, autor_id, motivo)
  VALUES (p_sale_id, v_de, 'ocorrencia_concluida'::public.sale_status, v_uid,
    CASE WHEN v_just IS NOT NULL
      THEN 'Ocorrência finalizada com comissão excedente — justificativa: ' || v_just
      ELSE 'Ocorrência finalizada' END);

  SELECT coalesce(sum(valor), 0) INTO v_soma FROM public.occurrence_commissions WHERE occurrence_id = v_occ.id;
  INSERT INTO public.activity_logs (sale_id, autor_id, acao, payload)
  VALUES (p_sale_id, v_uid, 'occurrence_concluded',
    jsonb_build_object('valor_total', coalesce(v_occ.valor_comissao, 0))
    || CASE WHEN v_just IS NOT NULL
         THEN jsonb_build_object('comissao_excedida', true, 'justificativa', v_just, 'soma_comissoes', v_soma)
         ELSE '{}'::jsonb END);
END;
$function$;
REVOKE ALL ON FUNCTION public.finalizar_ocorrencia(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalizar_ocorrencia(uuid, text) TO authenticated, service_role;

COMMIT;
