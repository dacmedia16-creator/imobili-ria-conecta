-- t_737ad55e (PR3 da SPEC t_f6d0fcc3, aprovada por Denis em 06/12/2026): painel de distribuição com 4 modos.
--   1 Dono da captação ('captador')             2 Captador + rodízio na equipe ('captador_equipe')
--   3 Rodízio normal ('rodizio', já existia)    4 Manual ('manual', já existia)
--   'captador_depois_rodizio' (antigo) continua válido e com o MESMO comportamento de hoje.
-- Fila editável (lead_fila) e pausa (lead_fila_pausa), prazo gravado por lead (leads.prazo_aceite_ate) e janela
-- 20h–8h (America/Sao_Paulo; leads.distribuir_apos). Tudo ADITIVO; rollback em
-- docs/sql/rollback/20270224120000_leads_distribuicao_modos.rollback.sql.
-- As 5 funções recriadas partem do corpo de PRODUÇÃO de 06/12/2026 (pg_get_functiondef, mesmos atributos:
-- SECURITY DEFINER, search_path '', volatilidade, ACL preservada pelo CREATE OR REPLACE).
-- Nada muda sozinho: nenhuma imobiliária troca de modo (só quando o admin salvar) e as que já existem ficam com
-- dist_fora_horario = true (distribui na hora, como hoje); imobiliária NOVA nasce com "esperar as 8h" (padrão de Denis).
-- O aviso no WhatsApp ao novo corretor já sai pelo trigger zz_lead_portal_aviso do PR1 (dispara a cada troca de
-- responsavel_id, inclusive a do job); nada novo aqui.
BEGIN;

-- 1) Modos e regras ---------------------------------------------------------------------------------------------
ALTER TABLE public.lead_config DROP CONSTRAINT IF EXISTS lead_config_distribuicao_check;
ALTER TABLE public.lead_config ADD CONSTRAINT lead_config_distribuicao_check
  CHECK (distribuicao = ANY (ARRAY['captador_depois_rodizio'::text, 'rodizio'::text, 'manual'::text, 'captador'::text, 'captador_equipe'::text]));

ALTER TABLE public.lead_config
  ADD COLUMN IF NOT EXISTS dist_sem_imovel text NOT NULL DEFAULT 'rodizio'
    CONSTRAINT lead_config_dist_sem_imovel_check CHECK (dist_sem_imovel IN ('rodizio', 'gestor')),
  ADD COLUMN IF NOT EXISTS dist_rodizio_sem_aceite text NOT NULL DEFAULT 'proximo'
    CONSTRAINT lead_config_dist_rodizio_sem_aceite_check CHECK (dist_rodizio_sem_aceite IN ('proximo', 'gestor')),
  ADD COLUMN IF NOT EXISTS dist_captador_sem_aceite text NOT NULL DEFAULT 'gestor'
    CONSTRAINT lead_config_dist_captador_sem_aceite_check CHECK (dist_captador_sem_aceite IN ('gestor', 'continua')),
  ADD COLUMN IF NOT EXISTS prazo_aceite_equipe_min integer NOT NULL DEFAULT 30
    CONSTRAINT lead_config_prazo_aceite_equipe_check CHECK (prazo_aceite_equipe_min BETWEEN 5 AND 1440),
  ADD COLUMN IF NOT EXISTS dist_fim_equipe text NOT NULL DEFAULT 'rodizio'
    CONSTRAINT lead_config_dist_fim_equipe_check CHECK (dist_fim_equipe IN ('rodizio', 'gestor')),
  -- Linhas que já existem recebem true (distribui na hora = igual a hoje); o padrão das novas passa a ser false.
  ADD COLUMN IF NOT EXISTS dist_fora_horario boolean NOT NULL DEFAULT true;
ALTER TABLE public.lead_config ALTER COLUMN dist_fora_horario SET DEFAULT false;
-- As colunas novas NÃO ganham GRANT SELECT: a config da distribuição só chega ao admin, por lead_fila_ler().

-- 2) Prazo por lead e espera da janela --------------------------------------------------------------------------
ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS prazo_aceite_ate timestamptz,
  ADD COLUMN IF NOT EXISTS distribuir_apos timestamptz;
-- A RLS de leads decide as linhas (admin a imobiliária, gestor/TL a equipe, corretor o próprio).
GRANT SELECT (prazo_aceite_ate, distribuir_apos) ON public.leads TO authenticated;

-- Outra função que reatribui o lead (IA, reativo, desarquivar...) mexe em atribuido_em sem gravar o prazo: o prazo
-- antigo é apagado (volta ao cálculo de antes, atribuido_em + prazo_aceite_min). Dono novo = sai da espera das 8h.
CREATE OR REPLACE FUNCTION public.lead_prazo_ate_limpar()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF NEW.atribuido_em IS DISTINCT FROM OLD.atribuido_em AND NEW.prazo_aceite_ate IS NOT DISTINCT FROM OLD.prazo_aceite_ate THEN
    NEW.prazo_aceite_ate := NULL;
  END IF;
  IF NEW.responsavel_id IS NOT NULL AND NEW.responsavel_id IS DISTINCT FROM OLD.responsavel_id THEN
    NEW.distribuir_apos := NULL;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.lead_prazo_ate_limpar() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS lead_prazo_ate_limpar ON public.leads;
CREATE TRIGGER lead_prazo_ate_limpar BEFORE UPDATE OF atribuido_em, responsavel_id ON public.leads
  FOR EACH ROW EXECUTE FUNCTION public.lead_prazo_ate_limpar();

-- 3) Fila editável e pausa (só por RPC do admin; sem acesso direto) --------------------------------------------
CREATE TABLE IF NOT EXISTS public.lead_fila (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  team_id uuid,                                     -- NULL = fila geral; senão, fila da equipe
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  posicao integer NOT NULL CHECK (posicao >= 1),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lead_fila_team_org_fk FOREIGN KEY (team_id, organization_id)
    REFERENCES public.teams(id, organization_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS lead_fila_uniq
  ON public.lead_fila (organization_id, coalesce(team_id, '00000000-0000-0000-0000-000000000000'::uuid), user_id);
CREATE TABLE IF NOT EXISTS public.lead_fila_pausa (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  pausado_em timestamptz NOT NULL DEFAULT now(),
  pausado_por uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  PRIMARY KEY (organization_id, user_id)
);
ALTER TABLE public.lead_fila ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_fila_pausa ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.lead_fila, public.lead_fila_pausa FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.lead_fila, public.lead_fila_pausa TO service_role;

-- Quem entra na fila: mesmo critério do rodízio (papel corretor, ativo, membro ativo, fora do demo). Pausado conta.
CREATE OR REPLACE FUNCTION public.lead_fila_elegivel(_org uuid, _user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT _user IS NOT NULL AND _user::text NOT LIKE 'de30de30-%'
  AND EXISTS (SELECT 1 FROM public.profiles p
                JOIN public.organization_members m ON m.user_id = p.id AND m.organization_id = _org AND m.ativo
               WHERE p.id = _user AND p.organization_id = _org AND p.ativo IS TRUE)
  AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _user AND r.organization_id = _org AND r.role::text = 'corretor')
$function$;

-- 4) Janela 20h–8h (fuso America/Sao_Paulo; nunca o do navegador) ----------------------------------------------
-- Antes das 8h -> hoje 08:00; a partir das 20h -> amanhã 08:00; senão o próprio horário. 20:00:00 = noite; 08:00:00 = aberto.
CREATE OR REPLACE FUNCTION public.lead_proxima_abertura(_ts timestamptz)
 RETURNS timestamptz
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT CASE
    WHEN extract(hour FROM (_ts AT TIME ZONE 'America/Sao_Paulo')) < 8
      THEN (date_trunc('day', _ts AT TIME ZONE 'America/Sao_Paulo') + interval '8 hours') AT TIME ZONE 'America/Sao_Paulo'
    WHEN extract(hour FROM (_ts AT TIME ZONE 'America/Sao_Paulo')) >= 20
      THEN (date_trunc('day', _ts AT TIME ZONE 'America/Sao_Paulo') + interval '1 day 8 hours') AT TIME ZONE 'America/Sao_Paulo'
    ELSE _ts
  END
$function$;

-- 5) Equipe do captador e próximo da equipe (modo 2) -----------------------------------------------------------
-- Equipe vigente em team_membership_history (não há sobreposição); se não houver e ele for líder, a equipe dele.
CREATE OR REPLACE FUNCTION public.lead_equipe_do(_org uuid, _user uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT coalesce(
    (SELECT h.team_id FROM public.team_membership_history h
      WHERE h.organization_id = _org AND h.membro_id = _user AND h.vigente_de <= now()
        AND (h.vigente_ate IS NULL OR h.vigente_ate > now())
      ORDER BY h.vigente_de DESC LIMIT 1),
    (SELECT t.id FROM public.teams t WHERE t.organization_id = _org AND t.lider_id = _user ORDER BY t.created_at, t.id LIMIT 1))
$function$;

-- Ordem da fila da equipe (sem linha = fim, por id), começando DEPOIS do captador e dando a volta. Só papel corretor,
-- ativo, não pausado, fora de _excluir (quem já recebeu neste ciclo) e nunca o próprio captador.
CREATE OR REPLACE FUNCTION public.lead_equipe_proximo(_org uuid, _team uuid, _captador uuid, _excluir uuid[])
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH m AS (
    SELECT h.membro_id AS id, row_number() OVER (ORDER BY f.posicao NULLS LAST, h.membro_id) AS rk
      FROM (SELECT DISTINCT x.membro_id FROM public.team_membership_history x
             WHERE x.team_id = _team AND x.organization_id = _org AND x.vigente_de <= now()
               AND (x.vigente_ate IS NULL OR x.vigente_ate > now())) h
      LEFT JOIN public.lead_fila f ON f.organization_id = _org AND f.team_id = _team AND f.user_id = h.membro_id),
  k AS (SELECT coalesce((SELECT m.rk FROM m WHERE m.id = _captador), 0) AS rk)
  SELECT m.id FROM m, k
   WHERE m.id IS DISTINCT FROM _captador
     AND NOT (m.id = ANY (coalesce(_excluir, '{}'::uuid[])))
     AND public.lead_fila_elegivel(_org, m.id)
     AND NOT EXISTS (SELECT 1 FROM public.lead_fila_pausa z WHERE z.organization_id = _org AND z.user_id = m.id)
   ORDER BY (m.rk > k.rk) DESC, m.rk
   LIMIT 1
$function$;

REVOKE ALL ON FUNCTION public.lead_fila_elegivel(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_proxima_abertura(timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_equipe_do(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_equipe_proximo(uuid, uuid, uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lead_fila_elegivel(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.lead_proxima_abertura(timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.lead_equipe_do(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.lead_equipe_proximo(uuid, uuid, uuid, uuid[]) TO service_role;

-- 6) Rodízio geral na ordem da fila editável, pulando pausados --------------------------------------------------
-- Produção: ordem por id, próximo = primeiro id > ponteiro. Agora: ordem (posição na fila geral, sem linha = fim; id).
-- Sem nenhuma linha na fila geral o resultado é IDÊNTICO ao de produção (inclusive ponteiro de quem saiu).
-- Com fila: ponteiro fora da fila (desativado/removido) -> começa do 1º.
CREATE OR REPLACE FUNCTION public.lead_rodizio_proximo(_org uuid, _apos uuid, _excluir uuid[])
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH b AS (
    SELECT DISTINCT p.id, coalesce(f.posicao, 2147483647) AS pos FROM public.profiles p
      JOIN public.organization_members m ON m.user_id = p.id AND m.organization_id = _org AND m.ativo
      JOIN public.user_roles r ON r.user_id = p.id AND r.organization_id = _org AND r.role::text = 'corretor'
      LEFT JOIN public.lead_fila f ON f.organization_id = _org AND f.team_id IS NULL AND f.user_id = p.id
     WHERE p.organization_id = _org AND p.ativo IS TRUE
       AND p.id::text NOT LIKE 'de30de30-%'),  -- demo: fictícios fora do rodízio
  e AS (
    SELECT b.id, b.pos FROM b
     WHERE NOT (b.id = ANY (coalesce(_excluir, '{}'::uuid[])))
       AND NOT EXISTS (SELECT 1 FROM public.lead_fila_pausa z WHERE z.organization_id = _org AND z.user_id = b.id)),
  a AS (
    SELECT CASE WHEN EXISTS (SELECT 1 FROM b WHERE b.id = _apos) THEN (SELECT b.pos FROM b WHERE b.id = _apos)
                WHEN EXISTS (SELECT 1 FROM public.lead_fila f WHERE f.organization_id = _org AND f.team_id IS NULL) THEN NULL
                ELSE 2147483647 END AS pos)
  SELECT coalesce((SELECT e.id FROM e, a WHERE _apos IS NOT NULL AND a.pos IS NOT NULL AND (e.pos, e.id) > (a.pos, _apos)
                    ORDER BY e.pos, e.id LIMIT 1),
                  (SELECT e.id FROM e ORDER BY e.pos, e.id LIMIT 1))
$function$;

-- 7) lead_distribuir: corpo de produção + os 4 modos ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lead_distribuir(_lead uuid, _excluir uuid, _motivo text, _autor uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _l public.leads; _c public.lead_config; _alvo uuid; _rodizio boolean := false; _ja uuid[];
  _prazo integer; _via text; _banco text; _geral boolean := false; _cap_ok boolean; _manual boolean; _team uuid;
  _abre timestamptz;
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
  _prazo := _c.prazo_aceite_min;
  -- Já passado e o corretor não aceitou no prazo (ou saiu): vai para o banco, o gestor decide. Sem rodízio.
  IF _c.ia_corretor_passagem_id IS NOT NULL AND _c.ia_ativa THEN
    _alvo := NULL;
  ELSIF _c.distribuicao <> 'manual' THEN
    -- t_737ad55e (janela 20h–8h): "esperar" = ninguém recebe agora; o job distribui às 8h (sem ir ao banco).
    IF NOT _c.dist_fora_horario THEN
      _abre := public.lead_proxima_abertura(now());
      IF _abre > now() THEN
        UPDATE public.leads SET distribuir_apos = _abre, updated_at = now() WHERE id = _l.id;
        RETURN NULL;
      END IF;
    END IF;
    IF _c.distribuicao = 'captador_depois_rodizio' THEN
      -- Valor antigo: exatamente como em produção.
      IF _l.tentativas_aceite = 0 AND _l.captador_id IS NOT NULL
         AND NOT (_l.captador_id = ANY (_ja))
         AND public.lead_pode_ser_responsavel(_l.captador_id, _l.organization_id) THEN
        _alvo := _l.captador_id;
      ELSE
        _geral := true;
      END IF;
    ELSIF _c.distribuicao = 'rodizio' THEN
      -- Modo 3: quem não aceitou passa ao próximo (padrão) ou o lead vai ao banco (gestor decide).
      IF _l.responsavel_id IS NOT NULL AND _c.dist_rodizio_sem_aceite = 'gestor' THEN
        _banco := 'gestor decide (rodizio sem aceite)';
      ELSE
        _geral := true;
      END IF;
    ELSE
      -- Modos 1 e 2. Captador disponível = pode ser responsável, não pausado e ainda não recebeu neste ciclo.
      _cap_ok := _l.captador_id IS NOT NULL AND NOT (_l.captador_id = ANY (_ja))
                 AND public.lead_pode_ser_responsavel(_l.captador_id, _l.organization_id)
                 AND NOT EXISTS (SELECT 1 FROM public.lead_fila_pausa z
                                  WHERE z.organization_id = _l.organization_id AND z.user_id = _l.captador_id);
      IF _l.captador_id IS NULL THEN
        IF _c.dist_sem_imovel = 'rodizio' THEN _geral := true; ELSE _banco := 'gestor decide (sem imovel identificado)'; END IF;
      ELSIF _c.distribuicao = 'captador' THEN
        IF _cap_ok THEN
          _alvo := _l.captador_id;
        ELSIF _l.captador_id = ANY (_ja) THEN
          -- O captador já recebeu e não aceitou: continua com ele (o job não redistribui) ou vai ao banco.
          IF _c.dist_captador_sem_aceite = 'continua' AND _l.responsavel_id = _l.captador_id
             AND public.lead_pode_ser_responsavel(_l.captador_id, _l.organization_id) THEN
            RETURN _l.responsavel_id;
          END IF;
          _banco := 'gestor decide (captador nao aceitou)';
        ELSIF _c.dist_sem_imovel = 'rodizio' THEN
          _geral := true;  -- captador pausado/inativo = como "sem imóvel" (decisão Q5)
        ELSE
          _banco := 'gestor decide (captador indisponivel)';
        END IF;
      ELSE
        -- Modo 2. Lead dado à mão pelo gestor a quem não é o captador: o gestor sobrepôs a regra (sem fase de equipe).
        _manual := EXISTS (SELECT 1 FROM public.lead_eventos e
                            WHERE e.lead_id = _l.id AND e.tipo IN ('atribuido', 'redistribuido') AND e.nota = 'pelo gestor'
                              AND e.para IS DISTINCT FROM _l.captador_id::text
                              AND e.created_at >= coalesce((SELECT max(b.created_at) FROM public.lead_eventos b
                                                             WHERE b.lead_id = _l.id AND b.tipo = 'devolvido_banco'),
                                                           '-infinity'::timestamptz));
        IF _cap_ok AND _l.tentativas_aceite = 0 THEN
          _alvo := _l.captador_id;
        ELSIF _manual THEN
          _geral := true;
        ELSE
          _team := public.lead_equipe_do(_l.organization_id, _l.captador_id);
          IF _team IS NOT NULL THEN
            _alvo := public.lead_equipe_proximo(_l.organization_id, _team, _l.captador_id, _ja);
          END IF;
          IF _alvo IS NOT NULL THEN
            _via := 'equipe do captador'; _prazo := _c.prazo_aceite_equipe_min;
          ELSIF _c.dist_fim_equipe = 'rodizio' THEN
            _geral := true;
          ELSE
            _banco := 'gestor decide (ninguem da equipe aceitou)';
          END IF;
        END IF;
      END IF;
    END IF;
    IF _geral THEN
      _alvo := public.lead_rodizio_proximo(_l.organization_id, _c.rodizio_ultimo_id, _ja);
      _rodizio := _alvo IS NOT NULL;
    END IF;
  END IF;

  IF _alvo IS NULL THEN
    IF _l.no_banco_desde IS NULL THEN
      PERFORM public.lead_mandar_banco(_l.id, coalesce(_motivo || '; ', '') || coalesce(_banco, 'ninguem disponivel para receber'), _autor);
    END IF;
    RETURN NULL;
  END IF;

  IF _rodizio THEN
    UPDATE public.lead_config SET rodizio_ultimo_id = _alvo, updated_at = now() WHERE organization_id = _l.organization_id;
  END IF;
  UPDATE public.leads SET responsavel_id = _alvo, atribuido_em = now(), aceito_em = NULL,
         ultima_interacao_em = NULL, no_banco_desde = NULL, tentativas_aceite = _l.tentativas_aceite + 1,
         prazo_aceite_ate = now() + make_interval(mins => _prazo), distribuir_apos = NULL,
         updated_at = now()
   WHERE id = _l.id;
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, de, para, nota, autor_id)
  VALUES (_l.organization_id, _l.id,
          CASE WHEN _l.responsavel_id IS NULL AND _l.no_banco_desde IS NULL THEN 'atribuido' ELSE 'redistribuido' END,
          coalesce(_l.responsavel_id::text, CASE WHEN _l.no_banco_desde IS NOT NULL THEN 'banco' END), _alvo::text,
          left(concat_ws('; ', _motivo, CASE WHEN _rodizio THEN 'rodizio' ELSE coalesce(_via, 'captador do imovel') END), 2000), _autor);
  PERFORM public.lead_notificar(_alvo, _l.organization_id, 'Novo lead para você',
    'Lead "' || _l.nome || '": aceite em até ' || public.lead_prazo_txt(_prazo) || ' em Meus leads.');
  IF _l.responsavel_id IS NOT NULL AND _l.responsavel_id <> _alvo THEN
    PERFORM public.lead_notificar(_l.responsavel_id, _l.organization_id, 'Lead passado para outro corretor',
      'O lead "' || _l.nome || '" foi para o próximo da vez: ' || coalesce(_motivo, 'redistribuído') || '.');
  END IF;
  RETURN _alvo;
END $function$;

-- 8) Job de prazos: usa o prazo gravado no lead, respeita a espera das 8h e o "continua com o captador" ---------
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
           c.prazo_aceite_min, c.prazo_primeira_interacao_dias AS d1, c.prazo_sem_interacao_dias AS d30,
           coalesce(round(extract(epoch FROM (l.prazo_aceite_ate - l.atribuido_em)) / 60)::integer, c.prazo_aceite_min) AS prazo_lead
      FROM public.leads l
      JOIN public.organizations o ON o.id = l.organization_id AND o.status = 'ativa'
      JOIN public.organization_modules m ON m.organization_id = l.organization_id AND m.module = 'leads' AND m.enabled
      JOIN public.lead_config c ON c.organization_id = l.organization_id
     WHERE l.etapa NOT IN ('ganho', 'perdido') AND l.no_banco_desde IS NULL
       -- t_8be64394: lead arquivado fica parado (não vai ao banco nem ao rodízio) até o gestor desarquivar.
       AND l.arquivado_em IS NULL
       -- t_5fcada08: lead da reativação (sem responsável, sem prazo) fica com a assistente até mostrar interesse.
       AND NOT (l.responsavel_id IS NULL AND l.sem_prazo)
       -- t_737ad55e: lead da noite (sem dono) espera as 8h (distribuir_apos) sem ir ao banco.
       AND (l.distribuir_apos IS NULL OR l.distribuir_apos <= now() OR l.responsavel_id IS NOT NULL)
       AND (l.responsavel_id IS NULL
         OR NOT public.lead_pode_ser_responsavel(l.responsavel_id, l.organization_id)
         OR (NOT l.sem_prazo AND l.aceito_em IS NULL
             AND coalesce(l.prazo_aceite_ate, coalesce(l.atribuido_em, l.created_at) + make_interval(mins => c.prazo_aceite_min)) <= now()
             -- t_737ad55e: modo 1 com "continua com o captador" não redistribui.
             AND NOT (c.distribuicao = 'captador' AND c.dist_captador_sem_aceite = 'continua' AND l.responsavel_id = l.captador_id)
             -- t_737ad55e: prazo que vence à noite só passa ao próximo às 8h (o dono atual ainda pode aceitar).
             AND (c.dist_fora_horario OR public.lead_proxima_abertura(now()) <= now()))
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
        'nao aceito em ' || public.lead_prazo_txt(_r.prazo_lead), NULL);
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

-- 9) lead_atribuir: corpo de produção + grava o prazo do lead ---------------------------------------------------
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
         ultima_interacao_em = NULL, no_banco_desde = NULL, tentativas_aceite = 1, updated_at = now(),
         -- t_737ad55e: prazo gravado no lead (mesmo valor do cálculo antigo: agora + prazo de aceite).
         prazo_aceite_ate = CASE WHEN _l.sem_prazo THEN NULL ELSE now() + make_interval(mins => coalesce(
           (SELECT c0.prazo_aceite_min FROM public.lead_config c0 WHERE c0.organization_id = _org), 30)) END,
         distribuir_apos = NULL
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

-- 10) lead_config_salvar: corpo de produção, só amplia a lista aceita -------------------------------------------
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
  IF _distribuicao IS NULL OR _distribuicao NOT IN ('captador_depois_rodizio', 'rodizio', 'manual', 'captador', 'captador_equipe') THEN
    RAISE EXCEPTION 'Distribuicao invalida' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.lead_config (organization_id) VALUES (_org) ON CONFLICT (organization_id) DO NOTHING;
  UPDATE public.lead_config SET prazo_aceite_min = _prazo_aceite_min, prazo_primeira_interacao_dias = _prazo_primeira_dias,
         prazo_sem_interacao_dias = _prazo_sem_interacao_dias, distribuicao = _distribuicao, updated_at = now()
   WHERE organization_id = _org;
END $function$;

-- 11) RPCs do admin (padrão de lead_config_salvar: lead_ctx + admin/super_admin, senão 42501) --------------------
CREATE OR REPLACE FUNCTION public.lead_distribuicao_salvar(_modo text, _prazo_captador_min integer, _prazo_equipe_min integer,
  _sem_imovel text, _fim_equipe text, _rodizio_sem_aceite text, _captador_sem_aceite text, _fora_horario boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.lead_ctx();
BEGIN
  IF NOT (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'super_admin'::public.app_role)) THEN
    RAISE EXCEPTION 'Apenas administrador altera a distribuicao' USING ERRCODE = '42501';
  END IF;
  -- Para salvar, um dos 4 modos (o antigo captador_depois_rodizio continua valendo, mas não se escolhe mais).
  IF _modo IS NULL OR _modo NOT IN ('captador', 'captador_equipe', 'rodizio', 'manual') THEN
    RAISE EXCEPTION 'Modo de distribuicao invalido' USING ERRCODE = '22023';
  END IF;
  IF _prazo_captador_min IS NULL OR _prazo_captador_min NOT BETWEEN 1 AND 1440 THEN
    RAISE EXCEPTION 'Prazo de aceite entre 1 minuto e 24 horas' USING ERRCODE = '22023';
  END IF;
  IF _prazo_equipe_min IS NULL OR _prazo_equipe_min NOT BETWEEN 5 AND 1440 THEN
    RAISE EXCEPTION 'Prazo da equipe entre 5 minutos e 24 horas' USING ERRCODE = '22023';
  END IF;
  IF _sem_imovel IS NULL OR _sem_imovel NOT IN ('rodizio', 'gestor')
     OR _fim_equipe IS NULL OR _fim_equipe NOT IN ('rodizio', 'gestor')
     OR _rodizio_sem_aceite IS NULL OR _rodizio_sem_aceite NOT IN ('proximo', 'gestor')
     OR _captador_sem_aceite IS NULL OR _captador_sem_aceite NOT IN ('gestor', 'continua')
     OR _fora_horario IS NULL THEN
    RAISE EXCEPTION 'Opcao de distribuicao invalida' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.lead_config (organization_id) VALUES (_org) ON CONFLICT (organization_id) DO NOTHING;
  UPDATE public.lead_config SET distribuicao = _modo, prazo_aceite_min = _prazo_captador_min,
         prazo_aceite_equipe_min = _prazo_equipe_min, dist_sem_imovel = _sem_imovel, dist_fim_equipe = _fim_equipe,
         dist_rodizio_sem_aceite = _rodizio_sem_aceite, dist_captador_sem_aceite = _captador_sem_aceite,
         dist_fora_horario = _fora_horario, updated_at = now()
   WHERE organization_id = _org;
END $function$;

-- Config + fila geral + filas das equipes (nomes dos corretores: só o admin vê).
CREATE OR REPLACE FUNCTION public.lead_fila_ler()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.lead_ctx(); _c public.lead_config; _prox uuid;
BEGIN
  IF NOT (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'super_admin'::public.app_role)) THEN
    RAISE EXCEPTION 'Apenas administrador ve a fila' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _c FROM public.lead_config WHERE organization_id = _org;
  _prox := public.lead_rodizio_proximo(_org, _c.rodizio_ultimo_id, '{}'::uuid[]);
  RETURN jsonb_build_object(
    'config', jsonb_build_object(
      'distribuicao', coalesce(_c.distribuicao, 'captador_depois_rodizio'),
      'prazo_aceite_min', coalesce(_c.prazo_aceite_min, 30),
      'prazo_aceite_equipe_min', coalesce(_c.prazo_aceite_equipe_min, 30),
      'dist_sem_imovel', coalesce(_c.dist_sem_imovel, 'rodizio'),
      'dist_fim_equipe', coalesce(_c.dist_fim_equipe, 'rodizio'),
      'dist_rodizio_sem_aceite', coalesce(_c.dist_rodizio_sem_aceite, 'proximo'),
      'dist_captador_sem_aceite', coalesce(_c.dist_captador_sem_aceite, 'gestor'),
      'dist_fora_horario', coalesce(_c.dist_fora_horario, false)),
    'geral', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', g.id, 'nome', g.nome, 'posicao', g.rk,
               'pausado', g.pausado, 'proximo', g.id = _prox) ORDER BY g.rk), '[]'::jsonb)
        FROM (SELECT p.id, p.nome, EXISTS (SELECT 1 FROM public.lead_fila_pausa z WHERE z.organization_id = _org AND z.user_id = p.id) AS pausado,
                     row_number() OVER (ORDER BY f.posicao NULLS LAST, p.id) AS rk
                FROM public.profiles p
                LEFT JOIN public.lead_fila f ON f.organization_id = _org AND f.team_id IS NULL AND f.user_id = p.id
               WHERE p.organization_id = _org AND public.lead_fila_elegivel(_org, p.id)) g),
    'equipes', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('team_id', t.id, 'nome', t.nome, 'membros', (
               SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', q.id, 'nome', q.nome, 'posicao', q.rk,
                        'pausado', q.pausado) ORDER BY q.rk), '[]'::jsonb)
                 FROM (SELECT p.id, p.nome,
                              EXISTS (SELECT 1 FROM public.lead_fila_pausa z WHERE z.organization_id = _org AND z.user_id = p.id) AS pausado,
                              row_number() OVER (ORDER BY f.posicao NULLS LAST, p.id) AS rk
                         FROM public.profiles p
                         LEFT JOIN public.lead_fila f ON f.organization_id = _org AND f.team_id = t.id AND f.user_id = p.id
                        WHERE p.organization_id = _org AND public.lead_fila_elegivel(_org, p.id)
                          AND EXISTS (SELECT 1 FROM public.team_membership_history h
                                       WHERE h.team_id = t.id AND h.organization_id = _org AND h.membro_id = p.id
                                         AND h.vigente_de <= now() AND (h.vigente_ate IS NULL OR h.vigente_ate > now()))) q))
             ORDER BY t.nome, t.id), '[]'::jsonb)
        FROM public.teams t WHERE t.organization_id = _org));
END $function$;

-- Nova ordem da fila geral (_team NULL) ou da equipe. Rejeita repetido, de outra imobiliária, inelegível ou fora da equipe.
CREATE OR REPLACE FUNCTION public.lead_fila_ordenar(_team uuid, _ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.lead_ctx();
BEGIN
  IF NOT (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'super_admin'::public.app_role)) THEN
    RAISE EXCEPTION 'Apenas administrador ordena a fila' USING ERRCODE = '42501';
  END IF;
  IF _ids IS NULL OR cardinality(_ids) = 0 OR array_position(_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Fila vazia' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(_ids) x) <> cardinality(_ids) THEN
    RAISE EXCEPTION 'Corretor repetido na fila' USING ERRCODE = '22023';
  END IF;
  IF _team IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.teams t WHERE t.id = _team AND t.organization_id = _org) THEN
    RAISE EXCEPTION 'Equipe invalida' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(_ids) x
              WHERE NOT public.lead_fila_elegivel(_org, x)
                 OR (_team IS NOT NULL AND NOT EXISTS (
                      SELECT 1 FROM public.team_membership_history h
                       WHERE h.team_id = _team AND h.organization_id = _org AND h.membro_id = x
                         AND h.vigente_de <= now() AND (h.vigente_ate IS NULL OR h.vigente_ate > now())))) THEN
    RAISE EXCEPTION 'Corretor fora da fila' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.lead_fila WHERE organization_id = _org AND team_id IS NOT DISTINCT FROM _team;
  INSERT INTO public.lead_fila (organization_id, team_id, user_id, posicao)
  SELECT _org, _team, u.x, u.o::integer FROM unnest(_ids) WITH ORDINALITY AS u(x, o);
END $function$;

-- Pausar (sai da fila em todos os modos; não perde o lead que já tem) ou voltar.
CREATE OR REPLACE FUNCTION public.lead_fila_pausar(_user uuid, _pausado boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.lead_ctx();
BEGIN
  IF NOT (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'super_admin'::public.app_role)) THEN
    RAISE EXCEPTION 'Apenas administrador pausa corretor' USING ERRCODE = '42501';
  END IF;
  IF _pausado IS NULL OR NOT public.lead_fila_elegivel(_org, _user) THEN
    RAISE EXCEPTION 'Corretor fora da fila' USING ERRCODE = '22023';
  END IF;
  IF _pausado THEN
    INSERT INTO public.lead_fila_pausa (organization_id, user_id, pausado_por) VALUES (_org, _user, auth.uid())
    ON CONFLICT (organization_id, user_id) DO NOTHING;
  ELSE
    DELETE FROM public.lead_fila_pausa WHERE organization_id = _org AND user_id = _user;
  END IF;
  RETURN _pausado;
END $function$;

REVOKE ALL ON FUNCTION public.lead_distribuicao_salvar(text, integer, integer, text, text, text, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lead_fila_ler() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lead_fila_ordenar(uuid, uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lead_fila_pausar(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lead_distribuicao_salvar(text, integer, integer, text, text, text, text, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lead_fila_ler() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lead_fila_ordenar(uuid, uuid[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lead_fila_pausar(uuid, boolean) TO authenticated, service_role;

COMMIT;
