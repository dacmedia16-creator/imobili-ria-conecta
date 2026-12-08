-- Simulação da F1 (t_5e4d5f24; SPEC t_29c5d321 seção 13) com DADOS REAIS numa cópia ISOLADA da produção (container
-- sem rede, preparada por sim_db.sh com restore fail-closed), tudo dentro de BEGIN…ROLLBACK.
-- Saída: SÓ contagens e códigos fixos. Nunca nome, CPF, telefone, endereço, id, nem texto de erro (SQLERRM é usado
-- só internamente para classificar em códigos fixos das mensagens do próprio banco; nunca é impresso).
-- Uso: bash scripts/captacao-auto/sim_auto.sh (monta o SQL com a migration no ponto marcado e roda no banco isolado).
\set QUIET on
\set ON_ERROR_STOP on
\pset tuples_only on
\pset format unaligned
-- Estado ANTES (o runner compara esta linha com a DEPOIS, fora da transação).
SELECT 'ESTADO captacoes=' || (SELECT count(*) FROM public.exclusive_captures)
  || ' captacoes_max=' || coalesce((SELECT max(updated_at)::text FROM public.exclusive_captures), '-')
  || ' historico=' || (SELECT count(*) FROM public.exclusive_history)
  || ' historico_max=' || coalesce((SELECT max(created_at)::text FROM public.exclusive_history), '-')
  || ' foto=' || (SELECT md5(string_agg(id || status || coalesce(signed_on::text, '-') || updated_at::text, ',' ORDER BY id))
                  FROM public.exclusive_captures)
  || ' tabelas_auto=' || (SELECT count(*) FROM pg_class WHERE relname LIKE 'exclusive\_auto\_%');
BEGIN;
-- Classifica a mensagem de erro do banco em código fixo (as mensagens são constantes do código, sem dado de cliente).
CREATE FUNCTION pg_temp.cod(_msg text, _state text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN _msg LIKE 'Informe a data de assinatura%' THEN 'sem_data'
    WHEN _msg LIKE 'Marque ao menos 1 ação no Plano%' THEN 'sem_plano'
    WHEN _msg LIKE 'Anexe o contrato assinado%' THEN 'sem_assinado'
    WHEN _msg = 'Ação não permitida' THEN 'nao_permitida'
    WHEN _msg = 'Captação não disponível' THEN 'nao_disponivel'
    ELSE 'outro_' || coalesce(_state, '?') END $$;
-- Controle da base-alvo: exclusive_transition = corpo de PRODUÇÃO de 08/12 (md5 d1694227…). exclusive_aprovar_auto
-- é só informado (o B1 papel pode já ter mudado a base; a F1 não recria essa função e o controle confere que fica igual).
CREATE TEMP TABLE _md5 AS SELECT
  (SELECT md5(pg_get_functiondef('public.exclusive_transition(uuid,text,text)'::regprocedure))) AS tr,
  (SELECT md5(pg_get_functiondef('public.exclusive_aprovar_auto(uuid,text)'::regprocedure))) AS ap;
SELECT 'CONTROLE base exclusive_transition_producao=' || (tr = 'd1694227e1c42eae02d4eba80eadce4c')::text
  || ' aprovar_auto_md5_8=' || left(ap, 8) FROM _md5;
-- A cópia não tem auth.users nem sessão: a visibilidade vale "sim" só DENTRO desta transação (legado e novo iguais).
CREATE OR REPLACE FUNCTION public.exclusive_can_view(_id uuid, _actor uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
-- População: TODAS as captações MANUAIS ativas com contrato assinado (todas as imobiliárias; a CAPACITÁ destacada).
CREATE TEMP TABLE _amostra AS
SELECT c.id, c.organization_id, (o.nome ILIKE '%capacit%') AS capacita, c.status, c.signed_on,
       d.id AS doc_id, d.storage_path, d.file_name
  FROM public.exclusive_captures c
  JOIN public.organizations o ON o.id = c.organization_id
  JOIN LATERAL (SELECT * FROM public.exclusive_documents x WHERE x.capture_id = c.id AND x.kind = 'assinado'
                 ORDER BY x.created_at DESC LIMIT 1) d ON true
 WHERE c.manual AND c.discarded_at IS NULL AND c.archived_at IS NULL;
SELECT 'AMOSTRA manuais_com_assinado=' || count(*) || ' capacita=' || count(*) FILTER (WHERE capacita)
  || ' aprovadas=' || count(*) FILTER (WHERE status = 'aprovada') || ' rascunho_ou_devolvida='
  || count(*) FILTER (WHERE status IN ('rascunho', 'devolvida')) FROM _amostra;
-- Cobertura: a SPEC pedia "a mesma amostra de 31 do diagnóstico"; a lista não está no repo e ids não podem sair do
-- cartão. Substituída pela POPULAÇÃO inteira (superconjunto: todas as manuais com assinado, CAPACITÁ incluída).
-- A cópia não tem o storage nem a IA: data = signed_on/data do cadastro (aproxima a do registro), G5 pelo NOME do
-- arquivo (aproximado; conta a mais com nome genérico). d, e, f, g, G1–G4, G6, G7 dependem da leitura real do
-- arquivo e NÃO são mensuráveis aqui (ficam sem sinal, não como "ok").
SELECT 'COBERTURA populacao_inteira=sim exatos=a,b,c,h aproximados=data(signed_on),G5(nome_arquivo) nao_mensuraveis=d,e,f,g,G1,G2,G3,G4,G6,G7';

-- ===== Fluxo LEGADO (corpo de produção, antes da migration): resultado de cada envio, desfeito por subtransação =====
CREATE TEMP TABLE _env AS SELECT a.id, a.capacita FROM _amostra a JOIN public.exclusive_captures c ON c.id = a.id
  WHERE c.status IN ('rascunho', 'devolvida');
CREATE TEMP TABLE _leg (id uuid PRIMARY KEY, cod text, status text, signed_on date, nhist int);
DO $$
DECLARE r record; _st text; _so date; _nh int; _m text; _s text;
BEGIN
  FOR r IN SELECT id FROM _env LOOP
    _st := NULL; _so := NULL; _nh := NULL;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', (SELECT captor_id FROM public.exclusive_captures WHERE id = r.id), 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', (SELECT captor_id::text FROM public.exclusive_captures WHERE id = r.id), true);
    BEGIN
      PERFORM public.exclusive_transition(r.id, 'enviar');
      SELECT status, signed_on INTO _st, _so FROM public.exclusive_captures WHERE id = r.id;
      SELECT count(*) INTO _nh FROM public.exclusive_history WHERE capture_id = r.id;
      RAISE EXCEPTION USING ERRCODE = 'P0999'; -- desfaz o envio legado (subtransação)
    EXCEPTION
      WHEN SQLSTATE 'P0999' THEN INSERT INTO _leg VALUES (r.id, 'ok', _st, _so, _nh);
      WHEN others THEN GET STACKED DIAGNOSTICS _m = MESSAGE_TEXT, _s = RETURNED_SQLSTATE;
        INSERT INTO _leg VALUES (r.id, pg_temp.cod(_m, _s), NULL, NULL, NULL);
    END;
  END LOOP;
END $$;
SELECT 'LEGADO envios=' || count(*) || ' ok=' || count(*) FILTER (WHERE cod = 'ok')
  || ' aprovadas=' || count(*) FILTER (WHERE status = 'aprovada') FROM _leg;
SELECT 'LEGADO recusado codigo=' || cod || ' n=' || count(*) FROM _leg WHERE cod <> 'ok' GROUP BY cod ORDER BY cod;
SELECT 'CONTROLE legado desfeito (nenhuma captacao mudou): ' || (count(*) = 0)::text
  FROM _leg l JOIN public.exclusive_captures c ON c.id = l.id WHERE c.status NOT IN ('rascunho', 'devolvida');

-- @@MIGRATION@@
SELECT 'CONTROLE migration: aprovar_auto preservada (md5 igual ao da base)=' ||
  (md5(pg_get_functiondef('public.exclusive_aprovar_auto(uuid,text)'::regprocedure)) = ap)::text FROM _md5;
CREATE OR REPLACE FUNCTION public.exclusive_can_view(_id uuid, _actor uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;

-- Leitura montada do que o banco já tem (sem IA): data = signed_on (ou data do cadastro); fonte 'registro' quando o
-- arquivo é PDF (captações reais assinadas eletronicamente), 'corpo' quando é foto. Prazo/comissão do cadastro.
INSERT INTO public.exclusive_auto_leitura (capture_id, document_id, storage_path, organization_id, arquivo_sha256,
    data_corpo, data_registro, data_base, data_fonte, pdf_lido, registro_lido, rodadas, envelope_incompleto, eh_contrato,
    legivel, prazo_dias, comissao)
SELECT a.id, a.doc_id, a.storage_path, a.organization_id,
       md5(lower(trim(a.file_name))) || md5('g5|' || lower(trim(a.file_name))),
       CASE WHEN a.storage_path !~* '\.pdf$' THEN dd END, CASE WHEN a.storage_path ~* '\.pdf$' THEN dd END, dd,
       CASE WHEN dd IS NULL THEN NULL WHEN a.storage_path ~* '\.pdf$' THEN 'registro' ELSE 'corpo' END,
       CASE WHEN a.storage_path ~* '\.pdf$' THEN true END, a.storage_path ~* '\.pdf$',
       CASE WHEN a.storage_path ~* '\.pdf$' THEN 1 END,
       CASE WHEN a.storage_path ~* '\.pdf$' THEN false END, NULL, NULL,
       CASE WHEN (c.form_data->'condicoes'->>'prazo_dias_numero') ~ '^\d{1,4}$'
            THEN nullif((c.form_data->'condicoes'->>'prazo_dias_numero')::int, 0) END,
       CASE WHEN (c.form_data->'condicoes'->>'comissao_percentual_numero') ~ '^\d{1,2}(,\d{1,2})?$'
            THEN c.form_data->'condicoes'->>'comissao_percentual_numero' END
  FROM _amostra a JOIN public.exclusive_captures c ON c.id = a.id
  CROSS JOIN LATERAL (SELECT coalesce(a.signed_on, CASE WHEN coalesce(c.form_data->>'data_assinatura', '') ~ '^\d{4}-\d{2}-\d{2}$'
        AND pg_input_is_valid(c.form_data->>'data_assinatura', 'date') THEN (c.form_data->>'data_assinatura')::date END) AS dd) x;
CREATE TEMP TABLE _av AS SELECT a.id, a.capacita, public.exclusive_auto_avaliar(a.id) AS j FROM _amostra a;
SELECT 'DESTINO ' || CASE WHEN capacita THEN 'capacita' ELSE 'outras' END || ' ' || (j->>'destino') || '=' || count(*)
  FROM _av GROUP BY capacita, j->>'destino' ORDER BY 1;
SELECT 'DESTINO_POR_STATUS ' || c.status || ' ' || (j->>'destino') || '=' || count(*) FROM _av JOIN public.exclusive_captures c ON c.id = _av.id
 GROUP BY c.status, j->>'destino' ORDER BY 1;
SELECT 'CODIGO ' || CASE WHEN capacita THEN 'capacita' ELSE 'outras' END || ' ' || x || '=' || count(*)
  FROM _av, LATERAL (SELECT jsonb_array_elements_text(j->'bloqueios') UNION ALL SELECT jsonb_array_elements_text(j->'avisos')
                     UNION ALL SELECT jsonb_array_elements_text(j->'motivos_gestor')
                     UNION ALL SELECT jsonb_array_elements_text(j->'informativos')) t(x)
 GROUP BY capacita, x ORDER BY 1;
SELECT 'INVARIANTE avaliar nao grava registro: ' || ((SELECT count(*) FROM public.exclusive_auto_registro) = 0)::text;

-- ===== Fluxo NOVO (migration aplicada, so_registrar): os mesmos envios, agora de verdade (dentro da transação) =====
CREATE TEMP TABLE _caps_pre AS SELECT id, status, signed_on, updated_at FROM public.exclusive_captures;
CREATE TEMP TABLE _nov (id uuid PRIMARY KEY, cod text);
DO $$
DECLARE r record; _m text; _s text;
BEGIN
  FOR r IN SELECT id FROM _env LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', (SELECT captor_id FROM public.exclusive_captures WHERE id = r.id), 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', (SELECT captor_id::text FROM public.exclusive_captures WHERE id = r.id), true);
    BEGIN
      PERFORM public.exclusive_transition(r.id, 'enviar');
      INSERT INTO _nov VALUES (r.id, 'ok');
    EXCEPTION WHEN others THEN GET STACKED DIAGNOSTICS _m = MESSAGE_TEXT, _s = RETURNED_SQLSTATE;
      INSERT INTO _nov VALUES (r.id, pg_temp.cod(_m, _s));
    END;
  END LOOP;
END $$;
CREATE TEMP TABLE _cmp AS
SELECT l.id, l.cod AS cod_leg, n.cod AS cod_nov, l.status AS st_leg, c.status AS st_nov, l.signed_on AS so_leg,
       c.signed_on AS so_nov, l.nhist AS nh_leg, (SELECT count(*) FROM public.exclusive_history h WHERE h.capture_id = l.id) AS nh_nov,
       (SELECT count(*) FROM public.exclusive_auto_registro r WHERE r.capture_id = l.id) AS nreg
  FROM _leg l JOIN _nov n ON n.id = l.id JOIN public.exclusive_captures c ON c.id = l.id;
SELECT 'NOVO envios=' || count(*) || ' ok=' || count(*) FILTER (WHERE cod_nov = 'ok')
  || ' aprovadas=' || count(*) FILTER (WHERE cod_nov = 'ok' AND st_nov = 'aprovada') FROM _cmp;
SELECT 'NOVO recusado codigo=' || cod_nov || ' n=' || count(*) FROM _cmp WHERE cod_nov <> 'ok' GROUP BY cod_nov ORDER BY 1;
SELECT 'NOVO registro destino ' || destino_previsto || '=' || count(*) FROM public.exclusive_auto_registro
 GROUP BY destino_previsto ORDER BY destino_previsto;
-- Comparação 1 a 1 com o legado (contagens; nenhum id sai):
SELECT 'COMPARA elegiveis(legado ok)=' || count(*) FILTER (WHERE cod_leg = 'ok')
  || ' iguais_ao_legado=' || count(*) FILTER (WHERE cod_leg = 'ok' AND cod_nov = 'ok' AND st_nov = st_leg
       AND so_nov IS NOT DISTINCT FROM so_leg AND nh_nov = nh_leg)
  || ' com_1_registro=' || count(*) FILTER (WHERE cod_leg = 'ok' AND nreg = 1)
  || ' recusados(legado)=' || count(*) FILTER (WHERE cod_leg <> 'ok')
  || ' recusa_igual=' || count(*) FILTER (WHERE cod_leg <> 'ok' AND cod_nov = cod_leg AND nreg = 0)
  FROM _cmp;
SELECT 'INVARIANTE elegiveis aprovam como o legado (status, data, historico) e ganham 1 registro: ' ||
  (count(*) FILTER (WHERE cod_leg = 'ok') > 0
   AND count(*) FILTER (WHERE cod_leg = 'ok') = count(*) FILTER (WHERE cod_leg = 'ok' AND cod_nov = 'ok'
       AND st_nov = 'aprovada' AND st_leg = 'aprovada' AND so_nov IS NOT DISTINCT FROM so_leg AND nh_nov = nh_leg AND nreg = 1))::text
  FROM _cmp;
SELECT 'INVARIANTE recusados recusam com o mesmo codigo e sem registro: ' ||
  (count(*) FILTER (WHERE cod_leg <> 'ok') = count(*) FILTER (WHERE cod_leg <> 'ok' AND cod_nov = cod_leg AND nreg = 0))::text
  FROM _cmp;
SELECT 'INVARIANTE fora do envio nenhuma captacao mudou: ' || (count(*) = 0)::text
  FROM (SELECT id, status, signed_on, updated_at FROM public.exclusive_captures WHERE id NOT IN (SELECT id FROM _env)
        EXCEPT SELECT id, status, signed_on, updated_at FROM _caps_pre WHERE id NOT IN (SELECT id FROM _env)) x;
SELECT 'INVARIANTE registros so dos envios aceitos: ' || ((SELECT count(*) FROM public.exclusive_auto_registro)
  = (SELECT count(*) FROM _cmp WHERE cod_nov = 'ok'))::text;
ROLLBACK;
SELECT 'ESTADO captacoes=' || (SELECT count(*) FROM public.exclusive_captures)
  || ' captacoes_max=' || coalesce((SELECT max(updated_at)::text FROM public.exclusive_captures), '-')
  || ' historico=' || (SELECT count(*) FROM public.exclusive_history)
  || ' historico_max=' || coalesce((SELECT max(created_at)::text FROM public.exclusive_history), '-')
  || ' foto=' || (SELECT md5(string_agg(id || status || coalesce(signed_on::text, '-') || updated_at::text, ',' ORDER BY id))
                  FROM public.exclusive_captures)
  || ' tabelas_auto=' || (SELECT count(*) FROM pg_class WHERE relname LIKE 'exclusive\_auto\_%');
