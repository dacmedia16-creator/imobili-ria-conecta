-- t_0602913e (F1 de 3, raiz t_6b6f9d37, Denis 16/12/2026): C2S "acompanhar" — troca de dono, bolsão e arquivamento
-- que vêm do C2S depois que o lead já existe no Hub. Tudo nasce DESLIGADO (lead_config.c2s_acompanhar = false).
--
-- ROLLBACK OPERACIONAL (o primeiro passo, sem SQL): DESLIGAR A CHAVE na imobiliária (painel Origens → C2S, ou
--   SELECT public.lead_c2s_acompanhar_configurar(false) como administrador). Com a chave desligada o recebimento volta
--   a ser o de hoje, byte a byte (lead existente = "duplicado"; corretor sem cadastro = "sem_corretor"). Nada é apagado.
-- Rollback de banco: docs/sql/rollback/20270504120000_leads_c2s_acompanhar.rollback.sql (corpos de produção literais).
--
-- O que muda (aditivo):
--  1) lead_config.c2s_acompanhar/_por/_em + auditoria de cada liga/desliga (lead_c2s_acompanhar_log, só service_role).
--     RPC lead_c2s_acompanhar_configurar(_ativo): só o administrador da imobiliária atual (42501 para os outros).
--  2) leads.c2s_atualizado_em (ordem dos eventos), leads.c2s_sem_dono ('bolsao' | 'sem_cadastro'),
--     leads.c2s_arquivado_em (o arquivo foi feito pelo C2S: só esse é desfeito quando o C2S reabre).
--  3) lead_c2s_receber: corpo de PRODUÇÃO (md5 463b3958…) com SEIS inserções, todas atrás de _c.c2s_acompanhar.
--     A troca é feita por replace() conferindo md5 de origem e de destino (falha fechada se a base mudou).
--  4) lead_c2s_atualizar (lead já existente, chave ligada): ordem por updated_at, arquivar, ganho, reabrir, dono,
--     bolsão, sem cadastro. Mesmos efeitos de lead_arquivar / lead_desarquivar / ramo sem_prazo de lead_atribuir.
--     Conferido antes (produção, só leitura): etapa 'ganho' NÃO dispara venda, comissão nem Clicksign (nenhum gatilho
--     em leads reage a etapa; crm_converter_venda é o caminho inverso e não é chamado aqui).
--  5) Contagem técnica do formato (lead_c2s_formato: org, dia, forma, n; RLS ligada, só service_role).
--  6) Visibilidade: lead com c2s_sem_dono marcado aparece também para o gestor (leads_gestor()) da imobiliária.
--     Corretor (inclusive de plantão) e TL não veem. Demais leads sem dono continuam só admin (t_b904eca2).
--  7) lead_origens_painel(): corpo de PRODUÇÃO + c2s_acompanhar, c2s_acompanhar_por (nome) e c2s_acompanhar_em.
-- LGPD: nada de nome, telefone, e-mail, mensagem ou token em log, contagem ou evento técnico.
BEGIN;

-- 0) Trava: as funções e a política alteradas aqui têm de estar EXATAMENTE como em produção (lidas em 16/12/2026,
--    endpoint somente leitura).
DO $c$
BEGIN
  IF md5(pg_get_functiondef('public.lead_c2s_receber(text,jsonb)'::regprocedure)) <> '463b3958228927c65d47702e731bcc13' THEN
    RAISE EXCEPTION 'Base diferente da produção de 16/12 em lead_c2s_receber: refaça a migration sobre o corpo atual';
  END IF;
  IF md5(pg_get_functiondef('public.lead_origens_painel()'::regprocedure)) <> 'dd55a234770a7de884d6dbe2837a862f' THEN
    RAISE EXCEPTION 'Base diferente da produção de 16/12 em lead_origens_painel: refaça a migration sobre o corpo atual';
  END IF;
  IF (SELECT pg_get_expr(polqual, polrelid) FROM pg_policy WHERE polrelid = 'public.leads'::regclass AND polname = 'leads_read')
     IS DISTINCT FROM '(( SELECT leads_admin() AS leads_admin) OR (responsavel_id IN ( SELECT leads_responsaveis_visiveis() AS leads_responsaveis_visiveis)))' THEN
    RAISE EXCEPTION 'Base diferente da produção de 16/12 na política leads_read';
  END IF;
END $c$;

-- 1) Chave, quem/quando e auditoria.
ALTER TABLE public.lead_config ADD COLUMN IF NOT EXISTS c2s_acompanhar boolean NOT NULL DEFAULT false;
ALTER TABLE public.lead_config ADD COLUMN IF NOT EXISTS c2s_acompanhar_por uuid REFERENCES public.profiles(id) ON DELETE SET NULL;
ALTER TABLE public.lead_config ADD COLUMN IF NOT EXISTS c2s_acompanhar_em timestamptz;
GRANT SELECT (c2s_acompanhar) ON public.lead_config TO authenticated;

CREATE TABLE IF NOT EXISTS public.lead_c2s_acompanhar_log (
  id bigserial PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ativo boolean NOT NULL,
  em timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.lead_c2s_acompanhar_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lead_c2s_acompanhar_log FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.lead_c2s_acompanhar_log TO service_role;
REVOKE ALL ON SEQUENCE public.lead_c2s_acompanhar_log_id_seq FROM PUBLIC, anon, authenticated;
GRANT ALL ON SEQUENCE public.lead_c2s_acompanhar_log_id_seq TO service_role;

-- 2) Colunas do lead.
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS c2s_atualizado_em timestamptz;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS c2s_sem_dono text;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS c2s_arquivado_em timestamptz;
ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_c2s_sem_dono_check;
ALTER TABLE public.leads ADD CONSTRAINT leads_c2s_sem_dono_check
  CHECK (c2s_sem_dono IS NULL OR (c2s_sem_dono IN ('bolsao', 'sem_cadastro') AND responsavel_id IS NULL));
GRANT SELECT (c2s_sem_dono) ON public.leads TO authenticated;
-- Ganhou dono por qualquer caminho do Hub (lead_atribuir, lead_distribuir...): a marca do C2S sai junto, sem travar.
CREATE OR REPLACE FUNCTION public.lead_c2s_sem_dono_limpar()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  NEW.c2s_sem_dono := NULL;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.lead_c2s_sem_dono_limpar() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS lead_c2s_sem_dono_limpar ON public.leads;
CREATE TRIGGER lead_c2s_sem_dono_limpar BEFORE UPDATE OF responsavel_id ON public.leads
  FOR EACH ROW WHEN (NEW.responsavel_id IS NOT NULL AND NEW.c2s_sem_dono IS NOT NULL) EXECUTE FUNCTION public.lead_c2s_sem_dono_limpar();

-- 5) Contagem técnica do formato (para confirmar como o C2S representa o bolsão). Só etiquetas curtas.
CREATE TABLE IF NOT EXISTS public.lead_c2s_formato (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  dia date NOT NULL,
  forma text NOT NULL CHECK (forma ~ '^[a-z_]{1,40}$'),
  n integer NOT NULL DEFAULT 1 CHECK (n > 0),
  ultimo_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, dia, forma)
);
ALTER TABLE public.lead_c2s_formato ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lead_c2s_formato FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.lead_c2s_formato TO service_role;

-- Seller "vazio" = sem id, sem e-mail e sem nome (o C2S não documenta o bolsão; a contagem acima confirma).
CREATE OR REPLACE FUNCTION public.lead_c2s_seller_vazio(_s jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT _s IS NULL OR jsonb_typeof(_s) <> 'object'
      OR (btrim(coalesce(_s->>'id', '')) = '' AND btrim(coalesce(_s->>'email', '')) = '' AND btrim(coalesce(_s->>'name', '')) = '')
$function$;

CREATE OR REPLACE FUNCTION public.lead_c2s_formato_contar(_org uuid, _lead jsonb, _a jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _s jsonb; _alias text; _formas text[];
BEGIN
  _s := CASE WHEN jsonb_typeof(_a->'seller') = 'object' THEN _a->'seller' END;
  _formas := ARRAY[CASE WHEN public.lead_c2s_seller_vazio(_s) THEN 'seller_vazio'
                        WHEN (SELECT r.responsavel FROM public.lead_c2s_responsavel(_org, _s->>'email', _s->>'name') r) IS NOT NULL
                          THEN 'seller_casou'
                        ELSE 'seller_sem_cadastro' END];
  _alias := lower(btrim(coalesce(_a->'lead_status'->>'alias', '')));
  _formas := _formas || CASE WHEN _alias = '' THEN 'status_ausente'
                             WHEN _alias ~ '^[a-z_]{1,24}$' THEN 'status_' || _alias ELSE 'status_outro' END;
  IF coalesce(_a->'archive_details'->>'archived', '') = 'true' THEN _formas := _formas || 'archived'::text; END IF;
  IF coalesce(_a->'done_details'->>'done', '') = 'true' THEN _formas := _formas || 'done'::text; END IF;
  IF jsonb_typeof(_lead) = 'object' AND (_lead ? 'hook_action' OR coalesce(_lead->'data', '{}'::jsonb) ? 'hook_action') THEN
    _formas := _formas || 'tem_hook_action'::text;
  END IF;
  INSERT INTO public.lead_c2s_formato AS f (organization_id, dia, forma)
  SELECT _org, (now() AT TIME ZONE 'America/Sao_Paulo')::date, x FROM unnest(_formas) x
  ON CONFLICT (organization_id, dia, forma) DO UPDATE SET n = f.n + 1, ultimo_em = now();
END $function$;

-- 4) Lead C2S já existente no Hub, chave ligada. Chamada só por lead_c2s_receber (já com a trava da imobiliária).
CREATE OR REPLACE FUNCTION public.lead_c2s_atualizar(_c public.lead_config, _a jsonb, _ext text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := _c.organization_id; _l public.leads; _upd timestamptz; _alias text; _arq boolean; _fech boolean;
  _s jsonb; _resp uuid; _mot uuid; _sem text; _r text := 'sem_mudanca';
BEGIN
  SELECT * INTO _l FROM public.leads WHERE organization_id = _org AND origem = 'c2s' AND externo_id = _ext FOR UPDATE;
  IF _l.id IS NULL THEN RETURN NULL; END IF;  -- não acontece (o chamador conferiu); NULL = 503 e o C2S reenvia
  _upd := public.lead_c2s_ts(_a->>'updated_at');
  -- a) Ordem: evento igual ou mais antigo que o último aplicado não muda nada.
  IF _upd IS NOT NULL AND _l.c2s_atualizado_em IS NOT NULL AND _upd <= _l.c2s_atualizado_em THEN
    PERFORM public.lead_origem_contar(_org, 'c2s', 'repetido');
    RETURN jsonb_build_object('r', 'repetido');
  END IF;
  _alias := lower(btrim(coalesce(_a->'lead_status'->>'alias', '')));
  _arq := coalesce(_a->'archive_details'->>'archived', '') = 'true' OR _alias = 'lost';
  _fech := coalesce(_a->'done_details'->>'done', '') = 'true' OR _alias = 'converted';

  -- c) Negócio fechado no C2S: etapa ganho (sem efeito em venda/comissão/Clicksign; conferido em produção).
  IF _fech AND _l.etapa <> 'ganho' THEN
    -- (lead arquivado que muda de etapa sai do arquivo pelo gatilho zz_lead_arquivado_mexido, como no Hub)
    UPDATE public.leads SET etapa = 'ganho', etapa_em = now(), updated_at = now(), c2s_arquivado_em = NULL,
           motivo_perda_id = NULL, motivo_perda_obs = NULL, proximo_contato_em = NULL, proximo_contato_motivo = NULL
     WHERE id = _l.id;
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, de, para, nota)
    VALUES (_org, _l.id, 'etapa', _l.etapa, 'ganho', 'C2S: negócio fechado');
    _r := 'ganho';
  -- b) Arquivado no C2S: mesmo efeito de lead_arquivar, motivo "Arquivado no C2S", arquivado_por NULL, dono intacto.
  ELSIF _arq AND _l.arquivado_em IS NULL AND _l.etapa <> 'ganho' AND _l.sale_id IS NULL AND _l.no_banco_desde IS NULL THEN
    INSERT INTO public.lead_motivos_perda (organization_id, nome, ordem)
    VALUES (_org, 'Arquivado no C2S', coalesce((SELECT max(m.ordem) + 1 FROM public.lead_motivos_perda m WHERE m.organization_id = _org), 0))
    ON CONFLICT (organization_id, nome) DO NOTHING;
    SELECT m.id INTO _mot FROM public.lead_motivos_perda m WHERE m.organization_id = _org AND m.nome = 'Arquivado no C2S';
    UPDATE public.leads SET arquivado_em = now(), arquivado_por = NULL, arquivado_motivo_id = _mot, arquivado_obs = NULL,
           c2s_arquivado_em = now(), updated_at = now()
     WHERE id = _l.id;
    UPDATE public.lead_conversas SET estado = 'parada', passo = 'fim', motivo_fim = 'parada_manual',
           encerrada_em = coalesce(encerrada_em, now()), updated_at = now()
     WHERE lead_id = _l.id AND estado = 'ativa';
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota)
    VALUES (_org, _l.id, 'arquivado', 'Arquivado no C2S', 'C2S: arquivado no C2S');
    _r := 'arquivado';
  -- d) Reaberto no C2S: só desfaz o arquivo que o PRÓPRIO C2S fez (arquivo de pessoa no Hub fica). Precisa de ordem.
  ELSIF NOT _arq AND NOT _fech AND _upd IS NOT NULL AND _l.arquivado_em IS NOT NULL
        AND _l.c2s_arquivado_em IS NOT DISTINCT FROM _l.arquivado_em AND _l.arquivado_por IS NULL THEN
    UPDATE public.leads SET arquivado_em = NULL, arquivado_por = NULL, arquivado_motivo_id = NULL, arquivado_obs = NULL,
           c2s_arquivado_em = NULL,
           ultima_interacao_em = CASE WHEN aceito_em IS NOT NULL THEN now() ELSE ultima_interacao_em END,
           atribuido_em = CASE WHEN aceito_em IS NULL AND responsavel_id IS NOT NULL THEN now() ELSE atribuido_em END,
           updated_at = now()
     WHERE id = _l.id;
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, nota)
    VALUES (_org, _l.id, 'desarquivado', 'C2S: reaberto no C2S');
    _r := 'reaberto';
  END IF;

  -- e/f/g/h) Dono: só com updated_at válido e com o lead fora do arquivo (arquivado não mexe no dono).
  SELECT * INTO _l FROM public.leads WHERE id = _l.id;
  IF _upd IS NOT NULL AND _l.arquivado_em IS NULL AND NOT _arq THEN
    _s := CASE WHEN jsonb_typeof(_a->'seller') = 'object' THEN _a->'seller' END;
    IF public.lead_c2s_seller_vazio(_s) THEN
      _sem := 'bolsao';
    ELSE
      SELECT r.responsavel INTO _resp FROM public.lead_c2s_responsavel(_org, _s->>'email', _s->>'name') r;
      IF _resp IS NULL THEN _sem := 'sem_cadastro'; END IF;
    END IF;
    IF _sem = 'sem_cadastro' THEN
      INSERT INTO public.lead_c2s_ignorados AS g (organization_id, dia, motivo)
      VALUES (_org, (now() AT TIME ZONE 'America/Sao_Paulo')::date, 'corretor_sem_cadastro_ativo')
      ON CONFLICT (organization_id, dia, motivo) DO UPDATE SET n = g.n + 1, ultimo_em = now();
    END IF;
    IF _sem IS NOT NULL AND (_l.responsavel_id IS NOT NULL OR _l.c2s_sem_dono IS DISTINCT FROM _sem) THEN
      -- f/g) Bolsão ou corretor sem cadastro: sem dono, sem prazo, fora do banco e do plantão, sem aviso.
      UPDATE public.leads SET responsavel_id = NULL, c2s_sem_dono = _sem, sem_prazo = true, no_banco_desde = NULL,
             atribuido_em = NULL, aceito_em = NULL, prazo_aceite_ate = NULL, distribuir_apos = NULL, updated_at = now()
       WHERE id = _l.id;
      INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, de, para, nota)
      VALUES (_org, _l.id, 'atribuido', _l.responsavel_id::text, NULL,
              CASE _sem WHEN 'bolsao' THEN 'C2S: no bolsão' ELSE 'C2S: corretor do C2S sem cadastro no Hub' END);
      IF _r = 'sem_mudanca' THEN _r := 'bolsao'; END IF;
    ELSIF _resp IS NOT NULL AND _resp IS DISTINCT FROM _l.responsavel_id THEN
      -- e/h) Outro corretor: mesmo efeito do ramo sem prazo de lead_atribuir (já aceito, sem prazo).
      UPDATE public.leads SET responsavel_id = _resp, atribuido_em = now(), aceito_em = now(), sem_prazo = true,
             ultima_interacao_em = NULL, no_banco_desde = NULL, tentativas_aceite = 1, prazo_aceite_ate = NULL,
             distribuir_apos = NULL, c2s_sem_dono = NULL, updated_at = now()
       WHERE id = _l.id;
      INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, de, para, nota)
      VALUES (_org, _l.id, 'atribuido', coalesce(_l.responsavel_id::text, CASE WHEN _l.no_banco_desde IS NOT NULL THEN 'banco' END),
              _resp::text, 'C2S: transferido no C2S');
      PERFORM public.lead_notificar(_resp, _org, 'Novo lead para você',
        'Lead "' || _l.nome || '": já está em Meus leads, sem prazo de aceite.');
      IF _c.c2s_aviso_whats AND NOT _l.simulado THEN
        INSERT INTO public.lead_avisos_corretor (organization_id, lead_id, user_id, evento, texto)
        VALUES (_org, _l.id, _resp, 'transferencia', 'Lead do C2S transferido (texto montado no envio).')
        ON CONFLICT (lead_id, evento) DO UPDATE
          SET user_id = EXCLUDED.user_id, texto = EXCLUDED.texto, status = 'pendente', created_at = now(), enviado_em = NULL
          WHERE public.lead_avisos_corretor.status <> 'enviando';  -- não reabre um aviso que está saindo agora
      END IF;
      IF _r = 'sem_mudanca' THEN _r := 'atualizado'; END IF;
    END IF;
  END IF;

  IF _upd IS NOT NULL THEN
    UPDATE public.leads SET c2s_atualizado_em = _upd WHERE id = _l.id;
  END IF;
  PERFORM public.lead_origem_contar(_org, 'c2s', _r);
  RETURN jsonb_build_object('r', _r);
END $function$;

-- 3) Recepção do C2S: corpo de PRODUÇÃO + inserções atrás da chave. Cada trecho "antes" tem de aparecer UMA vez.
DO $f1$
DECLARE r record; d text; n integer;
BEGIN
  d := pg_get_functiondef('public.lead_c2s_receber(text,jsonb)'::regprocedure);
  FOR r IN SELECT * FROM (VALUES
    (1, $antes$  _s jsonb; _resp uuid; _casou text; _msgs jsonb; _tran text; _lais text;$antes$,
        $depois$  _s jsonb; _resp uuid; _casou text; _msgs jsonb; _tran text; _lais text; _sem text;$depois$),
    (2, $antes$  -- Só leads novos (Denis 24/11: sem estoque antigo).$antes$,
        $depois$  -- t_0602913e: com a chave c2s_acompanhar, conta a forma do evento (só etiquetas, sem dado pessoal).
  IF _c.c2s_acompanhar THEN PERFORM public.lead_c2s_formato_contar(_c.organization_id, _lead, _a); END IF;
  -- Só leads novos (Denis 24/11: sem estoque antigo).$depois$),
    (3, $antes$  IF EXISTS (SELECT 1 FROM public.leads WHERE organization_id = _c.organization_id AND origem = 'c2s' AND externo_id = _ext) THEN$antes$,
        $depois$  -- t_0602913e: chave ligada + lead já conhecido = acompanha o estado do C2S (dono, bolsão, arquivo, ganho).
  IF _c.c2s_acompanhar AND EXISTS (SELECT 1 FROM public.leads WHERE organization_id = _c.organization_id AND origem = 'c2s' AND externo_id = _ext) THEN
    RETURN public.lead_c2s_atualizar(_c, _a, _ext);
  END IF;
  IF EXISTS (SELECT 1 FROM public.leads WHERE organization_id = _c.organization_id AND origem = 'c2s' AND externo_id = _ext) THEN$depois$),
    (4, $antes$  IF _resp IS NULL THEN
    INSERT INTO public.lead_c2s_ignorados$antes$,
        $depois$  -- t_0602913e: chave ligada = o lead entra mesmo assim: seller vazio no bolsão; seller sem cadastro marcado.
  IF _resp IS NULL AND _c.c2s_acompanhar THEN
    _sem := CASE WHEN public.lead_c2s_seller_vazio(CASE WHEN jsonb_typeof(_a->'seller') = 'object' THEN _a->'seller' END)
                 THEN 'bolsao' ELSE 'sem_cadastro' END;
    IF _sem = 'sem_cadastro' THEN
      INSERT INTO public.lead_c2s_ignorados AS g (organization_id, dia, motivo)
      VALUES (_c.organization_id, (now() AT TIME ZONE 'America/Sao_Paulo')::date, 'corretor_sem_cadastro_ativo')
      ON CONFLICT (organization_id, dia, motivo) DO UPDATE SET n = g.n + 1, ultimo_em = now();
    END IF;
  ELSIF _resp IS NULL THEN
    INSERT INTO public.lead_c2s_ignorados$depois$),
    (5, $antes$sem_prazo = _resp IS NOT NULL,$antes$,
        $depois$sem_prazo = _resp IS NOT NULL OR _sem IS NOT NULL, c2s_sem_dono = _sem,
         c2s_atualizado_em = CASE WHEN _c.c2s_acompanhar THEN public.lead_c2s_ts(_a->>'updated_at') END,$depois$),
    (6, $antes$  PERFORM public.lead_origem_contar(_c.organization_id, 'c2s', 'ok');
  RETURN jsonb_build_object('r', 'ok', 'casou', _casou);$antes$,
        $depois$  IF _sem IS NOT NULL THEN
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota)
    VALUES (_c.organization_id, _id, 'atribuido', NULL,
            CASE _sem WHEN 'bolsao' THEN 'C2S: no bolsão' ELSE 'C2S: corretor do C2S sem cadastro no Hub' END);
  END IF;
  PERFORM public.lead_origem_contar(_c.organization_id, 'c2s', 'ok');
  RETURN jsonb_build_object('r', 'ok', 'casou', _casou)
         || CASE WHEN _sem IS NOT NULL THEN jsonb_build_object('sem_dono', _sem) ELSE '{}'::jsonb END;$depois$)
  ) AS t(i, antes, depois) LOOP
    n := (length(d) - length(replace(d, r.antes, ''))) / length(r.antes);
    IF n <> 1 THEN RAISE EXCEPTION 'Trecho % de lead_c2s_receber aparece % vez(es)', r.i, n; END IF;
    d := replace(d, r.antes, r.depois);
  END LOOP;
  EXECUTE d;
  IF md5(pg_get_functiondef('public.lead_c2s_receber(text,jsonb)'::regprocedure)) <> '7e4b92bf71dd4e0f086c28232aaa999c' THEN
    RAISE EXCEPTION 'Destino divergente em lead_c2s_receber';
  END IF;
END $f1$;

-- 7) Painel: corpo de PRODUÇÃO + chave do acompanhar (quem e quando, com o nome).
DO $f2$
DECLARE d text; a text := $antes$  RETURN jsonb_build_object('aviso_whats', coalesce(_c.portal_aviso_whats, false),
                            'juntar_horas', coalesce(_c.leads_juntar_horas, 24), 'origens', _o);$antes$;
BEGIN
  d := pg_get_functiondef('public.lead_origens_painel()'::regprocedure);
  IF (length(d) - length(replace(d, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'Trecho do painel não encontrado'; END IF;
  EXECUTE replace(d, a, $depois$  RETURN jsonb_build_object('aviso_whats', coalesce(_c.portal_aviso_whats, false),
                            'juntar_horas', coalesce(_c.leads_juntar_horas, 24), 'origens', _o,
                            'c2s_acompanhar', coalesce(_c.c2s_acompanhar, false),
                            'c2s_acompanhar_por', (SELECT p.nome FROM public.profiles p WHERE p.id = _c.c2s_acompanhar_por),
                            'c2s_acompanhar_em', _c.c2s_acompanhar_em);$depois$);
  IF md5(pg_get_functiondef('public.lead_origens_painel()'::regprocedure)) <> '6cbb36f7e43145641bdd969fdb6df1cd' THEN
    RAISE EXCEPTION 'Destino divergente em lead_origens_painel';
  END IF;
END $f2$;

-- 1b) Liga/desliga (só administrador da imobiliária atual; mesmo guard de lead_portal_aviso_configurar).
CREATE OR REPLACE FUNCTION public.lead_c2s_acompanhar_configurar(_ativo boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid; _ms integer; _t0 timestamptz := clock_timestamp();
BEGIN
  IF NOT public.leads_admin() THEN
    RAISE EXCEPTION 'Apenas o administrador liga o acompanhamento do C2S' USING ERRCODE = '42501';
  END IF;
  _org := public.lead_ctx();
  IF _ativo IS NULL THEN RAISE EXCEPTION 'Informe ligado ou desligado' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.lead_config (organization_id) VALUES (_org) ON CONFLICT (organization_id) DO NOTHING;
  UPDATE public.lead_config SET c2s_acompanhar = _ativo, c2s_acompanhar_por = auth.uid(), c2s_acompanhar_em = now(),
         updated_at = now()
   WHERE organization_id = _org;
  INSERT INTO public.lead_c2s_acompanhar_log (organization_id, user_id, ativo) VALUES (_org, auth.uid(), _ativo);
  -- Rastro técnico (sem dado pessoal): operação, organização, resultado e duração.
  _ms := round(extract(epoch FROM clock_timestamp() - _t0) * 1000);
  RAISE LOG 'lead_c2s_acompanhar_configurar org=% ativo=% ms=%', _org, _ativo, _ms;
  RETURN _ativo;
END $function$;

-- 6) Visibilidade: + gestor da imobiliária para lead marcado pelo C2S (bolsão / sem cadastro). Só isso.
ALTER POLICY leads_read ON public.leads
  USING ((( SELECT public.leads_admin() AS leads_admin) OR (responsavel_id IN ( SELECT public.leads_responsaveis_visiveis() AS leads_responsaveis_visiveis)))
         OR (c2s_sem_dono IS NOT NULL AND ( SELECT public.leads_gestor() AS leads_gestor)));

-- Permissões das funções novas: liga/desliga para quem está logado (o guard decide); o resto só servidor.
REVOKE ALL ON FUNCTION public.lead_c2s_seller_vazio(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_c2s_formato_contar(uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_c2s_atualizar(public.lead_config, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_c2s_acompanhar_configurar(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lead_c2s_seller_vazio(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.lead_c2s_formato_contar(uuid, jsonb, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.lead_c2s_atualizar(public.lead_config, jsonb, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.lead_c2s_acompanhar_configurar(boolean) TO authenticated, service_role;

-- Conferência final: atributos (search_path vazio, SECURITY DEFINER) e ACL das recriadas iguais aos de produção.
DO $c$
DECLARE _f text;
BEGIN
  FOREACH _f IN ARRAY ARRAY['lead_c2s_receber(text,jsonb)', 'lead_origens_painel()', 'lead_c2s_atualizar(lead_config,jsonb,text)',
                            'lead_c2s_formato_contar(uuid,jsonb,jsonb)', 'lead_c2s_acompanhar_configurar(boolean)'] LOOP
    IF (SELECT proconfig::text <> '{"search_path=\"\""}' OR NOT prosecdef FROM pg_proc WHERE oid = ('public.' || _f)::regprocedure) THEN
      RAISE EXCEPTION 'Atributo diferente do esperado em %', _f;
    END IF;
  END LOOP;
  IF (SELECT proacl::text FROM pg_proc WHERE oid = 'public.lead_c2s_receber(text,jsonb)'::regprocedure)
     <> '{postgres=X/postgres,service_role=X/postgres}' THEN
    RAISE EXCEPTION 'ACL de lead_c2s_receber mudou';
  END IF;
END $c$;

COMMIT;
