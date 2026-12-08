-- Rollback de 20270313120000_captacao_testemunhas_extras (t_e0053841).
-- Volta exclusive_testemunhas(uuid) ao corpo EXATO de antes (pg_get_functiondef do banco de teste, idêntico
-- a 20270126120000), apaga as funções novas e a tabela exclusive_capture_witnesses (as extras gravadas
-- somem; envelopes já enviados não são tocados: a Clicksign guarda os signatários).
BEGIN;
DROP TRIGGER IF EXISTS exclusive_capture_witnesses_envelope_ck ON public.clicksign_envelopes;
DROP FUNCTION IF EXISTS public.exclusive_capture_witnesses_envelope_ck();
DROP FUNCTION IF EXISTS public.exclusive_testemunha_candidatos_extra(uuid);
DROP FUNCTION IF EXISTS public.exclusive_testemunha_extra_remover(uuid, uuid);
DROP FUNCTION IF EXISTS public.exclusive_testemunha_extra_adicionar(uuid, uuid, text, text);
DROP FUNCTION IF EXISTS public.exclusive_testemunhas_extras_envio(uuid);
CREATE OR REPLACE FUNCTION public.exclusive_testemunhas(_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  RETURN _r || jsonb_build_object('pode_gerir', _acesso = 'gerir');
END $function$;
REVOKE ALL ON FUNCTION public.exclusive_testemunhas(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exclusive_testemunhas(uuid) TO authenticated;
DROP FUNCTION IF EXISTS public.exclusive_testemunhas_extras_dados(uuid);
DROP FUNCTION IF EXISTS public.exclusive_testemunha_extra_conflito(uuid, jsonb, text, uuid, uuid);
DROP FUNCTION IF EXISTS public.exclusive_testemunhas_extras_evitar(uuid);
DROP TABLE IF EXISTS public.exclusive_capture_witnesses;
DROP FUNCTION IF EXISTS public.exclusive_capture_witnesses_guard();
COMMIT;
