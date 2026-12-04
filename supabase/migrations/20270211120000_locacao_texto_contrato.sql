-- Locação — editar o texto do contrato na tela (t_adc476cc; spec piloto-locacao §4 e §6 itens 3, 4, 5, 7, 8).
-- ADITIVA: tabela nova locacao_minuta_textos, coluna nova locacao_minutas.texto_id, CHECK de origem ampliado com
-- 'editada', RPCs novas de texto e locacao_minuta_registrar com _texto_id. Nada é apagado.
-- Rollback: docs/sql/rollback/20270211120000_locacao_texto_contrato.rollback.sql.
-- Teste: supabase/tests/run-locacao-texto-contrato.sh (homologação, transação desfeita; NUNCA produção).
--
-- Regras:
--  * O texto vale SÓ para o contrato daquela locação: nada aqui grava em locacao_modelos.
--  * Conteúdo = JSON estruturado por lista branca (parágrafo/título, alinhamento, negrito, cadeado) — nunca HTML.
--  * Só o setor de contratos (ou admin) escreve, só na etapa Minuta, locação ativa, com modelo da garantia atual.
--  * Um rascunho por locação, com bloqueio otimista por REVISÃO DA LOCAÇÃO: toda gravação em locacao_minuta_textos
--    (criar, salvar, regerar, guardar, arquivar — inclusive por outra migration/RPC) recebe, por gatilho, o próximo
--    número da locação (max + 1). O número nunca se repete, então uma aba antiga nunca "acerta" a revisão de um texto
--    que nasceu depois dela. Toda RPC de escrita exige _revisao_base = revisão atual da locação.
--  * Rascunho de OUTRO modelo (garantia trocada) é tratado como arquivado: estado 'arquivado', nunca DELETE.
--  * "Gerar e guardar" sem editor (origem 'gerada') também guarda o texto que gerou o PDF (locacao_texto_guardar_gerada),
--    para o histórico mostrar a v1 gerada real; minutas antigas sem texto aparecem no histórico só com o PDF.
--  * "Guardar como minuta" registra a minuta com origem 'editada' (só por locacao_texto_guardar) e o texto vira a
--    versão guardada de mesmo número da minuta.
BEGIN;

CREATE TABLE IF NOT EXISTS public.locacao_minuta_textos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  locacao_id uuid NOT NULL REFERENCES public.locacoes(id) ON DELETE CASCADE,
  versao integer CONSTRAINT locacao_minuta_textos_versao_check CHECK (versao IS NULL OR versao >= 1),
  estado text NOT NULL CONSTRAINT locacao_minuta_textos_estado_check CHECK (estado IN ('rascunho', 'guardado', 'arquivado')),
  origem text NOT NULL DEFAULT 'editado' CONSTRAINT locacao_minuta_textos_origem_check CHECK (origem IN ('gerado', 'editado')),
  conteudo jsonb NOT NULL CONSTRAINT locacao_minuta_textos_conteudo_check CHECK (jsonb_typeof(conteudo) = 'object'),
  hash_dados text NOT NULL CONSTRAINT locacao_minuta_textos_hash_check CHECK (hash_dados ~ '^[0-9a-f]{8,64}$'),
  dados jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT locacao_minuta_textos_dados_check CHECK (jsonb_typeof(dados) = 'object'),
  campos_travados_alterados boolean NOT NULL DEFAULT false,
  minuta_id uuid REFERENCES public.locacao_minutas(id),
  modelo_chave text NOT NULL,
  modelo_versao integer NOT NULL,
  revisao integer NOT NULL DEFAULT 1,
  criado_por uuid,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  -- Guardado = tem versão e minuta; rascunho não tem; arquivado = rascunho antigo (de outro modelo ou substituído).
  CONSTRAINT locacao_minuta_textos_guardado_check CHECK (
    (estado <> 'guardado' OR (versao IS NOT NULL AND minuta_id IS NOT NULL))
    AND (estado = 'guardado' OR (versao IS NULL AND minuta_id IS NULL)))
);
CREATE UNIQUE INDEX IF NOT EXISTS locacao_minuta_textos_versao_uniq ON public.locacao_minuta_textos (locacao_id, versao)
  WHERE versao IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS locacao_minuta_textos_rascunho_uniq ON public.locacao_minuta_textos (locacao_id)
  WHERE estado = 'rascunho';
CREATE INDEX IF NOT EXISTS locacao_minuta_textos_locacao_rev_idx ON public.locacao_minuta_textos (locacao_id, revisao);

-- Revisão da locação: maior revisão já usada nos textos dela (0 = nenhum texto).
CREATE OR REPLACE FUNCTION public.locacao_texto_rev(_locacao uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce(max(t.revisao), 0) FROM public.locacao_minuta_textos t WHERE t.locacao_id = _locacao
$$;
-- Gatilho: toda inserção/alteração ganha a próxima revisão da locação (nunca reutilizada). A locação está travada
-- (FOR UPDATE em locacao_pega) em todas as RPCs, então duas gravações não pegam o mesmo número.
CREATE OR REPLACE FUNCTION public.locacao_minuta_textos_rev_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  NEW.revisao := public.locacao_texto_rev(NEW.locacao_id) + 1;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS locacao_minuta_textos_rev ON public.locacao_minuta_textos;
CREATE TRIGGER locacao_minuta_textos_rev BEFORE INSERT OR UPDATE ON public.locacao_minuta_textos
  FOR EACH ROW EXECUTE FUNCTION public.locacao_minuta_textos_rev_trg();
-- Recusa a escrita de uma aba/pessoa que não viu a última gravação.
CREATE OR REPLACE FUNCTION public.locacao_texto_confere_rev(_locacao uuid, _base integer) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _r integer := public.locacao_texto_rev(_locacao);
BEGIN
  IF _base IS DISTINCT FROM _r THEN
    RAISE EXCEPTION 'Outra pessoa editou este texto; recarregue.' USING ERRCODE = '22023';
  END IF;
  RETURN _r;
END $$;
ALTER TABLE public.locacao_minuta_textos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.locacao_minuta_textos FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.locacao_minuta_textos TO service_role;

ALTER TABLE public.locacao_minutas ADD COLUMN IF NOT EXISTS texto_id uuid REFERENCES public.locacao_minuta_textos(id);
ALTER TABLE public.locacao_minutas DROP CONSTRAINT IF EXISTS locacao_minutas_origem_check;
ALTER TABLE public.locacao_minutas ADD CONSTRAINT locacao_minutas_origem_check
  CHECK (origem IN ('anexo', 'gerada', 'externa', 'editada'));

-- Texto de cada parágrafo (trechos juntos, aparado).
CREATE OR REPLACE FUNCTION public.locacao_texto_paragrafos(_c jsonb) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT coalesce(array_agg(btrim(s.t) ORDER BY p.o), ARRAY[]::text[])
    FROM jsonb_array_elements(_c->'paragrafos') WITH ORDINALITY p(e, o),
    LATERAL (SELECT coalesce(string_agg(x->>'t', '' ORDER BY xo), '') t
               FROM jsonb_array_elements(p.e->'trechos') WITH ORDINALITY x(x, xo)) s
$$;
-- Cada linha do texto (parágrafos quebrados no "\n"), aparada.
CREATE OR REPLACE FUNCTION public.locacao_texto_linhas(_c jsonb) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT coalesce(array_agg(btrim(l)), ARRAY[]::text[])
    FROM unnest(public.locacao_texto_paragrafos(_c)) t, LATERAL regexp_split_to_table(t, E'\n') l
$$;

-- Lista branca do documento (mesmas regras de validarDoc em src/lib/locacao-texto.ts).
CREATE OR REPLACE FUNCTION public.locacao_texto_validar(_c jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path TO '' AS $$
DECLARE _p jsonb; _x jsonb; _t text; _i integer := 0;
BEGIN
  IF _c IS NULL OR jsonb_typeof(_c) <> 'object' OR jsonb_typeof(_c->'v') IS DISTINCT FROM 'number' OR (_c->>'v') <> '1'
     OR jsonb_typeof(_c->'paragrafos') IS DISTINCT FROM 'array'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(_c) k WHERE k NOT IN ('v', 'paragrafos')) THEN
    RAISE EXCEPTION 'Texto em formato inválido.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(_c->'paragrafos') = 0 THEN RAISE EXCEPTION 'Texto vazio.' USING ERRCODE = '22023'; END IF;
  IF jsonb_array_length(_c->'paragrafos') > 400 THEN
    RAISE EXCEPTION 'Texto grande demais (máx. 400 parágrafos).' USING ERRCODE = '22023';
  END IF;
  IF octet_length(_c::text) > 307200 THEN RAISE EXCEPTION 'Texto grande demais (máx. 300 KB).' USING ERRCODE = '22023'; END IF;
  FOR _p IN SELECT value FROM jsonb_array_elements(_c->'paragrafos') LOOP
    _i := _i + 1;
    IF jsonb_typeof(_p) <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(_p) k WHERE k NOT IN ('tipo', 'al', 'trava', 'trechos'))
       OR jsonb_typeof(_p->'tipo') IS DISTINCT FROM 'string' OR (_p->>'tipo') NOT IN ('p', 'titulo')
       OR (_p ? 'al' AND (jsonb_typeof(_p->'al') <> 'string' OR (_p->>'al') NOT IN ('esquerda', 'justificado', 'centro')))
       OR (_p ? 'trava' AND _p->'trava' <> 'true'::jsonb)
       OR jsonb_typeof(_p->'trechos') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Parágrafo %: tipo de bloco não permitido.', _i USING ERRCODE = '22023';
    END IF;
    FOR _x IN SELECT value FROM jsonb_array_elements(_p->'trechos') LOOP
      IF jsonb_typeof(_x) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(_x) k WHERE k NOT IN ('t', 'n'))
         OR jsonb_typeof(_x->'t') IS DISTINCT FROM 'string' OR (_x ? 'n' AND _x->'n' <> 'true'::jsonb) THEN
        RAISE EXCEPTION 'Parágrafo %: formatação não permitida.', _i USING ERRCODE = '22023';
      END IF;
    END LOOP;
    SELECT coalesce(string_agg(x->>'t', '' ORDER BY o), '') INTO _t
      FROM jsonb_array_elements(_p->'trechos') WITH ORDINALITY y(x, o);
    IF btrim(_t, E' \n\t') = '' THEN RAISE EXCEPTION 'Parágrafo %: sem texto.', _i USING ERRCODE = '22023'; END IF;
    IF length(_t) > 6000 THEN
      RAISE EXCEPTION 'Parágrafo %: longo demais (máx. 6.000 caracteres).', _i USING ERRCODE = '22023';
    END IF;
    IF _t ~ '<\s*/?\s*[a-zA-Z!][^>]*>' THEN
      RAISE EXCEPTION 'Parágrafo %: contém código (HTML/script), não permitido.', _i USING ERRCODE = '22023';
    END IF;
    IF _t ~ E'[\\x01-\\x09\\x0b-\\x1f\\x7f]' THEN
      RAISE EXCEPTION 'Parágrafo %: contém caractere de controle.', _i USING ERRCODE = '22023';
    END IF;
  END LOOP;
END $$;

-- Blocos obrigatórios do contrato que sumiram do texto (mesmas marcas de blocosFaltando no front).
CREATE OR REPLACE FUNCTION public.locacao_texto_blocos_faltando(_chave text, _c jsonb) RETURNS text[]
LANGUAGE plpgsql IMMUTABLE SET search_path TO '' AS $$
DECLARE _l text[] := public.locacao_texto_linhas(_c); _f boolean := _chave IN ('fiador', 'fiador_intermediacao');
  _out text[] := ARRAY[]::text[];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM unnest(_l) x WHERE x ~ '^LOCADOR(A|ES|AS)?:\s*\S') THEN
    _out := _out || 'Qualificação do(s) locador(es)'::text; END IF;
  IF NOT EXISTS (SELECT 1 FROM unnest(_l) x WHERE x ~ '^LOCATÁRI[OA]S?:\s*\S') THEN
    _out := _out || 'Qualificação do(s) locatário(s)'::text; END IF;
  IF _f AND NOT EXISTS (SELECT 1 FROM unnest(_l) x WHERE x ~ '^GARANTIA LOCATÍCIA - FIADOR(A|ES|AS)?:\s*\S') THEN
    _out := _out || 'Qualificação do(s) fiador(es)'::text; END IF;
  IF NOT EXISTS (SELECT 1 FROM unnest(_l) x WHERE x ~ '^OBJETO DA LOCAÇÃO:') THEN
    _out := _out || 'Objeto da locação (endereço, inscrição, energia, água, gás)'::text; END IF;
  IF NOT EXISTS (SELECT 1 FROM unnest(_l) x WHERE x ~ '^PRAZO DA LOCAÇÃO:') THEN
    _out := _out || 'Prazo, início e término'::text; END IF;
  IF NOT EXISTS (SELECT 1 FROM unnest(_l) x WHERE x ~ '^LOCADOR(A|ES|AS)?:$')
     OR NOT EXISTS (SELECT 1 FROM unnest(_l) x WHERE x ~ '^LOCATÁRI[OA]S?:$')
     OR (_f AND NOT EXISTS (SELECT 1 FROM unnest(_l) x WHERE x ~ '^FIADOR(A|ES|AS)?:$')) THEN
    _out := _out || 'Local, data e assinaturas'::text; END IF;
  RETURN _out;
END $$;

-- Campos do modelo que ficaram sem preencher ({{campo}}, [CAMPO], [[BLOCO]]).
CREATE OR REPLACE FUNCTION public.locacao_texto_marcadores(_c jsonb) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT coalesce(array_agg(DISTINCT m[1]), ARRAY[]::text[])
    FROM unnest(public.locacao_texto_paragrafos(_c)) t,
    LATERAL regexp_matches(t, '(\{\{[^}]*\}\}|\[\[[A-Z_]*\]\]|\[[A-Z_]{3,}\])', 'g') m
$$;

-- Alguma cláusula travada (texto da seguradora/Loft) do modelo vigente foi alterada ou retirada?
CREATE OR REPLACE FUNCTION public.locacao_texto_trava_alterada(_l public.locacoes, _chave text, _c jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  -- Conta as cópias: o mesmo texto travado pode aparecer mais de uma vez no modelo (ex.: Porto); cada cópia tem de
  -- continuar no texto (comparar só pela presença deixaria a cópia intacta "cobrir" a editada).
  SELECT EXISTS (SELECT 1 FROM (
      SELECT btrim(p->>'t') t, count(*) n
        FROM jsonb_array_elements((public.locacao_modelo_atual(_l.organization_id, _chave)).paragrafos) p
       WHERE p->>'trava' = 'true'
         AND (p->>'dest' IS NULL OR p->>'dest' = _l.tipo)
         AND (p->>'cond' IS NULL OR (p->>'cond' = 'isencao_multa'
              AND (SELECT mo.campos->>'isencao_multa_meses' FROM public.locacao_montagem mo WHERE mo.locacao_id = _l.id) = '12'))
       GROUP BY 1) m
    WHERE m.n > (SELECT count(*) FROM unnest(public.locacao_texto_paragrafos(_c)) x(t) WHERE x.t = m.t))
$$;

-- Modelo informado pelo navegador tem de servir à garantia/modalidade atual e estar na versão vigente.
CREATE OR REPLACE FUNCTION public.locacao_texto_modelo_ok(_l public.locacoes, _chave text, _versao integer) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _mod public.locacao_modelos;
BEGIN
  IF _chave IS NULL OR NOT public.locacao_modelo_garantia_ok(_l.garantia, _chave)
     OR _l.sem_administracao IS DISTINCT FROM (_chave LIKE '%_intermediacao') THEN
    RAISE EXCEPTION 'Esta garantia não tem modelo no sistema: anexe a minuta feita por fora.' USING ERRCODE = '22023';
  END IF;
  _mod := public.locacao_modelo_atual(_l.organization_id, _chave);
  IF _versao IS DISTINCT FROM (CASE WHEN _mod.organization_id IS NULL THEN 0 ELSE _mod.versao END) THEN
    RAISE EXCEPTION 'O modelo de contrato mudou enquanto você editava: recarregue.' USING ERRCODE = '22023';
  END IF;
END $$;

-- Leitura (contratos/admin, qualquer etapa e também com a locação encerrada — só leitura): revisão atual da locação,
-- rascunho (com conteúdo), histórico REAL e, se pedido, o conteúdo de um texto. O histórico junta os textos guardados/
-- arquivados com as minutas que não têm texto (anexadas, de outra RE/MAX ou geradas antes deste recurso): essas
-- aparecem só com o PDF (so_pdf), sem inventar conteúdo a partir dos dados atuais.
CREATE OR REPLACE FUNCTION public.locacao_texto_ler(_id uuid, _texto uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _org uuid := public.locacao_ctx(); _l public.locacoes; _r jsonb;
BEGIN
  SELECT * INTO _l FROM public.locacoes WHERE id = _id AND organization_id = _org;
  IF _l.id IS NULL OR NOT public.locacao_pode_ver(_l) THEN
    RAISE EXCEPTION 'Sem acesso a esta locação.' USING ERRCODE = '42501';
  END IF;
  IF NOT public.locacao_tem_papel(auth.uid(), 'contratos') THEN
    RAISE EXCEPTION 'Sem o papel necessário (contratos).' USING ERRCODE = '42501';
  END IF;
  SELECT jsonb_build_object(
    'pode_editar', _l.situacao = 'ativa' AND _l.etapa = 'minuta',
    'revisao', public.locacao_texto_rev(_l.id),
    'rascunho', (SELECT jsonb_build_object('id', t.id, 'conteudo', t.conteudo, 'hash_dados', t.hash_dados, 'dados', t.dados,
        'revisao', t.revisao, 'modelo_chave', t.modelo_chave, 'modelo_versao', t.modelo_versao, 'origem', t.origem,
        'campos_travados_alterados', t.campos_travados_alterados, 'atualizado_em', t.atualizado_em)
      FROM public.locacao_minuta_textos t WHERE t.locacao_id = _l.id AND t.estado = 'rascunho'),
    'versoes', (SELECT coalesce(jsonb_agg(s.x ORDER BY s.v DESC NULLS LAST, s.c DESC), '[]'::jsonb) FROM (
        SELECT t.versao v, t.criado_em c, jsonb_build_object('id', t.id, 'versao', t.versao, 'estado', t.estado,
          'origem', t.origem, 'modelo_chave', t.modelo_chave, 'modelo_versao', t.modelo_versao, 'hash_dados', t.hash_dados,
          'campos_travados_alterados', t.campos_travados_alterados, 'minuta_id', t.minuta_id, 'minuta_versao', mi.versao,
          'criado_em', t.criado_em, 'criado_por_nome', pr.nome, 'so_pdf', false) x
          FROM public.locacao_minuta_textos t LEFT JOIN public.locacao_minutas mi ON mi.id = t.minuta_id
          LEFT JOIN public.profiles pr ON pr.id = t.criado_por
         WHERE t.locacao_id = _l.id AND t.estado <> 'rascunho'
        UNION ALL
        SELECT mi.versao, mi.enviado_em, jsonb_build_object('id', mi.id, 'versao', mi.versao, 'estado', 'guardado',
          'origem', CASE mi.origem WHEN 'gerada' THEN 'gerado' WHEN 'editada' THEN 'editado' ELSE mi.origem END,
          'modelo_chave', mi.modelo_chave, 'modelo_versao', mi.modelo_versao, 'campos_travados_alterados', false,
          'minuta_id', mi.id, 'minuta_versao', mi.versao, 'criado_em', mi.enviado_em, 'criado_por_nome', pr.nome,
          'so_pdf', true)
          FROM public.locacao_minutas mi LEFT JOIN public.profiles pr ON pr.id = mi.enviado_por
         WHERE mi.locacao_id = _l.id
           AND NOT EXISTS (SELECT 1 FROM public.locacao_minuta_textos t WHERE t.minuta_id = mi.id)) s),
    'texto', CASE WHEN _texto IS NULL THEN NULL ELSE (SELECT jsonb_build_object('id', t.id, 'versao', t.versao,
        'conteudo', t.conteudo, 'hash_dados', t.hash_dados, 'dados', t.dados, 'modelo_chave', t.modelo_chave,
        'modelo_versao', t.modelo_versao, 'estado', t.estado, 'origem', t.origem)
      FROM public.locacao_minuta_textos t WHERE t.id = _texto AND t.locacao_id = _l.id) END)
  INTO _r;
  RETURN _r;
END $$;

-- Autosave do rascunho. _revisao_base = revisão da LOCAÇÃO lida pela aba (locacao_texto_ler.revisao ou o retorno da
-- última gravação); qualquer outra gravação no meio (outra aba salvou, regenerou, guardou, garantia trocada) recusa.
-- Rascunho de outro modelo vira 'arquivado' (nunca DELETE). hash/dados = os dados em que o texto se baseou: só mudam
-- quando o rascunho nasce ou com _novos_dados = true ("Usar como base" de uma versão anterior leva os dados DELA).
CREATE OR REPLACE FUNCTION public.locacao_texto_rascunho_salvar(_id uuid, _conteudo jsonb, _revisao_base integer,
  _modelo_chave text, _modelo_versao integer, _hash text, _dados jsonb, _novos_dados boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _l public.locacoes := public.locacao_pega(_id); _t public.locacao_minuta_textos; _tr boolean;
BEGIN
  PERFORM public.locacao_exige(_l, ARRAY['minuta'], 'contratos');
  PERFORM public.locacao_texto_modelo_ok(_l, _modelo_chave, _modelo_versao);
  PERFORM public.locacao_texto_validar(_conteudo);
  IF _hash IS NULL OR _hash !~ '^[0-9a-f]{8,64}$' OR _dados IS NULL OR jsonb_typeof(_dados) <> 'object'
     OR octet_length(_dados::text) > 65536 THEN
    RAISE EXCEPTION 'Dados do texto inválidos.' USING ERRCODE = '22023';
  END IF;
  PERFORM public.locacao_texto_confere_rev(_l.id, _revisao_base);
  _tr := public.locacao_texto_trava_alterada(_l, _modelo_chave, _conteudo);
  SELECT * INTO _t FROM public.locacao_minuta_textos WHERE locacao_id = _l.id AND estado = 'rascunho' FOR UPDATE;
  IF _t.id IS NOT NULL AND _t.modelo_chave <> _modelo_chave THEN
    -- Garantia/modelo trocado: o rascunho antigo fica no histórico como arquivado.
    UPDATE public.locacao_minuta_textos SET estado = 'arquivado', atualizado_em = now() WHERE id = _t.id;
    _t := NULL;
  END IF;
  IF _t.id IS NULL THEN
    INSERT INTO public.locacao_minuta_textos (organization_id, locacao_id, estado, origem, conteudo, hash_dados, dados,
      campos_travados_alterados, modelo_chave, modelo_versao, criado_por)
    VALUES (_l.organization_id, _l.id, 'rascunho', 'editado', _conteudo, _hash, _dados, _tr, _modelo_chave, _modelo_versao,
      auth.uid());
  ELSE
    UPDATE public.locacao_minuta_textos SET conteudo = _conteudo, campos_travados_alterados = _tr, origem = 'editado',
        modelo_versao = _modelo_versao, atualizado_em = now(),
        hash_dados = CASE WHEN _novos_dados THEN _hash ELSE hash_dados END,
        dados = CASE WHEN _novos_dados THEN _dados ELSE dados END
      WHERE id = _t.id;
  END IF;
  RETURN jsonb_build_object('revisao', public.locacao_texto_rev(_l.id), 'campos_travados_alterados', _tr);
END $$;

-- "Voltar à versão gerada": o rascunho atual vai para o histórico (arquivado) e nasce um rascunho com o texto
-- regerado do modelo + dados atuais. Versões guardadas não mudam. Exige a revisão atual da locação (duas
-- regenerações concorrentes: a segunda recebe "Outra pessoa editou").
CREATE OR REPLACE FUNCTION public.locacao_texto_regerar(_id uuid, _conteudo jsonb, _revisao_base integer,
  _modelo_chave text, _modelo_versao integer, _hash text, _dados jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _l public.locacoes := public.locacao_pega(_id); _t public.locacao_minuta_textos;
BEGIN
  PERFORM public.locacao_exige(_l, ARRAY['minuta'], 'contratos');
  PERFORM public.locacao_texto_modelo_ok(_l, _modelo_chave, _modelo_versao);
  PERFORM public.locacao_texto_validar(_conteudo);
  IF _hash IS NULL OR _hash !~ '^[0-9a-f]{8,64}$' OR _dados IS NULL OR jsonb_typeof(_dados) <> 'object'
     OR octet_length(_dados::text) > 65536 THEN
    RAISE EXCEPTION 'Dados do texto inválidos.' USING ERRCODE = '22023';
  END IF;
  PERFORM public.locacao_texto_confere_rev(_l.id, _revisao_base);
  SELECT * INTO _t FROM public.locacao_minuta_textos WHERE locacao_id = _l.id AND estado = 'rascunho' FOR UPDATE;
  IF _t.id IS NOT NULL THEN
    UPDATE public.locacao_minuta_textos SET estado = 'arquivado', atualizado_em = now() WHERE id = _t.id;
  END IF;
  INSERT INTO public.locacao_minuta_textos (organization_id, locacao_id, estado, origem, conteudo, hash_dados, dados,
    campos_travados_alterados, modelo_chave, modelo_versao, criado_por)
  VALUES (_l.organization_id, _l.id, 'rascunho', 'gerado', _conteudo, _hash, _dados,
    public.locacao_texto_trava_alterada(_l, _modelo_chave, _conteudo), _modelo_chave, _modelo_versao, auth.uid());
  PERFORM public.locacao_evento(_l, 'contratos', 'Texto do contrato: voltou à versão gerada pelo modelo'
    || CASE WHEN _t.id IS NOT NULL THEN ' (a edição anterior ficou no histórico)' ELSE '' END);
  RETURN jsonb_build_object('revisao', public.locacao_texto_rev(_l.id));
END $$;

-- "Guardar como minuta": confere o rascunho (revisão, lista branca, blocos obrigatórios, campos pendentes, cláusula
-- travada confirmada, dados conferidos), registra a minuta com origem 'editada' e o texto vira a versão guardada.
CREATE OR REPLACE FUNCTION public.locacao_texto_guardar(_id uuid, _revisao_base integer, _path text, _nome text,
  _hash_atual text, _dados_atuais jsonb, _confirma_trava boolean DEFAULT false, _conferi_dados boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _l public.locacoes := public.locacao_pega(_id); _t public.locacao_minuta_textos; _f text[]; _reg jsonb;
  _v integer; _tr boolean;
BEGIN
  PERFORM public.locacao_exige(_l, ARRAY['minuta'], 'contratos');
  PERFORM public.locacao_texto_confere_rev(_l.id, _revisao_base);
  SELECT * INTO _t FROM public.locacao_minuta_textos WHERE locacao_id = _l.id AND estado = 'rascunho' FOR UPDATE;
  IF _t.id IS NULL THEN
    RAISE EXCEPTION 'Outra pessoa editou este texto; recarregue.' USING ERRCODE = '22023';
  END IF;
  PERFORM public.locacao_texto_modelo_ok(_l, _t.modelo_chave, _t.modelo_versao);
  PERFORM public.locacao_texto_validar(_t.conteudo);
  _f := public.locacao_texto_blocos_faltando(_t.modelo_chave, _t.conteudo);
  IF cardinality(_f) > 0 THEN
    RAISE EXCEPTION 'Faltam blocos obrigatórios do contrato: %.', array_to_string(_f, '; ') USING ERRCODE = '22023';
  END IF;
  _f := public.locacao_texto_marcadores(_t.conteudo);
  IF cardinality(_f) > 0 THEN
    RAISE EXCEPTION 'Campos sem preencher: %.', array_to_string(_f, ', ') USING ERRCODE = '22023';
  END IF;
  _tr := public.locacao_texto_trava_alterada(_l, _t.modelo_chave, _t.conteudo);
  IF _tr AND NOT coalesce(_confirma_trava, false) THEN
    RAISE EXCEPTION 'Cláusula travada (texto da seguradora/Loft) alterada: confirme antes de guardar.' USING ERRCODE = '22023';
  END IF;
  IF _hash_atual IS NULL OR _hash_atual !~ '^[0-9a-f]{8,64}$' THEN
    RAISE EXCEPTION 'Dados do texto inválidos.' USING ERRCODE = '22023';
  END IF;
  IF _hash_atual <> _t.hash_dados AND NOT coalesce(_conferi_dados, false) THEN
    RAISE EXCEPTION 'Os dados mudaram depois da edição: marque "Conferi: o texto ainda bate com os dados".' USING ERRCODE = '22023';
  END IF;
  -- Só esta função registra minuta 'editada' (marca válida só nesta transação).
  PERFORM set_config('locacao.texto_guardar', _t.id::text, true);
  _reg := public.locacao_minuta_registrar(_l.id, _path, _nome, 'editada', _t.modelo_chave, _t.modelo_versao, _t.id);
  PERFORM set_config('locacao.texto_guardar', '', true);
  _v := (_reg->>'versao')::integer;
  UPDATE public.locacao_minuta_textos SET estado = 'guardado', versao = _v, minuta_id = (_reg->>'id')::uuid,
      campos_travados_alterados = _tr, atualizado_em = now(),
      hash_dados = CASE WHEN _conferi_dados AND _dados_atuais IS NOT NULL AND jsonb_typeof(_dados_atuais) = 'object'
                          AND octet_length(_dados_atuais::text) <= 65536 THEN _hash_atual ELSE hash_dados END,
      dados = CASE WHEN _conferi_dados AND _dados_atuais IS NOT NULL AND jsonb_typeof(_dados_atuais) = 'object'
                     AND octet_length(_dados_atuais::text) <= 65536 THEN _dados_atuais ELSE dados END
    WHERE id = _t.id;
  PERFORM public.locacao_evento(_l, 'contratos', 'Texto do contrato editado (v' || _v || ')');
  IF _tr THEN
    PERFORM public.locacao_evento(_l, 'contratos', 'Cláusula travada alterada no texto do contrato (v' || _v || ')');
  END IF;
  RETURN jsonb_build_object('versao', _v, 'id', _reg->>'id', 'texto_id', _t.id, 'campos_travados_alterados', _tr,
    'revisao', public.locacao_texto_rev(_l.id));
END $$;

-- "Gerar e guardar" sem editor: registra a minuta 'gerada' como hoje (locacao_minuta_registrar) e guarda junto o texto
-- que gerou o PDF (origem 'gerado'), para o histórico ter a v1 gerada real. O rascunho em edição (se houver) não muda,
-- mas a revisão da locação avança: uma aba com o editor aberto precisa recarregar antes de gravar.
CREATE OR REPLACE FUNCTION public.locacao_texto_guardar_gerada(_id uuid, _path text, _nome text, _modelo_chave text,
  _modelo_versao integer, _conteudo jsonb, _hash text, _dados jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _l public.locacoes := public.locacao_pega(_id); _reg jsonb; _t uuid;
BEGIN
  PERFORM public.locacao_exige(_l, ARRAY['minuta'], 'contratos');
  PERFORM public.locacao_texto_modelo_ok(_l, _modelo_chave, _modelo_versao);
  PERFORM public.locacao_texto_validar(_conteudo);
  IF _hash IS NULL OR _hash !~ '^[0-9a-f]{8,64}$' OR _dados IS NULL OR jsonb_typeof(_dados) <> 'object'
     OR octet_length(_dados::text) > 65536 THEN
    RAISE EXCEPTION 'Dados do texto inválidos.' USING ERRCODE = '22023';
  END IF;
  _reg := public.locacao_minuta_registrar(_l.id, _path, _nome, 'gerada', _modelo_chave, _modelo_versao);
  INSERT INTO public.locacao_minuta_textos (organization_id, locacao_id, versao, estado, origem, conteudo, hash_dados, dados,
    campos_travados_alterados, minuta_id, modelo_chave, modelo_versao, criado_por)
  VALUES (_l.organization_id, _l.id, (_reg->>'versao')::integer, 'guardado', 'gerado', _conteudo, _hash, _dados,
    public.locacao_texto_trava_alterada(_l, _modelo_chave, _conteudo), (_reg->>'id')::uuid, _modelo_chave, _modelo_versao,
    auth.uid())
  RETURNING id INTO _t;
  UPDATE public.locacao_minutas SET texto_id = _t WHERE id = (_reg->>'id')::uuid;
  RETURN _reg || jsonb_build_object('texto_id', _t, 'revisao', public.locacao_texto_rev(_l.id));
END $$;

-- locacao_minuta_registrar ganha _texto_id e a origem 'editada' (só pela locacao_texto_guardar). Resto igual à
-- versão de 20261217130000.
DROP FUNCTION IF EXISTS public.locacao_minuta_registrar(uuid, text, text, text, text, integer);
CREATE OR REPLACE FUNCTION public.locacao_minuta_registrar(_id uuid, _path text, _nome text, _origem text,
  _modelo_chave text DEFAULT NULL, _modelo_versao integer DEFAULT NULL, _texto_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _l public.locacoes := public.locacao_pega(_id); _m jsonb; _v integer; _o text; _nm text; _novo uuid;
  _mod public.locacao_modelos;
BEGIN
  PERFORM public.locacao_exige(_l, ARRAY['minuta'], 'contratos');
  IF _origem IS NULL OR _origem NOT IN ('anexo', 'gerada', 'editada') THEN
    RAISE EXCEPTION 'Origem inválida.' USING ERRCODE = '22023';
  END IF;
  IF (_origem = 'editada') IS DISTINCT FROM (_texto_id IS NOT NULL)
     OR (_origem = 'editada' AND (coalesce(current_setting('locacao.texto_guardar', true), '') <> _texto_id::text
         OR NOT EXISTS (SELECT 1 FROM public.locacao_minuta_textos t WHERE t.id = _texto_id AND t.locacao_id = _l.id
                          AND t.estado = 'rascunho' AND t.modelo_chave = _modelo_chave))) THEN
    RAISE EXCEPTION 'Origem inválida.' USING ERRCODE = '22023';
  END IF;
  IF _path IS NULL OR _path !~ ('^' || _l.organization_id::text || '/' || _l.id::text || '/minutas/[0-9a-f-]{36}[.](pdf|doc|docx)$')
     OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'locacao-documentos' AND o.name = _path) THEN
    RAISE EXCEPTION 'Arquivo da minuta não encontrado.' USING ERRCODE = '22023';
  END IF;
  IF _origem IN ('gerada', 'editada') THEN
    IF _path !~ '[.]pdf$' OR NOT public.locacao_modelo_garantia_ok(_l.garantia, _modelo_chave)
      OR _l.sem_administracao IS DISTINCT FROM (_modelo_chave LIKE '%_intermediacao') THEN
      RAISE EXCEPTION 'Esta garantia não tem modelo para gerar a minuta (PDF): anexe a minuta feita por fora.' USING ERRCODE = '22023';
    END IF;
    _mod := public.locacao_modelo_atual(_l.organization_id, _modelo_chave);
    IF _modelo_versao IS DISTINCT FROM (CASE WHEN _mod.organization_id IS NULL THEN 0 ELSE _mod.versao END) THEN
      RAISE EXCEPTION 'O modelo de contrato mudou enquanto você montava: recarregue e gere de novo.' USING ERRCODE = '22023';
    END IF;
  ELSIF _modelo_chave IS NOT NULL OR _modelo_versao IS NOT NULL THEN
    RAISE EXCEPTION 'Origem inválida.' USING ERRCODE = '22023';
  END IF;
  -- Tipo real gravado no storage tem de bater com a extensão (o navegador declara o tipo no upload).
  IF (SELECT o.metadata->>'mimetype' FROM storage.objects o WHERE o.bucket_id = 'locacao-documentos' AND o.name = _path)
     IS DISTINCT FROM (CASE WHEN _path LIKE '%.pdf' THEN 'application/pdf'
       WHEN _path LIKE '%.doc' THEN 'application/msword'
       ELSE 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' END) THEN
    RAISE EXCEPTION 'O tipo do arquivo não confere com a extensão (envie PDF ou Word).' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.locacao_minutas WHERE storage_path = _path) THEN
    RAISE EXCEPTION 'Arquivo já registrado.' USING ERRCODE = '22023';
  END IF;
  _m := _l.minuta;
  _o := CASE WHEN coalesce((_m->>'externa')::boolean, false) AND _origem = 'anexo' THEN 'externa' ELSE _origem END;
  _nm := left(coalesce(nullif(btrim(_nome), ''), 'minuta'), 200);
  -- A locação está travada (FOR UPDATE em locacao_pega): duas gravações seguidas não pegam o mesmo número.
  SELECT coalesce(max(versao), 0) + 1 INTO _v FROM public.locacao_minutas WHERE locacao_id = _l.id;
  INSERT INTO public.locacao_minutas (organization_id, locacao_id, versao, origem, storage_path, nome_arquivo, enviado_por,
    modelo_chave, modelo_versao, texto_id)
  VALUES (_l.organization_id, _l.id, _v, _o, _path, _nm, auth.uid(), CASE WHEN _o IN ('gerada', 'editada') THEN _modelo_chave END,
    CASE WHEN _o IN ('gerada', 'editada') THEN _modelo_versao END, CASE WHEN _o = 'editada' THEN _texto_id END)
  RETURNING id INTO _novo;
  PERFORM public.locacao_evento(_l, 'contratos', 'Minuta v' || _v || ' '
    || CASE _o WHEN 'gerada' THEN 'gerada pelo modelo "' || _mod.titulo || '" (texto '
         || CASE WHEN _modelo_versao = 0 THEN 'padrão' ELSE 'v' || _modelo_versao END || ') e guardada'
       WHEN 'editada' THEN 'com texto editado na tela a partir do modelo "' || _mod.titulo || '" (texto '
         || CASE WHEN _modelo_versao = 0 THEN 'padrão' ELSE 'v' || _modelo_versao END || ') e guardada'
       WHEN 'externa' THEN 'de outra RE/MAX anexada'
       ELSE 'anexada' END || ' (' || _nm || ')');
  -- Versão nova depois do envio: volta a "elaborando" para o corretor conferir a versão nova.
  IF coalesce(_m->>'estado', '') IN ('', 'com_corretor', 'aprovada') THEN
    IF _m->>'estado' IN ('com_corretor', 'aprovada') THEN
      PERFORM public.locacao_evento(_l, 'contratos', 'Minuta volta a "elaborando": a versão v' || _v
        || ' ainda não foi enviada ao corretor');
    END IF;
    _m := _m || jsonb_build_object('estado', 'elaborando');
    UPDATE public.locacoes SET minuta = _m, atualizado_em = now() WHERE id = _l.id;
  ELSE
    UPDATE public.locacoes SET atualizado_em = now() WHERE id = _l.id;
  END IF;
  RETURN jsonb_build_object('id', _novo, 'versao', _v);
END $$;

-- Permissões: funções internas fechadas; RPCs só com login.
REVOKE ALL ON FUNCTION public.locacao_texto_paragrafos(jsonb), public.locacao_texto_linhas(jsonb),
  public.locacao_texto_validar(jsonb), public.locacao_texto_blocos_faltando(text, jsonb), public.locacao_texto_marcadores(jsonb),
  public.locacao_texto_trava_alterada(public.locacoes, text, jsonb), public.locacao_texto_modelo_ok(public.locacoes, text, integer),
  public.locacao_texto_rev(uuid), public.locacao_minuta_textos_rev_trg(), public.locacao_texto_confere_rev(uuid, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.locacao_texto_ler(uuid, uuid),
  public.locacao_texto_guardar_gerada(uuid, text, text, text, integer, jsonb, text, jsonb),
  public.locacao_texto_rascunho_salvar(uuid, jsonb, integer, text, integer, text, jsonb, boolean),
  public.locacao_texto_regerar(uuid, jsonb, integer, text, integer, text, jsonb),
  public.locacao_texto_guardar(uuid, integer, text, text, text, jsonb, boolean, boolean),
  public.locacao_minuta_registrar(uuid, text, text, text, text, integer, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.locacao_texto_ler(uuid, uuid),
  public.locacao_texto_guardar_gerada(uuid, text, text, text, integer, jsonb, text, jsonb),
  public.locacao_texto_rascunho_salvar(uuid, jsonb, integer, text, integer, text, jsonb, boolean),
  public.locacao_texto_regerar(uuid, jsonb, integer, text, integer, text, jsonb),
  public.locacao_texto_guardar(uuid, integer, text, text, text, jsonb, boolean, boolean),
  public.locacao_minuta_registrar(uuid, text, text, text, text, integer, uuid) TO authenticated;
COMMIT;
