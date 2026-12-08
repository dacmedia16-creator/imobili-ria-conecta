-- T14 (F1, t_5e4d5f24): regressão de exclusive_transition para a captação NORMAL e as demais ações. Nenhuma delas
-- grava medição; o resultado é o mesmo de produção (PR3b). Usa os helpers de captacao_auto_medir.sql.
SELECT pg_temp.nova('RN1', 'A', 'CA', 'rascunho', false, NULL);
SELECT pg_temp.nova('SE1', 'A', 'CA', 'enviada', false, NULL);
SELECT pg_temp.nova('SD1', 'A', 'CA', 'aprovada', false, pg_temp.h(30)), pg_temp.doc('SD1', 'assinado', pg_temp.h(30));
SELECT pg_temp.nova('SD2', 'A', 'CA', 'aprovada', false, pg_temp.h(30)), pg_temp.doc('SD2', 'assinado', pg_temp.h(30));
SELECT pg_temp.ok('T14 normal: enviar incompleto recusado com a mensagem de producao',
  pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, %L)', pg_temp.cap('RN1'), 'enviar'))
    = 'Preencha todos os campos obrigatórios antes do envio');
SELECT pg_temp.ok('T14 aprovar segue recusado para todos (SEM_APROVAR_MANUAL)', bool_and(e = 'Ação não permitida'), string_agg(k || '=' || coalesce(e, 'ok'), ' '))
  FROM (SELECT k, pg_temp.faz(k, format('SELECT public.exclusive_transition(%L, %L)', pg_temp.cap('SE1'), 'aprovar')) e
          FROM unnest(ARRAY['CA','GA','AA']) k) s;
SELECT pg_temp.acao('se1', pg_temp.faz('GA', format('SELECT public.exclusive_transition(%L, %L, %L)', pg_temp.cap('SE1'), 'devolver', 'ajustar')));
SELECT pg_temp.ok('T14 normal: devolver enviada pelo gestor (sem medicao)',
  pg_temp.e('se1') IS NULL
  AND pg_temp.st('SE1') = 'devolvida|-');
SELECT pg_temp.acao('sd1', pg_temp.faz('AA', format('SELECT public.exclusive_transition(%L, %L, %L)', pg_temp.cap('SD1'), 'devolver', 'motivo')));
SELECT pg_temp.ok('T14 normal: desfazer aprovada (admin) nao cria registro de medicao',
  pg_temp.e('sd1') IS NULL AND NOT EXISTS (SELECT 1 FROM public.exclusive_auto_registro WHERE capture_id = pg_temp.cap('SD1'))
  AND pg_temp.st('SD1') = 'devolvida|-');
SELECT pg_temp.ok('T14 gestor ainda nao desfaz aprovada (so admin, como producao)',
  pg_temp.faz('GA', format('SELECT public.exclusive_transition(%L, %L, %L)', pg_temp.cap('SD2'), 'devolver', 'motivo'))
    = 'Só o administrador da imobiliária desfaz uma captação aprovada');
SELECT pg_temp.ok('T14 acao invalida segue recusada', pg_temp.faz('CA', format('SELECT public.exclusive_transition(%L, %L)',
  pg_temp.cap('SE1'), 'xyz')) = 'Ação inválida');
SELECT pg_temp.ok('T14 medicao so existe para cadastro manual', NOT EXISTS (SELECT 1 FROM public.exclusive_auto_registro r
  JOIN public.exclusive_captures c ON c.id = r.capture_id WHERE NOT c.manual));
SELECT pg_temp.ok('T14 avaliador recusa captacao normal', (pg_temp.v('CA', format('public.exclusive_auto_avaliar(%L)',
  pg_temp.cap('SE1')))->>'erro') = 'A avaliação vale só para o cadastro manual');
SELECT pg_temp.ok('T14 gravar_leitura recusa documento de captacao normal (servidor)',
  pg_temp.servico(format('SELECT public.exclusive_auto_gravar_leitura(%L, %L, %L, %L)', pg_temp.cap('SD2'),
    (SELECT id FROM public.exclusive_documents WHERE capture_id = pg_temp.cap('SD2') AND kind = 'assinado'),
    (SELECT storage_path FROM public.exclusive_documents WHERE capture_id = pg_temp.cap('SD2') AND kind = 'assinado'),
    '{}')) = 'Documento inválido');
