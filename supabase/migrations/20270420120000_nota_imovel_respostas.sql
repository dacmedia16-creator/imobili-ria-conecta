-- Nota do imóvel — F2 (SPEC t_cdf9952f §5 D2/D3, §6-F2; cartão t_2274a578).
-- Respostas do corretor para T3 (posição do preço, 1–5) e T5 (posicionamento, 1–4), 1 linha por captação.
-- Só CREATE: tabela nova, policy de leitura e função de gravar. Nenhum UPDATE/DELETE/ALTER em tabela existente,
-- nenhum gatilho em tabela existente, nenhuma linha criada.
-- Leitura: quem vê a captação (exclusive_can_view: captor, admin/super_admin, gestor/TL líder do captor) na org atual.
-- Escrita: só pela função nota_imovel_responder, e só captor, admin ou super_admin (gestor/TL não grava).
-- A organization_id vem SEMPRE da captação, nunca de quem chama.
-- Rollback: docs/sql/rollback/20270420120000_nota_imovel_respostas.rollback.sql
BEGIN;

CREATE TABLE public.nota_imovel_respostas (
  capture_id        uuid PRIMARY KEY,
  organization_id   uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  t3_posicao_preco  smallint CHECK (t3_posicao_preco BETWEEN 1 AND 5),
  t3_em             timestamptz,
  t5_posicionamento smallint CHECK (t5_posicionamento BETWEEN 1 AND 4),
  t5_em             timestamptz,
  respondido_por    uuid NOT NULL,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT nota_imovel_respostas_cap_fk FOREIGN KEY (capture_id, organization_id)
    REFERENCES public.exclusive_captures(id, organization_id) ON DELETE CASCADE
);
ALTER TABLE public.nota_imovel_respostas ENABLE ROW LEVEL SECURITY;
-- O Supabase dá ALL em tabela nova para anon/authenticated por privilégio padrão: tira tudo e devolve só a leitura.
REVOKE ALL ON public.nota_imovel_respostas FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.nota_imovel_respostas TO authenticated;   -- sem INSERT/UPDATE/DELETE
CREATE POLICY nota_imovel_respostas_ler ON public.nota_imovel_respostas FOR SELECT TO authenticated
  USING (organization_id = public.current_org_id() AND public.exclusive_can_view(capture_id, auth.uid()));

CREATE FUNCTION public.nota_imovel_responder(_capture uuid, _t3 smallint DEFAULT NULL, _t5 smallint DEFAULT NULL)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _org uuid;
  _c record;
  _agora timestamptz := now();
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'Faça login para responder' USING ERRCODE = '42501';
  END IF;
  _org := public.current_org_id();
  SELECT c.id, c.organization_id, c.captor_id, c.status, c.archived_at, c.discarded_at
    INTO _c FROM public.exclusive_captures c WHERE c.id = _capture;
  IF NOT FOUND OR _org IS NULL OR _c.organization_id IS DISTINCT FROM _org
     OR NOT coalesce(public.exclusive_can_view(_capture, _uid), false) THEN
    RAISE EXCEPTION 'Captação não disponível' USING ERRCODE = '42501';
  END IF;
  -- Só o corretor dono, o admin ou o super_admin respondem. Gestor e team leader só leem.
  IF NOT (_c.captor_id = _uid
          OR coalesce(public.has_any_role(_uid, ARRAY['admin','super_admin']::public.app_role[]), false)) THEN
    RAISE EXCEPTION 'Só o corretor da captação ou o admin responde' USING ERRCODE = '42501';
  END IF;
  IF _c.status <> 'aprovada' OR _c.archived_at IS NOT NULL OR _c.discarded_at IS NOT NULL THEN
    RAISE EXCEPTION 'A nota só vale para captação aprovada e ativa' USING ERRCODE = '55000';
  END IF;
  IF _t3 IS NULL AND _t5 IS NULL THEN
    RAISE EXCEPTION 'Escolha uma resposta' USING ERRCODE = '22023';
  END IF;
  IF _t3 IS NOT NULL AND _t3 NOT BETWEEN 1 AND 5 THEN
    RAISE EXCEPTION 'Resposta de preço inválida (vale de 1 a 5)' USING ERRCODE = '22023';
  END IF;
  IF _t5 IS NOT NULL AND _t5 NOT BETWEEN 1 AND 4 THEN
    RAISE EXCEPTION 'Resposta de posicionamento inválida (vale de 1 a 4)' USING ERRCODE = '22023';
  END IF;

  -- NULL = "não mexer naquele campo": só o campo enviado e o respectivo _em mudam.
  INSERT INTO public.nota_imovel_respostas AS r
    (capture_id, organization_id, t3_posicao_preco, t3_em, t5_posicionamento, t5_em, respondido_por, updated_at)
  VALUES (_c.id, _c.organization_id,
          _t3, CASE WHEN _t3 IS NOT NULL THEN _agora END,
          _t5, CASE WHEN _t5 IS NOT NULL THEN _agora END,
          _uid, _agora)
  ON CONFLICT (capture_id) DO UPDATE SET
    t3_posicao_preco  = CASE WHEN _t3 IS NOT NULL THEN _t3 ELSE r.t3_posicao_preco END,
    t3_em             = CASE WHEN _t3 IS NOT NULL THEN _agora ELSE r.t3_em END,
    t5_posicionamento = CASE WHEN _t5 IS NOT NULL THEN _t5 ELSE r.t5_posicionamento END,
    t5_em             = CASE WHEN _t5 IS NOT NULL THEN _agora ELSE r.t5_em END,
    respondido_por    = _uid,
    updated_at        = _agora;
END
$function$;

REVOKE ALL ON FUNCTION public.nota_imovel_responder(uuid, smallint, smallint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nota_imovel_responder(uuid, smallint, smallint) TO authenticated;

COMMIT;
