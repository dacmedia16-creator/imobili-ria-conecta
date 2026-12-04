-- Desfaz supabase/migrations/20270210120000_locacao_troca_garantia.sql (t_4110c949).
-- Só perde o histórico novo (trocas, pedidos, marcação de arquivado e a garantia de cada minuta). Nenhum documento,
-- anexo, link ou minuta é apagado: os arquivados voltam a contar como antes da migration.
-- Avisos troca_pedida/troca_recusada da fila: os que não saíram viram "expirado" (nada é enviado por isso) e o evento
-- passa a "andamento" para caber no CHECK de 8 eventos.
BEGIN;
SET LOCAL lock_timeout = '5s';

DROP TRIGGER IF EXISTS locacao_01_troca_minuta ON public.locacoes;
DROP TRIGGER IF EXISTS locacao_minutas_00_garantia ON public.locacao_minutas;
DROP FUNCTION IF EXISTS public.locacao_trg_troca_minuta();
DROP FUNCTION IF EXISTS public.locacao_trg_minuta_garantia();
DROP FUNCTION IF EXISTS public.locacao_trocar_garantia_previa(uuid, jsonb);
DROP FUNCTION IF EXISTS public.locacao_trocar_garantia(uuid, jsonb, uuid);
DROP FUNCTION IF EXISTS public.locacao_troca_pedir(uuid, jsonb);
DROP FUNCTION IF EXISTS public.locacao_troca_pedido_cancelar(uuid);
DROP FUNCTION IF EXISTS public.locacao_troca_pedido_recusar(uuid, text);
DROP FUNCTION IF EXISTS public.locacao_troca_pedido_pega(uuid);
DROP FUNCTION IF EXISTS public.locacao_trocas_ler(uuid);
DROP FUNCTION IF EXISTS public.locacao_aviso_contratos(public.locacoes, text, text, text);
DROP FUNCTION IF EXISTS public.locacao_troca_plano(public.locacoes, jsonb);
DROP FUNCTION IF EXISTS public.locacao_troca_exige(public.locacoes);
DROP FUNCTION IF EXISTS public.locacao_troca_atual(public.locacoes);
DROP FUNCTION IF EXISTS public.locacao_troca_campos_grupo(text, text);
DROP FUNCTION IF EXISTS public.locacao_troca_rotulo(text, text, text);
DROP FUNCTION IF EXISTS public.locacao_troca_modelo(text, text, text);
DROP FUNCTION IF EXISTS public.locacao_troca_minuta_combinacao(uuid, integer);
DROP FUNCTION IF EXISTS public.locacao_troca_anexo_vale(text, text, text, text);
DROP FUNCTION IF EXISTS public.locacao_troca_seguradora_rotulo(text);

-- Funções redefinidas: texto anterior (CREATE OR REPLACE mantém dono e permissões).
-- locacao_docs_faltando: texto de 20261113120000_locacao_ficha_checklist.sql.
CREATE OR REPLACE FUNCTION public.locacao_docs_faltando(_l public.locacoes) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce(array_agg(i ORDER BY n), ARRAY[]::text[])
    FROM unnest(public.locacao_checklist_l(_l)) WITH ORDINALITY AS t(i, n)
   WHERE NOT public.locacao_doc_opcional(t.i)
     AND NOT EXISTS (SELECT 1 FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.item = t.i
                        AND d.removido_em IS NULL)
$$;

-- locacao_docs_parte: texto de 20270209120000_locacao_fiador_estado_civil.sql.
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
                    AND d.removido_em IS NULL)
$function$;

-- locacao_partes_json: texto de 20270209120000_locacao_fiador_estado_civil.sql.
CREATE OR REPLACE FUNCTION public.locacao_partes_json(_l locacoes)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object('parte', p.parte, 'grupo', p.grupo, 'rotulo', p.rotulo,
      'itens', (SELECT coalesce(jsonb_agg(jsonb_build_object('item', i.x, 'obrigatorio', NOT public.locacao_doc_opcional(i.x),
          'entregue', EXISTS (SELECT 1 FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.item = i.x
                                AND d.removido_em IS NULL)) ORDER BY i.n), '[]'::jsonb)
        -- t_2e01a599: mesma lista do checklist (item "(se casado)" só para parte casada/união estável).
        FROM unnest(public.locacao_docs_parte(_l, p.parte, p.grupo)
          || CASE WHEN p.parte = 'locatario' THEN public.locacao_morador_itens(_l) ELSE ARRAY[]::text[] END)
          WITH ORDINALITY i(x, n)))
    ORDER BY p.ordem), '[]'::jsonb)
    FROM public.locacao_partes(_l) p
$function$;

-- locacao_docs_completos_em: texto de 20261124120000_locacao_cliente_preenche.sql.
CREATE OR REPLACE FUNCTION public.locacao_docs_completos_em(_l public.locacoes) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.locacao_link_modos m WHERE m.locacao_id = _l.id AND m.modo = 'cliente')
    THEN CASE WHEN _l.etapa <> 'documentacao' AND cardinality(public.locacao_docs_faltando(_l)) = 0
      THEN coalesce(_l.docs_completos_em, now()) END
    ELSE CASE WHEN cardinality(public.locacao_docs_faltando(_l)) = 0 THEN coalesce(
    (SELECT max(primeiro) FROM (SELECT min(d.enviado_em) AS primeiro FROM public.locacao_documentos d
      WHERE d.locacao_id = _l.id AND d.removido_em IS NULL AND NOT public.locacao_doc_opcional(d.item)
        AND d.item = ANY (public.locacao_checklist_l(_l)) GROUP BY d.item) s),
    _l.docs_completos_em, _l.criado_em) END END
$$;

-- locacao_pacote_preparar: texto de 20270206120000_locacao_codigo_imovel.sql.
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
   WHERE NOT EXISTS (SELECT 1 FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.item = t.i AND d.removido_em IS NULL);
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
      JOIN public.locacao_documentos d ON d.locacao_id = _l.id AND d.item = t.i AND d.removido_em IS NULL));
END $function$;

-- locacao_tem_apolice: texto de 20261201120000_locacao_modelos_contrato.sql.
CREATE OR REPLACE FUNCTION public.locacao_tem_apolice(_loc uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.locacao_anexos a WHERE a.locacao_id = _loc AND a.tipo = 'apolice')
$$;

-- locacao_detalhe: texto de 20261216120000_locacao_moradores_pacote.sql.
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
       WHERE d.locacao_id = _l.id AND d.removido_em IS NULL AND (_rg OR NOT public.locacao_eh_rg_morador(d.item))),
    'contrato', jsonb_build_object(
      'exige', public.locacao_exige_contrato(_l),
      'valores', public.locacao_contrato_valores(_l),
      'origem', coalesce((SELECT c.origem FROM public.locacao_contrato_dados c WHERE c.locacao_id = _l.id), '{}'::jsonb),
      'faltando', to_jsonb(public.locacao_contrato_faltando(_l))),
    'minutas', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'versao', v.versao, 'origem', v.origem,
        'nome_arquivo', v.nome_arquivo, 'enviado_em', v.enviado_em, 'enviado_por_nome', pr.nome,
        'modelo_chave', v.modelo_chave, 'modelo_versao', v.modelo_versao)
        ORDER BY v.versao DESC), '[]')
        FROM public.locacao_minutas v LEFT JOIN public.profiles pr ON pr.id = v.enviado_por WHERE v.locacao_id = _l.id),
    'anexos', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'tipo', x.tipo, 'nome_arquivo', x.nome_arquivo,
        'numero', x.numero, 'enviado_em', x.enviado_em, 'enviado_por_nome', pr.nome) ORDER BY x.enviado_em DESC), '[]')
        FROM public.locacao_anexos x LEFT JOIN public.profiles pr ON pr.id = x.enviado_por WHERE x.locacao_id = _l.id),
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

-- locacao_avisos_reservar: texto de 20270206120000_locacao_codigo_imovel.sql.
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
         p.telefone, coalesce(p.ativo, false) AND l.corretor_id = u.destinatario_id,
         NOT coalesce((SELECT bool_and(r.notificar_whatsapp = false) FROM public.user_roles r
                         WHERE r.user_id = u.destinatario_id AND r.organization_id = u.organization_id), false),
         u.locacao_id, u.organization_id
    FROM upd u JOIN public.locacoes l ON l.id = u.locacao_id
    LEFT JOIN public.profiles p ON p.id = u.destinatario_id AND p.organization_id = u.organization_id
   ORDER BY u.criado_em;
END $function$;

UPDATE public.locacao_avisos SET status = CASE WHEN status IN ('pendente', 'enviando') THEN 'expirado' ELSE status END,
  evento = 'andamento' WHERE evento IN ('troca_pedida', 'troca_recusada');
ALTER TABLE public.locacao_avisos DROP CONSTRAINT locacao_avisos_evento_check;
ALTER TABLE public.locacao_avisos ADD CONSTRAINT locacao_avisos_evento_check
  CHECK (evento IN ('minuta_enviada', 'pendencia', 'ajuste', 'devolvida', 'andamento',
                    'vistoria_vespera', 'vistoria_2h', 'vistoria_concluida'));

-- Marca da troca guardada na minuta (só usada pela guarda removida acima).
UPDATE public.locacoes SET minuta = minuta - 'troca_versao_minima' WHERE minuta ? 'troca_versao_minima';

ALTER TABLE public.locacao_minutas DROP COLUMN IF EXISTS garantia_na_geracao;
ALTER TABLE public.locacao_anexos DROP COLUMN IF EXISTS arquivado_troca_id;
ALTER TABLE public.locacao_documentos DROP COLUMN IF EXISTS arquivado_troca_id;
DROP TABLE IF EXISTS public.locacao_garantia_pedidos;
DROP TABLE IF EXISTS public.locacao_garantia_trocas;

COMMIT;
