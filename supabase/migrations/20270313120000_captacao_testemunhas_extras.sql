-- Captação: testemunhas EXTRAS (t_e0053841, SPEC t_79718a84, Fatia F1 — banco).
-- Denis (tópico 6238): além das testemunhas 1 e 2, a captação pode ter mais testemunhas, quantas quiser
-- (teto técnico 10, decisão do MAX Principal), em TODOS os modos: pessoa do sistema (usuário da mesma
-- imobiliária) ou digitada na hora (só nome completo + e-mail; sem CPF — a Clicksign pede CPF/nascimento
-- à própria testemunha ao assinar). Extras não saem no PDF (só no envelope e no certificado da Clicksign),
-- então adicionar/remover NÃO muda o pdf_ok nem a impressão digital do PDF.
-- Desenho: tabela nova, escrita só pelas RPCs (SECURITY DEFINER); RLS ligada e SEM policy (o e-mail é
-- dado pessoal e nunca vai à tela). A edge lê nome+e-mail por função só de service_role.
-- Funções existentes: só exclusive_testemunhas(uuid) é recriada (corpo de produção literal + chave extras).
-- Rollback: supabase/rollback/20270313120000_captacao_testemunhas_extras.rollback.sql
BEGIN;

-- 1) Tabela -------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.exclusive_capture_witnesses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Ordem de assinatura (Testemunha 3, 4, ...): estável mesmo com várias no mesmo instante.
  ordem bigint GENERATED ALWAYS AS IDENTITY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  capture_id uuid NOT NULL REFERENCES public.exclusive_captures(id) ON DELETE CASCADE,
  user_id uuid NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  nome text NOT NULL,
  email text NOT NULL,
  created_by uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT exclusive_capture_witnesses_nome_ck
    CHECK (nome = btrim(regexp_replace(nome, '\s+', ' ', 'g')) AND nome ~ '^\S+\s+\S+' AND length(nome) <= 200),
  CONSTRAINT exclusive_capture_witnesses_email_ck
    CHECK (email = lower(btrim(email)) AND email ~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$' AND length(email) <= 254)
);
-- Unicidade alinhada ao e-mail EFETIVO (revisão 2): pessoa do sistema é única por usuário (o e-mail dela é o
-- de hoje no cadastro, a coluna `email` é só a cópia de quando foi adicionada e não pode bloquear ninguém);
-- digitada é única pelo e-mail digitado. A colisão cruzada (digitada × e-mail ATUAL de pessoa do sistema)
-- é conferida por exclusive_testemunha_extra_conflito com a captação travada (FOR UPDATE em
-- exclusive_testemunhas_editavel), então duas inclusões concorrentes se serializam e a segunda vê a primeira.
CREATE UNIQUE INDEX IF NOT EXISTS exclusive_capture_witnesses_email_uq
  ON public.exclusive_capture_witnesses (capture_id, email) WHERE user_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS exclusive_capture_witnesses_user_uq
  ON public.exclusive_capture_witnesses (capture_id, user_id) WHERE user_id IS NOT NULL;
COMMENT ON TABLE public.exclusive_capture_witnesses IS
  'Testemunhas extras da captação (t_e0053841): assinam como witness na Clicksign depois das testemunhas 1 e 2. Só RPC escreve; e-mail nunca vai à tela.';

ALTER TABLE public.exclusive_capture_witnesses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.exclusive_capture_witnesses FROM PUBLIC, anon, authenticated;

-- organization_id = o da captação (nunca o que vier de fora); usuário só da MESMA imobiliária.
CREATE OR REPLACE FUNCTION public.exclusive_capture_witnesses_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid;
BEGIN
  SELECT c.organization_id INTO _org FROM public.exclusive_captures c WHERE c.id = NEW.capture_id;
  IF _org IS NULL THEN RAISE EXCEPTION 'Captação não disponível' USING ERRCODE = '23503'; END IF;
  NEW.organization_id := _org;
  IF NEW.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.organization_members m
      WHERE m.user_id = NEW.user_id AND m.organization_id = _org AND m.ativo) THEN
    RAISE EXCEPTION 'Escolha uma pessoa desta imobiliária' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.exclusive_capture_witnesses_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS exclusive_capture_witnesses_guard ON public.exclusive_capture_witnesses;
CREATE TRIGGER exclusive_capture_witnesses_guard
  BEFORE INSERT OR UPDATE ON public.exclusive_capture_witnesses
  FOR EACH ROW EXECUTE FUNCTION public.exclusive_capture_witnesses_guard();

-- 2) Quem já assina este contrato (não pode ser testemunha extra) ------------------------------------
-- Lista interna com e-mail e id (só servidor): proprietários, captador, testemunhas 1 e 2 e quem assina
-- como Corretor. A Imobiliária é escolhida só no envio: a edge recusa e-mail repetido.
CREATE OR REPLACE FUNCTION public.exclusive_testemunhas_extras_evitar(_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE _c public.exclusive_captures%ROWTYPE; _r jsonb; _cap jsonb; _l jsonb;
BEGIN
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id;
  IF NOT FOUND THEN RETURN '[]'::jsonb; END IF;
  _r := public.exclusive_testemunhas_resolver(_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object('email', o->>'email', 'id', NULL,
      'quem', 'é proprietário do imóvel')), '[]'::jsonb)
    INTO _l FROM jsonb_array_elements(public.exclusive_proprietarios_evitar(_c.form_data)) o;
  _cap := public.exclusive_testemunha_pessoa(_c.captor_id, _c.organization_id, _c.broker_cpf);
  _l := _l || jsonb_build_array(jsonb_build_object('email', coalesce(_cap->>'email', ''),
    'id', _c.captor_id, 'quem', 'é o captador'));
  IF jsonb_typeof(_r->'contrato') = 'object' THEN
    _l := _l || jsonb_build_array(jsonb_build_object('email', coalesce(_r->'contrato'->>'email', ''),
      'id', _r->'contrato'->>'id', 'quem', 'assina como Corretor'));
  END IF;
  IF jsonb_typeof(_r->'corretor') = 'object' THEN
    _l := _l || jsonb_build_array(jsonb_build_object('email', coalesce(_r->'corretor'->>'email', ''),
      'id', _r->'corretor'->>'id', 'quem', 'já é a testemunha 1'));
  END IF;
  IF jsonb_typeof(_r->'gestor') = 'object' THEN
    _l := _l || jsonb_build_array(jsonb_build_object('email', coalesce(_r->'gestor'->>'email', ''),
      'id', _r->'gestor'->>'id', 'quem', 'já é a testemunha 2'));
  END IF;
  RETURN _l;
END $$;
REVOKE ALL ON FUNCTION public.exclusive_testemunhas_extras_evitar(uuid) FROM PUBLIC, anon, authenticated;

-- Motivo (sem e-mail) para a pessoa NÃO poder ser testemunha extra; NULL = pode. Mesma pessoa = mesmo
-- e-mail (minúsculo) ou mesmo usuário. `_ignorar` = a própria linha (na conferência das já salvas).
CREATE OR REPLACE FUNCTION public.exclusive_testemunha_extra_conflito(_id uuid, _evitar jsonb,
  _email text, _user uuid, _ignorar uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(
    (SELECT e.o->>'quem' FROM jsonb_array_elements(coalesce(_evitar, '[]'::jsonb)) WITH ORDINALITY e(o, n)
      WHERE (btrim(coalesce(e.o->>'email', '')) <> ''
             AND lower(btrim(e.o->>'email')) = lower(btrim(coalesce(_email, ''))))
         OR (_user IS NOT NULL AND e.o->>'id' = _user::text)
      ORDER BY e.n LIMIT 1),
    -- Outra extra: e-mail ATUAL dela (pessoa do sistema = e-mail de hoje no cadastro, nunca a cópia antiga).
    (SELECT 'já é outra testemunha extra' FROM public.exclusive_capture_witnesses w
      LEFT JOIN public.profiles p ON p.id = w.user_id
      WHERE w.capture_id = _id AND w.id IS DISTINCT FROM _ignorar
        AND ((btrim(coalesce(_email, '')) <> '' AND CASE WHEN w.user_id IS NULL THEN w.email
                ELSE lower(btrim(coalesce(p.email, ''))) END = lower(btrim(_email)))
             OR (_user IS NOT NULL AND w.user_id = _user))
      LIMIT 1))
$$;
REVOKE ALL ON FUNCTION public.exclusive_testemunha_extra_conflito(uuid, jsonb, text, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Extras com e-mail e o que falta (servidor). Ordem = ordem de assinatura (Testemunha 3, 4, ...).
-- Pessoa do sistema: nome e e-mail ATUAIS do cadastro (se o perfil mudou depois de adicionar, vale o de
-- hoje; o e-mail antigo nunca recebe o link). Digitada: o que foi digitado.
CREATE OR REPLACE FUNCTION public.exclusive_testemunhas_extras_dados(_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE _ev jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.exclusive_capture_witnesses w WHERE w.capture_id = _id) THEN
    RETURN '[]'::jsonb;
  END IF;
  _ev := public.exclusive_testemunhas_extras_evitar(_id);
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', w.id, 'nome', a.nome, 'email', a.email,
      'origem', CASE WHEN w.user_id IS NULL THEN 'manual' ELSE 'usuario' END,
      'ok', cardinality(x.f) = 0, 'falta', to_jsonb(x.f)) ORDER BY w.ordem), '[]'::jsonb)
    FROM public.exclusive_capture_witnesses w
    LEFT JOIN public.profiles p ON p.id = w.user_id
    CROSS JOIN LATERAL (SELECT
        CASE WHEN w.user_id IS NULL THEN w.nome
          ELSE btrim(regexp_replace(coalesce(p.nome, ''), '\s+', ' ', 'g')) END AS nome,
        CASE WHEN w.user_id IS NULL THEN w.email ELSE lower(btrim(coalesce(p.email, ''))) END AS email) a
    CROSS JOIN LATERAL (SELECT array_remove(ARRAY[
        CASE WHEN w.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.organization_members m
            JOIN public.profiles pa ON pa.id = m.user_id AND pa.ativo IS TRUE
            WHERE m.user_id = w.user_id AND m.organization_id = w.organization_id AND m.ativo)
          THEN 'cadastro inativo ou de outra imobiliária' END,
        CASE WHEN a.nome !~ '^\S+\s+\S+' OR length(a.nome) > 200 THEN 'nome com sobrenome no cadastro' END,
        CASE WHEN a.email !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$' OR length(a.email) > 254
          THEN 'e-mail válido no cadastro' END,
        'ser outra pessoa (' || public.exclusive_testemunha_extra_conflito(_id, _ev, a.email, w.user_id, w.id) || ')'
      ], NULL) f) x
    WHERE w.capture_id = _id);
END $$;
REVOKE ALL ON FUNCTION public.exclusive_testemunhas_extras_dados(uuid) FROM PUBLIC, anon, authenticated;

-- 3) Edge (service_role): nome + e-mail + o que falta, para montar o envelope -------------------------
CREATE OR REPLACE FUNCTION public.exclusive_testemunhas_extras_envio(_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.exclusive_testemunhas_extras_dados(_id)
$$;
REVOKE ALL ON FUNCTION public.exclusive_testemunhas_extras_envio(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.exclusive_testemunhas_extras_envio(uuid) TO service_role;

-- 4) Tela: resumo das testemunhas + extras (só nomes; sem e-mail nem CPF, para quem gere ou vê) ------
-- Corpo de produção (20270126120000) literal; única mudança: o RETURN ganha `envelope_ativo`, `extras` e `extras_max`.
CREATE OR REPLACE FUNCTION public.exclusive_testemunhas(_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE _acesso text := public.exclusive_testemunhas_acesso(_id); _r jsonb; _c public.exclusive_captures%ROWTYPE;
BEGIN
  IF _acesso IS NULL THEN RAISE EXCEPTION 'Captação não disponível'; END IF;
  _r := public.exclusive_testemunhas_resolver(_id);
  _r := jsonb_set(_r, '{corretor}', (_r->'corretor') - 'email');
  IF _r->'gestor' IS NOT NULL AND jsonb_typeof(_r->'gestor') = 'object' THEN
    _r := jsonb_set(_r, '{gestor}', (_r->'gestor') - 'email');
  END IF;
  IF jsonb_typeof(_r->'contrato') = 'object' THEN
    _r := jsonb_set(_r, '{contrato}', (_r->'contrato') - 'email');
  END IF;
  IF _acesso <> 'gerir' THEN
    _r := _r - 'dados';
    _r := jsonb_set(_r, '{corretor}', (_r->'corretor') - 'cpf');
    IF jsonb_typeof(_r->'gestor') = 'object' THEN
      _r := jsonb_set(_r, '{gestor}', (_r->'gestor') - 'cpf');
    END IF;
    IF jsonb_typeof(_r->'contrato') = 'object' THEN
      _r := jsonb_set(_r, '{contrato}', (_r->'contrato') - 'cpf');
    END IF;
  ELSIF _r->>'modo' IN ('sem_creci', 'captador_corretor') OR (_r->>'captador_proprietario')::boolean THEN
    -- Quem gere vê o que digitou (para corrigir), inclusive o e-mail.
    SELECT * INTO _c FROM public.exclusive_captures c WHERE c.id = _id;
    IF _c.testemunha_2_manual IS NOT NULL THEN _r := _r || jsonb_build_object('manual', _c.testemunha_2_manual); END IF;
    IF (_r->>'captador_proprietario')::boolean AND _c.testemunha_1_manual IS NOT NULL THEN
      _r := _r || jsonb_build_object('manual_1', _c.testemunha_1_manual);
    END IF;
  END IF;
  RETURN _r || jsonb_build_object('pode_gerir', _acesso = 'gerir')
    -- t_e0053841: envelope em envio/assinatura (a tela some com os botões de testemunha já no 'sending').
    || jsonb_build_object('envelope_ativo', EXISTS (SELECT 1 FROM public.clicksign_envelopes e
        WHERE e.capture_id = _id AND e.status IN ('sending', 'running')))
    -- t_e0053841: testemunhas extras, só nome (nunca e-mail). Captação arquivada: lista vazia.
    || jsonb_build_object('extras_max', 10, 'extras', CASE WHEN EXISTS (SELECT 1 FROM public.exclusive_captures a
        WHERE a.id = _id AND a.archived_at IS NOT NULL) THEN '[]'::jsonb
      ELSE (SELECT coalesce(jsonb_agg(x - 'email'), '[]'::jsonb)
        FROM jsonb_array_elements(public.exclusive_testemunhas_extras_dados(_id)) x) END);
END $$;
REVOKE ALL ON FUNCTION public.exclusive_testemunhas(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exclusive_testemunhas(uuid) TO authenticated;

-- 5) Adicionar: pessoa do sistema (_user) OU digitada (_nome + _email) -------------------------------
CREATE OR REPLACE FUNCTION public.exclusive_testemunha_extra_adicionar(_id uuid, _user uuid DEFAULT NULL,
  _nome text DEFAULT NULL, _email text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _c public.exclusive_captures%ROWTYPE; _p jsonb; _n text; _e text; _conf text; _digitada boolean;
BEGIN
  IF public.exclusive_testemunhas_acesso(_id) IS NULL THEN RAISE EXCEPTION 'Captação não disponível'; END IF;
  -- Permissão (gerir), antes da assinatura, sem envelope em envio/assinatura e trava da linha.
  _c := public.exclusive_testemunhas_editavel(_id);
  _digitada := coalesce(btrim(_nome), '') <> '' OR coalesce(btrim(_email), '') <> '';
  IF (_user IS NULL) = (NOT _digitada) THEN
    RAISE EXCEPTION 'Escolha uma pessoa do sistema ou digite nome e e-mail (só um dos dois)';
  END IF;
  IF (SELECT count(*) FROM public.exclusive_capture_witnesses w WHERE w.capture_id = _id) >= 10 THEN
    RAISE EXCEPTION 'Limite de 10 testemunhas extras por captação';
  END IF;
  IF _user IS NOT NULL THEN
    _p := public.exclusive_testemunha_pessoa(_user, _c.organization_id);
    IF _p IS NULL OR _p->'falta' ? 'cadastro não encontrado'
       OR _p->'falta' ? 'cadastro inativo ou de outra imobiliária' THEN
      RAISE EXCEPTION 'Escolha uma pessoa desta imobiliária';
    END IF;
    _n := _p->>'nome'; _e := _p->>'email';
    IF _n !~ '^\S+\s+\S+' OR length(_n) > 200 THEN
      RAISE EXCEPTION 'Cadastro incompleto para ser testemunha: falta nome com sobrenome';
    END IF;
    IF _e !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$' OR length(_e) > 254 THEN
      RAISE EXCEPTION 'Cadastro incompleto para ser testemunha: falta e-mail válido';
    END IF;
  ELSE
    IF length(coalesce(_nome, '')) > 200 OR length(coalesce(_email, '')) > 254 THEN
      RAISE EXCEPTION 'Nome ou e-mail grande demais';
    END IF;
    _n := btrim(regexp_replace(coalesce(_nome, ''), '\s+', ' ', 'g'));
    _e := lower(btrim(coalesce(_email, '')));
    IF _n !~ '^\S+\s+\S+' THEN RAISE EXCEPTION 'Informe o nome completo (nome e sobrenome)'; END IF;
    IF _e !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$' THEN RAISE EXCEPTION 'Informe um e-mail válido'; END IF;
  END IF;
  _conf := public.exclusive_testemunha_extra_conflito(_id, public.exclusive_testemunhas_extras_evitar(_id),
    _e, _user, NULL);
  IF _conf IS NOT NULL THEN
    RAISE EXCEPTION 'Esta pessoa já assina este contrato (%): escolha outra pessoa', _conf;
  END IF;
  BEGIN
    INSERT INTO public.exclusive_capture_witnesses (organization_id, capture_id, user_id, nome, email, created_by)
      VALUES (_c.organization_id, _id, _user, _n, _e, auth.uid());
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'Esta pessoa já assina este contrato (já é outra testemunha extra): escolha outra pessoa';
  END;
  -- Histórico só com o nome (sem e-mail).
  INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail)
    VALUES (_id, auth.uid(), 'testemunha_extra', 'Testemunha extra adicionada: ' || _n);
  RETURN public.exclusive_testemunhas(_id);
END $$;
REVOKE ALL ON FUNCTION public.exclusive_testemunha_extra_adicionar(uuid, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exclusive_testemunha_extra_adicionar(uuid, uuid, text, text) TO authenticated;

-- 6) Remover (antes do envio) ------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.exclusive_testemunha_extra_remover(_id uuid, _extra uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _c public.exclusive_captures%ROWTYPE; _n text;
BEGIN
  IF public.exclusive_testemunhas_acesso(_id) IS NULL THEN RAISE EXCEPTION 'Captação não disponível'; END IF;
  _c := public.exclusive_testemunhas_editavel(_id);
  DELETE FROM public.exclusive_capture_witnesses w WHERE w.id = _extra AND w.capture_id = _id
    RETURNING w.nome INTO _n;
  IF _n IS NULL THEN RAISE EXCEPTION 'Testemunha extra não encontrada'; END IF;
  INSERT INTO public.exclusive_history (capture_id, actor_id, action, detail)
    VALUES (_id, auth.uid(), 'testemunha_extra', 'Testemunha extra removida: ' || _n);
  RETURN public.exclusive_testemunhas(_id);
END $$;
REVOKE ALL ON FUNCTION public.exclusive_testemunha_extra_remover(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exclusive_testemunha_extra_remover(uuid, uuid) TO authenticated;

-- 7) Pessoas do sistema que podem ser testemunha extra (só quem gere; sem e-mail nem CPF) ------------
CREATE OR REPLACE FUNCTION public.exclusive_testemunha_candidatos_extra(_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE _c public.exclusive_captures%ROWTYPE; _ev jsonb;
BEGIN
  IF coalesce(public.exclusive_testemunhas_acesso(_id), '') <> 'gerir' THEN
    RAISE EXCEPTION 'Apenas gestor, team leader, jurídico ou admin da imobiliária pode escolher a testemunha';
  END IF;
  SELECT * INTO _c FROM public.exclusive_captures WHERE id = _id;
  _ev := public.exclusive_testemunhas_extras_evitar(_id);
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'nome', q.nome,
      'ok', q.falta IS NULL, 'falta', q.falta) ORDER BY q.nome, q.id), '[]'::jsonb)
    FROM (SELECT p.id, btrim(regexp_replace(coalesce(p.nome, ''), '\s+', ' ', 'g')) AS nome,
        CASE WHEN btrim(regexp_replace(coalesce(p.nome, ''), '\s+', ' ', 'g')) !~ '^\S+\s+\S+'
               THEN 'nome com sobrenome no cadastro'
             WHEN lower(btrim(coalesce(p.email, ''))) !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$'
               THEN 'e-mail no cadastro'
             ELSE 'ser outra pessoa (' || public.exclusive_testemunha_extra_conflito(_id, _ev,
               lower(btrim(coalesce(p.email, ''))), p.id, NULL) || ')' END AS falta
      FROM public.organization_members m
      JOIN public.profiles p ON p.id = m.user_id AND p.ativo IS TRUE
      WHERE m.organization_id = _c.organization_id AND m.ativo
        -- Quem já é parte ou testemunha não aparece na lista.
        AND p.id IS DISTINCT FROM _c.captor_id
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(_ev) e WHERE e->>'id' = p.id::text)
        AND NOT EXISTS (SELECT 1 FROM public.exclusive_capture_witnesses w
          WHERE w.capture_id = _id AND w.user_id = p.id)) q);
END $$;
REVOKE ALL ON FUNCTION public.exclusive_testemunha_candidatos_extra(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exclusive_testemunha_candidatos_extra(uuid) TO authenticated;

-- 8) Reserva do envelope x edição das extras (mesma trava) --------------------------------------------
-- A edge lê as extras ANTES de reservar o envelope (linha 'sending'). Para uma edição feita nesse meio
-- não ficar de fora (ou uma removida receber o link), a reserva trava a captação (FOR UPDATE, a mesma
-- trava de exclusive_testemunhas_editavel) e confere, já com a trava, que as testemunhas 3, 4, ... da
-- reserva são exatamente as extras de agora (sha256 do e-mail atual, na ordem) e que todas estão ok.
-- Quem chega depois espera: edição depois da reserva vê o envelope 'sending' e é recusada; reserva depois
-- da edição vê a lista nova e é recusada se a edge montou a antiga. Só envelopes de captação.
CREATE OR REPLACE FUNCTION public.exclusive_capture_witnesses_envelope_ck()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _ex jsonb; _quer text[]; _tem text[];
BEGIN
  IF NEW.capture_id IS NULL OR NEW.origem IS DISTINCT FROM 'captacao' THEN RETURN NEW; END IF;
  PERFORM 1 FROM public.exclusive_captures c WHERE c.id = NEW.capture_id FOR UPDATE;
  _ex := public.exclusive_testemunhas_extras_dados(NEW.capture_id);
  SELECT coalesce(array_agg(encode(sha256(convert_to(e.x->>'email', 'UTF8')), 'hex') ORDER BY e.n), '{}')
    INTO _quer FROM jsonb_array_elements(_ex) WITH ORDINALITY e(x, n);
  SELECT coalesce(array_agg(s.v->>'email_sha256' ORDER BY s.n), '{}')
    INTO _tem FROM jsonb_array_elements(coalesce(NEW.signers, '[]'::jsonb)) WITH ORDINALITY s(v, n)
    WHERE s.v->>'papel' = 'testemunha';
  IF _tem[3:] IS DISTINCT FROM _quer
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(_ex) x WHERE (x->>'ok')::boolean IS NOT TRUE) THEN
    -- Sem nome/e-mail na mensagem; a edge traduz para a tela.
    RAISE EXCEPTION 'testemunhas_mudaram' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.exclusive_capture_witnesses_envelope_ck() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS exclusive_capture_witnesses_envelope_ck ON public.clicksign_envelopes;
CREATE TRIGGER exclusive_capture_witnesses_envelope_ck
  BEFORE INSERT ON public.clicksign_envelopes
  FOR EACH ROW EXECUTE FUNCTION public.exclusive_capture_witnesses_envelope_ck();

COMMIT;
