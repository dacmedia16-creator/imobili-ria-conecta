-- t_d4dc2208 (raiz t_a9ace4c4): Locação — o item "Formulário do proprietário (dados bancários p/ repasse)" vira campos de
-- digitar (titular, CPF/CNPJ, PIX OU banco+agência+conta), gravados em tabela própria.
--   * locacao_dados_bancarios: 1 linha por locação; RLS ligado e NENHUM acesso direto (só as 2 RPCs abaixo);
--   * locacao_dados_bancarios_ver / _salvar: SECURITY DEFINER, search_path vazio, mesma permissão de quem vê a ficha
--     (locacao_pode_ver) e a organização da sessão; validam com a mesma regra da tela (+ CPF/CNPJ obrigatório);
--   * checklist: o item conta como entregue se há linha de dados bancários OU arquivo ativo (compatibilidade; nada é
--     apagado nem migrado). Redefine locacao_docs_faltando, locacao_partes_json e locacao_docs_completos_em (texto vigente de 20270210120000);
--   * ciclo (20270430120000): a tabela entra no grafo da locação (trava de ficha arquivada, revisão da aba, exclusão).
-- Nenhum valor é gravado em evento, log ou RAISE: o evento diz só "Dados bancários atualizados".
-- Rollback: supabase/rollback/20270522120000_locacao_dados_bancarios.rollback.sql (APAGA os dados digitados).

DO $$ BEGIN
  IF to_regnamespace('loc_ciclo') IS NULL THEN
    RAISE EXCEPTION 'Aplique antes a migration 20270430120000_locacao_ciclo.';
  END IF;
END $$;

CREATE TABLE public.locacao_dados_bancarios (
  locacao_id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  titular text NOT NULL CONSTRAINT locacao_dados_bancarios_titular_check CHECK (length(btrim(titular)) BETWEEN 1 AND 120),
  documento text NOT NULL CONSTRAINT locacao_dados_bancarios_documento_check CHECK (documento ~ '^([0-9]{11}|[0-9]{14})$'),
  tipo_conta text CONSTRAINT locacao_dados_bancarios_tipo_conta_check CHECK (tipo_conta IN ('corrente', 'poupanca')),
  banco text CONSTRAINT locacao_dados_bancarios_banco_check CHECK (length(banco) BETWEEN 1 AND 80),
  agencia text CONSTRAINT locacao_dados_bancarios_agencia_check CHECK (length(agencia) BETWEEN 1 AND 10),
  conta text CONSTRAINT locacao_dados_bancarios_conta_check CHECK (length(conta) BETWEEN 1 AND 20),
  pix_tipo text CONSTRAINT locacao_dados_bancarios_pix_tipo_check CHECK (pix_tipo IN ('cpf', 'cnpj', 'email', 'celular', 'aleatoria')),
  pix_chave text CONSTRAINT locacao_dados_bancarios_pix_chave_check CHECK (length(pix_chave) BETWEEN 1 AND 120),
  atualizado_por uuid,
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT locacao_dados_bancarios_forma_check CHECK (
    (pix_chave IS NOT NULL AND pix_tipo IS NOT NULL) OR (banco IS NOT NULL AND agencia IS NOT NULL AND conta IS NOT NULL)),
  FOREIGN KEY (organization_id, locacao_id) REFERENCES public.locacoes (organization_id, id) ON DELETE CASCADE
);
ALTER TABLE public.locacao_dados_bancarios ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.locacao_dados_bancarios FROM PUBLIC, anon, authenticated;

-- Ciclo: a tabela entra no grafo (dado da documentação, não "preliminar") e ganha a mesma trava das irmãs.
INSERT INTO loc_ciclo.grafo (rel, preliminar) VALUES ('public.locacao_dados_bancarios'::regclass, false);
CREATE TRIGGER locacao_ciclo_guard BEFORE INSERT OR UPDATE OR DELETE ON public.locacao_dados_bancarios
  FOR EACH ROW EXECUTE FUNCTION loc_ciclo.filho();

-- Nome exato do item do checklist que vira formulário.
CREATE FUNCTION public.locacao_item_dados_bancarios() RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT 'Formulário do proprietário (dados bancários p/ repasse)'::text
$$;

-- Há dados bancários salvos (a linha só existe se passou na validação e nos CHECKs).
CREATE FUNCTION public.locacao_dados_bancarios_ok(_l public.locacoes) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.locacao_dados_bancarios b
                  WHERE b.locacao_id = _l.id AND b.organization_id = _l.organization_id)
$$;

CREATE FUNCTION public.locacao_dados_bancarios_ver(_loc uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _l public.locacoes; _b public.locacao_dados_bancarios;
BEGIN
  SELECT * INTO _l FROM public.locacoes WHERE id = _loc AND organization_id = public.locacao_ctx();
  IF _l.id IS NULL OR NOT public.locacao_pode_ver(_l) THEN
    RAISE EXCEPTION 'Sem acesso a esta locação.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _b FROM public.locacao_dados_bancarios WHERE locacao_id = _l.id AND organization_id = _l.organization_id;
  IF _b.locacao_id IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('titular', _b.titular, 'documento', _b.documento, 'tipo_conta', _b.tipo_conta,
    'banco', _b.banco, 'agencia', _b.agencia, 'conta', _b.conta, 'pix_tipo', _b.pix_tipo, 'pix_chave', _b.pix_chave,
    'atualizado_em', _b.atualizado_em);
END $$;

CREATE FUNCTION public.locacao_dados_bancarios_salvar(_loc uuid, _dados jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _l public.locacoes := public.locacao_pega(_loc);
  _titular text; _doc text; _tc text; _banco text; _ag text; _conta text; _pt text; _pc text;
BEGIN
  PERFORM loc_ciclo.atual(_l);
  IF _dados IS NULL OR jsonb_typeof(_dados) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(_dados) k
                 WHERE k NOT IN ('titular', 'documento', 'tipo_conta', 'banco', 'agencia', 'conta', 'pix_tipo', 'pix_chave')) THEN
    RAISE EXCEPTION 'Dados bancários inválidos.' USING ERRCODE = '22023';
  END IF;
  _titular := btrim(coalesce(_dados->>'titular', ''));
  _doc := regexp_replace(coalesce(_dados->>'documento', ''), '[^0-9]', '', 'g');
  _tc := nullif(btrim(coalesce(_dados->>'tipo_conta', '')), '');
  _banco := nullif(btrim(coalesce(_dados->>'banco', '')), '');
  _ag := nullif(btrim(coalesce(_dados->>'agencia', '')), '');
  _conta := nullif(btrim(coalesce(_dados->>'conta', '')), '');
  _pt := nullif(btrim(coalesce(_dados->>'pix_tipo', '')), '');
  _pc := nullif(btrim(coalesce(_dados->>'pix_chave', '')), '');
  IF _titular = '' THEN RAISE EXCEPTION 'Informe o nome do titular da conta.' USING ERRCODE = '22023'; END IF;
  IF length(_titular) > 120 THEN RAISE EXCEPTION 'Nome do titular muito longo.' USING ERRCODE = '22023'; END IF;
  IF length(_doc) NOT IN (11, 14) THEN
    RAISE EXCEPTION 'Informe o CPF ou CNPJ do titular (11 ou 14 números).' USING ERRCODE = '22023';
  END IF;
  IF _pc IS NOT NULL AND _pt IS NULL THEN RAISE EXCEPTION 'Escolha o tipo da chave PIX.' USING ERRCODE = '22023'; END IF;
  IF _pc IS NULL AND NOT (_banco IS NOT NULL AND _ag IS NOT NULL AND _conta IS NOT NULL) THEN
    RAISE EXCEPTION 'Informe a chave PIX ou banco, agência e conta.' USING ERRCODE = '22023';
  END IF;
  IF _pt IS NOT NULL AND _pt NOT IN ('cpf', 'cnpj', 'email', 'celular', 'aleatoria') THEN
    RAISE EXCEPTION 'Tipo de chave PIX inválido.' USING ERRCODE = '22023';
  END IF;
  IF _tc IS NOT NULL AND _tc NOT IN ('corrente', 'poupanca') THEN
    RAISE EXCEPTION 'Tipo de conta inválido.' USING ERRCODE = '22023';
  END IF;
  IF _pt = 'email' AND _pc IS NOT NULL AND _pc !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' THEN
    RAISE EXCEPTION 'Chave PIX de e-mail inválida.' USING ERRCODE = '22023';
  END IF;
  IF length(coalesce(_banco, '')) > 80 OR length(coalesce(_ag, '')) > 10 OR length(coalesce(_conta, '')) > 20
     OR length(coalesce(_pc, '')) > 120 THEN
    RAISE EXCEPTION 'Algum campo passou do tamanho permitido.' USING ERRCODE = '22023';
  END IF;
  -- Chave PIX sem uso não fica guardada sem o tipo (e vice-versa).
  IF _pc IS NULL THEN _pt := NULL; END IF;
  INSERT INTO public.locacao_dados_bancarios AS b (locacao_id, organization_id, titular, documento, tipo_conta, banco,
      agencia, conta, pix_tipo, pix_chave, atualizado_por, atualizado_em)
  VALUES (_l.id, _l.organization_id, _titular, _doc, _tc, _banco, _ag, _conta, _pt, _pc, auth.uid(), now())
  ON CONFLICT (locacao_id) DO UPDATE SET titular = EXCLUDED.titular, documento = EXCLUDED.documento,
    tipo_conta = EXCLUDED.tipo_conta, banco = EXCLUDED.banco, agencia = EXCLUDED.agencia, conta = EXCLUDED.conta,
    pix_tipo = EXCLUDED.pix_tipo, pix_chave = EXCLUDED.pix_chave, atualizado_por = EXCLUDED.atualizado_por,
    atualizado_em = EXCLUDED.atualizado_em;
  PERFORM public.locacao_evento(_l, 'corretor', 'Dados bancários atualizados');
  -- Mesma regra das outras escritas do checklist: grava a data e o evento de "documentação completa".
  PERFORM public.locacao_docs_situacao(_l.id);
  RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('ok', true);
END $$;

REVOKE ALL ON FUNCTION public.locacao_item_dados_bancarios() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.locacao_dados_bancarios_ok(public.locacoes) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.locacao_dados_bancarios_ver(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.locacao_dados_bancarios_ver(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.locacao_dados_bancarios_salvar(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.locacao_dados_bancarios_salvar(uuid, jsonb) TO authenticated;

-- Checklist. locacao_docs_faltando: texto de 20270210120000_locacao_troca_garantia.sql + "ou dados bancários salvos".
CREATE OR REPLACE FUNCTION public.locacao_docs_faltando(_l public.locacoes) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce(array_agg(i ORDER BY n), ARRAY[]::text[])
    FROM unnest(public.locacao_checklist_l(_l)) WITH ORDINALITY AS t(i, n)
   WHERE NOT public.locacao_doc_opcional(t.i)
     AND NOT EXISTS (SELECT 1 FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.item = t.i
                        AND d.removido_em IS NULL AND d.arquivado_troca_id IS NULL)
     AND NOT (t.i = public.locacao_item_dados_bancarios() AND public.locacao_dados_bancarios_ok(_l))
$$;

-- locacao_partes_json: texto de 20270210120000_locacao_troca_garantia.sql + "entregue" também por dados bancários.
CREATE OR REPLACE FUNCTION public.locacao_partes_json(_l locacoes)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object('parte', p.parte, 'grupo', p.grupo, 'rotulo', p.rotulo,
      'itens', (SELECT coalesce(jsonb_agg(jsonb_build_object('item', i.x, 'obrigatorio', NOT public.locacao_doc_opcional(i.x),
          'entregue', EXISTS (SELECT 1 FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.item = i.x
                                AND d.removido_em IS NULL AND d.arquivado_troca_id IS NULL)
                      OR (i.x = public.locacao_item_dados_bancarios() AND public.locacao_dados_bancarios_ok(_l))) ORDER BY i.n), '[]'::jsonb)
        -- t_2e01a599: mesma lista do checklist (item "(se casado)" só para parte casada/união estável).
        FROM unnest(public.locacao_docs_parte(_l, p.parte, p.grupo)
          || CASE WHEN p.parte = 'locatario' THEN public.locacao_morador_itens(_l) ELSE ARRAY[]::text[] END)
          WITH ORDINALITY i(x, n)))
    ORDER BY p.ordem), '[]'::jsonb)
    FROM public.locacao_partes(_l) p
$function$;

-- locacao_docs_completos_em: texto de 20270210120000_locacao_troca_garantia.sql + a data do formulário (atualizado_em)
-- vale como data de entrega do item quando ele está no checklist e não há arquivo ativo dele.
CREATE OR REPLACE FUNCTION public.locacao_docs_completos_em(_l public.locacoes) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.locacao_link_modos m WHERE m.locacao_id = _l.id AND m.modo = 'cliente')
    THEN CASE WHEN _l.etapa <> 'documentacao' AND cardinality(public.locacao_docs_faltando(_l)) = 0
      THEN coalesce(_l.docs_completos_em, now()) END
    ELSE CASE WHEN cardinality(public.locacao_docs_faltando(_l)) = 0 THEN coalesce(
    (SELECT max(primeiro) FROM (
      SELECT min(d.enviado_em) AS primeiro FROM public.locacao_documentos d
        WHERE d.locacao_id = _l.id AND d.removido_em IS NULL AND d.arquivado_troca_id IS NULL AND NOT public.locacao_doc_opcional(d.item)
          AND d.item = ANY (public.locacao_checklist_l(_l)) GROUP BY d.item
      UNION ALL
      SELECT b.atualizado_em FROM public.locacao_dados_bancarios b
        WHERE b.locacao_id = _l.id AND b.organization_id = _l.organization_id
          AND public.locacao_item_dados_bancarios() = ANY (public.locacao_checklist_l(_l))
          AND NOT public.locacao_doc_opcional(public.locacao_item_dados_bancarios())
          AND NOT EXISTS (SELECT 1 FROM public.locacao_documentos d WHERE d.locacao_id = _l.id
                            AND d.item = public.locacao_item_dados_bancarios() AND d.removido_em IS NULL AND d.arquivado_troca_id IS NULL)
    ) s),
    _l.docs_completos_em, _l.criado_em) END END
$$;

-- ACL explícita das funções redefinidas acima: mantém o estado atual (só postgres/service_role; nada para
-- anon/authenticated). Não amplia acesso; só quem é definer (RPCs e o link do cliente) as chama.
REVOKE ALL ON FUNCTION public.locacao_docs_faltando(public.locacoes) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.locacao_docs_faltando(public.locacoes) TO service_role;
REVOKE ALL ON FUNCTION public.locacao_docs_completos_em(public.locacoes) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.locacao_docs_completos_em(public.locacoes) TO service_role;
REVOKE ALL ON FUNCTION public.locacao_partes_json(public.locacoes) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.locacao_partes_json(public.locacoes) TO service_role;
