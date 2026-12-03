-- ADM MAX — t_161120ca. Decisão de Denis em 03/12/2026 (tópico 6238): igual à venda, o NOME mostrado da locação é o
-- ID do imóvel digitado pelo corretor (ficha.imovel_id). O código interno (LOC + numero com 4 dígitos) continua igual e
-- só aparece quando o ID está vazio. Não muda numero, chave, dados nem arquivos já gerados: só o texto devolvido.
--
-- 1) public.locacao_codigo(numero, ficha): regra única (espelho de src/lib/locacao-codigo.ts codigoDaLocacao).
-- 2) As 8 funções que devolvem o código para tela, WhatsApp ou documento passam a usá-la. Cada corpo é o texto de
--    PRODUÇÃO lido em 03/12/2026 com UMA troca (a expressão do código). CREATE OR REPLACE mantém dono e permissões.
--    locacao_json (lista/detalhe), locacao_fin_painel e locacao_fin_ct_json (Financeiro), locacao_parceiros_pagar
--    (parceiros), locacao_pacote_preparar (PDF do pacote), locacao_final_ver/locacao_final_reservar (documentos finais
--    e WhatsApp), locacao_avisos_reservar (avisos WhatsApp).
-- Desfazer: supabase/rollback/20270206120000_locacao_codigo_imovel.rollback.sql.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.locacao_codigo(_numero bigint, _ficha jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  SELECT coalesce(nullif(btrim(_ficha->>'imovel_id'), ''),
                  'LOC-' || lpad(_numero::text, greatest(4, length(_numero::text)), '0'), 'LOC')
$function$;
REVOKE ALL ON FUNCTION public.locacao_codigo(bigint, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.locacao_codigo(bigint, jsonb) TO authenticated, service_role;

-- locacao_avisos_reservar: só troca o código montado por public.locacao_codigo.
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

-- locacao_fin_ct_json: só troca o código montado por public.locacao_codigo.
CREATE OR REPLACE FUNCTION public.locacao_fin_ct_json(_ct public.locacao_contratos)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT to_jsonb(_ct) - 'organization_id' - 'ativado_por' || jsonb_build_object(
    'codigo', 'CT-' || lpad(_ct.numero::text, 4, '0'),
    'locacao_codigo', (SELECT public.locacao_codigo(l.numero, l.ficha) FROM public.locacoes l WHERE l.id = _ct.locacao_id),
    'chave_em', (SELECT l.chave_em FROM public.locacoes l WHERE l.id = _ct.locacao_id))
$function$;

-- locacao_fin_painel: só troca o código montado por public.locacao_codigo.
CREATE OR REPLACE FUNCTION public.locacao_fin_painel(_competencia date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.locacao_fin_ctx(); _comp date := date_trunc('month', coalesce(_competencia, public.locacao_fin_hoje()))::date;
BEGIN
  RETURN jsonb_build_object(
    'competencia', _comp, 'hoje', public.locacao_fin_hoje(),
    'config', to_jsonb(public.locacao_fin_cfg(_org)) - 'organization_id' - 'atualizado_por',
    'pode_regras', public.locacao_fin_pode_regras(auth.uid(), _org),
    'contratos', (SELECT coalesce(jsonb_agg(public.locacao_fin_ct_json(ct) ORDER BY ct.numero), '[]')
                    FROM public.locacao_contratos ct WHERE ct.organization_id = _org),
    'cobrancas', (SELECT coalesce(jsonb_agg(public.locacao_fin_cob_json(c) ORDER BY c.vencimento, c.id), '[]')
                    FROM public.locacao_cobrancas c WHERE c.organization_id = _org AND c.competencia = _comp),
    'atrasadas_antes', (SELECT coalesce(jsonb_agg(public.locacao_fin_cob_json(c) ORDER BY c.vencimento), '[]')
                    FROM public.locacao_cobrancas c WHERE c.organization_id = _org AND c.competencia < _comp
                     AND c.status = 'aberta' AND c.vencimento < public.locacao_fin_hoje()),
    'intermediacoes', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                     'locacao_id', i.locacao_id, 'codigo', public.locacao_codigo(l.numero, l.ficha),
                     'endereco', l.endereco, 'valor', i.valor, 'vencimento', i.vencimento,
                     'status', i.status, 'recebida_em', i.recebida_em)
                     ORDER BY i.vencimento DESC, i.locacao_id), '[]')
                     FROM public.locacao_intermediacoes i JOIN public.locacoes l ON l.id = i.locacao_id
                     WHERE i.organization_id = _org),
    'faltam_gerar', (SELECT count(*) FROM public.locacao_contratos ct WHERE ct.organization_id = _org AND ct.situacao = 'ativo'
                      AND date_trunc('month', ct.inicio) <= _comp
                      AND NOT EXISTS (SELECT 1 FROM public.locacao_cobrancas c WHERE c.contrato_id = ct.id AND c.competencia = _comp)));
END $function$;

-- locacao_final_reservar: só troca o código montado por public.locacao_codigo.
CREATE OR REPLACE FUNCTION public.locacao_final_reservar(_doc uuid, _origem text, _destinatario text, _ator uuid)
 RETURNS TABLE(envio_id uuid, destinatario text, telefone text, storage_path text, tipo text, codigo text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
DECLARE _f public.locacao_docs_finais; _l public.locacoes; _d text; _tel text; _id uuid; _dig text;
BEGIN
  IF _origem IS NULL OR _origem NOT IN ('auto', 'reenvio') THEN RAISE EXCEPTION 'Origem inválida' USING ERRCODE = '22023'; END IF;
  SELECT * INTO _f FROM public.locacao_docs_finais WHERE id = _doc FOR UPDATE;
  IF _f.id IS NULL THEN RETURN; END IF;
  SELECT * INTO _l FROM public.locacoes WHERE id = _f.locacao_id AND organization_id = _f.organization_id;
  IF _l.id IS NULL OR _l.situacao <> 'ativa' THEN RETURN; END IF;
  IF _destinatario IS NOT NULL AND NOT (_destinatario = ANY (public.locacao_final_destinos(_f.tipo))) THEN
    RAISE EXCEPTION 'Destinatário inválido para este documento.' USING ERRCODE = '22023';
  END IF;
  FOREACH _d IN ARRAY public.locacao_final_destinos(_f.tipo) LOOP
    CONTINUE WHEN _destinatario IS NOT NULL AND _d <> _destinatario;
    _tel := public.locacao_final_telefone(_l, _d);
    _dig := regexp_replace(coalesce(_tel, ''), '[^0-9]', '', 'g');
    IF _origem = 'reenvio' AND EXISTS (SELECT 1 FROM public.locacao_docs_finais_envios e WHERE e.doc_final_id = _f.id
         AND e.destinatario = _d AND ((e.status = 'enviando' AND e.criado_em > now() - interval '10 minutes')
           OR (e.status = 'enviado' AND e.criado_em > now() - interval '2 minutes'))) THEN
      CONTINUE;
    END IF;
    _id := NULL;
    INSERT INTO public.locacao_docs_finais_envios AS e (organization_id, locacao_id, doc_final_id, tipo, sha256, destinatario,
      origem, telefone_final, status, erro, solicitado_por, concluido_em)
    VALUES (_f.organization_id, _f.locacao_id, _f.id, _f.tipo, _f.sha256, _d, _origem,
      CASE WHEN public.locacao_final_tel_ok(_tel) THEN right(_dig, 4) END,
      CASE WHEN public.locacao_final_tel_ok(_tel) THEN 'enviando' ELSE 'sem_telefone' END,
      CASE WHEN public.locacao_final_tel_ok(_tel) THEN NULL ELSE 'telefone não cadastrado na locação' END,
      _ator, CASE WHEN public.locacao_final_tel_ok(_tel) THEN NULL ELSE clock_timestamp() END)
    ON CONFLICT (locacao_id, tipo, sha256, destinatario) WHERE origem = 'auto' DO NOTHING
    RETURNING e.id INTO _id;
    IF _id IS NOT NULL AND public.locacao_final_tel_ok(_tel) THEN
      envio_id := _id; destinatario := _d; telefone := _tel; storage_path := _f.storage_path; tipo := _f.tipo;
      codigo := public.locacao_codigo(_l.numero, _l.ficha);
      RETURN NEXT;
    END IF;
  END LOOP;
END $function$;

-- locacao_final_ver: só troca o código montado por public.locacao_codigo.
CREATE OR REPLACE FUNCTION public.locacao_final_ver(_doc uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.locacao_ctx(); _f public.locacao_docs_finais; _l public.locacoes;
BEGIN
  SELECT * INTO _f FROM public.locacao_docs_finais WHERE id = _doc AND organization_id = _org;
  SELECT * INTO _l FROM public.locacoes WHERE id = _f.locacao_id AND organization_id = _org;
  IF _f.id IS NULL OR _l.id IS NULL OR NOT public.locacao_finais_pode_ver(_l) THEN
    RAISE EXCEPTION 'Sem acesso a este documento.' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('path', _f.storage_path, 'nome', _f.nome_arquivo, 'tipo', _f.tipo,
    'codigo', public.locacao_codigo(_l.numero, _l.ficha), 'ativa', _l.situacao = 'ativa');
END $function$;

-- locacao_json: só troca o código montado por public.locacao_codigo.
CREATE OR REPLACE FUNCTION public.locacao_json(_l public.locacoes)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT to_jsonb(_l) || jsonb_build_object(
    'codigo', public.locacao_codigo(_l.numero, _l.ficha),
    'corretor_nome', (SELECT p.nome FROM public.profiles p WHERE p.id = _l.corretor_id),
    'coordenador_nome', (SELECT p.nome FROM public.team_members tm JOIN public.teams t ON t.id = tm.team_id
        JOIN public.profiles p ON p.id = t.lider_id
       WHERE tm.membro_id = _l.corretor_id AND t.organization_id = _l.organization_id
       ORDER BY tm.created_at DESC LIMIT 1),
    -- t_778e6bef: água/gás incluídos no condomínio (titularidade não se aplica, sem aviso de protocolo).
    'contas_condominio', public.locacao_contas_condominio(_l))
$function$;

-- locacao_pacote_preparar: só troca o código montado por public.locacao_codigo.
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

-- locacao_parceiros_pagar: só troca o código montado por public.locacao_codigo.
CREATE OR REPLACE FUNCTION public.locacao_parceiros_pagar()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.locacao_ctx();
BEGIN
  IF NOT public.locacao_parceiro_pag_pode(auth.uid(), _org) THEN
    RAISE EXCEPTION 'Só o Financeiro da locação ou a gestão veem os pagamentos de parceiros.' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'config', to_jsonb(public.locacao_cfg(_org)) - 'organization_id' - 'atualizado_por',
    'itens', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', l.id, 'codigo', public.locacao_codigo(l.numero, l.ficha), 'endereco', l.endereco, 'chave_em', l.chave_em,
        'etapa', l.etapa, 'situacao', l.situacao, 'aluguel', x.aluguel, 'taxa_adm', x.taxa_adm,
        'valor_parceiro', round(x.aluguel / 2, 2), 'parceria', x.parceria,
        'parceria_lado', x.parceria_lado, 'parceria_unidade', x.parceria_unidade, 'parceria_imobiliaria', x.parceria_imobiliaria,
        'parceria_corretor', x.parceria_corretor, 'parceria_creci', x.parceria_creci,
        'pagamento', public.locacao_parceiro_pag_json(p))
        ORDER BY l.chave_em DESC NULLS LAST, l.numero DESC), '[]')
      FROM public.locacao_lancamentos x
      JOIN public.locacoes l ON l.id = x.locacao_id AND l.organization_id = _org
      LEFT JOIN public.locacao_parceiro_pagamento p ON p.locacao_id = x.locacao_id
     WHERE x.organization_id = _org AND x.parceria <> 'nenhuma'));
END $function$;

COMMIT;
