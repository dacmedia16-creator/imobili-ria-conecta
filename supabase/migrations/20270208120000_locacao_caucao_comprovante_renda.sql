-- Locação — CAUÇÃO: comprovante de renda do locatário na pré-análise (3 últimos holerites OU 3 últimos extratos
-- bancários). Pedido de Denis em 03/12/2026, tópico 6238. Cartão t_e5abad95.
-- CONSTRUÇÃO EM TESTE: aplicar em produção só com o "pode publicar" de Denis.
--
-- Rollback: supabase/rollback/20270208120000_locacao_caucao_comprovante_renda.sql
-- Teste:    supabase/tests/run-locacao-caucao-renda.sh (homologação, transação desfeita; nunca produção).
--
-- O que muda:
--  * Na garantia CAUÇÃO, o envio da pré-análise à gestora passa a exigir o comprovante de renda do locatário: o tipo
--    ("holerites" ou "extratos", coluna locacoes.pre_renda_tipo) e de 1 a 3 arquivos (PDF ou imagem). Aviso do que
--    falta: "comprovante de renda (holerites ou extratos)", logo depois dos dados do locatário.
--  * Os arquivos são documentos do item de renda do locatário da Documentação (o mesmo item que o checklist já cobra;
--    locacao_docs_grupo garante esse item no locatário PF). Assim o locatário não precisa mandar de novo depois.
--    Locatário PJ (decisão de Denis 03/12): também exige, com "extratos" (3 últimos extratos bancários da empresa) ou
--    "balanco_dre" (Balanço/DRE). Item: o primeiro da lista PJ com renda/extrato/faturamento/balanço no nome; sem
--    nenhum, "Comprovante de renda da empresa locatária". Aviso: "comprovante de renda da empresa (extratos ou balanço/DRE)".
--  * Dois modos, como a matrícula do fiador: o corretor anexa na tela, ou o locatário anexa pelo link da pré-análise
--    (pasta pre-locatario/, mesmo bucket privado, mesmo hash do token, mesmo limite por IP). Ao enviar o link, os
--    arquivos viram documentos da Documentação e o tipo escolhido vai para a locação (só se o corretor não escolheu).
--  * Locações que já foram enviadas à gestora antes desta mudança (ou que já passaram da pré-análise) ficam
--    DISPENSADAS (locacoes.pre_renda_dispensada = true): se voltarem para a pré-análise, nada novo trava.
--  * Fiador, seguro-fiança e as demais garantias: sem mudança.
-- Funções redefinidas (o rollback devolve o texto exato que estava no ar em 03/12/2026, conferido por md5):
--   locacao_pre_faltando, locacao_salvar_pre, locacao_documento_preparar, locacao_documento_registrar,
--   locacao_documento_remover, locacao_pre_links_lista, locacao_pre_link_ler, locacao_pre_link_salvar,
--   locacao_pre_link_preparar, locacao_pre_link_registrar, locacao_pre_link_enviar.
BEGIN;
SELECT set_config('lock_timeout', '5s', true);

-- 1) Colunas novas ---------------------------------------------------------------------------------------------------
ALTER TABLE public.locacoes
  ADD COLUMN pre_renda_tipo text CONSTRAINT locacoes_pre_renda_tipo_check CHECK (pre_renda_tipo IN ('holerites', 'extratos', 'balanco_dre')),
  ADD COLUMN pre_renda_dispensada boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.locacoes.pre_renda_tipo IS
  'Caução, pré-análise: comprovante de renda do locatário escolhido (PF: holerites ou extratos; PJ: extratos da empresa ou balanco_dre = Balanço/DRE).';
COMMENT ON COLUMN public.locacoes.pre_renda_dispensada IS
  'true = locação enviada à gestora antes da exigência do comprovante de renda na caução (t_e5abad95): não trava.';

-- Já enviadas à gestora (evento gravado por locacao_enviar_pre) ou já além da pré-análise: dispensadas.
UPDATE public.locacoes l SET pre_renda_dispensada = true
 WHERE etapa <> 'pre_analise' OR EXISTS (SELECT 1 FROM public.locacao_eventos e
   WHERE e.locacao_id = l.id AND e.descricao = 'Pré-análise enviada à gestora');

-- 2) Regras internas (sem grant ao navegador) --------------------------------------------------------------------------
-- Item de renda do locatário (mesma lista do checklist; primeiro item obrigatório com "renda" no nome; PJ aceita também
-- extrato/faturamento/balanço e, sem nenhum, usa o item fixo da empresa). Espelho de itemRendaLocatario() em src/lib/locacao.ts.
CREATE FUNCTION public.locacao_pre_item_renda(_l public.locacoes) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce((SELECT x FROM unnest(public.locacao_docs_grupo(_l.organization_id,
      CASE WHEN _l.ficha->>'locatario_pessoa' = 'pj' THEN 'locatario_pj' ELSE 'locatario' END)) WITH ORDINALITY t(x, n)
   WHERE x ~* CASE WHEN _l.ficha->>'locatario_pessoa' = 'pj' THEN 'renda|extrato|faturamento|balan[çc]o' ELSE 'renda' END
     AND NOT public.locacao_doc_opcional(x) ORDER BY n LIMIT 1),
    CASE WHEN _l.ficha->>'locatario_pessoa' = 'pj' THEN 'Comprovante de renda da empresa locatária' END)
$$;

-- Tipo válido para a pessoa do locatário: PF = holerites/extratos; PJ = extratos/balanco_dre.
CREATE FUNCTION public.locacao_pre_renda_tipo_ok(_l public.locacoes, _t text) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT coalesce(_t = ANY (CASE WHEN _l.ficha->>'locatario_pessoa' = 'pj' THEN ARRAY['extratos', 'balanco_dre']
                                 ELSE ARRAY['holerites', 'extratos'] END), false)
$$;

-- Aviso do que falta, conforme a pessoa do locatário.
CREATE FUNCTION public.locacao_pre_renda_msg(_l public.locacoes) RETURNS text
LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT CASE WHEN _l.ficha->>'locatario_pessoa' = 'pj' THEN 'comprovante de renda da empresa (extratos ou balanço/DRE)'
              ELSE 'comprovante de renda (holerites ou extratos)' END
$$;

-- Caução, não dispensada e com item de renda na lista: o comprovante entra na pré-análise.
CREATE FUNCTION public.locacao_pre_exige_renda(_l public.locacoes) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT _l.garantia = 'caucao' AND NOT coalesce(_l.pre_renda_dispensada, false) AND public.locacao_pre_item_renda(_l) IS NOT NULL
$$;

-- Comprovante completo do lado do corretor: tipo válido para a pessoa + pelo menos 1 arquivo ativo no item.
CREATE FUNCTION public.locacao_pre_renda_completa(_l public.locacoes) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT public.locacao_pre_renda_tipo_ok(_l, _l.pre_renda_tipo) AND EXISTS (SELECT 1 FROM public.locacao_documentos d
    WHERE d.locacao_id = _l.id AND d.removido_em IS NULL AND d.item = public.locacao_pre_item_renda(_l))
$$;

-- Arquivos ativos no item de renda (limite de 3 na pré-análise, também pelo link).
CREATE FUNCTION public.locacao_pre_renda_ativos(_l public.locacoes) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT count(*)::integer FROM public.locacao_documentos d
   WHERE d.locacao_id = _l.id AND d.removido_em IS NULL AND d.item = public.locacao_pre_item_renda(_l)
$$;

REVOKE ALL ON FUNCTION public.locacao_pre_item_renda(public.locacoes), public.locacao_pre_exige_renda(public.locacoes)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.locacao_pre_renda_completa(public.locacoes) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.locacao_pre_renda_ativos(public.locacoes) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.locacao_pre_renda_tipo_ok(public.locacoes, text), public.locacao_pre_renda_msg(public.locacoes)
  FROM PUBLIC, anon, authenticated;

-- 3) O que falta para enviar à gestora: + comprovante de renda na caução ------------------------------------------------
CREATE OR REPLACE FUNCTION public.locacao_pre_faltando(_l public.locacoes)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE _f text[] := ARRAY[]::text[];
BEGIN
  -- t_8f09d406: tipo do imóvel (condomínio, casa de rua ou comercial).
  IF _l.imovel_tipo IS NULL THEN _f := array_append(_f, 'tipo do imóvel'); END IF;
  IF coalesce(_l.ficha->>'cep', '') !~ '^[0-9]{5}-?[0-9]{3}$' THEN _f := array_append(_f, 'CEP'); END IF;
  IF length(btrim(coalesce(_l.endereco, ''))) < 8 THEN _f := array_append(_f, 'endereço do imóvel'); END IF;
  IF _l.aluguel IS NULL THEN _f := array_append(_f, 'aluguel'); END IF;
  _f := _f || public.locacao_pre_parte_faltando('locatario', _l.garantia, _l.candidato);
  -- t_e5abad95: caução pede o comprovante de renda (tipo + 1 a 3 arquivos); PJ com texto da empresa.
  IF public.locacao_pre_exige_renda(_l) AND NOT public.locacao_pre_renda_completa(_l) THEN
    _f := array_append(_f, public.locacao_pre_renda_msg(_l));
  END IF;
  _f := _f || public.locacao_pre_parte_faltando('fiador', _l.garantia, _l.ficha->'fiador');
  IF _l.garantia = 'outras' AND length(btrim(coalesce(_l.ficha->>'garantia_outra', ''))) < 3 THEN
    _f := array_append(_f, 'observação da garantia');
  END IF;
  RETURN _f;
END $function$;

-- 4) Corretor grava o tipo do comprovante (chave nova "pre_renda_tipo") ------------------------------------------------
CREATE OR REPLACE FUNCTION public.locacao_salvar_pre(_id uuid, _dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _l public.locacoes := public.locacao_pega(_id); _cand jsonb; _ficha jsonb; _cap uuid; _sem boolean;
  _antes boolean := _l.sem_administracao;
BEGIN
  PERFORM public.locacao_exige(_l, ARRAY['pre_analise'], 'corretor');
  IF _dados IS NULL OR jsonb_typeof(_dados) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(_dados) k WHERE k NOT IN
     ('candidato', 'endereco', 'tipo', 'garantia', 'aluguel', 'condominio', 'iptu', 'taxa_adm', 'parceria', 'ficha', 'captador_id',
      'sem_administracao', 'pre_renda_tipo')) THEN
    RAISE EXCEPTION 'Campos inválidos' USING ERRCODE = '22023';
  END IF;
  -- t_e5abad95: comprovante de renda da caução ("" ou null = limpar).
  IF _dados ? 'pre_renda_tipo' AND jsonb_typeof(_dados->'pre_renda_tipo') <> 'null'
     AND coalesce(_dados->>'pre_renda_tipo', '') NOT IN ('', 'holerites', 'extratos', 'balanco_dre') THEN
    RAISE EXCEPTION 'Tipo de comprovante de renda inválido' USING ERRCODE = '22023';
  END IF;
  _cand := coalesce(_dados->'candidato', _l.candidato);
  IF jsonb_typeof(_cand) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_each(_cand) e
     WHERE e.key NOT IN ('cpf', 'nome', 'nascimento', 'telefone', 'email', 'renda') OR jsonb_typeof(e.value) NOT IN ('string', 'null')
        OR length(coalesce(e.value #>> '{}', '')) > 200
        OR (e.key = 'renda' AND coalesce(e.value #>> '{}', '') <> '' AND NOT public.locacao_renda_ok(e.value #>> '{}'))) THEN
    RAISE EXCEPTION 'Dados do candidato inválidos' USING ERRCODE = '22023';
  END IF;
  _ficha := CASE WHEN _dados ? 'ficha' THEN _dados->'ficha' ELSE _l.ficha END;
  IF NOT public.locacao_ficha_ok(_ficha) THEN
    RAISE EXCEPTION 'Dados da ficha inválidos' USING ERRCODE = '22023';
  END IF;
  _ficha := jsonb_strip_nulls(_ficha);
  IF _dados ? 'captador_id' THEN
    _cap := nullif(_dados->>'captador_id', '')::uuid;
    IF _cap IS NOT NULL AND NOT public.locacao_membro_ativo(_cap, _l.organization_id) THEN
      RAISE EXCEPTION 'Captador não pertence a esta imobiliária.' USING ERRCODE = '42501';
    END IF;
  ELSE
    _cap := _l.captador_id;
  END IF;
  -- t_ec2962bd: sem administração grava taxa 0 explícita; voltando para "com" sem taxa informada, 10%.
  _sem := CASE WHEN _dados ? 'sem_administracao' THEN coalesce((_dados->>'sem_administracao')::boolean, false)
               ELSE _l.sem_administracao END;
  UPDATE public.locacoes SET candidato = _cand,
    endereco = CASE WHEN _dados ? 'endereco' THEN nullif(btrim(_dados->>'endereco'), '') ELSE endereco END,
    tipo = coalesce(_dados->>'tipo', tipo), garantia = coalesce(_dados->>'garantia', garantia),
    aluguel = CASE WHEN _dados ? 'aluguel' THEN nullif((_dados->>'aluguel')::numeric, 0) ELSE aluguel END,
    condominio = coalesce((_dados->>'condominio')::numeric, condominio), iptu = coalesce((_dados->>'iptu')::numeric, iptu),
    taxa_adm = CASE WHEN _sem THEN 0
                    ELSE coalesce((_dados->>'taxa_adm')::numeric, CASE WHEN sem_administracao THEN 10 ELSE taxa_adm END) END,
    sem_administracao = _sem, parceria = coalesce((_dados->>'parceria')::boolean, parceria),
    pre_renda_tipo = CASE WHEN _dados ? 'pre_renda_tipo' THEN nullif(_dados->>'pre_renda_tipo', '') ELSE pre_renda_tipo END,
    ficha = _ficha, captador_id = _cap, atualizado_em = now()
   WHERE id = _id RETURNING * INTO _l;
  IF _l.sem_administracao IS DISTINCT FROM _antes THEN
    PERFORM public.locacao_evento(_l, 'corretor', CASE WHEN _l.sem_administracao
      THEN 'Marcada sem administração (intermediação: 1 aluguel)' ELSE 'Marcada com administração (taxa '
        || trim(to_char(_l.taxa_adm, 'FM990.99')) || '%)' END);
  END IF;
  RETURN jsonb_build_object('ok', true);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR check_violation THEN
  RAISE EXCEPTION 'Valor inválido na pré-análise' USING ERRCODE = '22023';
END $function$;

-- 5) Anexos na pré-análise: matrícula do fiador (opcional) + comprovante de renda da caução (1 a 3) ------------------
CREATE OR REPLACE FUNCTION public.locacao_documento_preparar(_id uuid, _item text, _ext text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _l public.locacoes := public.locacao_pega(_id);
BEGIN
  PERFORM public.locacao_exige(_l, ARRAY['documentacao', 'minuta', 'pre_analise'], 'corretor');
  IF _item IS NULL OR NOT (CASE WHEN _l.etapa = 'pre_analise'
       THEN _item IS NOT DISTINCT FROM public.locacao_pre_item_matricula(_l)
         OR (public.locacao_pre_exige_renda(_l) AND _item IS NOT DISTINCT FROM public.locacao_pre_item_renda(_l))
       ELSE _item = ANY (public.locacao_checklist_l(_l)) END) THEN
    RAISE EXCEPTION 'Documento fora da lista desta garantia.' USING ERRCODE = '22023';
  END IF;
  IF _l.etapa = 'pre_analise' AND _item IS NOT DISTINCT FROM public.locacao_pre_item_renda(_l)
     AND (SELECT count(*) FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.item = _item AND d.removido_em IS NULL) >= 3 THEN
    RAISE EXCEPTION 'Limite de 3 arquivos do comprovante de renda.' USING ERRCODE = '22023';
  END IF;
  IF _ext IS NULL OR _ext NOT IN ('pdf', 'jpg', 'jpeg', 'png', 'webp') THEN
    RAISE EXCEPTION 'Tipo de arquivo não aceito (PDF ou imagem).' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('path', _l.organization_id::text || '/' || _l.id::text || '/' || gen_random_uuid()::text || '.' || _ext);
END $function$;

CREATE OR REPLACE FUNCTION public.locacao_documento_registrar(_id uuid, _item text, _path text, _nome text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _l public.locacoes := public.locacao_pega(_id); _d uuid;
BEGIN
  PERFORM public.locacao_exige(_l, ARRAY['documentacao', 'minuta', 'pre_analise'], 'corretor');
  IF _item IS NULL OR NOT (CASE WHEN _l.etapa = 'pre_analise'
       THEN _item IS NOT DISTINCT FROM public.locacao_pre_item_matricula(_l)
         OR (public.locacao_pre_exige_renda(_l) AND _item IS NOT DISTINCT FROM public.locacao_pre_item_renda(_l))
       ELSE _item = ANY (public.locacao_checklist_l(_l)) END) THEN
    RAISE EXCEPTION 'Documento fora da lista desta garantia.' USING ERRCODE = '22023';
  END IF;
  IF _l.etapa = 'pre_analise' AND _item IS NOT DISTINCT FROM public.locacao_pre_item_renda(_l)
     AND (SELECT count(*) FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.item = _item AND d.removido_em IS NULL) >= 3 THEN
    RAISE EXCEPTION 'Limite de 3 arquivos do comprovante de renda.' USING ERRCODE = '22023';
  END IF;
  IF _path IS NULL OR _path !~ ('^' || _l.organization_id::text || '/' || _l.id::text || '/[0-9a-f-]{36}[.](pdf|jpg|jpeg|png|webp)$')
     OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'locacao-documentos' AND o.name = _path) THEN
    RAISE EXCEPTION 'Arquivo não encontrado.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.locacao_documentos WHERE storage_path = _path) THEN
    RAISE EXCEPTION 'Arquivo já registrado.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.locacao_documentos (organization_id, locacao_id, item, storage_path, nome_arquivo, enviado_por)
  VALUES (_l.organization_id, _l.id, _item, _path, left(coalesce(nullif(btrim(_nome), ''), 'arquivo'), 200), auth.uid())
  RETURNING id INTO _d;
  PERFORM public.locacao_evento(_l, 'corretor', 'Documento anexado: ' || _item);
  PERFORM public.locacao_docs_situacao(_l.id);
  RETURN jsonb_build_object('id', _d);
END $function$;

CREATE OR REPLACE FUNCTION public.locacao_documento_remover(_doc uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _d public.locacao_documentos; _l public.locacoes;
BEGIN
  SELECT * INTO _d FROM public.locacao_documentos WHERE id = _doc AND removido_em IS NULL;
  IF _d.id IS NULL THEN RAISE EXCEPTION 'Documento não encontrado.' USING ERRCODE = '22023'; END IF;
  _l := public.locacao_pega(_d.locacao_id);
  IF _l.etapa = 'pre_analise' AND (_d.item IS NOT DISTINCT FROM public.locacao_pre_item_matricula(_l)
       OR _d.item IS NOT DISTINCT FROM public.locacao_pre_item_renda(_l)) THEN
    PERFORM public.locacao_exige(_l, ARRAY['pre_analise'], 'corretor');
  ELSE
    PERFORM public.locacao_exige(_l, ARRAY['documentacao'], 'corretor');
  END IF;
  UPDATE public.locacao_documentos SET removido_em = now() WHERE id = _doc;
  PERFORM public.locacao_evento(_l, 'corretor', 'Documento removido: ' || _d.item);
  PERFORM public.locacao_docs_situacao(_l.id);
  RETURN true;
END $function$;

-- 6) Link do cliente: o locatário escolhe o tipo e anexa (só na caução) ----------------------------------------------
CREATE OR REPLACE FUNCTION public.locacao_pre_links_lista(_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _l public.locacoes;
BEGIN
  SELECT * INTO _l FROM public.locacoes WHERE id = _id AND organization_id = public.locacao_ctx();
  IF _l.id IS NULL OR NOT public.locacao_pode_ver(_l) THEN
    RAISE EXCEPTION 'Sem acesso a esta locação.' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('modo', coalesce((SELECT modo FROM public.locacao_pre_modos WHERE locacao_id = _id), 'corretor'),
    'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('parte', parte, 'status', status,
      'expira_em', expira_em, 'enviado_em', enviado_em, 'dados', dados,
      'arquivos', (SELECT coalesce(jsonb_agg(jsonb_build_object('item', CASE WHEN k.parte = 'fiador'
          THEN 'Matrícula (anexo opcional)' ELSE 'Comprovante de renda' END, 'nome', a.nome)), '[]'::jsonb)
        FROM public.locacao_pre_link_arquivos a WHERE a.link_id = k.id AND a.registrado_em IS NOT NULL)) ORDER BY parte), '[]'::jsonb)
      FROM public.locacao_pre_links k WHERE locacao_id = _id));
END $function$;

CREATE OR REPLACE FUNCTION public.locacao_pre_link_ler(_token text, _ip_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _k public.locacao_pre_links; _l public.locacoes;
BEGIN
  _k := public.locacao_pre_link_validar(_token, _ip_hash);
  IF _k.id IS NULL THEN RETURN jsonb_build_object('ok', false); END IF;
  SELECT * INTO _l FROM public.locacoes WHERE id = _k.locacao_id AND organization_id = _k.organization_id;
  RETURN jsonb_build_object('ok', true, 'parte', _k.parte, 'status', _k.status, 'dados', _k.dados,
    'expira_em', _k.expira_em, 'garantia', _l.garantia,
    'pede_renda', _k.parte = 'fiador' OR _l.garantia IN ('caucao', 'fiador'),
    'anexo_matricula', _k.parte = 'fiador' AND public.locacao_pre_item_matricula(_l) IS NOT NULL,
    -- t_e5abad95: caução, e o corretor ainda não completou o comprovante pela tela dele.
    'pede_comprovante_renda', _k.parte = 'locatario' AND public.locacao_pre_exige_renda(_l)
      AND NOT public.locacao_pre_renda_completa(_l),
    -- PJ: opções da empresa (extratos ou balanço/DRE).
    'locatario_pj', _l.ficha->>'locatario_pessoa' = 'pj',
    'arquivos', (SELECT coalesce(jsonb_agg(a.nome ORDER BY a.registrado_em), '[]'::jsonb)
      FROM public.locacao_pre_link_arquivos a WHERE a.link_id = _k.id AND a.registrado_em IS NOT NULL));
END $function$;

CREATE OR REPLACE FUNCTION public.locacao_pre_link_salvar(_token text, _ip_hash text, _dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _k public.locacao_pre_links; _e record; _v text;
BEGIN
  _k := public.locacao_pre_link_validar(_token, _ip_hash, true);
  IF _k.id IS NULL OR _dados IS NULL OR jsonb_typeof(_dados) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(_dados)) > 10 THEN
    RETURN jsonb_build_object('ok', false);
  END IF;
  FOR _e IN SELECT key, value FROM jsonb_each(_dados) LOOP
    IF jsonb_typeof(_e.value) <> 'string' OR NOT (_e.key = ANY (CASE _k.parte
         WHEN 'locatario' THEN ARRAY['cpf', 'nome', 'nascimento', 'telefone', 'email', 'renda', 'renda_tipo']
         ELSE ARRAY['nome', 'cpf', 'renda', 'matricula'] END)) THEN
      RETURN jsonb_build_object('ok', false);
    END IF;
    _v := btrim(_e.value #>> '{}');
    IF length(_v) > 200 OR (_v <> '' AND ((_e.key = 'renda' AND NOT public.locacao_renda_ok(_v))
        OR (_e.key = 'nascimento' AND NOT public.locacao_data_ok(_v))
        OR (_e.key = 'renda_tipo' AND _v NOT IN ('holerites', 'extratos', 'balanco_dre')))) THEN
      RETURN jsonb_build_object('ok', false);
    END IF;
  END LOOP;
  UPDATE public.locacao_pre_links SET dados = dados || _dados, status = 'em_preenchimento'
    WHERE id = _k.id AND status <> 'enviado';
  RETURN jsonb_build_object('ok', true);
END $function$;

-- Upload pelo link: fiador = matrícula (até 5 tentativas, como antes); locatário = comprovante de renda da caução
-- (até 3 arquivos registrados, no máximo 10 tentativas). Caminho dentro da pasta da locação: pre-fiador/ ou pre-locatario/.
CREATE OR REPLACE FUNCTION public.locacao_pre_link_preparar(_token text, _ip_hash text, _ext text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _k public.locacao_pre_links; _l public.locacoes; _path text;
BEGIN
  _k := public.locacao_pre_link_validar(_token, _ip_hash, true);
  IF _k.id IS NULL THEN RETURN jsonb_build_object('ok', false); END IF;
  SELECT * INTO _l FROM public.locacoes WHERE id = _k.locacao_id;
  IF _ext IS NULL OR _ext NOT IN ('pdf', 'jpg', 'jpeg', 'png', 'webp')
    OR (_k.parte = 'fiador' AND (public.locacao_pre_item_matricula(_l) IS NULL
        OR (SELECT count(*) FROM public.locacao_pre_link_arquivos WHERE link_id = _k.id) >= 5))
    -- Revisão: o item de renda nunca passa de 3 arquivos ativos; se o corretor já completou, o link não aceita mais.
    OR (_k.parte = 'locatario' AND (NOT public.locacao_pre_exige_renda(_l) OR public.locacao_pre_renda_completa(_l)
        OR public.locacao_pre_renda_ativos(_l)
           + (SELECT count(*) FROM public.locacao_pre_link_arquivos WHERE link_id = _k.id AND registrado_em IS NOT NULL) >= 3
        OR (SELECT count(*) FROM public.locacao_pre_link_arquivos WHERE link_id = _k.id) >= 10)) THEN
    RETURN jsonb_build_object('ok', false);
  END IF;
  _path := _k.organization_id::text || '/' || _k.locacao_id::text || '/pre-' || _k.parte || '/' || gen_random_uuid()::text || '.' || _ext;
  INSERT INTO public.locacao_pre_link_arquivos(link_id, organization_id, path) VALUES (_k.id, _k.organization_id, _path);
  UPDATE public.locacao_pre_links SET status = 'em_preenchimento' WHERE id = _k.id;
  RETURN jsonb_build_object('ok', true, 'path', _path);
END $function$;

CREATE OR REPLACE FUNCTION public.locacao_pre_link_registrar(_token text, _ip_hash text, _path text, _nome text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _k public.locacao_pre_links; _l public.locacoes;
BEGIN
  _k := public.locacao_pre_link_validar(_token, _ip_hash, true);
  SELECT * INTO _l FROM public.locacoes WHERE id = _k.locacao_id;
  IF _k.id IS NULL OR _nome IS NULL OR length(btrim(_nome)) NOT BETWEEN 1 AND 200
    OR NOT EXISTS (SELECT 1 FROM public.locacao_pre_link_arquivos a JOIN storage.objects o
      ON o.bucket_id = 'locacao-documentos' AND o.name = a.path
      WHERE a.link_id = _k.id AND a.path = _path AND a.registrado_em IS NULL AND a.criado_em > now() - interval '2 hours')
    -- t_e5abad95: comprovante de renda do locatário, no máximo 3 arquivos.
    -- (somados aos arquivos ativos do item de renda; o corretor completo fecha o link para novos arquivos).
    OR (_k.parte = 'locatario' AND (public.locacao_pre_renda_completa(_l) OR public.locacao_pre_renda_ativos(_l)
        + (SELECT count(*) FROM public.locacao_pre_link_arquivos WHERE link_id = _k.id AND registrado_em IS NOT NULL) >= 3)) THEN
    RETURN jsonb_build_object('ok', false);
  END IF;
  UPDATE public.locacao_pre_link_arquivos SET nome = _nome, registrado_em = now()
    WHERE link_id = _k.id AND path = _path AND registrado_em IS NULL;
  RETURN jsonb_build_object('ok', true);
END $function$;

-- Envio do link: na caução, o locatário precisa escolher o tipo e anexar (a menos que o corretor já tenha completado).
-- Os arquivos viram documentos do item de renda (como a matrícula do fiador) e o tipo vai para a locação se estiver vazio.
CREATE OR REPLACE FUNCTION public.locacao_pre_link_enviar(_token text, _ip_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _k public.locacao_pre_links; _l public.locacoes; _alvo jsonb; _c text; _item text; _f text[];
BEGIN
  _k := public.locacao_pre_link_validar(_token, _ip_hash, true);
  IF _k.id IS NULL THEN RETURN jsonb_build_object('ok', false); END IF;
  SELECT * INTO _l FROM public.locacoes WHERE id = _k.locacao_id AND organization_id = _k.organization_id FOR UPDATE;
  SELECT * INTO _k FROM public.locacao_pre_links WHERE id = _k.id FOR UPDATE;
  IF _k.id IS NULL OR _k.status = 'enviado' OR _k.expira_em <= now() THEN RETURN jsonb_build_object('ok', false); END IF;
  _f := public.locacao_pre_parte_faltando(_k.parte, _l.garantia, _k.dados);
  IF _k.parte = 'locatario' AND public.locacao_pre_exige_renda(_l) AND NOT public.locacao_pre_renda_completa(_l)
     AND (NOT public.locacao_pre_renda_tipo_ok(_l, _k.dados->>'renda_tipo')
          OR NOT EXISTS (SELECT 1 FROM public.locacao_pre_link_arquivos a WHERE a.link_id = _k.id AND a.registrado_em IS NOT NULL)) THEN
    _f := array_append(_f, public.locacao_pre_renda_msg(_l));
  END IF;
  IF cardinality(_f) > 0 THEN RETURN jsonb_build_object('ok', false, 'faltando', to_jsonb(_f)); END IF;
  _alvo := CASE WHEN _k.parte = 'locatario' THEN _l.candidato ELSE coalesce(_l.ficha->'fiador', '{}'::jsonb) END;
  FOR _c IN SELECT unnest(CASE WHEN _k.parte = 'locatario' THEN ARRAY['cpf', 'nome', 'nascimento', 'telefone', 'email', 'renda']
                               ELSE ARRAY['nome', 'cpf', 'renda', 'matricula'] END) LOOP
    IF btrim(coalesce(_alvo->>_c, '')) = '' AND btrim(coalesce(_k.dados->>_c, '')) <> '' THEN
      _alvo := _alvo || jsonb_build_object(_c, btrim(_k.dados->>_c));
    END IF;
  END LOOP;
  IF _k.parte = 'locatario' THEN
    UPDATE public.locacoes SET candidato = _alvo,
      pre_renda_tipo = CASE WHEN public.locacao_pre_renda_tipo_ok(_l, pre_renda_tipo) THEN pre_renda_tipo
        WHEN public.locacao_pre_renda_tipo_ok(_l, _k.dados->>'renda_tipo') THEN _k.dados->>'renda_tipo' ELSE pre_renda_tipo END,
      atualizado_em = now() WHERE id = _l.id;
    _item := public.locacao_pre_item_renda(_l);
    -- Revisão: só entra até completar 3 arquivos ativos no item (o corretor pode ter anexado depois do upload do link).
    IF _item IS NOT NULL THEN
      INSERT INTO public.locacao_documentos(organization_id, locacao_id, item, storage_path, nome_arquivo)
        SELECT _l.organization_id, _l.id, _item, a.path, left(coalesce(nullif(btrim(a.nome), ''), 'arquivo'), 200)
          FROM public.locacao_pre_link_arquivos a WHERE a.link_id = _k.id AND a.registrado_em IS NOT NULL
         ORDER BY a.registrado_em, a.path
         LIMIT greatest(0, 3 - public.locacao_pre_renda_ativos(_l));
    END IF;
  ELSE
    UPDATE public.locacoes SET ficha = ficha || jsonb_build_object('fiador', _alvo), atualizado_em = now() WHERE id = _l.id;
    _item := public.locacao_pre_item_matricula(_l);
    IF _item IS NOT NULL THEN
      INSERT INTO public.locacao_documentos(organization_id, locacao_id, item, storage_path, nome_arquivo)
        SELECT _l.organization_id, _l.id, _item, a.path, left(coalesce(nullif(btrim(a.nome), ''), 'arquivo'), 200)
          FROM public.locacao_pre_link_arquivos a WHERE a.link_id = _k.id AND a.registrado_em IS NOT NULL;
    END IF;
  END IF;
  UPDATE public.locacao_pre_links SET status = 'enviado', enviado_em = now() WHERE id = _k.id;
  PERFORM public.locacao_evento(_l, 'corretor', 'Link do cliente: ' || CASE _k.parte WHEN 'locatario' THEN 'locatário'
    ELSE 'fiador' END || ' enviou os dados da pré-aprovação');
  RETURN jsonb_build_object('ok', true);
END $function$;

COMMIT;
