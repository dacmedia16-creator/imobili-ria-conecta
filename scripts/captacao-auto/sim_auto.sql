-- Simulação da F1 (t_5e4d5f24; SPEC t_29c5d321 seção 13) com DADOS REAIS numa cópia ISOLADA da produção (container
-- sem rede), tudo dentro de BEGIN…ROLLBACK. Imprime SÓ contagens e ids com 8 caracteres: nunca nome, CPF, telefone
-- nem endereço. Uso: bash scripts/captacao-auto/sim_auto.sh (monta o SQL com a migration e roda no banco isolado).
-- O runner injeta a migration no ponto marcado.
\set QUIET on
\pset tuples_only on
\pset format unaligned
BEGIN;
CREATE TEMP TABLE _antes AS SELECT
  (SELECT count(*) FROM public.exclusive_captures) AS caps, (SELECT max(updated_at) FROM public.exclusive_captures) AS caps_max,
  (SELECT count(*) FROM public.exclusive_history) AS hist, (SELECT max(created_at) FROM public.exclusive_history) AS hist_max,
  (SELECT md5(string_agg(id || status || coalesce(signed_on::text, '-'), ',' ORDER BY id)) FROM public.exclusive_captures) AS foto;
SELECT 'ANTES captacoes=' || caps || ' historico=' || hist FROM _antes;
-- @@MIGRATION@@
-- A cópia não tem auth.users nem sessão: a visibilidade (exclusive_can_view) vale "sim" só DENTRO desta transação.
CREATE OR REPLACE FUNCTION public.exclusive_can_view(_id uuid, _actor uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
-- Amostra: captações MANUAIS ativas com contrato assinado (todas as imobiliárias; a CAPACITÁ destacada).
CREATE TEMP TABLE _amostra AS
SELECT c.id, c.organization_id, (o.nome ILIKE '%capacit%') AS capacita, c.status, c.signed_on,
       d.id AS doc_id, d.storage_path, d.file_name
  FROM public.exclusive_captures c
  JOIN public.organizations o ON o.id = c.organization_id
  JOIN LATERAL (SELECT * FROM public.exclusive_documents x WHERE x.capture_id = c.id AND x.kind = 'assinado'
                 ORDER BY x.created_at DESC LIMIT 1) d ON true
 WHERE c.manual AND c.discarded_at IS NULL AND c.archived_at IS NULL;
SELECT 'AMOSTRA manuais_com_assinado=' || count(*) || ' capacita=' || count(*) FILTER (WHERE capacita)
  || ' aprovadas=' || count(*) FILTER (WHERE status = 'aprovada') || ' rascunho=' || count(*) FILTER (WHERE status = 'rascunho')
  FROM _amostra;
-- Leitura montada do que o banco já tem (sem IA): data = signed_on (ou data do cadastro); fonte 'registro' quando o
-- arquivo é PDF (as captações reais assinadas eletronicamente), 'corpo' quando é foto. Prazo/comissão do cadastro.
-- O hash do arquivo não está no banco (a cópia não traz o storage): o NOME do arquivo aproxima o G5 (mesmo arquivo);
-- conta a mais quando dois contratos diferentes têm o mesmo nome genérico. Medição real (sha-256) só com a F1 no ar.
INSERT INTO public.exclusive_auto_leitura (capture_id, document_id, storage_path, organization_id, arquivo_sha256,
    data_corpo, data_registro, data_base, data_fonte, registro_lido, rodadas, envelope_incompleto, eh_contrato, legivel,
    prazo_dias, comissao)
SELECT a.id, a.doc_id, a.storage_path, a.organization_id,
       md5(lower(trim(a.file_name))) || md5('g5|' || lower(trim(a.file_name))),
       CASE WHEN a.storage_path !~* '\.pdf$' THEN dd END, CASE WHEN a.storage_path ~* '\.pdf$' THEN dd END, dd,
       CASE WHEN dd IS NULL THEN NULL WHEN a.storage_path ~* '\.pdf$' THEN 'registro' ELSE 'corpo' END,
       a.storage_path ~* '\.pdf$', CASE WHEN a.storage_path ~* '\.pdf$' THEN 1 END,
       CASE WHEN a.storage_path ~* '\.pdf$' THEN false END, true, true,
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
-- Envio real em so_registrar: as manuais em rascunho com assinado e data passam pelo exclusive_transition('enviar')
-- novo. Esperado: aprovam como hoje (PR3b) e ganham 1 registro cada; nenhuma outra captação muda.
CREATE TEMP TABLE _caps_pre AS SELECT id, status, signed_on FROM public.exclusive_captures;
CREATE TEMP TABLE _env AS SELECT a.id FROM _amostra a JOIN public.exclusive_captures c ON c.id = a.id
  WHERE c.status IN ('rascunho', 'devolvida') AND nullif(trim(c.broker_name), '') IS NOT NULL;
CREATE TEMP TABLE _env_res (id uuid, erro text);
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT id FROM _env LOOP
    BEGIN
      PERFORM set_config('request.jwt.claims', json_build_object('sub', (SELECT captor_id FROM public.exclusive_captures WHERE id = r.id), 'role', 'authenticated')::text, true);
      PERFORM set_config('request.jwt.claim.sub', (SELECT captor_id::text FROM public.exclusive_captures WHERE id = r.id), true);
      -- exclusive_is_editor da cópia não reconhece o captador (sem auth.users): o ensaio troca só dentro da transação.
      PERFORM public.exclusive_transition(r.id, 'enviar');
      INSERT INTO _env_res VALUES (r.id, NULL);
    EXCEPTION WHEN others THEN INSERT INTO _env_res VALUES (r.id, left(SQLERRM, 60));
    END;
  END LOOP;
END $$;
SELECT 'ENVIO so_registrar tentativas=' || count(*) || ' ok=' || count(*) FILTER (WHERE erro IS NULL)
  || ' aprovadas=' || count(*) FILTER (WHERE erro IS NULL AND (SELECT status FROM public.exclusive_captures WHERE id = e.id) = 'aprovada')
  || ' com_registro=' || count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.exclusive_auto_registro r WHERE r.capture_id = e.id))
  FROM _env_res e;
SELECT 'ENVIO recusado motivo=' || erro || ' n=' || count(*) FROM _env_res WHERE erro IS NOT NULL GROUP BY erro ORDER BY 1;
SELECT 'ENVIO registro destino ' || destino_previsto || '=' || count(*) FROM public.exclusive_auto_registro GROUP BY destino_previsto ORDER BY destino_previsto;
SELECT 'INVARIANTE fora do envio nenhuma captacao mudou: ' || (count(*) = 0)::text
  FROM (SELECT id, status, signed_on FROM public.exclusive_captures WHERE id NOT IN (SELECT id FROM _env)
        EXCEPT SELECT id, status, signed_on FROM _caps_pre) x;
SELECT 'INVARIANTE avaliar nao grava nada (registros so dos envios): ' || ((SELECT count(*) FROM public.exclusive_auto_registro)
  = (SELECT count(*) FROM _env_res WHERE erro IS NULL))::text;
ROLLBACK;
SELECT 'DEPOIS captacoes=' || (SELECT count(*) FROM public.exclusive_captures) || ' historico=' || (SELECT count(*) FROM public.exclusive_history)
  || ' tabelas_auto=' || (SELECT count(*) FROM pg_class WHERE relname LIKE 'exclusive\_auto\_%');
