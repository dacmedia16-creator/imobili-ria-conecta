-- t_8be64394 (Denis 01/12/2026, tópico 6238): botão "Arquivar" no lead, com motivo obrigatório, para alimentar a
-- Reativação. Decisões de Denis: "motivo obrigatorio porem a victoria nao vai levar isso em conta para buscar e reativar";
-- "nao precisa de um prazo definido eu faço isso manualmente como ja faço hoje".
--  * leads.arquivado_em/arquivado_por/arquivado_motivo_id/arquivado_obs: a marca. O motivo vem da MESMA lista de
--    motivos de perda da imobiliária (lead_motivos_perda), como o "Perdido" e o "Descartar" da Reativação. A etapa do
--    lead NÃO muda (o funil e os números continuam iguais); arquivar é só sair da lista de trabalho.
--  * lead_arquivar(_lead, _motivo, _obs): o responsável (com o lead aceito) ou gestor/administrador que vê o lead.
--    Lead ganho/vendido, lead no banco e lead ainda no Reativo não arquivam. Para a assistente, se estiver falando.
--  * lead_desarquivar(_lead): só gestor/administrador. O relógio de prazos recomeça (o lead não cai no banco na hora).
--  * lead_arquivados_reativacao(_org): SÓ servidor (service_role). Lista os arquivados para a entrada MANUAL na
--    reativação, pelo mesmo caminho de hoje. O motivo NÃO é critério. Quem pediu SAIR (em qualquer imobiliária) sai
--    como "bloqueado: sair", igual à regra atual. Não envia nada e não põe ninguém na fila.
--  * Sem prazo de espera e sem disparo: nenhuma coluna de prazo foi criada (decisão de Denis).
--  * leads_processar_prazos: arquivado não vai ao banco. lead_aquecer_elegivel: arquivado nunca é escolhido pelo
--    aquecimento automático. lead_aquecer_preparar_chips: arquivado não recebe lembrete e não conta como "outro lead
--    aberto com o mesmo telefone" para o lead que Denis importar DEPOIS do arquivamento (entrada manual; um envio já na
--    fila não é destravado pelo arquivar). Corpos = produção de 01/12 + só isso.
--  * Gatilho zz_lead_arquivado_reabrir: se a conversa da assistente de um lead arquivado voltar a ficar ativa (o
--    cliente respondeu), o lead sai do arquivo e volta à lista do responsável. Nada é enviado.
--  * Gatilho zz_lead_arquivado_mexido: lead arquivado que muda de etapa ou de responsável sai do arquivo (nunca fica
--    escondido com atividade).
-- Não mexe em chips, freio, limite, avisos de venda, "Meus sistemas" nem em mensagem a cliente/corretor.
-- Rollback: docs/sql/rollback/20270121120000_leads_arquivar.rollback.sql
BEGIN;

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS arquivado_em timestamptz,
  ADD COLUMN IF NOT EXISTS arquivado_por uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS arquivado_motivo_id uuid,
  ADD COLUMN IF NOT EXISTS arquivado_obs text;
ALTER TABLE public.leads
  ADD CONSTRAINT leads_arquivado_motivo_org_fk FOREIGN KEY (arquivado_motivo_id, organization_id)
    REFERENCES public.lead_motivos_perda(id, organization_id),
  ADD CONSTRAINT leads_arquivado_tem_motivo CHECK ((arquivado_em IS NULL) = (arquivado_motivo_id IS NULL)),
  ADD CONSTRAINT leads_arquivado_obs_check CHECK (arquivado_obs IS NULL OR char_length(arquivado_obs) <= 1000);
CREATE INDEX IF NOT EXISTS leads_arquivados_idx ON public.leads (organization_id, arquivado_em) WHERE arquivado_em IS NOT NULL;
-- A tela lê só colunas liberadas uma a uma.
GRANT SELECT (arquivado_em, arquivado_por, arquivado_motivo_id, arquivado_obs) ON public.leads TO authenticated;

ALTER TABLE public.lead_eventos DROP CONSTRAINT lead_eventos_tipo_check;
ALTER TABLE public.lead_eventos ADD CONSTRAINT lead_eventos_tipo_check
  CHECK (tipo IN ('criado', 'etapa', 'atribuido', 'nota', 'vinculo', 'aceite', 'devolvido_banco',
                  'redistribuido', 'ligacao', 'ia', 'proximo_contato', 'convertido', 'funil', 'arquivado', 'desarquivado'));

CREATE OR REPLACE FUNCTION public.lead_arquivar(_lead uuid, _motivo_id uuid, _obs text DEFAULT NULL)
 RETURNS timestamptz
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.lead_ctx(); _me uuid := auth.uid(); _l public.leads; _gestor boolean := public.leads_gestor();
  _mot text; _o text := nullif(btrim(coalesce(_obs, '')), '');
BEGIN
  -- lead_pega: só quem vê o lead (e nunca lead ainda no Reativo).
  _l := public.lead_pega(_lead, _org);
  IF NOT _gestor AND _l.responsavel_id IS DISTINCT FROM _me THEN
    RAISE EXCEPTION 'Apenas o responsavel ou o gestor arquiva o lead' USING ERRCODE = '42501';
  END IF;
  IF _l.arquivado_em IS NOT NULL THEN RETURN _l.arquivado_em; END IF;
  IF _l.etapa = 'ganho' OR _l.sale_id IS NOT NULL THEN
    RAISE EXCEPTION 'Lead ganho nao pode ser arquivado' USING ERRCODE = '22023';
  END IF;
  IF _l.no_banco_desde IS NOT NULL THEN
    RAISE EXCEPTION 'Lead no banco nao pode ser arquivado' USING ERRCODE = '22023';
  END IF;
  -- Responsável sem aceite: o banco já recusa atendimento (mesma regra de anotar/mudar etapa).
  PERFORM public.lead_checar_atendimento(_l, _me);
  SELECT m.nome INTO _mot FROM public.lead_motivos_perda m WHERE m.id = _motivo_id AND m.organization_id = _org AND m.ativo;
  IF _mot IS NULL THEN RAISE EXCEPTION 'Informe o motivo do arquivamento' USING ERRCODE = '22023'; END IF;
  IF char_length(_o) > 1000 THEN RAISE EXCEPTION 'Observacao muito longa' USING ERRCODE = '22023'; END IF;
  UPDATE public.leads SET arquivado_em = now(), arquivado_por = _me, arquivado_motivo_id = _motivo_id, arquivado_obs = _o,
         updated_at = now()
   WHERE id = _l.id;
  -- A assistente para de responder sozinha (a conversa e o histórico ficam no lead). Nada é enviado.
  UPDATE public.lead_conversas SET estado = 'parada', passo = 'fim', motivo_fim = 'parada_manual',
         encerrada_em = coalesce(encerrada_em, now()), updated_at = now()
   WHERE lead_id = _l.id AND estado = 'ativa';
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota, autor_id)
  VALUES (_org, _l.id, 'arquivado', left(_mot, 200), _o, _me);
  RETURN now();
END $function$;

CREATE OR REPLACE FUNCTION public.lead_desarquivar(_lead uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.lead_ctx(); _me uuid := auth.uid(); _l public.leads;
BEGIN
  IF NOT public.leads_gestor() THEN
    RAISE EXCEPTION 'Apenas gestor ou administrador desarquiva o lead' USING ERRCODE = '42501';
  END IF;
  _l := public.lead_pega(_lead, _org);
  IF _l.arquivado_em IS NULL THEN RETURN; END IF;
  -- Recomeça o relógio dos prazos, para o lead não cair no banco logo depois de voltar.
  UPDATE public.leads SET arquivado_em = NULL, arquivado_por = NULL, arquivado_motivo_id = NULL, arquivado_obs = NULL,
         ultima_interacao_em = CASE WHEN aceito_em IS NOT NULL THEN now() ELSE ultima_interacao_em END,
         atribuido_em = CASE WHEN aceito_em IS NULL AND responsavel_id IS NOT NULL THEN now() ELSE atribuido_em END,
         updated_at = now()
   WHERE id = _l.id;
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, nota, autor_id)
  VALUES (_org, _l.id, 'desarquivado', NULL, _me);
END $function$;

-- Lista para a entrada MANUAL na reativação (só servidor). Motivo do arquivamento NÃO é critério (Denis 01/12).
CREATE OR REPLACE FUNCTION public.lead_arquivados_reativacao(_org uuid)
 RETURNS TABLE(lead_id uuid, nome text, funil text, arquivado_em timestamptz, apto boolean, bloqueio text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT x.id, x.nome, x.funil, x.arquivado_em, x.bloqueio IS NULL, x.bloqueio
    FROM (SELECT l.id, l.nome, l.funil, l.arquivado_em,
                 CASE WHEN l.etapa = 'ganho' OR l.sale_id IS NOT NULL THEN 'ganho'
                      WHEN coalesce((public.lead_ia_contatos(l.telefone, NULL))[1], '') !~ '^[0-9]{10,11}$' THEN 'telefone'
                      -- SAIR em qualquer imobiliária (telefone ou e-mail): nunca reativa (regra de hoje).
                      WHEN EXISTS (SELECT 1 FROM public.lead_ia_optouts op
                                    WHERE op.contato = ANY (public.lead_ia_contatos(l.telefone, l.email))) THEN 'sair'
                 END AS bloqueio
            FROM public.leads l
           WHERE l.organization_id = _org AND l.arquivado_em IS NOT NULL AND NOT l.simulado AND NOT l.reativacao) x
   ORDER BY x.arquivado_em DESC, x.id
$function$;

REVOKE ALL ON FUNCTION public.lead_arquivar(uuid, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lead_desarquivar(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lead_arquivados_reativacao(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lead_arquivar(uuid, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lead_desarquivar(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lead_arquivados_reativacao(uuid) TO service_role;

-- Cliente de lead arquivado respondeu e a conversa da assistente voltou a ficar ATIVA (ex.: resposta a uma mensagem
-- antiga do aquecimento): o lead sai do arquivo e volta à lista do responsável, para não ficar escondido com conversa
-- em andamento. Não envia nada (só a marca + evento). Mesmo princípio do "Descartar" da Reativação.
CREATE OR REPLACE FUNCTION public.lead_arquivado_reabrir()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  UPDATE public.leads SET arquivado_em = NULL, arquivado_por = NULL, arquivado_motivo_id = NULL, arquivado_obs = NULL,
         ultima_interacao_em = CASE WHEN aceito_em IS NOT NULL THEN now() ELSE ultima_interacao_em END, updated_at = now()
   WHERE id = NEW.lead_id AND arquivado_em IS NOT NULL;
  IF FOUND THEN
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, nota)
    VALUES (NEW.organization_id, NEW.lead_id, 'desarquivado',
            'O cliente respondeu e a conversa da assistente voltou a ficar ativa: o lead voltou para a lista.');
  END IF;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public.lead_arquivado_reabrir() FROM PUBLIC, anon, authenticated;

-- Lead arquivado que muda de etapa ou de responsável (CRM, atribuir, ganho...): sai do arquivo e volta à lista, para
-- nunca ficar escondido com atividade. Nada é enviado por este gatilho.
CREATE OR REPLACE FUNCTION public.lead_arquivado_mexido()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  NEW.arquivado_em := NULL; NEW.arquivado_por := NULL; NEW.arquivado_motivo_id := NULL; NEW.arquivado_obs := NULL;
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, nota)
  VALUES (NEW.organization_id, NEW.id, 'desarquivado',
          'O lead mudou de etapa ou de responsável: saiu do arquivo e voltou para a lista.');
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.lead_arquivado_mexido() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_lead_arquivado_mexido ON public.leads;
CREATE TRIGGER zz_lead_arquivado_mexido BEFORE UPDATE OF etapa, responsavel_id ON public.leads
  FOR EACH ROW WHEN (OLD.arquivado_em IS NOT NULL AND NEW.arquivado_em IS NOT NULL
                     AND (NEW.etapa IS DISTINCT FROM OLD.etapa OR NEW.responsavel_id IS DISTINCT FROM OLD.responsavel_id))
  EXECUTE FUNCTION public.lead_arquivado_mexido();
DROP TRIGGER IF EXISTS zz_lead_arquivado_reabrir ON public.lead_conversas;
CREATE TRIGGER zz_lead_arquivado_reabrir AFTER UPDATE OF estado ON public.lead_conversas
  FOR EACH ROW WHEN (NEW.estado = 'ativa' AND OLD.estado IS DISTINCT FROM 'ativa') EXECUTE FUNCTION public.lead_arquivado_reabrir();

-- Funções existentes (corpos de produção de 01/12 + o arquivado).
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

CREATE OR REPLACE FUNCTION public.lead_aquecer_elegivel(_l leads, _dias integer)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _ct text[] := public.lead_ia_contatos(_l.telefone, _l.email);
BEGIN
  IF _l.id IS NULL OR _l.arquivado_em IS NOT NULL OR _l.simulado OR _l.etapa IN ('ganho', 'perdido') OR _l.sale_id IS NOT NULL
     OR _l.funil <> 'venda' OR (_l.proximo_contato_em IS NOT NULL AND _l.proximo_contato_em > now()) THEN
    RETURN false;
  END IF;
  -- Telefone válido (celular/fixo BR com DDD).
  IF coalesce((public.lead_ia_contatos(_l.telefone, NULL))[1], '') !~ '^[0-9]{10,11}$' THEN RETURN false; END IF;
  -- Nunca quem pediu para sair (telefone ou e-mail, em qualquer lead da imobiliária).
  IF EXISTS (SELECT 1 FROM public.lead_ia_optouts op WHERE op.organization_id = _l.organization_id AND op.contato = ANY (_ct)) THEN
    RETURN false;
  END IF;
  IF NOT public.lead_aquecer_teve_contato(_l) THEN RETURN false; END IF;
  IF public.lead_aquecer_ultima_interacao(_l) > now() - make_interval(days => _dias) THEN RETURN false; END IF;
  -- Nada aberto e nenhum aquecimento real nos últimos 90 dias para este contato (em qualquer lead da imobiliária);
  -- simulação (modo teste) segura o mesmo contato por 7 dias.
  IF EXISTS (SELECT 1 FROM public.lead_aquecer a JOIN public.leads l2 ON l2.id = a.lead_id
              WHERE a.organization_id = _l.organization_id
                AND (a.lead_id = _l.id OR public.lead_ia_contatos(l2.telefone, l2.email) && _ct)
                AND (a.estado IN ('enviando', 'enviado', 'lembrete')
                     OR (a.modo_real AND a.created_at > now() - interval '90 days')
                     OR (NOT a.modo_real AND a.created_at > now() - interval '7 days'))) THEN
    RETURN false;
  END IF;
  RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION public.lead_aquecer_preparar_chips(_chips text[] DEFAULT NULL::text[], _agora timestamp with time zone DEFAULT now())
 RETURNS TABLE(envio_id uuid, lead_id uuid, telefone text, texto text, modo_real boolean, chip_numero text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
DECLARE _c public.lead_config; _a public.lead_aquecer; _l public.leads; _cv public.lead_conversas;
  _txt text; _org text; _ia text; _frase text; _env uuid; _n integer := 0; _k record; _ks text[]; _chip text;
  _real boolean; _tem_chip boolean; _hoje date := (_agora AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  IF _chips IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(_chips) x WHERE x IS NULL OR x !~ '^[0-9]{10,11}$') THEN
    RAISE EXCEPTION 'Chip invalido' USING ERRCODE = '22023';
  END IF;
  FOR _c IN
    SELECT c.* FROM public.lead_config c
      JOIN public.organizations o ON o.id = c.organization_id AND o.status = 'ativa'
      JOIN public.organization_modules m ON m.organization_id = c.organization_id AND m.module = 'leads' AND m.enabled
     WHERE c.aquecer_ativo AND c.aquecer_pausado_em IS NULL AND c.ia_ativa
       AND public.lead_aquecer_horario(c.ia_domingo, _agora)
     ORDER BY c.aquecer_proximo_em NULLS FIRST
     LIMIT 10
     FOR UPDATE OF c SKIP LOCKED
  LOOP
    EXIT WHEN _n >= 10;
    _tem_chip := EXISTS (SELECT 1 FROM public.lead_aquecer_chips k WHERE k.organization_id = _c.organization_id);
    -- Imobiliária com chip cadastrado e envio real desligado no servidor: nada (simulação gastaria o contato por 7 dias).
    CONTINUE WHEN _tem_chip AND _chips IS NULL;
    -- Limpeza da imobiliária (igual à versão anterior).
    UPDATE public.lead_aquecer a SET estado = 'optout', finalizado_em = now(), updated_at = now()
      FROM public.leads l
     WHERE a.organization_id = _c.organization_id AND a.estado IN ('enviado', 'lembrete') AND l.id = a.lead_id
       AND EXISTS (SELECT 1 FROM public.lead_ia_optouts op WHERE op.organization_id = a.organization_id
                    AND op.contato = ANY (public.lead_ia_contatos(l.telefone, l.email)));
    WITH f AS (
      UPDATE public.lead_aquecer a SET estado = 'frio', finalizado_em = now(), updated_at = now()
       WHERE a.organization_id = _c.organization_id
         AND ((a.estado = 'lembrete' AND a.lembrete_em <= now() - make_interval(days => _c.aquecer_lembrete_dias))
           OR (a.estado = 'enviado' AND a.enviado_em <= now() - make_interval(days => 2 * _c.aquecer_lembrete_dias)))
      RETURNING a.organization_id, a.lead_id, a.modo_real)
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota)
    SELECT f.organization_id, f.lead_id, 'ia', 'aquecer_frio',
           'Aquecimento: o cliente não respondeu à mensagem nem ao lembrete. Marcado como frio.'
           || CASE WHEN f.modo_real THEN '' ELSE ' (modo teste)' END
      FROM f;
    _org := public.lead_ia_org_nome(_c.organization_id);
    _ia := coalesce(nullif(btrim(_c.ia_nome), ''), 'Victoria');
    IF _tem_chip THEN
      -- Chips livres da imobiliária, o menos usado hoje primeiro (divide os envios).
      SELECT array_agg(k.numero ORDER BY (SELECT count(*) FROM public.lead_aquecer_envios e WHERE e.modo_real
                AND e.chip_numero = k.numero AND (e.created_at AT TIME ZONE 'America/Sao_Paulo')::date = _hoje), random())
        INTO _ks
        FROM public.lead_aquecer_chips k
       WHERE k.organization_id = _c.organization_id AND k.numero = ANY (_chips) AND k.pausado_em IS NULL
         AND (k.proximo_em IS NULL OR k.proximo_em <= now())
         AND NOT EXISTS (SELECT 1 FROM public.lead_aquecer_envios e WHERE e.modo_real AND e.chip_numero = k.numero
                          AND e.created_at > now() - make_interval(secs => _c.aquecer_intervalo_min_s))
         AND (SELECT count(*) FROM public.lead_aquecer_envios e WHERE e.modo_real AND e.chip_numero = k.numero
                AND (e.created_at AT TIME ZONE 'America/Sao_Paulo')::date = _hoje)
             < least(_c.aquecer_limite_dia, _c.aquecer_rampa_inicio + _c.aquecer_rampa_passo
                      * greatest(0, _hoje - coalesce(k.rampa_desde, _hoje)));
      _real := true;
    ELSE
      CONTINUE WHEN _c.aquecer_proximo_em IS NOT NULL AND _c.aquecer_proximo_em > now();
      CONTINUE WHEN public.lead_aquecer_enviados_hoje(_c.organization_id, NULL, _agora) >= public.lead_aquecer_limite_hoje(_c, _agora);
      _ks := ARRAY[NULL::text];
      _real := false;
    END IF;
    CONTINUE WHEN _ks IS NULL;
    FOREACH _chip IN ARRAY _ks LOOP
      _a := NULL; _txt := NULL; _l := NULL; _env := NULL;
      -- a) Lembrete (1 só), pelo MESMO chip da 1ª mensagem.
      SELECT a.* INTO _a FROM public.lead_aquecer a JOIN public.leads l ON l.id = a.lead_id
       WHERE a.organization_id = _c.organization_id AND a.estado = 'enviado' AND a.respondeu_em IS NULL
         AND a.modo_real = _real AND a.chip_numero IS NOT DISTINCT FROM _chip
         AND a.enviado_em <= now() - make_interval(days => _c.aquecer_lembrete_dias)
         AND NOT l.simulado AND l.etapa NOT IN ('ganho', 'perdido') AND l.sale_id IS NULL
         AND l.arquivado_em IS NULL -- t_8be64394: arquivado não recebe lembrete
         AND (public.lead_aquecer_na_lista(_c, l.telefone) OR (_c.aquecer_reativacao AND public.lead_aquecer_reativacao_lead(l)))
         AND (l.proximo_contato_em IS NULL OR l.proximo_contato_em <= now())
         AND NOT EXISTS (SELECT 1 FROM public.lead_ia_optouts op WHERE op.organization_id = l.organization_id
                          AND op.contato = ANY (public.lead_ia_contatos(l.telefone, l.email)))
         AND NOT EXISTS (SELECT 1 FROM public.lead_eventos e WHERE e.lead_id = l.id AND e.autor_id IS NOT NULL
                          AND e.created_at > a.enviado_em)
       ORDER BY a.enviado_em
       LIMIT 1
       FOR UPDATE OF a SKIP LOCKED;
      IF _a.id IS NOT NULL THEN
        SELECT * INTO _l FROM public.leads WHERE id = _a.lead_id;
        _txt := public.lead_aquecer_texto(CASE WHEN _c.aquecer_reativacao THEN 'lembrete_reativacao' ELSE 'lembrete' END,
                 public.lead_aquecer_nome(_l.nome), NULL, _ia, _org, _l.id::text || ':l');
        INSERT INTO public.lead_aquecer_envios (organization_id, aquecer_id, tipo, texto, modo_real, chip_numero)
        VALUES (_c.organization_id, _a.id, 'lembrete', _txt, _real, _chip) RETURNING id INTO _env;
        UPDATE public.lead_aquecer SET estado = 'lembrete', lembrete_em = now(), updated_at = now() WHERE id = _a.id;
      ELSE
        SELECT l.* INTO _l FROM public.leads l
         WHERE l.organization_id = _c.organization_id AND NOT l.simulado AND l.etapa NOT IN ('ganho', 'perdido')
           AND l.funil = 'venda' AND l.telefone IS NOT NULL
           -- t_5fcada08: no modo reativação, SÓ os leads da importação (nunca os leads dos corretores) e sem a lista de 20.
           AND CASE WHEN _c.aquecer_reativacao THEN public.lead_aquecer_reativacao_lead(l) AND l.responsavel_id IS NULL
                      -- mesmo telefone com outro lead aberto na imobiliária (ex.: voltou pela C2S com corretor): não escreve.
                      AND NOT EXISTS (SELECT 1 FROM public.leads l3 WHERE l3.organization_id = l.organization_id AND l3.id <> l.id
                                       AND l3.etapa NOT IN ('ganho', 'perdido') AND l3.telefone IS NOT NULL
                                       -- t_8be64394: o arquivado só deixa de travar o lead que Denis importou DEPOIS de
                                       -- arquivar (entrada manual). Arquivar nunca destrava sozinho um envio já na fila.
                                       AND NOT (l3.arquivado_em IS NOT NULL AND l3.arquivado_em < l.created_at)
                                       AND public.lead_ia_contatos(l3.telefone, NULL) && public.lead_ia_contatos(l.telefone, NULL))
                      -- SAIR ou aquecimento em QUALQUER imobiliária (piloto, ZZ): nunca escreve de novo.
                      AND NOT EXISTS (SELECT 1 FROM public.lead_ia_optouts op WHERE op.contato = ANY (public.lead_ia_contatos(l.telefone, NULL)))
                      AND NOT EXISTS (SELECT 1 FROM public.lead_aquecer a4 JOIN public.leads l4 ON l4.id = a4.lead_id
                                       WHERE a4.organization_id <> l.organization_id
                                         AND public.lead_ia_contatos(l4.telefone, NULL) && public.lead_ia_contatos(l.telefone, NULL))
                    ELSE public.lead_aquecer_na_lista(_c, l.telefone) END
           AND l.created_at <= now() - make_interval(days => _c.aquecer_dias)
           AND coalesce(l.ultima_interacao_em, l.created_at) <= now() - make_interval(days => _c.aquecer_dias)
           AND public.lead_aquecer_elegivel(l, _c.aquecer_dias)
           AND (_real OR NOT EXISTS (SELECT 1 FROM public.lead_conversas cv0 WHERE cv0.lead_id = l.id AND cv0.estado = 'ativa'))
         ORDER BY public.lead_aquecer_ultima_interacao(l) DESC, l.id
         LIMIT 1
         FOR UPDATE OF l SKIP LOCKED;
        CONTINUE WHEN _l.id IS NULL;
        _frase := public.lead_aquecer_frase(_l);
        _txt := public.lead_aquecer_texto(CASE WHEN _c.aquecer_reativacao THEN 'primeira_reativacao' ELSE 'primeira' END,
                 public.lead_aquecer_nome(_l.nome), _frase, _ia, _org, _l.id::text);
        IF NOT public.lead_aquecer_texto_ok(_txt, _org) THEN
          _txt := public.lead_aquecer_texto(CASE WHEN _c.aquecer_reativacao THEN 'primeira_reativacao' ELSE 'primeira' END,
                   public.lead_aquecer_nome(_l.nome), NULL, _ia, _org, _l.id::text);
        END IF;
        CONTINUE WHEN NOT public.lead_aquecer_texto_ok(_txt, _org);
        SELECT * INTO _cv FROM public.lead_conversas WHERE lead_id = _l.id FOR UPDATE;
        IF _cv.id IS NULL THEN
          INSERT INTO public.lead_conversas (organization_id, lead_id, canal, estado, passo, encerrada_em, resumo)
          VALUES (_l.organization_id, _l.id, CASE WHEN _real THEN 'ziontalk' ELSE 'teste' END, 'parada', 'fim', now(),
                  'Conversa aberta pelo aquecimento de lead parado.')
          RETURNING * INTO _cv;
        ELSIF _cv.estado = 'ativa' THEN
          UPDATE public.lead_conversas SET estado = 'parada', passo = 'fim', encerrada_em = now(), updated_at = now(),
                 resumo = left(coalesce(resumo || ' ', '') || 'IA pausada: aquecimento de lead parado.', 1000)
           WHERE id = _cv.id;
        END IF;
        INSERT INTO public.lead_aquecer (organization_id, lead_id, conversa_id, estado, modo_real, chip_numero)
        VALUES (_l.organization_id, _l.id, _cv.id, 'enviando', _real, _chip) RETURNING * INTO _a;
        INSERT INTO public.lead_aquecer_envios (organization_id, aquecer_id, tipo, texto, modo_real, chip_numero)
        VALUES (_c.organization_id, _a.id, 'primeira', _txt, _real, _chip) RETURNING id INTO _env;
      END IF;
      IF _real THEN
        UPDATE public.lead_aquecer_chips
           SET proximo_em = now() + make_interval(secs => _c.aquecer_intervalo_min_s
                              + floor(random() * (_c.aquecer_intervalo_max_s - _c.aquecer_intervalo_min_s + 1))),
               rampa_desde = coalesce(rampa_desde, _hoje), updated_at = now()
         WHERE numero = _chip;
      END IF;
      UPDATE public.lead_config
         SET aquecer_proximo_em = now() + make_interval(secs => _c.aquecer_intervalo_min_s
                                   + floor(random() * (_c.aquecer_intervalo_max_s - _c.aquecer_intervalo_min_s + 1))),
             aquecer_rampa_desde = coalesce(aquecer_rampa_desde, _hoje)
       WHERE organization_id = _c.organization_id;
      envio_id := _env; lead_id := _l.id; telefone := _l.telefone; texto := _txt; modo_real := _real; chip_numero := _chip;
      _n := _n + 1;
      RETURN NEXT;
    END LOOP;
  END LOOP;
END $function$;

COMMIT;
