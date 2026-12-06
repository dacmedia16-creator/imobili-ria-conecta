-- Rollback de 20270224120000_leads_distribuicao_modos (t_737ad55e, PR3 da SPEC t_f6d0fcc3).
-- Apaga SÓ o que esta migration criou: lead_fila e lead_fila_pausa (a ordem e as pausas se perdem; exporte antes se
-- quiser guardar), as colunas novas de lead_config/leads, o trigger lead_prazo_ate_limpar e as funções novas; volta o
-- CHECK de distribuicao a 3 valores e as 5 funções recriadas ao corpo de PRODUÇÃO de 06/12/2026 (pg_get_functiondef,
-- verbatim). Para antes de mexer se alguma das 5 funções não estiver como esta migration a deixou (alguém mudou
-- depois: decidir antes de desfazer) e confere no fim o md5 de produção. Não apaga lead, evento nem aviso.
-- Imobiliária que escolheu 'captador' ou 'captador_equipe' volta a 'captador_depois_rodizio' (a escolha se perde: a
-- lista sai no NOTICE). Lead que esperava as 8h volta a ser distribuído pelo job na rodada seguinte.
-- Leads com prazo_aceite_ate voltam ao cálculo antigo (atribuido_em + prazo_aceite_min) ao apagar a coluna.
BEGIN;

DO $c$
DECLARE _atual text := (SELECT string_agg(proname || '=' || md5(pg_get_functiondef(oid)), ',' ORDER BY proname) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('lead_atribuir', 'lead_config_salvar', 'lead_distribuir', 'lead_rodizio_proximo', 'leads_processar_prazos'));
BEGIN
  IF _atual IS DISTINCT FROM 'lead_atribuir=22922e5f7c145a99e4ec9dafde6f44fc,lead_config_salvar=e01347b7465ba74a95d62a7d734dc8c6,lead_distribuir=3177ba349744385dbf6a99c141889b90,lead_rodizio_proximo=efdf9595d9644dfbb4e9e9d53e63868d,leads_processar_prazos=8a7c3d3978e698bc9d93e4afc833d90e' THEN
    RAISE EXCEPTION 'Funções da distribuição diferentes das que a migration 20270224120000 deixou (%): decidir antes de desfazer', _atual;
  END IF;
END $c$;

DO $c$
DECLARE _orgs text;
BEGIN
  SELECT string_agg(organization_id::text || ':' || distribuicao, ', ') INTO _orgs
    FROM public.lead_config WHERE distribuicao IN ('captador', 'captador_equipe');
  IF _orgs IS NOT NULL THEN RAISE NOTICE 'Voltam a captador_depois_rodizio: %', _orgs; END IF;
END $c$;
UPDATE public.lead_config SET distribuicao = 'captador_depois_rodizio', updated_at = now()
 WHERE distribuicao IN ('captador', 'captador_equipe');
ALTER TABLE public.lead_config DROP CONSTRAINT IF EXISTS lead_config_distribuicao_check;
ALTER TABLE public.lead_config ADD CONSTRAINT lead_config_distribuicao_check
  CHECK (distribuicao = ANY (ARRAY['captador_depois_rodizio'::text, 'rodizio'::text, 'manual'::text]));

-- Corpos de PRODUÇÃO de 06/12/2026 (verbatim). CREATE OR REPLACE mantém dono e permissões.
CREATE OR REPLACE FUNCTION public.lead_atribuir(_lead uuid, _responsavel_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.lead_ctx(); _me uuid := auth.uid(); _l public.leads; _prazo integer; _whats boolean;
BEGIN
  IF NOT public.leads_gestor() THEN
    RAISE EXCEPTION 'Apenas gestor ou administrador atribui lead' USING ERRCODE = '42501';
  END IF;
  _l := public.lead_pega(_lead, _org);
  IF NOT public.lead_pode_ser_responsavel(_responsavel_id, _org) THEN
    RAISE EXCEPTION 'Responsavel invalido' USING ERRCODE = '22023';
  END IF;
  IF _l.responsavel_id IS NOT DISTINCT FROM _responsavel_id THEN RETURN _responsavel_id; END IF;
  -- t_32f5458d: lead sem prazo (C2S) já nasce aceito para o novo corretor.
  UPDATE public.leads SET responsavel_id = _responsavel_id, atribuido_em = now(),
         aceito_em = CASE WHEN _l.sem_prazo THEN now() END,
         ultima_interacao_em = NULL, no_banco_desde = NULL, tentativas_aceite = 1, updated_at = now()
   WHERE id = _l.id;
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, de, para, nota, autor_id)
  VALUES (_org, _l.id, CASE WHEN _l.no_banco_desde IS NOT NULL THEN 'redistribuido' ELSE 'atribuido' END,
          coalesce(_l.responsavel_id::text, CASE WHEN _l.no_banco_desde IS NOT NULL THEN 'banco' END),
          _responsavel_id::text, 'pelo gestor', _me);
  SELECT coalesce(c.prazo_aceite_min, 30), coalesce(c.c2s_aviso_whats, false) INTO _prazo, _whats
    FROM public.lead_config c WHERE c.organization_id = _org;
  IF _l.sem_prazo THEN
    PERFORM public.lead_notificar(_responsavel_id, _org, 'Novo lead para você',
      'Lead "' || _l.nome || '": já está em Meus leads, sem prazo de aceite.');
    IF coalesce(_whats, false) AND NOT _l.simulado THEN
      INSERT INTO public.lead_avisos_corretor (organization_id, lead_id, user_id, evento, texto)
      VALUES (_org, _l.id, _responsavel_id, 'transferencia', 'Lead do C2S transferido (texto montado no envio).')
      ON CONFLICT (lead_id, evento) DO UPDATE
        SET user_id = EXCLUDED.user_id, texto = EXCLUDED.texto, status = 'pendente', created_at = now(), enviado_em = NULL
        WHERE public.lead_avisos_corretor.status <> 'enviando';  -- não reabre um aviso que está saindo agora
    END IF;
  ELSE
    PERFORM public.lead_notificar(_responsavel_id, _org, 'Novo lead para você',
      'Lead "' || _l.nome || '": aceite em até ' || public.lead_prazo_txt(coalesce(_prazo, 30)) || ' em Meus leads.');
  END IF;
  RETURN _responsavel_id;
END $function$;

CREATE OR REPLACE FUNCTION public.lead_config_salvar(_prazo_aceite_min integer, _prazo_primeira_dias integer, _prazo_sem_interacao_dias integer, _distribuicao text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.lead_ctx();
BEGIN
  IF NOT (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'super_admin'::public.app_role)) THEN
    RAISE EXCEPTION 'Apenas administrador altera a configuracao' USING ERRCODE = '42501';
  END IF;
  IF _distribuicao IS NULL OR _distribuicao NOT IN ('captador_depois_rodizio', 'rodizio', 'manual') THEN
    RAISE EXCEPTION 'Distribuicao invalida' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.lead_config (organization_id) VALUES (_org) ON CONFLICT (organization_id) DO NOTHING;
  UPDATE public.lead_config SET prazo_aceite_min = _prazo_aceite_min, prazo_primeira_interacao_dias = _prazo_primeira_dias,
         prazo_sem_interacao_dias = _prazo_sem_interacao_dias, distribuicao = _distribuicao, updated_at = now()
   WHERE organization_id = _org;
END $function$;

CREATE OR REPLACE FUNCTION public.lead_distribuir(_lead uuid, _excluir uuid, _motivo text, _autor uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _l public.leads; _c public.lead_config; _alvo uuid; _rodizio boolean := false; _ja uuid[];
BEGIN
  SELECT * INTO _l FROM public.leads WHERE id = _lead FOR UPDATE;
  IF _l.id IS NULL OR _l.etapa IN ('ganho', 'perdido') THEN RETURN _l.responsavel_id; END IF;
  -- t_ccaa41c0: modo "a IA passa" (lead_config.ia_corretor_passagem_id). O lead fica com a IA, sem corretor, até
  -- ela passar o cliente (lead_ia_passar atribui ao corretor da passagem). Sem rodízio. Antes da passagem, nada muda.
  IF _l.responsavel_id IS NULL
     AND EXISTS (SELECT 1 FROM public.lead_config c0 WHERE c0.organization_id = _l.organization_id
              AND c0.ia_corretor_passagem_id IS NOT NULL AND c0.ia_ativa)
     AND NOT EXISTS (SELECT 1 FROM public.lead_conversas cv WHERE cv.lead_id = _l.id AND cv.estado = 'passada') THEN
    RETURN _l.responsavel_id;
  END IF;
  INSERT INTO public.lead_config (organization_id) VALUES (_l.organization_id) ON CONFLICT (organization_id) DO NOTHING;
  SELECT * INTO _c FROM public.lead_config WHERE organization_id = _l.organization_id FOR UPDATE;
  -- Cada corretor recebe o lead no máximo 1 vez por ciclo; todos recusaram = banco (sem loop infinito).
  _ja := array_remove(public.lead_ja_recebeu(_l.id) || _excluir, NULL);
  -- Já passado e o corretor não aceitou no prazo (ou saiu): vai para o banco, o gestor decide. Sem rodízio.
  IF _c.ia_corretor_passagem_id IS NOT NULL AND _c.ia_ativa THEN
    _alvo := NULL;
  ELSIF _c.distribuicao <> 'manual' THEN
    IF _c.distribuicao = 'captador_depois_rodizio' AND _l.tentativas_aceite = 0 AND _l.captador_id IS NOT NULL
       AND NOT (_l.captador_id = ANY (_ja))
       AND public.lead_pode_ser_responsavel(_l.captador_id, _l.organization_id) THEN
      _alvo := _l.captador_id;
    ELSE
      _alvo := public.lead_rodizio_proximo(_l.organization_id, _c.rodizio_ultimo_id, _ja);
      _rodizio := _alvo IS NOT NULL;
    END IF;
  END IF;

  IF _alvo IS NULL THEN
    IF _l.no_banco_desde IS NULL THEN
      PERFORM public.lead_mandar_banco(_l.id, coalesce(_motivo || '; ', '') || 'ninguem disponivel para receber', _autor);
    END IF;
    RETURN NULL;
  END IF;

  IF _rodizio THEN
    UPDATE public.lead_config SET rodizio_ultimo_id = _alvo, updated_at = now() WHERE organization_id = _l.organization_id;
  END IF;
  UPDATE public.leads SET responsavel_id = _alvo, atribuido_em = now(), aceito_em = NULL,
         ultima_interacao_em = NULL, no_banco_desde = NULL, tentativas_aceite = _l.tentativas_aceite + 1,
         updated_at = now()
   WHERE id = _l.id;
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, de, para, nota, autor_id)
  VALUES (_l.organization_id, _l.id,
          CASE WHEN _l.responsavel_id IS NULL AND _l.no_banco_desde IS NULL THEN 'atribuido' ELSE 'redistribuido' END,
          coalesce(_l.responsavel_id::text, CASE WHEN _l.no_banco_desde IS NOT NULL THEN 'banco' END), _alvo::text,
          left(concat_ws('; ', _motivo, CASE WHEN _rodizio THEN 'rodizio' ELSE 'captador do imovel' END), 2000), _autor);
  PERFORM public.lead_notificar(_alvo, _l.organization_id, 'Novo lead para você',
    'Lead "' || _l.nome || '": aceite em até ' || public.lead_prazo_txt(_c.prazo_aceite_min) || ' em Meus leads.');
  IF _l.responsavel_id IS NOT NULL AND _l.responsavel_id <> _alvo THEN
    PERFORM public.lead_notificar(_l.responsavel_id, _l.organization_id, 'Lead passado para outro corretor',
      'O lead "' || _l.nome || '" foi para o próximo da vez: ' || coalesce(_motivo, 'redistribuído') || '.');
  END IF;
  RETURN _alvo;
END $function$;

CREATE OR REPLACE FUNCTION public.lead_rodizio_proximo(_org uuid, _apos uuid, _excluir uuid[])
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH e AS (
    SELECT DISTINCT p.id FROM public.profiles p
      JOIN public.organization_members m ON m.user_id = p.id AND m.organization_id = _org AND m.ativo
      JOIN public.user_roles r ON r.user_id = p.id AND r.organization_id = _org AND r.role::text = 'corretor'
     WHERE p.organization_id = _org AND p.ativo IS TRUE AND NOT (p.id = ANY (coalesce(_excluir, '{}'::uuid[])))
       AND p.id::text NOT LIKE 'de30de30-%')  -- demo: fictícios fora do rodízio
  SELECT coalesce((SELECT id FROM e WHERE _apos IS NOT NULL AND id > _apos ORDER BY id LIMIT 1),
                  (SELECT id FROM e ORDER BY id LIMIT 1))
$function$;

CREATE OR REPLACE FUNCTION public.leads_processar_prazos()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _r record; _sem_dono integer := 0; _papel integer := 0; _aceite integer := 0;
  _primeira integer := 0; _parado integer := 0; _falhas integer := 0;
BEGIN
  FOR _r IN
    SELECT l.id, l.responsavel_id, l.aceito_em, l.ultima_interacao_em, l.atribuido_em, l.organization_id,
           c.prazo_aceite_min, c.prazo_primeira_interacao_dias AS d1, c.prazo_sem_interacao_dias AS d30
      FROM public.leads l
      JOIN public.organizations o ON o.id = l.organization_id AND o.status = 'ativa'
      JOIN public.organization_modules m ON m.organization_id = l.organization_id AND m.module = 'leads' AND m.enabled
      JOIN public.lead_config c ON c.organization_id = l.organization_id
     WHERE l.etapa NOT IN ('ganho', 'perdido') AND l.no_banco_desde IS NULL
       -- t_8be64394: lead arquivado fica parado (não vai ao banco nem ao rodízio) até o gestor desarquivar.
       AND l.arquivado_em IS NULL
       -- t_5fcada08: lead da reativação (sem responsável, sem prazo) fica com a assistente até mostrar interesse.
       AND NOT (l.responsavel_id IS NULL AND l.sem_prazo)
       AND (l.responsavel_id IS NULL
         OR NOT public.lead_pode_ser_responsavel(l.responsavel_id, l.organization_id)
         OR (NOT l.sem_prazo AND l.aceito_em IS NULL
             AND coalesce(l.atribuido_em, l.created_at) + make_interval(mins => c.prazo_aceite_min) <= now())
         OR (NOT l.sem_prazo AND l.aceito_em IS NOT NULL AND l.ultima_interacao_em IS NULL
             AND l.aceito_em + make_interval(days => c.prazo_primeira_interacao_dias) <= now())
         OR (NOT l.sem_prazo AND l.ultima_interacao_em IS NOT NULL
             AND l.ultima_interacao_em + make_interval(days => c.prazo_sem_interacao_dias) <= now()))
     ORDER BY l.created_at
     LIMIT 500
     FOR UPDATE OF l SKIP LOCKED
  LOOP
   -- Um lead com problema não trava a rodada: desfaz só ele, avisa no log e segue.
   BEGIN
    IF _r.responsavel_id IS NULL THEN
      PERFORM public.lead_distribuir(_r.id, NULL, 'sem responsavel', NULL); _sem_dono := _sem_dono + 1;
    ELSIF NOT public.lead_pode_ser_responsavel(_r.responsavel_id, _r.organization_id) THEN
      IF _r.aceito_em IS NULL THEN
        PERFORM public.lead_distribuir(_r.id, _r.responsavel_id, 'responsavel sem papel de atendimento', NULL);
      ELSE
        PERFORM public.lead_mandar_banco(_r.id, 'responsavel sem papel de atendimento', NULL);
      END IF;
      _papel := _papel + 1;
    ELSIF _r.aceito_em IS NULL THEN
      PERFORM public.lead_distribuir(_r.id, _r.responsavel_id,
        'nao aceito em ' || public.lead_prazo_txt(_r.prazo_aceite_min), NULL);
      _aceite := _aceite + 1;
    ELSIF _r.ultima_interacao_em IS NULL THEN
      PERFORM public.lead_mandar_banco(_r.id, 'sem 1a interacao em ' || _r.d1 || ' dias', NULL);
      _primeira := _primeira + 1;
    ELSE
      PERFORM public.lead_mandar_banco(_r.id, _r.d30 || ' dias sem interacao', NULL);
      _parado := _parado + 1;
    END IF;
   EXCEPTION WHEN OTHERS THEN
    _falhas := _falhas + 1;
    RAISE WARNING 'leads_processar_prazos: lead % falhou: %', _r.id, SQLERRM;
   END;
  END LOOP;
  DELETE FROM public.lead_form_tentativas WHERE created_at < now() - interval '1 day';
  RETURN jsonb_build_object('sem_responsavel', _sem_dono, 'papel', _papel, 'aceite_vencido', _aceite,
                            'sem_primeira_interacao', _primeira, 'sem_interacao', _parado, 'falhas', _falhas);
END $function$;

DROP FUNCTION IF EXISTS public.lead_distribuicao_salvar(text, integer, integer, text, text, text, text, boolean);
DROP FUNCTION IF EXISTS public.lead_fila_ler();
DROP FUNCTION IF EXISTS public.lead_fila_ordenar(uuid, uuid[]);
DROP FUNCTION IF EXISTS public.lead_fila_pausar(uuid, boolean);
DROP FUNCTION IF EXISTS public.lead_equipe_proximo(uuid, uuid, uuid, uuid[]);
DROP FUNCTION IF EXISTS public.lead_equipe_do(uuid, uuid);
DROP FUNCTION IF EXISTS public.lead_proxima_abertura(timestamptz);
DROP FUNCTION IF EXISTS public.lead_fila_elegivel(uuid, uuid);
DROP TRIGGER IF EXISTS lead_prazo_ate_limpar ON public.leads;
DROP FUNCTION IF EXISTS public.lead_prazo_ate_limpar();
DROP TABLE IF EXISTS public.lead_fila;
DROP TABLE IF EXISTS public.lead_fila_pausa;
ALTER TABLE public.leads DROP COLUMN IF EXISTS prazo_aceite_ate, DROP COLUMN IF EXISTS distribuir_apos;
ALTER TABLE public.lead_config DROP COLUMN IF EXISTS dist_sem_imovel, DROP COLUMN IF EXISTS dist_rodizio_sem_aceite,
  DROP COLUMN IF EXISTS dist_captador_sem_aceite, DROP COLUMN IF EXISTS prazo_aceite_equipe_min,
  DROP COLUMN IF EXISTS dist_fim_equipe, DROP COLUMN IF EXISTS dist_fora_horario;

DO $c$
DECLARE _atual text := (SELECT string_agg(proname || '=' || md5(pg_get_functiondef(oid)), ',' ORDER BY proname) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('lead_atribuir', 'lead_config_salvar', 'lead_distribuir', 'lead_rodizio_proximo', 'leads_processar_prazos'));
BEGIN
  IF _atual IS DISTINCT FROM 'lead_atribuir=a0912a2b1343ab49dd940fde8824f59d,lead_config_salvar=a06f2a7f740f48df9a85808c73006852,lead_distribuir=0393a84859ec41bd5da6d3058f6d2e62,lead_rodizio_proximo=99e4210dc1f9a09bdcf3929f6cf3356b,leads_processar_prazos=34031f71d12ed128002e77532ab60f2b' THEN
    RAISE EXCEPTION 'Rollback não devolveu o corpo de produção (%)', _atual;
  END IF;
END $c$;

COMMIT;
