-- Metas 2027 — Corretor × Imobiliária, fatia F1 (cartão t_9c25788e; spec t_5dadbee1 aprovada por Denis em 09/12/2026,
-- tópico 6238). ADITIVA: 2 tabelas novas + 3 funções novas. Não altera tabela, função, policy nem dado existente.
--
-- O que é: a diretoria (e o gestor/TL, só na própria equipe) registra o valor que a IMOBILIÁRIA acredita que cada
-- corretor vai bater, nas 5 colunas (captações, transações, ticket médio, VGV, VGC). O ORIGINAL não é copiado: a tela
-- continua lendo metas_equipe_planos (Meu Plano). Aqui fica só o ajuste e o histórico de quem mudou o quê.
--
-- Quem pode (regra única = metas_equipe_escopo, a mesma de "Metas 2027 · Equipes"):
--   * diretoria (metas_equipe_broker: admin/super_admin desta imobiliária ou super admin da plataforma): todos;
--   * gestor / Team Leader: só quem é da equipe que lidera (metas_equipe_times/escopo);
--   * corretor, só-Locação, outra imobiliária e sem login: 42501 (metas_equipe_times recusa).
--   O papel gravado (diretoria/gestor/tl) é decidido AQUI no servidor, nunca vem do cliente.
-- Tabelas: RLS ligado, nenhum GRANT a anon/authenticated (só service_role). Acesso só pelas 3 funções.
--
-- Rollback: supabase/rollback/20270407120000_metas_corretor_x_imobiliaria.sql (drop das 3 funções e 2 tabelas).
-- Testes:   supabase/tests/metas_quadro.sql (54) e metas_quadro_rollback.sql (ensaio), pelo kit runner-sql.sh v3;
--           metas_quadro_concorrencia.py (4, duas conexões reais).
BEGIN;

-- 1) Ajuste: uma linha por imobiliária + ano + corretor. Coluna NULL = sem ajuste (vale o original). -------------------
CREATE TABLE IF NOT EXISTS public.metas_quadro_ajuste (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  ano integer NOT NULL CHECK (ano BETWEEN 2026 AND 2100),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  captacoes integer CHECK (captacoes BETWEEN 0 AND 1000000),
  transacoes integer CHECK (transacoes BETWEEN 0 AND 1000000),
  ticket numeric(14,2) CHECK (ticket >= 0 AND ticket <= 1e10),
  vgv numeric(16,2) CHECK (vgv >= 0 AND vgv < 1e14),
  vgc numeric(14,2) CHECK (vgc >= 0 AND vgc < 1e12),
  -- true = o valor da coluna veio do recálculo (pode ser refeito/limpo pela regra); false = digitado à mão (fica).
  vgv_recalculado boolean NOT NULL DEFAULT false,
  vgc_recalculado boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_por_papel text NOT NULL CHECK (updated_por_papel IN ('diretoria', 'gestor', 'tl')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT metas_quadro_ajuste_org_ano_user UNIQUE (organization_id, ano, user_id)
);

-- 2) Histórico: 1 linha por campo alterado. Só INSERT pela função; ninguém edita nem apaga. -----------------------------
CREATE TABLE IF NOT EXISTS public.metas_quadro_historico (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  ano integer NOT NULL CHECK (ano BETWEEN 2026 AND 2100),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  campo text NOT NULL CHECK (campo IN ('captacoes', 'transacoes', 'ticket', 'vgv', 'vgc')),
  valor_antes numeric,
  valor_depois numeric,
  por uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  por_papel text NOT NULL CHECK (por_papel IN ('diretoria', 'gestor', 'tl')),
  origem text NOT NULL DEFAULT 'manual' CHECK (origem IN ('manual', 'recalculado')),  -- recalculado = VGV/VGC pela regra
  em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS metas_quadro_historico_org_ano_user
  ON public.metas_quadro_historico (organization_id, ano, user_id, em DESC);

-- Sem acesso direto: o owner (postgres) dá GRANT padrão a anon/authenticated em tabela nova; tira tudo.
ALTER TABLE public.metas_quadro_ajuste ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.metas_quadro_historico ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.metas_quadro_ajuste FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.metas_quadro_historico FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.metas_quadro_ajuste TO service_role;
GRANT ALL ON public.metas_quadro_historico TO service_role;
DROP POLICY IF EXISTS org_isolation ON public.metas_quadro_ajuste;
CREATE POLICY org_isolation ON public.metas_quadro_ajuste AS RESTRICTIVE FOR ALL TO authenticated
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));
DROP POLICY IF EXISTS org_isolation ON public.metas_quadro_historico;
CREATE POLICY org_isolation ON public.metas_quadro_historico AS RESTRICTIVE FOR ALL TO authenticated
  USING (organization_id = (SELECT public.current_org_id()))
  WITH CHECK (organization_id = (SELECT public.current_org_id()));

-- 3) Ler os ajustes das pessoas do escopo (equipe opcional). -----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.metas_quadro_ajustes_ler(_ano integer, _team_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE _org uuid := public.current_org_id(); _uids uuid[];
BEGIN
  -- Permissão SEMPRE antes de ler: metas_equipe_escopo recusa (42501) corretor, só-Locação, sem login e equipe alheia.
  SELECT coalesce(array_agg(e.user_id), '{}') INTO _uids FROM public.metas_equipe_escopo(_team_id) e;
  IF _ano IS NULL OR _ano NOT BETWEEN 2026 AND 2100 THEN RAISE EXCEPTION 'Ano inválido' USING ERRCODE = '22023'; END IF;
  RETURN jsonb_build_object(
    'ano', _ano,
    'ajustes', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'user_id', a.user_id,
               'captacoes', a.captacoes, 'transacoes', a.transacoes, 'ticket', a.ticket, 'vgv', a.vgv, 'vgc', a.vgc,
               'updated_by', a.updated_by, 'updated_by_nome', pr.nome,
               'updated_por_papel', a.updated_por_papel, 'updated_at', a.updated_at)
             ORDER BY a.user_id)
        FROM public.metas_quadro_ajuste a
        LEFT JOIN public.profiles pr ON pr.id = a.updated_by
       WHERE a.organization_id = _org AND a.ano = _ano AND a.user_id = ANY (_uids)), '[]'::jsonb));
END $function$;
REVOKE ALL ON FUNCTION public.metas_quadro_ajustes_ler(integer, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.metas_quadro_ajustes_ler(integer, uuid) TO authenticated, service_role;

-- 4) Ajustar UM campo de UM corretor. _valor NULL = apagar o ajuste (volta ao original). -------------------------------
CREATE OR REPLACE FUNCTION public.metas_quadro_ajustar(_corretor uuid, _ano integer, _campo text, _valor numeric)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  _me uuid := auth.uid();
  _org uuid := public.current_org_id();
  _papel text;
  _novo numeric;
  _antes numeric;
  _a public.metas_quadro_ajuste%ROWTYPE;
  _tr_orig numeric; _vgc_orig numeric; _tk_orig numeric; _tr numeric; _tk numeric; _vgv numeric; _vgc numeric;
  _vgv_rec boolean; _vgc_rec boolean; _agora timestamptz;
BEGIN
  -- Permissão primeiro (nada é validado nem revelado a quem não pode). Alvo tem de estar no escopo de quem chama:
  -- diretoria = qualquer colaborador de venda desta imobiliária; gestor/TL = só a própria equipe.
  IF _corretor IS NULL OR NOT EXISTS (SELECT 1 FROM public.metas_equipe_escopo(NULL) e WHERE e.user_id = _corretor) THEN
    RAISE EXCEPTION 'Sem acesso a este corretor' USING ERRCODE = '42501';
  END IF;
  -- Papel gravado pelo servidor.
  IF public.metas_equipe_broker() THEN
    _papel := 'diretoria';
  ELSIF EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _me AND r.organization_id = _org
                  AND r.role = 'gestor') THEN
    _papel := 'gestor';
  ELSE
    _papel := 'tl';
  END IF;

  IF _ano IS NULL OR _ano NOT BETWEEN 2026 AND 2100 THEN RAISE EXCEPTION 'Ano inválido' USING ERRCODE = '22023'; END IF;
  IF _campo IS NULL OR _campo NOT IN ('captacoes', 'transacoes', 'ticket', 'vgv', 'vgc') THEN
    RAISE EXCEPTION 'Campo inválido' USING ERRCODE = '22023';
  END IF;
  IF _valor IS NOT NULL THEN
    IF _valor < 0 THEN RAISE EXCEPTION 'Valor não pode ser negativo' USING ERRCODE = '22023'; END IF;
    IF _campo IN ('captacoes', 'transacoes') THEN
      IF _valor <> trunc(_valor) THEN RAISE EXCEPTION 'Use um número inteiro' USING ERRCODE = '22023'; END IF;
      IF _valor > 1000000 THEN RAISE EXCEPTION 'Valor acima do limite' USING ERRCODE = '22023'; END IF;
      _novo := _valor;
    ELSE
      _novo := round(_valor, 2);
      IF (_campo = 'ticket' AND _novo > 1e10) OR (_campo = 'vgv' AND _novo >= 1e14)
         OR (_campo = 'vgc' AND _novo >= 1e12) THEN
        RAISE EXCEPTION 'Valor acima do limite' USING ERRCODE = '22023';
      END IF;
    END IF;
  END IF;

  -- Serializa TODAS as gravações do mesmo corretor/ano/imobiliária, inclusive a primeira (quando ainda não existe linha
  -- para FOR UPDATE travar). Só depois disso lê o valor anterior e decide se mudou (revisão 1: NULL→100, 100→200).
  PERFORM pg_advisory_xact_lock(hashtextextended('metas_quadro_ajuste:' || _org::text || ':' || _ano::text || ':'
                                                 || _corretor::text, 0));
  -- Hora real da gravação (depois da espera), não a do início da transação: último autor/data seguem a ordem efetiva.
  _agora := clock_timestamp();

  SELECT * INTO _a FROM public.metas_quadro_ajuste
   WHERE organization_id = _org AND ano = _ano AND user_id = _corretor FOR UPDATE;
  IF FOUND THEN
    _antes := CASE _campo WHEN 'captacoes' THEN _a.captacoes WHEN 'transacoes' THEN _a.transacoes
                          WHEN 'ticket' THEN _a.ticket WHEN 'vgv' THEN _a.vgv ELSE _a.vgc END;
  END IF;

  -- Mesmo valor (inclusive apagar o que já está vazio): não grava nada nem histórico.
  IF _antes IS DISTINCT FROM _novo THEN
    -- Digitado à mão = 'manual' (vgv_recalculado/vgc_recalculado = false). Apagar também volta a false.
    INSERT INTO public.metas_quadro_ajuste AS q (organization_id, ano, user_id, captacoes, transacoes, ticket, vgv, vgc,
                                                 updated_by, updated_por_papel, created_at, updated_at)
    VALUES (_org, _ano, _corretor,
            CASE WHEN _campo = 'captacoes' THEN _novo END, CASE WHEN _campo = 'transacoes' THEN _novo END,
            CASE WHEN _campo = 'ticket' THEN _novo END, CASE WHEN _campo = 'vgv' THEN _novo END,
            CASE WHEN _campo = 'vgc' THEN _novo END, _me, _papel, _agora, _agora)
    ON CONFLICT (organization_id, ano, user_id) DO UPDATE SET
      captacoes = CASE WHEN _campo = 'captacoes' THEN _novo ELSE q.captacoes END,
      transacoes = CASE WHEN _campo = 'transacoes' THEN _novo ELSE q.transacoes END,
      ticket = CASE WHEN _campo = 'ticket' THEN _novo ELSE q.ticket END,
      vgv = CASE WHEN _campo = 'vgv' THEN _novo ELSE q.vgv END,
      vgc = CASE WHEN _campo = 'vgc' THEN _novo ELSE q.vgc END,
      vgv_recalculado = CASE WHEN _campo = 'vgv' THEN false ELSE q.vgv_recalculado END,
      vgc_recalculado = CASE WHEN _campo = 'vgc' THEN false ELSE q.vgc_recalculado END,
      updated_by = _me, updated_por_papel = _papel, updated_at = _agora;
    INSERT INTO public.metas_quadro_historico (organization_id, ano, user_id, campo, valor_antes, valor_depois, por, por_papel,
                                               origem, em)
    VALUES (_org, _ano, _corretor, _campo, _antes, _novo, _me, _papel, 'manual', _agora);

    -- Recálculo automático (Denis 09/12, substitui R5): mesma regra do Meu Plano (regras.ts metaOficialDoPlano):
    --   VGV = (transações ÷ 2) × ticket;  VGC = transações × (VGC original ÷ transações original).
    -- Mexeu em TRANSAÇÕES: recalcula VGV e VGC. Mexeu em TICKET: recalcula VGV. Valor efetivo = ajuste ou original.
    -- ORIGINAL só existe com meta oficial gravada (R7: sem meta oficial o original é "—"). Aí: transações = meta_vendas,
    --   VGC = meta_comissao e ticket = m.ticket (ou d.ticket > 0) das respostas. Plano parcial NÃO dá ticket original.
    -- Regras (iguais para VGV e VGC):
    --   * há conta: VGV = (transações ÷ 2) × ticket (ticket 0 => R$ 0); VGC (só ao mexer em transações, com base
    --     oficial) = transações × (VGC original ÷ transações original). O resultado substitui o valor atual.
    --   * conta com o MESMO valor do digitado à mão (revisão 2): nada muda, nem a origem, nem o histórico; o valor
    --     continua 'manual' e não será apagado se a base sumir depois.
    --   * sem conta (os ajustes de transações/ticket voltaram ao original, ou a conta ficou impossível): o valor que
    --     era RECALCULADO fica obsoleto e volta ao original (NULL); o valor digitado à mão FICA.
    -- VGV/VGC seguem editáveis à mão depois (vale o último digitado). Histórico marca origem 'recalculado'.
    IF _campo IN ('transacoes', 'ticket') THEN
      SELECT * INTO _a FROM public.metas_quadro_ajuste WHERE organization_id = _org AND ano = _ano AND user_id = _corretor;
      SELECT public.metas_num(cp.meta_oficial -> 'meta_vendas'), public.metas_num(cp.meta_oficial -> 'meta_comissao'),
             coalesce(public.metas_num(cp.respostas -> 'm.ticket'),
                      CASE WHEN public.metas_num(cp.respostas -> 'd.ticket') > 0
                           THEN public.metas_num(cp.respostas -> 'd.ticket') END)
        INTO _tr_orig, _vgc_orig, _tk_orig
        FROM public.carreira_plano cp
       WHERE cp.organization_id = _org AND cp.user_id = _corretor AND cp.ano = _ano
         AND jsonb_typeof(cp.meta_oficial) = 'object' AND public.metas_num(cp.meta_oficial -> 'meta_vendas') IS NOT NULL;
      IF NOT FOUND THEN _tr_orig := NULL; _vgc_orig := NULL; _tk_orig := NULL; END IF;
      _tr := coalesce(_a.transacoes, _tr_orig);
      _tk := coalesce(_a.ticket, _tk_orig);
      _vgv := _a.vgv; _vgv_rec := _a.vgv_recalculado;
      _vgc := _a.vgc; _vgc_rec := _a.vgc_recalculado;
      IF (_a.transacoes IS NOT NULL OR _a.ticket IS NOT NULL) AND _tr IS NOT NULL AND _tk IS NOT NULL THEN
        _vgv := round((_tr / 2) * _tk, 2);
        -- Mesmo valor do digitado à mão: continua manual (não troca a origem sem histórico).
        _vgv_rec := NOT (_vgv IS NOT DISTINCT FROM _a.vgv AND NOT _a.vgv_recalculado);
      ELSIF _vgv_rec THEN
        _vgv := NULL; _vgv_rec := false;     -- derivado obsoleto volta ao original; manual fica
      END IF;
      IF _campo = 'transacoes' THEN
        IF _a.transacoes IS NOT NULL AND _tr_orig > 0 AND _vgc_orig IS NOT NULL THEN
          _vgc := round(_tr * (_vgc_orig / _tr_orig), 2);
          _vgc_rec := NOT (_vgc IS NOT DISTINCT FROM _a.vgc AND NOT _a.vgc_recalculado);
        ELSIF _vgc_rec THEN
          _vgc := NULL; _vgc_rec := false;
        END IF;
      END IF;
      IF _vgv >= 1e14 OR _vgc >= 1e12 THEN
        RAISE EXCEPTION 'Valor recalculado acima do limite' USING ERRCODE = '22023';
      END IF;
      IF _vgv IS DISTINCT FROM _a.vgv OR _vgv_rec IS DISTINCT FROM _a.vgv_recalculado THEN
        UPDATE public.metas_quadro_ajuste SET vgv = _vgv, vgv_recalculado = _vgv_rec WHERE id = _a.id;
      END IF;
      IF _vgv IS DISTINCT FROM _a.vgv THEN
        INSERT INTO public.metas_quadro_historico (organization_id, ano, user_id, campo, valor_antes, valor_depois, por,
                                                   por_papel, origem, em)
        VALUES (_org, _ano, _corretor, 'vgv', _a.vgv, _vgv, _me, _papel, 'recalculado', _agora);
      END IF;
      IF _vgc IS DISTINCT FROM _a.vgc OR _vgc_rec IS DISTINCT FROM _a.vgc_recalculado THEN
        UPDATE public.metas_quadro_ajuste SET vgc = _vgc, vgc_recalculado = _vgc_rec WHERE id = _a.id;
      END IF;
      IF _vgc IS DISTINCT FROM _a.vgc THEN
        INSERT INTO public.metas_quadro_historico (organization_id, ano, user_id, campo, valor_antes, valor_depois, por,
                                                   por_papel, origem, em)
        VALUES (_org, _ano, _corretor, 'vgc', _a.vgc, _vgc, _me, _papel, 'recalculado', _agora);
      END IF;
    END IF;
  END IF;

  SELECT * INTO _a FROM public.metas_quadro_ajuste WHERE organization_id = _org AND ano = _ano AND user_id = _corretor;
  RETURN jsonb_build_object(
    'user_id', _corretor, 'ano', _ano, 'campo', _campo, 'valor', _novo, 'alterado', _antes IS DISTINCT FROM _novo,
    'captacoes', _a.captacoes, 'transacoes', _a.transacoes, 'ticket', _a.ticket, 'vgv', _a.vgv, 'vgc', _a.vgc,
    'updated_by', _a.updated_by, 'updated_por_papel', _a.updated_por_papel, 'updated_at', _a.updated_at);
END $function$;
REVOKE ALL ON FUNCTION public.metas_quadro_ajustar(uuid, integer, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.metas_quadro_ajustar(uuid, integer, text, numeric) TO authenticated, service_role;

-- 5) Histórico (quem, quando, antes → depois) das pessoas do escopo; últimos 200. ---------------------------------------
CREATE OR REPLACE FUNCTION public.metas_quadro_historico_ler(_ano integer, _corretor uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE _org uuid := public.current_org_id(); _uids uuid[];
BEGIN
  SELECT coalesce(array_agg(e.user_id), '{}') INTO _uids FROM public.metas_equipe_escopo(NULL) e;
  IF _corretor IS NOT NULL AND NOT (_corretor = ANY (_uids)) THEN
    RAISE EXCEPTION 'Sem acesso a este corretor' USING ERRCODE = '42501';
  END IF;
  IF _ano IS NULL OR _ano NOT BETWEEN 2026 AND 2100 THEN RAISE EXCEPTION 'Ano inválido' USING ERRCODE = '22023'; END IF;
  RETURN jsonb_build_object(
    'ano', _ano,
    'itens', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'user_id', h.user_id, 'campo', h.campo, 'valor_antes', h.valor_antes, 'valor_depois', h.valor_depois,
               'por', h.por, 'por_nome', h.por_nome, 'por_papel', h.por_papel, 'origem', h.origem,
               'em', h.em)
             ORDER BY h.em DESC, h.id DESC)
        FROM (SELECT x.*, pr.nome AS por_nome
                FROM public.metas_quadro_historico x
                LEFT JOIN public.profiles pr ON pr.id = x.por
               WHERE x.organization_id = _org AND x.ano = _ano AND x.user_id = ANY (_uids)
                 AND (_corretor IS NULL OR x.user_id = _corretor)
               ORDER BY x.em DESC, x.id DESC
               LIMIT 200) h), '[]'::jsonb));
END $function$;
REVOKE ALL ON FUNCTION public.metas_quadro_historico_ler(integer, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.metas_quadro_historico_ler(integer, uuid) TO authenticated, service_role;

COMMIT;
