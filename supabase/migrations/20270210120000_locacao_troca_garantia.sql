-- ADM MAX — t_4110c949 (spec aprovada por Denis em 04/12/2026, tópico 6238, parte (a)).
-- Trocar garantia/modelo com o contrato já montado + pedido de troca pelo corretor + aviso de quem age na vez.
--
--  1) locacao_garantia_trocas: histórico de cada troca (antes/depois, motivo, quem, cópia dos campos da Montagem e da
--     ficha da garantia antiga, ids dos documentos/anexos arquivados e dos links invalidados). Acesso só por RPC.
--  2) locacao_garantia_pedidos: pedido de troca do corretor (um aberto por locação). Acesso só por RPC.
--  3) locacao_documentos / locacao_anexos ganham arquivado_troca_id (só marca; removido_em continua = "removido pelo
--     usuário"). locacao_minutas ganha garantia_na_geracao (gatilho: garantia da locação quando a versão foi guardada).
--  4) Regras de documentos ignoram o arquivado: locacao_docs_faltando, locacao_docs_parte (base do locacao_checklist_l),
--     locacao_partes_json, locacao_docs_completos_em, locacao_pacote_preparar e locacao_tem_apolice. Cada corpo é o
--     texto anterior com UMA troca: "removido_em IS NULL" passa a "removido_em IS NULL AND arquivado_troca_id IS NULL".
--  5) RPCs: locacao_trocar_garantia_previa (só leitura: impacto), locacao_trocar_garantia (grava tudo numa transação),
--     locacao_troca_pedir, locacao_troca_pedido_cancelar, locacao_troca_pedido_recusar, locacao_trocas_ler.
--  6) Avisos (mesma fila locacao_avisos e mesma trava LOCACAO_AVISOS_WHATSAPP no servidor): eventos troca_pedida e
--     troca_recusada; locacao_aviso_contratos (máx. 3 pessoas com papel contratos, sem quem disparou, sem o corretor);
--     locacao_avisos_reservar passa a considerar ativo o aviso troca_pedida dirigido a quem tem papel contratos.
--     A volta à Documentação reaproveita o aviso "devolvida" do gatilho existente, com chave <id>:devolvida:troca:<troca>.
--  7) Guarda da minuta: depois de uma troca, enviar ao corretor ou preparar a assinatura só com versão guardada DEPOIS
--     da troca (minuta.troca_versao_minima).
-- Nada é apagado. Desfazer: docs/sql/rollback/20270210120000_locacao_troca_garantia.rollback.sql.
-- Teste do banco (clone/homologação, transação desfeita): supabase/tests/run-locacao-troca-garantia.sh.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1) Tabelas novas -------------------------------------------------------------------------------------------------
CREATE TABLE public.locacao_garantia_trocas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  locacao_id uuid NOT NULL REFERENCES public.locacoes(id) ON DELETE CASCADE,
  de_garantia text NOT NULL,
  para_garantia text NOT NULL,
  de_tipo text NOT NULL,
  para_tipo text NOT NULL,
  de_sem_adm boolean NOT NULL,
  para_sem_adm boolean NOT NULL,
  de_modelo text,
  para_modelo text,
  de_seguradora text,
  para_seguradora text,
  de_cau_tipo text,
  para_cau_tipo text,
  motivo text NOT NULL CONSTRAINT locacao_garantia_trocas_motivo_check CHECK (length(motivo) BETWEEN 5 AND 500),
  campos_arquivados jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT locacao_garantia_trocas_campos_check CHECK (jsonb_typeof(campos_arquivados) = 'object'),
  ficha_arquivada jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT locacao_garantia_trocas_ficha_check CHECK (jsonb_typeof(ficha_arquivada) = 'object'),
  docs_arquivados uuid[] NOT NULL DEFAULT '{}',
  docs_reativados uuid[] NOT NULL DEFAULT '{}',
  anexos_arquivados uuid[] NOT NULL DEFAULT '{}',
  anexos_reativados uuid[] NOT NULL DEFAULT '{}',
  links_invalidados text[] NOT NULL DEFAULT '{}',
  minutas_historico integer[] NOT NULL DEFAULT '{}',
  etapa_antes text NOT NULL,
  etapa_depois text NOT NULL,
  pedido_id uuid,
  feito_por uuid,
  feito_em timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX locacao_garantia_trocas_loc_idx ON public.locacao_garantia_trocas (locacao_id, feito_em);

CREATE TABLE public.locacao_garantia_pedidos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  locacao_id uuid NOT NULL REFERENCES public.locacoes(id) ON DELETE CASCADE,
  de_garantia text NOT NULL,
  para_garantia text NOT NULL CONSTRAINT locacao_garantia_pedidos_para_check CHECK (para_garantia IN
    ('fiador', 'caucao', 'seguro_fianca', 'loft', 'titulo_capitalizacao', 'outras')),
  para_modelo jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT locacao_garantia_pedidos_modelo_check CHECK (jsonb_typeof(para_modelo) = 'object'),
  motivo text NOT NULL CONSTRAINT locacao_garantia_pedidos_motivo_check CHECK (length(motivo) BETWEEN 5 AND 500),
  estado text NOT NULL DEFAULT 'aberto' CONSTRAINT locacao_garantia_pedidos_estado_check
    CHECK (estado IN ('aberto', 'atendido', 'recusado', 'cancelado')),
  pedido_por uuid NOT NULL,
  pedido_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  resolvido_por uuid,
  resolvido_em timestamptz,
  motivo_resolucao text CONSTRAINT locacao_garantia_pedidos_resolucao_check
    CHECK (motivo_resolucao IS NULL OR length(motivo_resolucao) <= 500),
  troca_id uuid REFERENCES public.locacao_garantia_trocas(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX locacao_garantia_pedidos_aberto_uidx ON public.locacao_garantia_pedidos (locacao_id)
  WHERE estado = 'aberto';
CREATE INDEX locacao_garantia_pedidos_loc_idx ON public.locacao_garantia_pedidos (locacao_id, pedido_em);

ALTER TABLE public.locacao_garantia_trocas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.locacao_garantia_pedidos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.locacao_garantia_trocas, public.locacao_garantia_pedidos FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.locacao_garantia_trocas, public.locacao_garantia_pedidos TO service_role;

-- 2) Colunas novas (nullable, sem preenchimento retroativo) ------------------------------------------------------------
ALTER TABLE public.locacao_documentos
  ADD COLUMN arquivado_troca_id uuid REFERENCES public.locacao_garantia_trocas(id) ON DELETE SET NULL;
ALTER TABLE public.locacao_anexos
  ADD COLUMN arquivado_troca_id uuid REFERENCES public.locacao_garantia_trocas(id) ON DELETE SET NULL;
ALTER TABLE public.locacao_minutas ADD COLUMN garantia_na_geracao text;

-- Garantia da locação no momento em que a versão da minuta foi guardada (etiqueta "gerada com a garantia anterior").
CREATE FUNCTION public.locacao_trg_minuta_garantia() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  NEW.garantia_na_geracao := coalesce(NEW.garantia_na_geracao,
    (SELECT l.garantia FROM public.locacoes l WHERE l.id = NEW.locacao_id));
  RETURN NEW;
END $$;
CREATE TRIGGER locacao_minutas_00_garantia BEFORE INSERT ON public.locacao_minutas
  FOR EACH ROW EXECUTE FUNCTION public.locacao_trg_minuta_garantia();

-- 3) Avisos: 2 eventos novos ----------------------------------------------------------------------------------------
ALTER TABLE public.locacao_avisos DROP CONSTRAINT locacao_avisos_evento_check;
ALTER TABLE public.locacao_avisos ADD CONSTRAINT locacao_avisos_evento_check
  CHECK (evento IN ('minuta_enviada', 'pendencia', 'ajuste', 'devolvida', 'andamento',
                    'vistoria_vespera', 'vistoria_2h', 'vistoria_concluida', 'troca_pedida', 'troca_recusada'));

-- 4) Regras puras (espelho de src/lib/locacao-troca.ts; o teste vitest confere as listas) ----------------------------
CREATE FUNCTION public.locacao_troca_seguradora_rotulo(_s text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT CASE _s WHEN 'porto' THEN 'Porto' WHEN 'pottencial' THEN 'Pottencial' WHEN 'tokio' THEN 'Tokio Marine'
    WHEN 'almada' THEN 'Almada' ELSE _s END
$$;

-- Espelho de chaveModeloLocacao (sem o sufixo _intermediacao).
CREATE FUNCTION public.locacao_troca_modelo(_garantia text, _seg text, _cau text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT CASE
    WHEN _garantia = 'fiador' THEN 'fiador'
    WHEN _garantia = 'loft' THEN 'loft'
    WHEN _garantia = 'outras' THEN CASE WHEN _cau = 'imovel' THEN 'caucao_imovel' END
    WHEN _garantia = 'caucao' THEN CASE _cau WHEN 'dinheiro' THEN 'caucao_dinheiro' WHEN 'imovel' THEN 'caucao_imovel' END
    WHEN _garantia = 'seguro_fianca' AND _seg IN ('porto', 'pottencial', 'tokio', 'almada') THEN 'seguro_' || _seg
  END
$$;

-- "Seguro-fiança (Porto)", "Caução (imóvel)", "Fiador".
CREATE FUNCTION public.locacao_troca_rotulo(_garantia text, _seg text, _cau text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT public.locacao_garantia_rotulo(_garantia) || CASE
    WHEN _garantia = 'seguro_fianca' AND _seg IS NOT NULL THEN ' (' || public.locacao_troca_seguradora_rotulo(_seg) || ')'
    WHEN _garantia IN ('caucao', 'outras') AND _cau IS NOT NULL THEN ' (' || CASE _cau WHEN 'imovel' THEN 'imóvel'
      ELSE _cau END || ')'
    ELSE '' END
$$;

-- Campos d_* da Montagem que pertencem à garantia/modelo (espelho de CAMPOS_GARANTIA em locacao-montagem.ts).
-- Caução sem tipo definido: os dois grupos de caução.
CREATE FUNCTION public.locacao_troca_campos_grupo(_garantia text, _modelo text) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT ARRAY(SELECT DISTINCT 'd_' || k FROM unnest(CASE
    WHEN _garantia = 'fiador' THEN ARRAY['fia_nome', 'fia_cpf', 'fia_rg', 'fia_nacionalidade', 'fia_estado_civil',
      'fia_profissao', 'fia_endereco', 'fia_conj_nome', 'fia_conj_cpf', 'fia_matricula', 'fia_cartorio']
    WHEN _garantia = 'seguro_fianca' THEN ARRAY['seg_seguradora', 'seg_apolice']
    WHEN _garantia = 'loft' THEN ARRAY['loft_numero']
    WHEN _garantia IN ('caucao', 'outras') THEN
      CASE WHEN _modelo IS DISTINCT FROM 'caucao_imovel'
        THEN ARRAY['cau_tipo', 'cau_valor', 'cau_meses', 'cau_forma', 'cau_favorecido'] ELSE ARRAY[]::text[] END
      || CASE WHEN _modelo IS DISTINCT FROM 'caucao_dinheiro'
        THEN ARRAY['cau_tipo', 'cauc_nome', 'cauc_cpf', 'cauc_rg', 'cauc_nacionalidade', 'cauc_estado_civil',
          'cauc_profissao', 'cauc_endereco', 'cauc_imovel_descricao', 'cauc_imovel_matricula', 'cauc_imovel_cartorio']
        ELSE ARRAY[]::text[] END
    ELSE ARRAY[]::text[] END) k ORDER BY 1)
$$;

-- Combinação com que uma versão da minuta foi gerada, se uma troca já a pôs no histórico (etiqueta "gerada com a
-- garantia anterior"). NULL = versão posterior à última troca. Ex.: "Seguro-fiança (Porto)", "Caução (dinheiro), residencial".
CREATE FUNCTION public.locacao_troca_minuta_combinacao(_loc uuid, _versao integer) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT public.locacao_troca_rotulo(t.de_garantia, t.de_seguradora, t.de_cau_tipo)
      || CASE WHEN t.de_tipo <> t.para_tipo THEN ', ' || t.de_tipo ELSE '' END
      || CASE WHEN t.de_sem_adm <> t.para_sem_adm
           THEN CASE WHEN t.de_sem_adm THEN ', só intermediação' ELSE ', com administração' END ELSE '' END
    FROM public.locacao_garantia_trocas t
   WHERE t.locacao_id = _loc AND _versao = ANY (t.minutas_historico)
   ORDER BY t.feito_em LIMIT 1
$$;

-- Anexo continua valendo depois da troca? Apólice: garantia seguro-fiança E o mesmo modelo (seguradora) de quando foi
-- anexada. Termos da Loft: garantia Loft. Outros tipos: não. Espelho de anexoVale em src/lib/locacao-troca.ts.
CREATE FUNCTION public.locacao_troca_anexo_vale(_tipo text, _modelo_do_anexo text, _garantia text, _modelo text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT coalesce((_tipo = 'apolice' AND _garantia = 'seguro_fianca' AND _modelo_do_anexo IS NOT DISTINCT FROM _modelo)
    OR (_tipo = 'loft_termos' AND _garantia = 'loft'), false)
$$;

-- Situação atual: garantia, tipo, administração e modelo (seguradora/caução lidos como a Montagem lê: o campo salvo
-- na Montagem vale; sem ele, os dados do contrato).
CREATE FUNCTION public.locacao_troca_atual(_l public.locacoes) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _c jsonb; _v jsonb; _seg text; _cau text;
BEGIN
  SELECT m.campos INTO _c FROM public.locacao_montagem m WHERE m.locacao_id = _l.id;
  _c := coalesce(_c, '{}'::jsonb);
  _v := coalesce(public.locacao_contrato_valores(_l), '{}'::jsonb);
  _seg := nullif(btrim(CASE WHEN _c ? 'd_seg_seguradora' THEN _c->>'d_seg_seguradora' ELSE _v->>'seg_seguradora' END), '');
  _cau := nullif(btrim(CASE WHEN _c ? 'd_cau_tipo' THEN _c->>'d_cau_tipo' ELSE _v->>'cau_tipo' END), '');
  IF _l.garantia <> 'seguro_fianca' THEN _seg := NULL; END IF;
  IF _l.garantia NOT IN ('caucao', 'outras') THEN _cau := NULL; END IF;
  RETURN jsonb_build_object('garantia', _l.garantia, 'tipo', _l.tipo, 'sem_administracao', _l.sem_administracao,
    'taxa_adm', _l.taxa_adm, 'imovel_tipo', _l.imovel_tipo, 'seguradora', _seg, 'cau_tipo', _cau,
    'modelo', public.locacao_troca_modelo(_l.garantia, _seg, _cau),
    'rotulo', public.locacao_troca_rotulo(_l.garantia, _seg, _cau));
END $$;

-- Quem troca e quando (R1). Admin/super_admin entram por locacao_tem_papel.
CREATE FUNCTION public.locacao_troca_exige(_l public.locacoes) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  IF NOT public.locacao_tem_papel(auth.uid(), 'contratos') THEN
    RAISE EXCEPTION 'Só o setor de contratos troca a garantia. O corretor pede pelo botão "Pedir troca de garantia/modelo".'
      USING ERRCODE = '42501';
  END IF;
  IF _l.etapa NOT IN ('conferencia', 'minuta', 'assinatura') THEN
    RAISE EXCEPTION 'Troca de garantia só nas etapas Conferência, Minuta e Assinatura (antes do envio).' USING ERRCODE = '22023';
  END IF;
  IF _l.etapa = 'assinatura' AND _l.assinatura->>'enviado_em' IS NOT NULL THEN
    RAISE EXCEPTION 'Envio para assinatura já registrado. Cancele o envelope (manual, DocuSign) e peça ao Denis para reabrir.'
      USING ERRCODE = '22023';
  END IF;
END $$;

-- Plano da troca (sem gravar nada): valida a combinação nova e calcula o impacto. Usado pela prévia e pela troca.
CREATE FUNCTION public.locacao_troca_plano(_l public.locacoes, _dados jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _de jsonb := public.locacao_troca_atual(_l); _n public.locacoes := _l; _g text; _seg text; _cau text; _tipo text;
  _it text; _sem boolean; _taxa numeric; _mod text; _ck_a text[]; _ck_n text[]; _faltam text[]; _c jsonb;
  _arq_campos text[]; _etapa text; _dev boolean := false;
BEGIN
  IF _dados IS NULL OR jsonb_typeof(_dados) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(_dados) k WHERE k NOT IN
     ('garantia', 'seguradora', 'cau_tipo', 'tipo', 'imovel_tipo', 'sem_administracao', 'taxa_adm', 'motivo', 'entendi')) THEN
    RAISE EXCEPTION 'Campos inválidos' USING ERRCODE = '22023';
  END IF;
  _g := coalesce(nullif(btrim(coalesce(_dados->>'garantia', '')), ''), _l.garantia);
  IF _g NOT IN ('fiador', 'caucao', 'seguro_fianca', 'loft', 'titulo_capitalizacao', 'outras') THEN
    RAISE EXCEPTION 'Garantia inválida.' USING ERRCODE = '22023';
  END IF;
  _seg := CASE WHEN _g = 'seguro_fianca' THEN coalesce(nullif(btrim(coalesce(_dados->>'seguradora', '')), ''), _de->>'seguradora') END;
  IF _seg IS NOT NULL AND _seg NOT IN ('porto', 'pottencial', 'tokio', 'almada') THEN
    RAISE EXCEPTION 'Seguradora inválida.' USING ERRCODE = '22023';
  END IF;
  _cau := CASE WHEN _g IN ('caucao', 'outras') THEN coalesce(nullif(btrim(coalesce(_dados->>'cau_tipo', '')), ''), _de->>'cau_tipo') END;
  IF _cau IS NOT NULL AND _cau NOT IN ('dinheiro', 'imovel') THEN
    RAISE EXCEPTION 'Tipo de caução inválido.' USING ERRCODE = '22023';
  END IF;
  _tipo := coalesce(nullif(btrim(coalesce(_dados->>'tipo', '')), ''), _l.tipo);
  IF _tipo NOT IN ('residencial', 'comercial') THEN RAISE EXCEPTION 'Tipo inválido.' USING ERRCODE = '22023'; END IF;
  -- O tipo sai do tipo do imóvel (gatilho de abertura): comercial ↔ residencial troca também o tipo do imóvel.
  _it := _l.imovel_tipo;
  IF _l.imovel_tipo IS NOT NULL AND _tipo = 'comercial' THEN
    _it := 'comercial';
  ELSIF _l.imovel_tipo = 'comercial' AND _tipo = 'residencial' THEN
    _it := nullif(btrim(coalesce(_dados->>'imovel_tipo', '')), '');
    IF _it IS NULL OR _it NOT IN ('casa', 'condominio') THEN
      RAISE EXCEPTION 'Para residencial, informe se o imóvel é casa de rua ou condomínio.' USING ERRCODE = '22023';
    END IF;
  END IF;
  _sem := CASE WHEN _dados ? 'sem_administracao' AND jsonb_typeof(_dados->'sem_administracao') = 'boolean'
               THEN (_dados->>'sem_administracao')::boolean ELSE _l.sem_administracao END;
  -- R5: mesma regra de locacao_salvar_pre (sem administração = taxa 0; voltando para "com", 10% se não informada).
  _taxa := CASE WHEN _sem THEN 0
                ELSE coalesce(nullif(_dados->>'taxa_adm', '')::numeric, CASE WHEN _l.sem_administracao THEN 10 ELSE _l.taxa_adm END) END;
  IF NOT _sem AND (_taxa <= 0 OR _taxa > 30) THEN
    RAISE EXCEPTION 'Taxa de administração inválida (maior que 0 e até 30%%).' USING ERRCODE = '22023';
  END IF;
  _mod := public.locacao_troca_modelo(_g, _seg, _cau);
  -- R2
  IF _g = _l.garantia AND _tipo = _l.tipo AND _sem = _l.sem_administracao AND _seg IS NOT DISTINCT FROM _de->>'seguradora'
     AND _cau IS NOT DISTINCT FROM _de->>'cau_tipo' THEN
    RAISE EXCEPTION 'Nada mudou: escolha uma garantia, tipo ou modelo diferente.' USING ERRCODE = '22023';
  END IF;
  _n.garantia := _g; _n.tipo := _tipo; _n.imovel_tipo := _it; _n.sem_administracao := _sem; _n.taxa_adm := _taxa;
  _ck_a := public.locacao_checklist_l(_l);
  _ck_n := public.locacao_checklist_l(_n);
  -- Faltam: itens obrigatórios da lista nova sem arquivo (o arquivado que volta a valer é reativado, então conta).
  SELECT coalesce(array_agg(t.i ORDER BY t.n), ARRAY[]::text[]) INTO _faltam FROM unnest(_ck_n) WITH ORDINALITY t(i, n)
   WHERE NOT public.locacao_doc_opcional(t.i)
     AND NOT EXISTS (SELECT 1 FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.item = t.i AND d.removido_em IS NULL);
  SELECT m.campos INTO _c FROM public.locacao_montagem m WHERE m.locacao_id = _l.id;
  _c := coalesce(_c, '{}'::jsonb);
  -- Sai o que é só da garantia antiga. Mudando o MODELO dentro da mesma garantia (Porto → Pottencial, caução
  -- dinheiro → imóvel), todos os campos do modelo antigo saem também (nº de apólice, dados do caucionante…): a
  -- seguradora/caução nova é gravada pela troca e o resto é preenchido de novo (devolução do revisor, 1ª rodada).
  SELECT coalesce(array_agg(k ORDER BY k), ARRAY[]::text[]) INTO _arq_campos
    FROM unnest(public.locacao_troca_campos_grupo(_l.garantia, _de->>'modelo')) k
   WHERE _c ? k AND (NOT k = ANY (public.locacao_troca_campos_grupo(_g, _mod)) OR _de->>'modelo' IS DISTINCT FROM _mod);
  IF cardinality(_faltam) > 0 THEN _etapa := 'documentacao'; _dev := true;
  ELSIF _l.etapa = 'assinatura' THEN _etapa := 'minuta';
  ELSE _etapa := _l.etapa; END IF;
  RETURN jsonb_build_object(
    'de', _de,
    'para', jsonb_build_object('garantia', _g, 'tipo', _tipo, 'sem_administracao', _sem, 'taxa_adm', _taxa,
      'imovel_tipo', _it, 'seguradora', _seg, 'cau_tipo', _cau, 'modelo', _mod,
      'rotulo', public.locacao_troca_rotulo(_g, _seg, _cau)),
    'etapa', _l.etapa, 'etapa_depois', _etapa, 'devolvida', _dev,
    'checklist_atual', to_jsonb(_ck_a), 'checklist_novo', to_jsonb(_ck_n), 'faltam', to_jsonb(_faltam),
    'entregues', (SELECT coalesce(jsonb_agg(jsonb_build_object('item', d.item, 'arquivado', d.arquivado_troca_id IS NOT NULL)
        ORDER BY d.enviado_em), '[]'::jsonb)
      FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.removido_em IS NULL),
    -- vale_depois: o anexo vale depois da troca (apólice só no mesmo modelo/seguradora; arquivado: modelo da troca que o arquivou).
    'anexos', (SELECT coalesce(jsonb_agg(jsonb_build_object('tipo', a.tipo, 'arquivado', a.arquivado_troca_id IS NOT NULL,
        'vale_depois', public.locacao_troca_anexo_vale(a.tipo,
          CASE WHEN a.arquivado_troca_id IS NOT NULL THEN t.de_modelo ELSE _de->>'modelo' END, _g, _mod))
        ORDER BY a.enviado_em), '[]'::jsonb) FROM public.locacao_anexos a
        LEFT JOIN public.locacao_garantia_trocas t ON t.id = a.arquivado_troca_id WHERE a.locacao_id = _l.id),
    'links_ativos', (SELECT coalesce(jsonb_agg(DISTINCT x.parte), '[]'::jsonb) FROM (
        SELECT k.parte FROM public.locacao_links k WHERE k.locacao_id = _l.id AND k.expira_em > now()
        UNION ALL SELECT k.parte FROM public.locacao_pre_links k WHERE k.locacao_id = _l.id AND k.expira_em > now()) x),
    'minutas', (SELECT coalesce(jsonb_agg(v.versao ORDER BY v.versao), '[]'::jsonb)
      FROM public.locacao_minutas v WHERE v.locacao_id = _l.id),
    'campos_arquivar', to_jsonb(_arq_campos));
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
  RAISE EXCEPTION 'Valor inválido na troca de garantia' USING ERRCODE = '22023';
END $$;

-- 5) Avisos para o setor de contratos (máx. 3; nunca quem disparou nem o corretor da locação) ------------------------
CREATE FUNCTION public.locacao_aviso_contratos(_l public.locacoes, _evento text, _chave_base text, _texto text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _dest uuid[];
BEGIN
  IF _l.situacao <> 'ativa' OR length(btrim(coalesce(_texto, ''))) = 0 THEN RETURN 0; END IF;
  SELECT coalesce(array_agg(x.user_id ORDER BY x.criado_em, x.user_id), ARRAY[]::uuid[]) INTO _dest FROM (
    SELECT p.user_id, p.criado_em FROM public.locacao_papeis p
      JOIN public.profiles pr ON pr.id = p.user_id AND pr.organization_id = p.organization_id
     WHERE p.organization_id = _l.organization_id AND p.papel = 'contratos' AND pr.ativo
       AND p.user_id IS DISTINCT FROM auth.uid() AND p.user_id <> _l.corretor_id
       AND NOT coalesce((SELECT bool_and(r.notificar_whatsapp = false) FROM public.user_roles r
                          WHERE r.user_id = p.user_id AND r.organization_id = _l.organization_id), false)
     ORDER BY p.criado_em, p.user_id LIMIT 3) x;
  INSERT INTO public.locacao_avisos (organization_id, locacao_id, evento, chave, destinatario_id, texto)
  SELECT _l.organization_id, _l.id, _evento, _chave_base || ':' || u, u, left(btrim(_texto), 600) FROM unnest(_dest) u
  ON CONFLICT (chave) DO NOTHING;
  RETURN cardinality(_dest);
END $$;

-- 6) RPCs ---------------------------------------------------------------------------------------------------------
CREATE FUNCTION public.locacao_trocar_garantia_previa(_id uuid, _dados jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _l public.locacoes := public.locacao_pega(_id);
BEGIN
  PERFORM public.locacao_troca_exige(_l);
  RETURN public.locacao_troca_plano(_l, _dados);
END $$;

CREATE FUNCTION public.locacao_trocar_garantia(_id uuid, _dados jsonb, _pedido_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _l public.locacoes := public.locacao_pega(_id); _p jsonb; _para jsonb; _de jsonb; _mot text; _tr uuid;
  _ped public.locacao_garantia_pedidos; _c jsonb; _arq jsonb; _ant jsonb; _ck_a text[]; _ck_n text[]; _faltam text[];
  _docs uuid[]; _docs_r uuid[]; _anx uuid[]; _anx_r uuid[]; _links text[]; _vers integer[]; _m jsonb;
  _etapa_antes text := _l.etapa; _desc text; _rot_de text; _rot_para text;
BEGIN
  PERFORM public.locacao_troca_exige(_l);
  _mot := btrim(coalesce(_dados->>'motivo', ''));
  IF length(_mot) < 5 OR length(_mot) > 500 THEN
    RAISE EXCEPTION 'Escreva o motivo da troca (5 a 500 caracteres).' USING ERRCODE = '22023';
  END IF;
  IF coalesce(_dados->>'entendi', '') <> 'true' THEN
    RAISE EXCEPTION 'Confirme que entendeu: a minuta atual deixa de valer.' USING ERRCODE = '22023';
  END IF;
  _p := public.locacao_troca_plano(_l, _dados);
  _de := _p->'de'; _para := _p->'para';
  _rot_de := _de->>'rotulo'; _rot_para := _para->>'rotulo';
  SELECT * INTO _ped FROM public.locacao_garantia_pedidos WHERE locacao_id = _l.id AND estado = 'aberto' FOR UPDATE;
  IF _pedido_id IS NOT NULL AND _ped.id IS DISTINCT FROM _pedido_id THEN
    RAISE EXCEPTION 'Este pedido de troca não está mais aberto: recarregue.' USING ERRCODE = '22023';
  END IF;
  _ck_a := ARRAY(SELECT jsonb_array_elements_text(_p->'checklist_atual'));
  _ck_n := ARRAY(SELECT jsonb_array_elements_text(_p->'checklist_novo'));
  _faltam := ARRAY(SELECT jsonb_array_elements_text(_p->'faltam'));
  SELECT coalesce(array_agg(v.versao ORDER BY v.versao), ARRAY[]::integer[]) INTO _vers
    FROM public.locacao_minutas v WHERE v.locacao_id = _l.id;

  -- Campos da Montagem: os d_* da garantia antiga saem (ficam na cópia); voltando a uma garantia, os campos que ela
  -- tinha na última saída voltam (só os que estão vazios agora). Seguradora/caução nova entram na Montagem.
  SELECT m.campos INTO _c FROM public.locacao_montagem m WHERE m.locacao_id = _l.id FOR UPDATE;
  _c := coalesce(_c, '{}'::jsonb);
  SELECT coalesce(jsonb_object_agg(k, _c->k), '{}'::jsonb) INTO _arq FROM jsonb_array_elements_text(_p->'campos_arquivar') k;
  _c := _c - ARRAY(SELECT jsonb_array_elements_text(_p->'campos_arquivar'));
  SELECT t.campos_arquivados INTO _ant FROM public.locacao_garantia_trocas t
   WHERE t.locacao_id = _l.id AND t.de_garantia = _para->>'garantia' AND t.de_modelo IS NOT DISTINCT FROM _para->>'modelo'
   ORDER BY t.feito_em DESC LIMIT 1;
  IF _ant IS NOT NULL THEN
    _c := coalesce((SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(_ant) e
                     WHERE NOT _c ? e.key AND e.key = ANY (public.locacao_troca_campos_grupo(_para->>'garantia', _para->>'modelo'))),
                   '{}'::jsonb) || _c;
  END IF;
  IF _para->>'seguradora' IS NOT NULL THEN _c := _c || jsonb_build_object('d_seg_seguradora', _para->>'seguradora'); END IF;
  IF _para->>'cau_tipo' IS NOT NULL THEN _c := _c || jsonb_build_object('d_cau_tipo', _para->>'cau_tipo'); END IF;

  INSERT INTO public.locacao_garantia_trocas (organization_id, locacao_id, de_garantia, para_garantia, de_tipo, para_tipo,
    de_sem_adm, para_sem_adm, de_modelo, para_modelo, de_seguradora, para_seguradora, de_cau_tipo, para_cau_tipo, motivo,
    campos_arquivados, ficha_arquivada, minutas_historico, etapa_antes, etapa_depois, pedido_id, feito_por)
  VALUES (_l.organization_id, _l.id, _de->>'garantia', _para->>'garantia', _de->>'tipo', _para->>'tipo',
    (_de->>'sem_administracao')::boolean, (_para->>'sem_administracao')::boolean, _de->>'modelo', _para->>'modelo',
    _de->>'seguradora', _para->>'seguradora', _de->>'cau_tipo', _para->>'cau_tipo', _mot, _arq,
    jsonb_strip_nulls(jsonb_build_object('fiador', _l.ficha->'fiador', 'fiador_pessoa', _l.ficha->'fiador_pessoa',
      'garantia_outra', _l.ficha->'garantia_outra')),
    _vers, _etapa_antes, _p->>'etapa_depois', _ped.id, auth.uid())
  RETURNING id INTO _tr;

  INSERT INTO public.locacao_montagem (locacao_id, organization_id, campos) VALUES (_l.id, _l.organization_id, _c)
  ON CONFLICT (locacao_id) DO UPDATE SET campos = EXCLUDED.campos, atualizado_em = now();

  -- R9: a ficha não perde nada; só garantia, tipo, administração (e taxa) mudam.
  UPDATE public.locacoes SET garantia = _para->>'garantia', tipo = _para->>'tipo', imovel_tipo = _para->>'imovel_tipo',
    sem_administracao = (_para->>'sem_administracao')::boolean, taxa_adm = (_para->>'taxa_adm')::numeric, atualizado_em = now()
   WHERE id = _l.id RETURNING * INTO _l;

  -- Documentos (R4/R6): arquivado da lista nova volta a valer; o que era da garantia antiga e saiu da lista é arquivado.
  WITH u AS (UPDATE public.locacao_documentos d SET arquivado_troca_id = NULL
              WHERE d.locacao_id = _l.id AND d.arquivado_troca_id IS NOT NULL AND d.removido_em IS NULL AND d.item = ANY (_ck_n)
              RETURNING d.id)
  SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO _docs_r FROM u;
  WITH u AS (UPDATE public.locacao_documentos d SET arquivado_troca_id = _tr
              WHERE d.locacao_id = _l.id AND d.arquivado_troca_id IS NULL AND d.removido_em IS NULL
                AND d.item = ANY (_ck_a) AND NOT d.item = ANY (_ck_n)
              RETURNING d.id)
  SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO _docs FROM u;
  -- Apólice (seguro-fiança): vale só para o MODELO (seguradora) em que foi anexada; termos da Loft: só para Loft.
  -- Porto → Pottencial arquiva a apólice Porto (a entrega das chaves volta a pedir apólice); voltando para Porto, ela
  -- reativa. O modelo de um anexo arquivado é o de_modelo da troca que o arquivou.
  WITH u AS (UPDATE public.locacao_anexos a SET arquivado_troca_id = NULL
               FROM public.locacao_garantia_trocas t
              WHERE t.id = a.arquivado_troca_id AND a.locacao_id = _l.id
                AND public.locacao_troca_anexo_vale(a.tipo, t.de_modelo, _l.garantia, _para->>'modelo')
              RETURNING a.id)
  SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO _anx_r FROM u;
  WITH u AS (UPDATE public.locacao_anexos a SET arquivado_troca_id = _tr
              WHERE a.locacao_id = _l.id AND a.arquivado_troca_id IS NULL AND NOT a.id = ANY (_anx_r)
                AND NOT public.locacao_troca_anexo_vale(a.tipo, _de->>'modelo', _l.garantia, _para->>'modelo')
              RETURNING a.id)
  SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO _anx FROM u;
  -- Links do cliente da parte que deixou de existir: expiram agora (nunca DELETE; dados já enviados ficam).
  _links := ARRAY[]::text[];
  IF _l.garantia <> 'fiador' THEN
    WITH u AS (UPDATE public.locacao_links k SET expira_em = now()
                WHERE k.locacao_id = _l.id AND k.parte = 'fiador' AND k.expira_em > now() RETURNING 'link:' || k.id::text AS x)
    SELECT coalesce(array_agg(x), ARRAY[]::text[]) INTO _links FROM u;
    WITH u AS (UPDATE public.locacao_pre_links k SET expira_em = now()
                WHERE k.locacao_id = _l.id AND k.parte = 'fiador' AND k.expira_em > now() RETURNING 'pre:' || k.id::text AS x)
    SELECT _links || coalesce(array_agg(x), ARRAY[]::text[]) INTO _links FROM u;
  END IF;

  -- Minuta (R7): versões guardadas ficam no histórico; vale só versão nova, guardada depois da troca.
  IF cardinality(_vers) > 0 THEN
    _m := (_l.minuta - 'versao_enviada' - 'versao_assinatura')
      || jsonb_build_object('troca_versao_minima', _vers[cardinality(_vers)] + 1);
    IF _m->>'estado' IN ('com_corretor', 'aprovada') THEN _m := _m || jsonb_build_object('estado', 'elaborando'); END IF;
    UPDATE public.locacoes SET minuta = _m WHERE id = _l.id RETURNING * INTO _l;
  END IF;

  UPDATE public.locacao_garantia_trocas SET docs_arquivados = _docs, docs_reativados = _docs_r, anexos_arquivados = _anx,
    anexos_reativados = _anx_r, links_invalidados = _links WHERE id = _tr;

  _desc := 'Garantia/modelo trocado: ' || CASE WHEN _rot_de IS DISTINCT FROM _rot_para THEN _rot_de || ' → ' || _rot_para ELSE _rot_para END
    || CASE WHEN _de->>'tipo' <> _para->>'tipo' THEN '; ' || (_de->>'tipo') || ' → ' || (_para->>'tipo') ELSE '' END
    || CASE WHEN _de->>'sem_administracao' <> _para->>'sem_administracao'
         THEN '; ' || CASE WHEN (_para->>'sem_administracao')::boolean THEN 'com administração → só intermediação'
                           ELSE 'só intermediação → com administração' END ELSE '' END
    || '. Motivo: ' || _mot;
  PERFORM public.locacao_evento(_l, 'contratos', _desc);
  IF cardinality(_docs) + cardinality(_anx) + cardinality(_links) > 0 THEN
    PERFORM public.locacao_evento(_l, 'contratos', 'Arquivado (nada apagado): ' || cardinality(_docs) || ' documento(s), '
      || cardinality(_anx) || ' anexo(s) da garantia anterior; ' || cardinality(_links) || ' link(s) do cliente invalidado(s)');
  END IF;
  IF cardinality(_docs_r) + cardinality(_anx_r) > 0 THEN
    PERFORM public.locacao_evento(_l, 'contratos', 'Reativado da garantia anterior: ' || cardinality(_docs_r)
      || ' documento(s) e ' || cardinality(_anx_r) || ' anexo(s)');
  END IF;
  IF cardinality(_vers) > 0 THEN
    PERFORM public.locacao_evento(_l, 'contratos', 'Minuta(s) v' || array_to_string(_vers, ', v')
      || ' ficam no histórico (gerada com a garantia anterior): gere e envie a v' || (_vers[cardinality(_vers)] + 1));
  END IF;

  IF (_p->>'devolvida')::boolean THEN
    _l := public.locacao_mover(_l.id, 'documentacao', true,
      left('Garantia trocada de ' || _rot_de || ' para ' || _rot_para || '; faltam: ' || array_to_string(_faltam, '; '), 500));
    -- O gatilho de avisos já gravou o "devolvida" para o corretor (chave da transação). Chave fixa desta troca.
    UPDATE public.locacao_avisos SET chave = _l.id::text || ':devolvida:troca:' || _tr::text
     WHERE locacao_id = _l.id AND evento = 'devolvida'
       AND chave LIKE _l.id::text || ':devolvida:' || txid_current()::text || ':%';
    PERFORM public.locacao_evento(_l, 'contratos', 'Locação volta para Documentação (devolvida ao corretor): faltam '
      || cardinality(_faltam) || ' documento(s) da garantia nova');
  ELSIF _etapa_antes = 'assinatura' THEN
    UPDATE public.locacoes SET assinatura = '{}'::jsonb WHERE id = _l.id;
    _l := public.locacao_mover(_l.id, 'minuta', false, NULL);
    PERFORM public.locacao_evento(_l, 'contratos', 'Locação volta para Minuta: gerar e enviar a versão nova antes da assinatura');
  END IF;
  PERFORM public.locacao_docs_situacao(_l.id);

  IF _ped.id IS NOT NULL THEN
    UPDATE public.locacao_garantia_pedidos SET estado = 'atendido', resolvido_por = auth.uid(), resolvido_em = now(), troca_id = _tr
     WHERE id = _ped.id;
    PERFORM public.locacao_evento(_l, 'contratos', 'Pedido de troca do corretor atendido');
  END IF;
  SELECT * INTO _l FROM public.locacoes WHERE id = _l.id;
  RETURN jsonb_build_object('ok', true, 'troca_id', _tr, 'etapa', _l.etapa, 'devolvida', _l.devolvida,
    'faltam', to_jsonb(_faltam), 'pedido_atendido', _ped.id);
END $$;

-- Pedido do corretor (item 6): ele não troca; pede. Um aberto por locação.
CREATE FUNCTION public.locacao_troca_pedir(_id uuid, _dados jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _l public.locacoes := public.locacao_pega(_id); _de jsonb; _g text; _seg text; _cau text; _mot text;
  _ab public.locacao_garantia_pedidos; _pid uuid; _n integer; _rot text;
BEGIN
  IF _l.corretor_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Só o corretor da locação pede troca de garantia.' USING ERRCODE = '42501';
  END IF;
  IF _l.etapa NOT IN ('documentacao', 'conferencia', 'minuta', 'assinatura') THEN
    RAISE EXCEPTION 'Pedido de troca só nas etapas Documentação, Conferência, Minuta e Assinatura (antes do envio).'
      USING ERRCODE = '22023';
  END IF;
  IF _l.etapa = 'assinatura' AND _l.assinatura->>'enviado_em' IS NOT NULL THEN
    RAISE EXCEPTION 'Envio para assinatura já registrado: não dá mais para trocar a garantia.' USING ERRCODE = '22023';
  END IF;
  IF _dados IS NULL OR jsonb_typeof(_dados) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(_dados) k
     WHERE k NOT IN ('garantia', 'seguradora', 'cau_tipo', 'motivo')) THEN
    RAISE EXCEPTION 'Campos inválidos' USING ERRCODE = '22023';
  END IF;
  _g := nullif(btrim(coalesce(_dados->>'garantia', '')), '');
  IF _g IS NULL OR _g NOT IN ('fiador', 'caucao', 'seguro_fianca', 'loft', 'titulo_capitalizacao', 'outras') THEN
    RAISE EXCEPTION 'Escolha a garantia desejada.' USING ERRCODE = '22023';
  END IF;
  _seg := CASE WHEN _g = 'seguro_fianca' THEN nullif(btrim(coalesce(_dados->>'seguradora', '')), '') END;
  IF _seg IS NOT NULL AND _seg NOT IN ('porto', 'pottencial', 'tokio', 'almada') THEN
    RAISE EXCEPTION 'Seguradora inválida.' USING ERRCODE = '22023';
  END IF;
  _cau := CASE WHEN _g IN ('caucao', 'outras') THEN nullif(btrim(coalesce(_dados->>'cau_tipo', '')), '') END;
  IF _cau IS NOT NULL AND _cau NOT IN ('dinheiro', 'imovel') THEN
    RAISE EXCEPTION 'Tipo de caução inválido.' USING ERRCODE = '22023';
  END IF;
  _mot := btrim(coalesce(_dados->>'motivo', ''));
  IF length(_mot) < 5 OR length(_mot) > 500 THEN
    RAISE EXCEPTION 'Escreva o motivo do pedido (5 a 500 caracteres).' USING ERRCODE = '22023';
  END IF;
  _de := public.locacao_troca_atual(_l);
  IF _g = _l.garantia AND (_seg IS NULL OR _seg IS NOT DISTINCT FROM _de->>'seguradora')
     AND (_cau IS NULL OR _cau IS NOT DISTINCT FROM _de->>'cau_tipo') THEN
    RAISE EXCEPTION 'Nada mudou: a garantia pedida é a atual.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO _ab FROM public.locacao_garantia_pedidos WHERE locacao_id = _l.id AND estado = 'aberto';
  IF _ab.id IS NOT NULL THEN
    RAISE EXCEPTION 'Já existe um pedido aberto (de % para %). Aguarde o setor de contratos ou cancele o pedido.',
      public.locacao_garantia_rotulo(_ab.de_garantia),
      public.locacao_troca_rotulo(_ab.para_garantia, _ab.para_modelo->>'seguradora', _ab.para_modelo->>'cau_tipo')
      USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.locacao_garantia_pedidos (organization_id, locacao_id, de_garantia, para_garantia, para_modelo, motivo, pedido_por)
  VALUES (_l.organization_id, _l.id, _l.garantia, _g, jsonb_strip_nulls(jsonb_build_object('seguradora', _seg, 'cau_tipo', _cau)),
    _mot, auth.uid())
  RETURNING id INTO _pid;
  _rot := (_de->>'rotulo') || ' → ' || public.locacao_troca_rotulo(_g, _seg, _cau);
  _n := public.locacao_aviso_contratos(_l, 'troca_pedida', _l.id::text || ':troca_pedida:' || _pid::text,
    'Pedido de troca de garantia: ' || _rot || '. Motivo: ' || _mot);
  PERFORM public.locacao_evento(_l, 'corretor', 'Corretor pediu troca de garantia: ' || _rot || '. Motivo: ' || _mot
    || CASE WHEN _n = 0 THEN ' (sem destinatário de contratos para o WhatsApp)' ELSE '' END);
  RETURN jsonb_build_object('ok', true, 'id', _pid, 'avisados', _n);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Já existe um pedido aberto. Aguarde o setor de contratos ou cancele o pedido.' USING ERRCODE = '22023';
END $$;

-- Lê o pedido (sem trava) só para achar a locação; a trava segue a ordem de sempre: locação → pedido.
CREATE FUNCTION public.locacao_troca_pedido_pega(_pedido uuid) RETURNS public.locacao_garantia_pedidos
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _p public.locacao_garantia_pedidos; _l public.locacoes;
BEGIN
  _l := public.locacao_pega((SELECT p.locacao_id FROM public.locacao_garantia_pedidos p WHERE p.id = _pedido));
  SELECT * INTO _p FROM public.locacao_garantia_pedidos WHERE id = _pedido AND locacao_id = _l.id FOR UPDATE;
  IF _p.estado IS DISTINCT FROM 'aberto' THEN
    RAISE EXCEPTION 'Este pedido de troca não está mais aberto: recarregue.' USING ERRCODE = '22023';
  END IF;
  RETURN _p;
END $$;

CREATE FUNCTION public.locacao_troca_pedido_cancelar(_pedido uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _p public.locacao_garantia_pedidos; _l public.locacoes;
BEGIN
  -- Papel antes do estado: quem não pediu não descobre se o pedido está aberto.
  IF NOT EXISTS (SELECT 1 FROM public.locacao_garantia_pedidos x WHERE x.id = _pedido AND x.pedido_por = auth.uid()) THEN
    RAISE EXCEPTION 'Só quem pediu cancela o pedido.' USING ERRCODE = '42501';
  END IF;
  _p := public.locacao_troca_pedido_pega(_pedido);
  IF _p.pedido_por IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Só quem pediu cancela o pedido.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.locacao_garantia_pedidos SET estado = 'cancelado', resolvido_por = auth.uid(), resolvido_em = now() WHERE id = _p.id;
  SELECT * INTO _l FROM public.locacoes WHERE id = _p.locacao_id;
  PERFORM public.locacao_evento(_l, 'corretor', 'Corretor cancelou o pedido de troca de garantia');
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE FUNCTION public.locacao_troca_pedido_recusar(_pedido uuid, _motivo text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _p public.locacao_garantia_pedidos; _l public.locacoes;
  _m text := btrim(coalesce(_motivo, '')); _rot text;
BEGIN
  -- Papel antes do estado: quem não é de contratos não descobre se o pedido está aberto.
  IF NOT public.locacao_tem_papel(auth.uid(), 'contratos') THEN
    RAISE EXCEPTION 'Só o setor de contratos recusa o pedido.' USING ERRCODE = '42501';
  END IF;
  _p := public.locacao_troca_pedido_pega(_pedido);
  IF length(_m) < 5 OR length(_m) > 500 THEN
    RAISE EXCEPTION 'Escreva o motivo da recusa (5 a 500 caracteres).' USING ERRCODE = '22023';
  END IF;
  UPDATE public.locacao_garantia_pedidos SET estado = 'recusado', resolvido_por = auth.uid(), resolvido_em = now(),
    motivo_resolucao = _m WHERE id = _p.id;
  SELECT * INTO _l FROM public.locacoes WHERE id = _p.locacao_id;
  _rot := public.locacao_garantia_rotulo(_p.de_garantia) || ' → '
    || public.locacao_troca_rotulo(_p.para_garantia, _p.para_modelo->>'seguradora', _p.para_modelo->>'cau_tipo');
  PERFORM public.locacao_evento(_l, 'contratos', 'Setor de contratos recusou o pedido de troca (' || _rot || '): ' || _m);
  PERFORM public.locacao_aviso_novo(_l, 'troca_recusada', _l.id::text || ':troca_recusada:' || _p.id::text,
    'Pedido de troca de garantia recusado (' || _rot || '): ' || _m);
  RETURN jsonb_build_object('ok', true);
END $$;

-- Leitura para a tela: histórico de trocas (resumo para quem vê a locação; campos arquivados só para contratos/admin),
-- pedido aberto, arquivados e garantia de cada minuta.
CREATE FUNCTION public.locacao_trocas_ler(_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _org uuid := public.locacao_ctx(); _l public.locacoes; _ct boolean; _cor boolean; _vh boolean;
BEGIN
  SELECT * INTO _l FROM public.locacoes WHERE id = _id AND organization_id = _org;
  IF _l.id IS NULL OR NOT public.locacao_pode_ver(_l) THEN
    RAISE EXCEPTION 'Sem acesso a esta locação.' USING ERRCODE = '42501';
  END IF;
  -- Matriz de acesso (spec §3.5, §4 e decisão 9):
  --   atual/minutas/versao_minima: quem vê a locação (o mesmo que locacao_detalhe já entrega);
  --   trocas (resumo): contratos/admin, corretor da locação e gestora; campos arquivados só contratos/admin;
  --   pedido_aberto: contratos/admin, corretor da locação e quem pediu (gestora/vistoria/outros: null);
  --   docs_arquivados/anexos_arquivados: só contratos/admin.
  _ct := public.locacao_tem_papel(auth.uid(), 'contratos');
  _cor := _l.corretor_id = auth.uid();
  _vh := _ct OR _cor OR EXISTS (SELECT 1 FROM public.locacao_papeis p WHERE p.organization_id = _l.organization_id
                                  AND p.user_id = auth.uid() AND p.papel = 'gestora');
  RETURN jsonb_build_object(
    'atual', public.locacao_troca_atual(_l),
    'trocas', CASE WHEN _vh THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'de_garantia', t.de_garantia,
        'para_garantia', t.para_garantia, 'de_rotulo', public.locacao_troca_rotulo(t.de_garantia, t.de_seguradora, t.de_cau_tipo),
        'para_rotulo', public.locacao_troca_rotulo(t.para_garantia, t.para_seguradora, t.para_cau_tipo),
        'de_tipo', t.de_tipo, 'para_tipo', t.para_tipo, 'de_sem_adm', t.de_sem_adm, 'para_sem_adm', t.para_sem_adm,
        'motivo', t.motivo, 'feito_em', t.feito_em, 'feito_por_nome', pr.nome, 'etapa_antes', t.etapa_antes,
        'etapa_depois', t.etapa_depois, 'minutas_historico', to_jsonb(t.minutas_historico),
        'campos_arquivados', CASE WHEN _ct THEN t.campos_arquivados END) ORDER BY t.feito_em DESC), '[]'::jsonb)
      FROM public.locacao_garantia_trocas t LEFT JOIN public.profiles pr ON pr.id = t.feito_por WHERE t.locacao_id = _l.id)
      ELSE '[]'::jsonb END,
    'pedido_aberto', (SELECT jsonb_build_object('id', p.id, 'de_garantia', p.de_garantia, 'para_garantia', p.para_garantia,
        'para_modelo', p.para_modelo, 'motivo', p.motivo, 'pedido_em', p.pedido_em, 'pedido_por_nome', pr.nome,
        'meu', p.pedido_por = auth.uid(),
        'rotulo', public.locacao_garantia_rotulo(p.de_garantia) || ' → '
          || public.locacao_troca_rotulo(p.para_garantia, p.para_modelo->>'seguradora', p.para_modelo->>'cau_tipo'))
      FROM public.locacao_garantia_pedidos p LEFT JOIN public.profiles pr ON pr.id = p.pedido_por
     WHERE p.locacao_id = _l.id AND p.estado = 'aberto' AND (_ct OR _cor OR p.pedido_por = auth.uid())),
    -- Conteúdo arquivado (nomes de arquivo, nº de apólice) só para contratos/admin; os demais recebem lista vazia.
    'docs_arquivados', CASE WHEN _ct THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'item', d.item,
        'nome_arquivo', d.nome_arquivo, 'enviado_em', d.enviado_em, 'troca_id', d.arquivado_troca_id) ORDER BY d.enviado_em), '[]'::jsonb)
      FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.removido_em IS NULL AND d.arquivado_troca_id IS NOT NULL)
      ELSE '[]'::jsonb END,
    'anexos_arquivados', CASE WHEN _ct THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'tipo', a.tipo,
        'nome_arquivo', a.nome_arquivo, 'numero', a.numero, 'enviado_em', a.enviado_em, 'troca_id', a.arquivado_troca_id)
        ORDER BY a.enviado_em), '[]'::jsonb)
      FROM public.locacao_anexos a WHERE a.locacao_id = _l.id AND a.arquivado_troca_id IS NOT NULL)
      ELSE '[]'::jsonb END,
    'minutas', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'versao', v.versao,
        'garantia_na_geracao', v.garantia_na_geracao,
        'combinacao_anterior', public.locacao_troca_minuta_combinacao(_l.id, v.versao)) ORDER BY v.versao DESC), '[]'::jsonb)
      FROM public.locacao_minutas v WHERE v.locacao_id = _l.id),
    'versao_minima', (_l.minuta->>'troca_versao_minima')::integer);
END $$;

-- 7) Guarda da minuta depois de uma troca ---------------------------------------------------------------------------
CREATE FUNCTION public.locacao_trg_troca_minuta() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _min integer := (NEW.minuta->>'troca_versao_minima')::integer;
BEGIN
  IF _min IS NULL THEN RETURN NEW; END IF;
  IF NEW.minuta->>'estado' = 'com_corretor' AND NEW.minuta->>'versao_enviada' IS DISTINCT FROM OLD.minuta->>'versao_enviada'
     AND coalesce((NEW.minuta->>'versao_enviada')::integer, 0) < _min THEN
    RAISE EXCEPTION 'A garantia foi trocada: gere e guarde a minuta v% (ou anexe a nova) antes de enviar ao corretor.', _min
      USING ERRCODE = '22023';
  END IF;
  IF NEW.minuta->>'versao_assinatura' IS NOT NULL
     AND NEW.minuta->>'versao_assinatura' IS DISTINCT FROM OLD.minuta->>'versao_assinatura'
     AND coalesce((NEW.minuta->>'versao_assinatura')::integer, 0) < _min THEN
    RAISE EXCEPTION 'A garantia foi trocada: a assinatura precisa da minuta v% ou posterior, enviada e aprovada.', _min
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER locacao_01_troca_minuta BEFORE UPDATE OF minuta ON public.locacoes
  FOR EACH ROW EXECUTE FUNCTION public.locacao_trg_troca_minuta();

-- 8) Permissões ---------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.locacao_trg_minuta_garantia(), public.locacao_trg_troca_minuta(),
  public.locacao_troca_seguradora_rotulo(text), public.locacao_troca_modelo(text, text, text),
  public.locacao_troca_rotulo(text, text, text), public.locacao_troca_campos_grupo(text, text),
  public.locacao_troca_atual(public.locacoes), public.locacao_troca_exige(public.locacoes),
  public.locacao_troca_plano(public.locacoes, jsonb), public.locacao_aviso_contratos(public.locacoes, text, text, text),
  public.locacao_troca_pedido_pega(uuid), public.locacao_troca_anexo_vale(text, text, text, text),
  public.locacao_troca_minuta_combinacao(uuid, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.locacao_trocar_garantia_previa(uuid, jsonb), public.locacao_trocar_garantia(uuid, jsonb, uuid),
  public.locacao_troca_pedir(uuid, jsonb), public.locacao_troca_pedido_cancelar(uuid),
  public.locacao_troca_pedido_recusar(uuid, text), public.locacao_trocas_ler(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.locacao_trocar_garantia_previa(uuid, jsonb), public.locacao_trocar_garantia(uuid, jsonb, uuid),
  public.locacao_troca_pedir(uuid, jsonb), public.locacao_troca_pedido_cancelar(uuid),
  public.locacao_troca_pedido_recusar(uuid, text), public.locacao_trocas_ler(uuid) TO authenticated;

-- 9) Funções redefinidas (texto anterior + filtro do arquivado; o rollback devolve o texto anterior) ------------------
-- locacao_docs_faltando: texto de 20261113120000_locacao_ficha_checklist.sql + filtro do arquivado/aviso da troca.
CREATE OR REPLACE FUNCTION public.locacao_docs_faltando(_l public.locacoes) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce(array_agg(i ORDER BY n), ARRAY[]::text[])
    FROM unnest(public.locacao_checklist_l(_l)) WITH ORDINALITY AS t(i, n)
   WHERE NOT public.locacao_doc_opcional(t.i)
     AND NOT EXISTS (SELECT 1 FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.item = t.i
                        AND d.removido_em IS NULL AND d.arquivado_troca_id IS NULL)
$$;

-- locacao_docs_parte: texto de 20270209120000_locacao_fiador_estado_civil.sql + filtro do arquivado/aviso da troca.
CREATE OR REPLACE FUNCTION public.locacao_docs_parte(_l public.locacoes, _parte text, _grupo text)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT coalesce(array_agg(i.x ORDER BY i.n), ARRAY[]::text[])
    FROM unnest(public.locacao_docs_grupo(_l.organization_id, _grupo)) WITH ORDINALITY i(x, n)
   WHERE NOT public.locacao_doc_conjugal(i.x)
      OR public.locacao_casado(public.locacao_contrato_valores(_l)->>((CASE _parte WHEN 'proprietario' THEN 'prop'
           WHEN 'fiador' THEN 'fia' WHEN 'locatario' THEN 'loc' END) || '_estado_civil'))
      OR EXISTS (SELECT 1 FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.item = i.x
                    AND d.removido_em IS NULL AND d.arquivado_troca_id IS NULL)
$function$;

-- locacao_partes_json: texto de 20270209120000_locacao_fiador_estado_civil.sql + filtro do arquivado/aviso da troca.
CREATE OR REPLACE FUNCTION public.locacao_partes_json(_l locacoes)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object('parte', p.parte, 'grupo', p.grupo, 'rotulo', p.rotulo,
      'itens', (SELECT coalesce(jsonb_agg(jsonb_build_object('item', i.x, 'obrigatorio', NOT public.locacao_doc_opcional(i.x),
          'entregue', EXISTS (SELECT 1 FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.item = i.x
                                AND d.removido_em IS NULL AND d.arquivado_troca_id IS NULL)) ORDER BY i.n), '[]'::jsonb)
        -- t_2e01a599: mesma lista do checklist (item "(se casado)" só para parte casada/união estável).
        FROM unnest(public.locacao_docs_parte(_l, p.parte, p.grupo)
          || CASE WHEN p.parte = 'locatario' THEN public.locacao_morador_itens(_l) ELSE ARRAY[]::text[] END)
          WITH ORDINALITY i(x, n)))
    ORDER BY p.ordem), '[]'::jsonb)
    FROM public.locacao_partes(_l) p
$function$;

-- locacao_docs_completos_em: texto de 20261124120000_locacao_cliente_preenche.sql + filtro do arquivado/aviso da troca.
CREATE OR REPLACE FUNCTION public.locacao_docs_completos_em(_l public.locacoes) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.locacao_link_modos m WHERE m.locacao_id = _l.id AND m.modo = 'cliente')
    THEN CASE WHEN _l.etapa <> 'documentacao' AND cardinality(public.locacao_docs_faltando(_l)) = 0
      THEN coalesce(_l.docs_completos_em, now()) END
    ELSE CASE WHEN cardinality(public.locacao_docs_faltando(_l)) = 0 THEN coalesce(
    (SELECT max(primeiro) FROM (SELECT min(d.enviado_em) AS primeiro FROM public.locacao_documentos d
      WHERE d.locacao_id = _l.id AND d.removido_em IS NULL AND d.arquivado_troca_id IS NULL AND NOT public.locacao_doc_opcional(d.item)
        AND d.item = ANY (public.locacao_checklist_l(_l)) GROUP BY d.item) s),
    _l.docs_completos_em, _l.criado_em) END END
$$;

-- locacao_pacote_preparar: texto de 20270206120000_locacao_codigo_imovel.sql + filtro do arquivado/aviso da troca.
CREATE OR REPLACE FUNCTION public.locacao_pacote_preparar(_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _l public.locacoes; _p jsonb; _itens text[]; _falta text[]; _v jsonb;
BEGIN
  SELECT * INTO _l FROM public.locacoes WHERE id = _id AND organization_id = public.locacao_ctx();
  IF _l.id IS NULL OR NOT public.locacao_morador_pode(_l) THEN
    RAISE EXCEPTION 'Sem acesso ao pacote desta locação.' USING ERRCODE = '42501';
  END IF;
  IF _l.imovel_tipo IS DISTINCT FROM 'condominio' THEN
    RAISE EXCEPTION 'Pacote só para imóvel de condomínio.' USING ERRCODE = '22023';
  END IF;
  SELECT pessoas INTO _p FROM public.locacao_moradores WHERE locacao_id = _l.id AND organization_id = _l.organization_id;
  IF _p IS NULL OR jsonb_array_length(_p) = 0 THEN
    RAISE EXCEPTION 'Preencha a ficha de moradores antes de baixar o pacote.' USING ERRCODE = '22023';
  END IF;
  _itens := public.locacao_morador_itens(_l);
  SELECT coalesce(array_agg(i ORDER BY n), ARRAY[]::text[]) INTO _falta FROM unnest(_itens) WITH ORDINALITY t(i, n)
   WHERE NOT EXISTS (SELECT 1 FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.item = t.i AND d.removido_em IS NULL AND d.arquivado_troca_id IS NULL);
  IF cardinality(_falta) > 0 THEN
    RAISE EXCEPTION 'Falta anexar: %', array_to_string(_falta, '; ') USING ERRCODE = '22023';
  END IF;
  _v := public.locacao_contrato_valores(_l);
  RETURN jsonb_build_object(
    'codigo', public.locacao_codigo(_l.numero, _l.ficha),
    'locatario', jsonb_build_object('nome', _l.candidato->>'nome', 'cpf', _l.candidato->>'cpf',
      'nascimento', _l.candidato->>'nascimento', 'email', _l.candidato->>'email', 'telefone', _l.candidato->>'telefone'),
    'moradores', _p,
    'referencia', public.locacao_morador_ref(_l),
    'endereco', _l.endereco, 'unidade', nullif(btrim(coalesce(_l.ficha->>'complemento', '')), ''),
    'entrada', coalesce(nullif(btrim(coalesce(_v->>'inicio', '')), ''), _l.chave_em::text),
    'rgs', (SELECT coalesce(jsonb_agg(jsonb_build_object('item', d.item, 'path', d.storage_path) ORDER BY t.n, d.enviado_em), '[]'::jsonb)
      FROM unnest(_itens) WITH ORDINALITY t(i, n)
      JOIN public.locacao_documentos d ON d.locacao_id = _l.id AND d.item = t.i AND d.removido_em IS NULL AND d.arquivado_troca_id IS NULL));
END $function$;

-- locacao_tem_apolice: texto de 20261201120000_locacao_modelos_contrato.sql + filtro do arquivado/aviso da troca.
CREATE OR REPLACE FUNCTION public.locacao_tem_apolice(_loc uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.locacao_anexos a WHERE a.locacao_id = _loc AND a.tipo = 'apolice' AND a.arquivado_troca_id IS NULL)
$$;

-- locacao_detalhe: texto de 20261216120000_locacao_moradores_pacote.sql + filtro do arquivado/aviso da troca.
CREATE OR REPLACE FUNCTION public.locacao_detalhe(_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _org uuid := public.locacao_ctx(); _l public.locacoes; _f text[]; _pf boolean; _rg boolean;
BEGIN
  SELECT * INTO _l FROM public.locacoes WHERE id = _id AND organization_id = _org;
  IF _l.id IS NULL OR NOT public.locacao_pode_ver(_l) THEN
    RAISE EXCEPTION 'Sem acesso a esta locação.' USING ERRCODE = '42501';
  END IF;
  _f := public.locacao_docs_faltando(_l);
  _pf := public.locacao_finais_pode_ver(_l);
  _rg := public.locacao_morador_pode(_l);
  RETURN public.locacao_json(_l) || jsonb_build_object(
    'checklist', (SELECT coalesce(jsonb_agg(x ORDER BY n), '[]'::jsonb) FROM unnest(public.locacao_checklist_l(_l)) WITH ORDINALITY c(x, n)
                   WHERE _rg OR NOT public.locacao_eh_rg_morador(x)),
    'faltando', (SELECT coalesce(jsonb_agg(x ORDER BY n), '[]'::jsonb) FROM unnest(_f) WITH ORDINALITY c(x, n)
                  WHERE _rg OR NOT public.locacao_eh_rg_morador(x)),
    'partes', CASE WHEN _rg THEN public.locacao_partes_json(_l) ELSE public.locacao_partes_sem_rg(public.locacao_partes_json(_l)) END,
    'docs_completa', public.locacao_docs_completos_em(_l) IS NOT NULL,
    'docs_completos_em', public.locacao_docs_completos_em(_l),
    'moradores_com_ficha', EXISTS (SELECT 1 FROM public.locacao_moradores m WHERE m.locacao_id = _l.id),
    'captador_nome', (SELECT p.nome FROM public.profiles p WHERE p.id = _l.captador_id),
    'documentos', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'item', d.item, 'nome_arquivo', d.nome_arquivo,
        'enviado_em', d.enviado_em, 'leitura', lr.status, 'leitura_erro', lr.erro, 'leitura_em', lr.atualizado_em,
        'preenchidos', lr.preenchidos) ORDER BY d.enviado_em), '[]')
        FROM public.locacao_documentos d LEFT JOIN public.locacao_doc_leituras lr ON lr.documento_id = d.id
       WHERE d.locacao_id = _l.id AND d.removido_em IS NULL AND d.arquivado_troca_id IS NULL AND (_rg OR NOT public.locacao_eh_rg_morador(d.item))),
    'contrato', jsonb_build_object(
      'exige', public.locacao_exige_contrato(_l),
      'valores', public.locacao_contrato_valores(_l),
      'origem', coalesce((SELECT c.origem FROM public.locacao_contrato_dados c WHERE c.locacao_id = _l.id), '{}'::jsonb),
      'faltando', to_jsonb(public.locacao_contrato_faltando(_l))),
    'minutas', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'versao', v.versao, 'origem', v.origem,
        'nome_arquivo', v.nome_arquivo, 'enviado_em', v.enviado_em, 'enviado_por_nome', pr.nome,
        'modelo_chave', v.modelo_chave, 'modelo_versao', v.modelo_versao, 'garantia_na_geracao', v.garantia_na_geracao,
        -- Versão guardada antes de uma troca: combinação de quando foi gerada (1ª troca que a pôs no histórico). Vale
        -- também para troca só de modelo (Porto → Pottencial, caução dinheiro → imóvel), tipo ou administração.
        'combinacao_anterior', public.locacao_troca_minuta_combinacao(_l.id, v.versao))
        ORDER BY v.versao DESC), '[]')
        FROM public.locacao_minutas v LEFT JOIN public.profiles pr ON pr.id = v.enviado_por WHERE v.locacao_id = _l.id),
    'anexos', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'tipo', x.tipo, 'nome_arquivo', x.nome_arquivo,
        'numero', x.numero, 'enviado_em', x.enviado_em, 'enviado_por_nome', pr.nome) ORDER BY x.enviado_em DESC), '[]')
        FROM public.locacao_anexos x LEFT JOIN public.profiles pr ON pr.id = x.enviado_por WHERE x.locacao_id = _l.id
          AND x.arquivado_troca_id IS NULL),
    'apolice_pendente', _l.garantia = 'seguro_fianca' AND NOT public.locacao_tem_apolice(_l.id),
    -- Documentos finais (t_dfc8daf2): a existência de cada tipo vai para todos (trava na tela); arquivos, envios e
    -- telefones só para quem pode ver (corretor da locação, gestora, contratos, vistoria, gerência).
    'finais_tem', CASE WHEN _pf THEN jsonb_build_object('contrato_locacao', public.locacao_final_tem(_l.id, 'contrato_locacao'),
      'contrato_adm', public.locacao_final_tem(_l.id, 'contrato_adm'), 'laudo', public.locacao_final_tem(_l.id, 'laudo')) END,
    'finais_pode', _pf,
    'finais_tel', CASE WHEN _pf THEN jsonb_build_object(
      'locatario', public.locacao_final_tel_ok(public.locacao_final_telefone(_l, 'locatario')),
      'proprietario', public.locacao_final_tel_ok(public.locacao_final_telefone(_l, 'proprietario'))) END,
    'finais', CASE WHEN _pf THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'tipo', f.tipo,
        'nome_arquivo', f.nome_arquivo, 'enviado_em', f.enviado_em, 'enviado_por_nome', pr.nome,
        'envios', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'destinatario', e.destinatario,
            'origem', e.origem, 'status', e.status, 'erro', e.erro, 'telefone_final', e.telefone_final,
            'criado_em', e.criado_em, 'solicitado_por_nome', ps.nome) ORDER BY e.criado_em DESC), '[]')
            FROM public.locacao_docs_finais_envios e LEFT JOIN public.profiles ps ON ps.id = e.solicitado_por
           WHERE e.doc_final_id = f.id)) ORDER BY f.enviado_em DESC), '[]')
        FROM public.locacao_docs_finais f LEFT JOIN public.profiles pr ON pr.id = f.enviado_por WHERE f.locacao_id = _l.id)
      ELSE '[]'::jsonb END,
    'andamentos', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'etapa', a.etapa, 'texto', a.texto,
        'aguardando', a.aguardando, 'criado_em', a.criado_em, 'criado_por_nome', pc.nome, 'resolvido_em', a.resolvido_em,
        'resolvido_por_nome', pr.nome, 'resolucao', a.resolucao) ORDER BY a.criado_em DESC), '[]')
        FROM public.locacao_andamentos a LEFT JOIN public.profiles pc ON pc.id = a.criado_por
        LEFT JOIN public.profiles pr ON pr.id = a.resolvido_por WHERE a.locacao_id = _l.id),
    'eventos', (SELECT coalesce(jsonb_agg(jsonb_build_object('em', e.em, 'etapa', e.etapa, 'papel', e.papel,
        'descricao', e.descricao, 'ator_nome', pr.nome) ORDER BY e.em, e.id), '[]')
        FROM public.locacao_eventos e LEFT JOIN public.profiles pr ON pr.id = e.ator_id
       WHERE e.locacao_id = _l.id AND (_rg OR position('Cópia do RG — ' IN e.descricao) = 0)));
END $$;

-- locacao_avisos_reservar: texto de 20270206120000_locacao_codigo_imovel.sql + filtro do arquivado/aviso da troca.
CREATE OR REPLACE FUNCTION public.locacao_avisos_reservar(_id uuid, _limite integer DEFAULT 5)
 RETURNS TABLE(aviso_id uuid, evento text, texto text, codigo text, endereco text, telefone text, ativo boolean, quer_whatsapp boolean, locacao_id uuid, organization_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
BEGIN
  UPDATE public.locacao_avisos x SET status = 'expirado'
   WHERE x.locacao_id = _id AND x.status = 'pendente' AND x.criado_em < now() - interval '24 hours';
  RETURN QUERY
  WITH alvo AS (
    SELECT a.id FROM public.locacao_avisos a
     WHERE a.locacao_id = _id AND a.criado_em >= now() - interval '24 hours'
       AND a.status = 'pendente'
     ORDER BY a.criado_em LIMIT least(greatest(coalesce(_limite, 5), 1), 5)
     FOR UPDATE SKIP LOCKED),
  upd AS (
    UPDATE public.locacao_avisos a SET status = 'enviando', tentativas = a.tentativas + 1, reservado_em = now()
      FROM alvo WHERE a.id = alvo.id RETURNING a.*)
  SELECT u.id, u.evento, u.texto, public.locacao_codigo(l.numero, l.ficha),
         concat_ws(' — ', nullif(btrim(coalesce(l.endereco, '')), ''), nullif(btrim(coalesce(l.ficha->>'complemento', '')), '')),
         p.telefone, coalesce(p.ativo, false) AND (l.corretor_id = u.destinatario_id
           -- t_4110c949: pedido de troca vai a quem tem papel contratos na imobiliária da locação.
           OR (u.evento = 'troca_pedida' AND EXISTS (SELECT 1 FROM public.locacao_papeis lp
                 WHERE lp.organization_id = l.organization_id AND lp.user_id = u.destinatario_id
                   AND lp.papel = 'contratos'))),
         NOT coalesce((SELECT bool_and(r.notificar_whatsapp = false) FROM public.user_roles r
                         WHERE r.user_id = u.destinatario_id AND r.organization_id = u.organization_id), false),
         u.locacao_id, u.organization_id
    FROM upd u JOIN public.locacoes l ON l.id = u.locacao_id
    LEFT JOIN public.profiles p ON p.id = u.destinatario_id AND p.organization_id = u.organization_id
   ORDER BY u.criado_em;
END $function$;

COMMIT;
