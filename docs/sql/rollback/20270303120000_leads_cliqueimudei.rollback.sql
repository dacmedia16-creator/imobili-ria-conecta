-- Rollback de 20270303120000_leads_cliqueimudei (t_9da5244f, SPEC t_44f532fc). Volta o CHECK de origem,
-- lead_inserir e lead_origem_token ao estado de PRODUÇÃO pós-PR2a de 07/12/2026 (conferidos por md5 no fim) e apaga a
-- função lead_cliqueimudei_receber e o link da Cliquei Mudei (a Leads4Sales passa a receber erro e reenvia).
-- Rodar junto com a volta do código (senão o painel mostra a Cliquei Mudei ativa e o botão Gerar responde erro).
-- Não apaga lead nenhum: se já houver lead da Cliquei Mudei (origem 'cliqueimudei'), PARA com erro e pede a decisão
-- (o CHECK antigo não os aceita). Apaga SÓ os avisos juntados e recebimentos técnicos de origem 'cliqueimudei' (sem
-- dado pessoal; a nota no lead continua). Registros de outras origens (C2S, Grupo ZAP, Chaves na Mão...) não são tocados.
BEGIN;

-- 1º o receptor sai (nenhum lead novo da Cliquei Mudei entra durante o rollback); depois a conferência.
DROP FUNCTION IF EXISTS public.lead_cliqueimudei_receber(text, jsonb);
DO $c$
BEGIN
  IF EXISTS (SELECT 1 FROM public.leads WHERE origem = 'cliqueimudei') THEN
    RAISE EXCEPTION 'Há leads da Cliquei Mudei: o CHECK antigo não os aceita. Decida (manter a migration ou mudar a origem desses leads) antes de desfazer';
  END IF;
END $c$;
-- Só o que esta migration introduziu (origem 'cliqueimudei').
DELETE FROM public.lead_portal_avisos WHERE origem = 'cliqueimudei';
DELETE FROM public.lead_portal_recebimentos WHERE origem = 'cliqueimudei';

UPDATE public.lead_origens SET token_hash = NULL, token_em = NULL, desde = NULL, updated_at = now()
 WHERE origem = 'cliqueimudei' AND token_hash IS NOT NULL;

ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_origem_check;
ALTER TABLE public.leads ADD CONSTRAINT leads_origem_check
  CHECK (origem IN ('manual', 'formulario', 'simulador', 'whatsapp', 'olx', 'meta', 'site', 'outro', 'grupo_olx', 'c2s',
                    'chavesnamao'));

-- lead_inserir: corpo de PRODUÇÃO pós-PR2a de 07/12/2026 (pg_get_functiondef, verbatim).
CREATE OR REPLACE FUNCTION public.lead_inserir(_org uuid, _nome text, _telefone text, _email text, _origem text, _mensagem text, _capture_id uuid, _autor uuid, _simulado boolean, _consentimento text, _externo_id text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _id uuid; _captador uuid;
  _tel text := nullif(regexp_replace(coalesce(_telefone, ''), '[^0-9+]', '', 'g'), '');
BEGIN
  IF _origem IS NULL OR _origem NOT IN ('manual', 'formulario', 'simulador', 'whatsapp', 'olx', 'meta', 'site', 'outro', 'grupo_olx', 'c2s', 'chavesnamao') THEN
    RAISE EXCEPTION 'Origem invalida' USING ERRCODE = '22023';
  END IF;
  IF _capture_id IS NOT NULL THEN
    SELECT c.captor_id INTO _captador FROM public.exclusive_captures c
     WHERE c.id = _capture_id AND c.organization_id = _org AND c.discarded_at IS NULL AND c.archived_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Captacao nao encontrada' USING ERRCODE = 'P0002'; END IF;
  END IF;
  INSERT INTO public.leads (organization_id, nome, telefone, email, origem, mensagem, capture_id, captador_id,
                            created_by, simulado, consentimento_em, consentimento_texto, externo_id)
  VALUES (_org, btrim(_nome), _tel, nullif(lower(btrim(coalesce(_email, ''))), ''), _origem,
          nullif(btrim(coalesce(_mensagem, '')), ''), _capture_id, _captador, _autor, coalesce(_simulado, false),
          CASE WHEN nullif(btrim(coalesce(_consentimento, '')), '') IS NOT NULL THEN now() END,
          nullif(btrim(coalesce(_consentimento, '')), ''), _externo_id)
  RETURNING id INTO _id;
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, autor_id)
  VALUES (_org, _id, 'criado', _origem, _autor);
  IF _capture_id IS NOT NULL THEN
    INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, autor_id)
    VALUES (_org, _id, 'vinculo', _captador::text, _autor);
  END IF;
  RETURN _id;
END $function$;

-- lead_origem_token: corpo de PRODUÇÃO pós-PR2a de 07/12/2026 (pg_get_functiondef, verbatim).
CREATE OR REPLACE FUNCTION public.lead_origem_token(_origem text, _acao text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid; _tok text;
BEGIN
  IF NOT public.leads_admin() THEN
    RAISE EXCEPTION 'Apenas o administrador gera ou desliga o link' USING ERRCODE = '42501';
  END IF;
  _org := public.lead_ctx();
  IF _acao IS NULL OR _acao NOT IN ('gerar', 'desligar') THEN
    RAISE EXCEPTION 'Acao invalida' USING ERRCODE = '22023';
  END IF;
  IF _origem = 'grupo_olx' THEN
    RETURN public.lead_grupo_olx_token(_acao);
  ELSIF _origem = 'c2s' THEN
    IF _acao = 'gerar' THEN RETURN public.lead_c2s_token_gerar(_org, now()); END IF;
    PERFORM public.lead_c2s_desligar(_org);
    RETURN NULL;
  ELSIF _origem = 'chavesnamao' THEN
    -- Mesma garantia do Grupo ZAP: a imobiliária tem lead_config (distribuição, prazo, janela de juntar).
    INSERT INTO public.lead_config (organization_id) VALUES (_org) ON CONFLICT (organization_id) DO NOTHING;
    IF _acao = 'gerar' THEN
      _tok := rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
    END IF;
    INSERT INTO public.lead_origens AS o (organization_id, origem, token_hash, token_em, desde)
    VALUES (_org, 'chavesnamao', CASE WHEN _tok IS NOT NULL THEN encode(extensions.digest(_tok, 'sha256'), 'hex') END,
            CASE WHEN _tok IS NOT NULL THEN now() END, CASE WHEN _tok IS NOT NULL THEN now() END)
    ON CONFLICT (organization_id, origem) DO UPDATE
       SET token_hash = EXCLUDED.token_hash, token_em = EXCLUDED.token_em, desde = EXCLUDED.desde, updated_at = now();
    RETURN _tok;
  END IF;
  RAISE EXCEPTION 'Origem ainda indisponivel (aguardando o portal)' USING ERRCODE = '22023';
END $function$;

-- Conferência: corpos iguais aos de produção (md5) e atributos preservados.
DO $c$
BEGIN
  IF md5(pg_get_functiondef('public.lead_inserir(uuid,text,text,text,text,text,uuid,uuid,boolean,text,text)'::regprocedure)) <> '0564de47603e4b0b8b6d19cea7b6b88d'
     OR md5(pg_get_functiondef('public.lead_origem_token(text,text)'::regprocedure)) <> '2097262e59783c1459203f52d5d3d78e' THEN
    RAISE EXCEPTION 'Rollback não restaurou os corpos de produção pós-PR2a (md5 diferente)';
  END IF;
END $c$;

COMMIT;
