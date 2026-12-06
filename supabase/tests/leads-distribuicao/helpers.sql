-- Ajudantes da suíte leads-distribuicao (só existem nesta sessão/transação desfeita). Reaproveita os da suíte de
-- origens (scripts/leads-origens-test/helpers.sql: _t, ok, como, sem_login, chamar, c2s), carregados antes deste.
-- Leitura sempre por função plpgsql VOLATILE (vê o que a mesma instrução acabou de gravar). now() é fixo na
-- transação: prazos são conferidos em minutos a partir de now().
-- Volta a imobiliária A a um modo, com tudo padrão, sem fila/pausa e sem leads (cada teste começa limpo).
CREATE OR REPLACE FUNCTION pg_temp.cfg(_modo text) RETURNS void LANGUAGE plpgsql AS $c$ BEGIN
  DELETE FROM public.leads WHERE organization_id IN (pg_temp.u('A'), pg_temp.u('B'));
  DELETE FROM public.lead_fila WHERE organization_id IN (pg_temp.u('A'), pg_temp.u('B'));
  DELETE FROM public.lead_fila_pausa WHERE organization_id IN (pg_temp.u('A'), pg_temp.u('B'));
  SET LOCAL session_replication_role = replica;
  UPDATE public.profiles SET ativo = true WHERE id IN (SELECT v FROM _id WHERE papel IS NOT NULL);
  SET LOCAL session_replication_role = origin;
  UPDATE public.lead_config SET distribuicao = _modo, prazo_aceite_min = 60, prazo_aceite_equipe_min = 30,
         dist_sem_imovel = 'rodizio', dist_rodizio_sem_aceite = 'proximo', dist_captador_sem_aceite = 'gestor',
         dist_fim_equipe = 'rodizio', dist_fora_horario = true, rodizio_ultimo_id = NULL, portal_aviso_whats = false
   WHERE organization_id IN (pg_temp.u('A'), pg_temp.u('B'));
END $c$;
-- Prazo de aceite vencido há 1 minuto, mantendo a duração do prazo gravado (a nota do job fica "nao aceito em 1 h").
CREATE OR REPLACE FUNCTION pg_temp.vencer(_l uuid) RETURNS void LANGUAGE plpgsql AS $c$ BEGIN
  UPDATE public.leads SET atribuido_em = CASE WHEN prazo_aceite_ate IS NULL THEN now() - interval '3 days'
                                              ELSE now() - interval '1 minute' - (prazo_aceite_ate - atribuido_em) END,
                          prazo_aceite_ate = CASE WHEN prazo_aceite_ate IS NULL THEN NULL ELSE now() - interval '1 minute' END
   WHERE id = _l;
END $c$;
-- Roda o job como o pg_cron (sem login) e devolve o resumo.
CREATE OR REPLACE FUNCTION pg_temp.job() RETURNS jsonb LANGUAGE plpgsql AS $c$ BEGIN
  PERFORM pg_temp.sem_login(); RETURN public.leads_processar_prazos(); END $c$;
-- Vence e roda o job; devolve o novo responsável.
CREATE OR REPLACE FUNCTION pg_temp.passa(_l uuid) RETURNS text LANGUAGE plpgsql AS $c$ BEGIN
  PERFORM pg_temp.vencer(_l); PERFORM pg_temp.job(); RETURN pg_temp.r(_l); END $c$;
-- Minutos de prazo gravados no lead (prazo_aceite_ate - agora).
CREATE OR REPLACE FUNCTION pg_temp.min(_l uuid) RETURNS integer LANGUAGE plpgsql AS $c$ BEGIN
  RETURN (SELECT round(extract(epoch FROM (prazo_aceite_ate - now())) / 60)::integer FROM public.leads WHERE id = _l); END $c$;
-- Avisos do lead: evento:apelido:status.
CREATE OR REPLACE FUNCTION pg_temp.av(_l uuid) RETURNS text LANGUAGE plpgsql AS $c$ BEGIN
  RETURN (SELECT coalesce(string_agg(evento || ':' || pg_temp.ap(user_id::text) || ':' || status, ',' ORDER BY evento), '')
            FROM public.lead_avisos_corretor WHERE lead_id = _l); END $c$;
-- Nota do evento que levou o lead ao dono atual (cada corretor recebe 1 vez por ciclo; created_at é igual na transação).
CREATE OR REPLACE FUNCTION pg_temp.nota(_l uuid) RETURNS text LANGUAGE plpgsql AS $c$ BEGIN
  RETURN (SELECT string_agg(e.nota, ' / ') FROM public.lead_eventos e JOIN public.leads l ON l.id = e.lead_id
           WHERE e.lead_id = _l AND e.tipo IN ('atribuido', 'redistribuido', 'devolvido_banco')
             AND e.para = coalesce(l.responsavel_id::text, 'banco')); END $c$;
CREATE OR REPLACE FUNCTION pg_temp.ponteiro() RETURNS text LANGUAGE plpgsql AS $c$ BEGIN
  RETURN (SELECT pg_temp.ap(rodizio_ultimo_id::text) FROM public.lead_config WHERE organization_id = pg_temp.u('A')); END $c$;
CREATE OR REPLACE FUNCTION pg_temp.pausar(VARIADIC _k text[]) RETURNS void LANGUAGE sql AS $c$
  INSERT INTO public.lead_fila_pausa (organization_id, user_id) SELECT pg_temp.u('A'), pg_temp.u(k) FROM unnest(_k) k $c$;
-- Resultado de chamar(): RPC void devolve '' (ou nulo) = 'ok'.
CREATE OR REPLACE FUNCTION pg_temp.e(_x text) RETURNS text LANGUAGE sql IMMUTABLE AS $c$ SELECT coalesce(nullif(_x, ''), 'ok') $c$;
-- Leitura volátil genérica (vê o que a mesma instrução acabou de gravar).
CREATE OR REPLACE FUNCTION pg_temp.q(_sql text) RETURNS text LANGUAGE plpgsql AS $c$ DECLARE _r text; BEGIN
  EXECUTE _sql INTO _r; RETURN _r; END $c$;
-- Lista de apelidos -> uuid[] em SQL literal.
CREATE OR REPLACE FUNCTION pg_temp.arr(VARIADIC _k text[]) RETURNS text LANGUAGE sql STABLE AS $c$
  SELECT 'ARRAY[' || string_agg(quote_literal(pg_temp.u(k)::text), ',' ORDER BY o) || ']::uuid[]' FROM unnest(_k) WITH ORDINALITY x(k, o) $c$;
