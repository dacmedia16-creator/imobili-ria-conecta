-- Locação — fiador: estado civil obrigatório e documentos do cônjuge só se casado ou em união estável; LOC no
-- Consultar imóvel. Decisão de Denis em 03/12/2026, tópico 6238 ("Fiador precisa preencher o estado civil e os
-- documentos do cônjuge se for o caso"). Cartão t_2e01a599 (diagnóstico t_c10aeab9).
-- CONSTRUÇÃO EM TESTE: aplicar em produção só com o "pode publicar" de Denis.
--
-- Rollback: supabase/rollback/20270209120000_locacao_fiador_estado_civil.rollback.sql
-- Teste:    supabase/tests/run-locacao-fiador-estado-civil.sh (homologação, transação desfeita; nunca produção).
--
-- O que muda:
--  * Item da lista de documentos com "(se casado…)" no nome (hoje só "Certidão de casamento do fiador (se casado)",
--    mas vale para qualquer parte e para listas próprias da imobiliária) só entra no checklist da parte quando ela é
--    casada ou vive em união estável (public.locacao_casado sobre <prop|fia|loc>_estado_civil dos dados do contrato).
--    Solteiro, divorciado, viúvo, separado ou VAZIO: o item não aparece e não trava. Exceção: se já há arquivo
--    anexado no item, ele continua na lista (o arquivo não some da tela; anexado não trava).
--  * Estado civil do fiador PF passa a travar o envio da Documentação também fora da residencial (na residencial com
--    fiador já travava). Aviso: "estado civil do fiador".
--  * Link do fiador PF: não envia sem estado civil (devolve {ok:false, erro:'estado_civil'}, nada é gravado). Os itens
--    do link levam a marca "conjugal" para a tela mostrar a certidão só quando o estado civil escolhido for casado(a)
--    ou união estável.
--  * Consultar imóvel: devolve também os códigos LOC-0000 dos processos ativos do imóvel ("codigos").
-- Nenhum dado é alterado. Nada fica mais exigente em documentos: só deixa de pedir a certidão de quem não é casado.
-- Base: texto de PRODUÇÃO lido em 03/12/2026 (md5 pg_get_functiondef): checklist_l 1815a715…, partes_json 7067838f…,
-- contrato_faltando 834028c1…, link_ler ca7b36eb…, link_enviar 7c3cda9d…, consultar_imovel b109277d….
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Item que só vale para quem é casado ou vive em união estável: "(se casado)", "(se casada)", "(se casado(a))"…
CREATE OR REPLACE FUNCTION public.locacao_doc_conjugal(_item text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT coalesce(_item ~* '[(][[:space:]]*se[[:space:]]+casad', false)
$function$;
REVOKE ALL ON FUNCTION public.locacao_doc_conjugal(text) FROM PUBLIC, anon, authenticated;

-- Lista de documentos de uma parte já considerando o estado civil dela (ver cabeçalho).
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
REVOKE ALL ON FUNCTION public.locacao_docs_parte(public.locacoes, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.locacao_checklist_l(_l locacoes)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT coalesce(array_agg(x ORDER BY o), ARRAY[]::text[]) FROM (
    SELECT i.x, min(p.ordem * 1000 + i.n) AS o
      FROM public.locacao_partes(_l) p,
           -- t_2e01a599: item "(se casado)" só para parte casada/união estável (locacao_docs_parte).
           LATERAL unnest(public.locacao_docs_parte(_l, p.parte, p.grupo)
             || CASE WHEN p.parte = 'locatario' THEN public.locacao_morador_itens(_l) ELSE ARRAY[]::text[] END)
             WITH ORDINALITY i(x, n)
     GROUP BY i.x) s
$function$;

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

CREATE OR REPLACE FUNCTION public.locacao_contrato_faltando(_l locacoes)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _v jsonb; _f text[] := ARRAY[]::text[]; _p record; _i record; _x text;
BEGIN
  _v := public.locacao_contrato_valores(_l);
  IF public.locacao_exige_contrato(_l) THEN
    FOR _p IN SELECT * FROM (VALUES (1, 'loc', 'do locatário'), (2, 'prop', 'do proprietário'), (3, 'fia', 'do fiador'))
               AS t(n, pre, rot) ORDER BY n LOOP
      FOR _i IN SELECT * FROM (VALUES (1, 'nome', 'nome'), (2, 'cpf', 'CPF'), (3, 'rg', 'RG'), (4, 'nacionalidade', 'nacionalidade'),
                  (5, 'estado_civil', 'estado civil'), (6, 'profissao', 'profissão'), (7, 'endereco', 'endereço'))
                 AS t(n, k, nome) ORDER BY n LOOP
        _x := btrim(coalesce(_v->>(_p.pre || '_' || _i.k), ''));
        IF (_i.k = 'cpf' AND length(regexp_replace(_x, '[^0-9]', '', 'g')) <> 11) OR (_i.k <> 'cpf' AND _x = '') THEN
          _f := array_append(_f, _i.nome || ' ' || _p.rot);
        END IF;
      END LOOP;
      IF _p.pre <> 'loc' AND public.locacao_casado(_v->>(_p.pre || '_estado_civil')) THEN
        IF btrim(coalesce(_v->>(_p.pre || '_conj_nome'), '')) = '' THEN
          _f := array_append(_f, 'nome do cônjuge ' || _p.rot);
        END IF;
        IF length(regexp_replace(coalesce(_v->>(_p.pre || '_conj_cpf'), ''), '[^0-9]', '', 'g')) <> 11 THEN
          _f := array_append(_f, 'CPF do cônjuge ' || _p.rot);
        END IF;
      END IF;
    END LOOP;
    FOR _i IN SELECT * FROM (VALUES (1, 'fia_matricula', 'matrícula do imóvel do fiador'), (2, 'fia_cartorio', 'cartório do imóvel do fiador'),
                (3, 'imv_inscricao', 'inscrição municipal do imóvel'), (4, 'imv_energia', 'código de energia'),
                (5, 'imv_agua', 'código de água'), (6, 'imv_vagas', 'vagas de garagem (ou "não possui")'),
                (7, 'prazo_meses', 'prazo (meses)'), (8, 'inicio', 'início do contrato'),
                (9, 'dia_vencimento', 'dia de vencimento')) AS t(n, k, nome) ORDER BY n LOOP
      IF btrim(coalesce(_v->>_i.k, '')) = '' THEN _f := array_append(_f, _i.nome); END IF;
    END LOOP;
  ELSE
    -- t_2e01a599: com fiador PF o estado civil dele é obrigatório em qualquer tipo (decide se pede a certidão).
    IF _l.garantia = 'fiador' AND coalesce(_l.ficha->>'fiador_pessoa', 'pf') <> 'pj'
       AND btrim(coalesce(_v->>'fia_estado_civil', '')) = '' THEN
      _f := array_append(_f, 'estado civil do fiador');
    END IF;
    -- t_8f09d406: nas demais garantias (e no comercial) só prazo e vencimento, além dos moradores abaixo.
    FOR _i IN SELECT * FROM (VALUES (1, 'prazo_meses', 'prazo (meses)'), (2, 'dia_vencimento', 'dia de vencimento'))
               AS t(n, k, nome) ORDER BY n LOOP
      IF btrim(coalesce(_v->>_i.k, '')) = '' THEN _f := array_append(_f, _i.nome); END IF;
    END LOOP;
  END IF;
  -- t_8f09d406: moradores obrigatórios em todas as garantias.
  IF btrim(coalesce(_v->>'moradores', '')) = '' THEN _f := array_append(_f, 'moradores'); END IF;
  RETURN _f;
END $function$;

CREATE OR REPLACE FUNCTION public.locacao_link_ler(_token text, _ip_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _k public.locacao_links; _l public.locacoes;
BEGIN
  _k := public.locacao_link_validar(_token, _ip_hash);
  IF _k.id IS NULL THEN RETURN jsonb_build_object('ok', false); END IF;
  SELECT * INTO _l FROM public.locacoes WHERE id = _k.locacao_id AND organization_id = _k.organization_id;
  -- Não devolver valores financeiros, outras partes ou dados internos. Nem mesmo a ficha completa.
  -- t_2e01a599: "conjugal" = item que só vale se a pessoa for casada/união estável (a tela decide pelo estado civil).
  RETURN jsonb_build_object('ok', true, 'parte', _k.parte,
    'pessoa', coalesce(_l.ficha->>(_k.parte || '_pessoa'), 'pf'), 'status', _k.status,
    'dados', _k.dados, 'expira_em', _k.expira_em,
    'itens', (SELECT coalesce(jsonb_agg(jsonb_build_object('item', x.i,
      'conjugal', public.locacao_doc_conjugal(x.i),
      'enviado', EXISTS (SELECT 1 FROM public.locacao_link_arquivos a WHERE a.link_id = _k.id
        AND a.item = x.i AND a.registrado_em IS NOT NULL)) ORDER BY x.n), '[]'::jsonb)
      FROM unnest(public.locacao_docs_grupo(_k.organization_id,
        CASE WHEN _l.ficha->>(_k.parte || '_pessoa') = 'pj' THEN _k.parte || '_pj' ELSE _k.parte END))
        WITH ORDINALITY x(i, n)));
END $function$;

CREATE OR REPLACE FUNCTION public.locacao_link_enviar(_token text, _ip_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _k public.locacao_links; _l public.locacoes; _e record; _val jsonb; _ori jsonb;
BEGIN
  _k := public.locacao_link_validar(_token, _ip_hash, true);
  IF _k.id IS NULL THEN RETURN jsonb_build_object('ok', false); END IF;
  SELECT * INTO _l FROM public.locacoes WHERE id = _k.locacao_id AND organization_id = _k.organization_id FOR UPDATE;
  -- A reemissão pode ter ocorrido após a primeira validação. Trava e confere outra vez.
  SELECT * INTO _k FROM public.locacao_links WHERE id = _k.id FOR UPDATE;
  IF _k.id IS NULL OR _k.status = 'enviado' OR _k.expira_em <= now() THEN RETURN jsonb_build_object('ok', false); END IF;
  -- t_2e01a599: fiador PF não envia sem estado civil (no link ou já nos dados do contrato). Nada é gravado.
  IF _k.parte = 'fiador' AND coalesce(_l.ficha->>'fiador_pessoa', 'pf') <> 'pj'
     AND btrim(coalesce(nullif(btrim(_k.dados->>'fia_estado_civil'), ''),
           (SELECT c.valores->>'fia_estado_civil' FROM public.locacao_contrato_dados c WHERE c.locacao_id = _l.id), '')) = '' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'estado_civil');
  END IF;
  INSERT INTO public.locacao_contrato_dados(locacao_id, organization_id) VALUES (_l.id, _l.organization_id)
    ON CONFLICT (locacao_id) DO NOTHING;
  SELECT valores, origem INTO _val, _ori FROM public.locacao_contrato_dados WHERE locacao_id = _l.id FOR UPDATE;
  FOR _e IN SELECT key, value FROM jsonb_each(_k.dados) LOOP
    IF coalesce(_val->>_e.key, '') = '' THEN
      _val := _val || jsonb_build_object(_e.key, _e.value);
      _ori := _ori || jsonb_build_object(_e.key, jsonb_build_object('o', 'manual'));
    END IF;
  END LOOP;
  UPDATE public.locacao_contrato_dados SET valores = _val, origem = _ori, atualizado_em = now()
    WHERE locacao_id = _l.id;
  INSERT INTO public.locacao_documentos(organization_id, locacao_id, item, storage_path, nome_arquivo)
    SELECT _l.organization_id, _l.id, a.item, a.path, a.nome FROM public.locacao_link_arquivos a
    WHERE a.link_id = _k.id AND a.registrado_em IS NOT NULL;
  UPDATE public.locacao_links SET status = 'enviado', enviado_em = now() WHERE id = _k.id;
  PERFORM public.locacao_docs_situacao(_l.id);
  RETURN jsonb_build_object('ok', true);
END $function$;

CREATE OR REPLACE FUNCTION public.locacao_consultar_imovel(_termo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  _org uuid := public.locacao_ctx();  -- login ativo + imobiliária atual + módulo Locação ligado
  _de constant text := 'áàâãäéèêëíìîïóòôõöúùûüçñ';
  _pa constant text := 'aaaaaeeeeiiiiooooouuuucn';
  _t text := btrim(coalesce(_termo, ''));
  _q text;
BEGIN
  IF length(_t) < 3 THEN
    RAISE EXCEPTION 'Digite pelo menos 3 letras ou números.' USING ERRCODE = '22023';
  END IF;
  IF length(_t) > 100 THEN
    RAISE EXCEPTION 'Busca longa demais (máximo 100 caracteres).' USING ERRCODE = '22023';
  END IF;
  -- Sem diferenciar maiúsculas/acentos; % e _ digitados valem como texto, não como curinga.
  _q := '%' || replace(replace(replace(translate(lower(_t), _de, _pa), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  RETURN (
    WITH todos AS (
      SELECT l.numero, l.etapa, l.situacao, l.corretor_id, l.atualizado_em, l.chave_em, b.cod, b.ender,
             -- Mesmo imóvel = mesmo código; sem código, mesmo endereço (sem maiúsculas/acentos).
             coalesce('c:' || translate(lower(b.cod), _de, _pa), 'e:' || translate(lower(b.ender), _de, _pa)) AS chave,
             (translate(lower(coalesce(b.cod, '')), _de, _pa) LIKE _q
              OR translate(lower(concat_ws(' ', l.endereco, l.ficha->>'complemento')), _de, _pa) LIKE _q) AS casou
        FROM public.locacoes l
        CROSS JOIN LATERAL (SELECT nullif(btrim(l.ficha->>'imovel_id'), '') AS cod,
               btrim(concat_ws(' — ', nullif(btrim(l.endereco), ''), nullif(btrim(l.ficha->>'complemento'), ''))) AS ender) b
       WHERE l.organization_id = _org
    ), marcados AS (
      -- Todos os processos do imóvel achado (mesmo os que não casaram com o termo): evita "Livre" falso quando o
      -- processo ativo do mesmo código foi digitado com outro endereço.
      SELECT t.*,
             -- 0 livre < 1 alugado < 2..4 processo ativo antes da chave (vale o maior grau do imóvel).
             -- Chave entregue (chave_em / etapa comissão) = alugado, mesmo se depois for encerrada (t_56101806).
             CASE WHEN t.chave_em IS NOT NULL OR t.etapa = 'comissao' THEN 1
                  WHEN t.situacao <> 'ativa' THEN 0
                  WHEN t.etapa IN ('pre_analise', 'aprovacao') THEN 2
                  WHEN t.etapa = 'documentacao' THEN 3
                  ELSE 4 END AS grau
        FROM todos t
       WHERE t.chave IN (SELECT x.chave FROM todos x WHERE x.casou)
    ), imoveis AS (
      SELECT DISTINCT ON (m.chave) m.chave, m.cod, m.ender, m.grau, m.etapa, m.corretor_id,
             count(*) FILTER (WHERE m.grau > 1) OVER (PARTITION BY m.chave) AS ativos,
             -- t_2e01a599: códigos LOC-0000 dos processos ativos, para diferenciar locações do mesmo imóvel.
             array_agg('LOC-' || lpad(m.numero::text, greatest(4, length(m.numero::text)), '0'))
               FILTER (WHERE m.grau > 1 AND m.numero IS NOT NULL)
               OVER (PARTITION BY m.chave ORDER BY m.numero ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING) AS codigos
        FROM marcados m
       ORDER BY m.chave, m.grau DESC, m.atualizado_em DESC
    ), top AS (
      SELECT * FROM imoveis i ORDER BY i.grau DESC, i.ender, i.cod LIMIT 10
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'imovel_id', t.cod,
             'endereco', nullif(t.ender, ''),
             'status', CASE t.grau WHEN 0 THEN 'livre' WHEN 1 THEN 'alugado' WHEN 2 THEN 'pre_analise'
                                   WHEN 3 THEN 'documentacao' ELSE 'contrato' END,
             'etapa', CASE WHEN t.grau > 1 THEN t.etapa END,
             'corretor', CASE WHEN t.grau > 1 THEN (SELECT p.nome FROM public.profiles p WHERE p.id = t.corretor_id) END,
             'processos_ativos', t.ativos,
             'codigos', to_jsonb(coalesce(t.codigos, ARRAY[]::text[])))
           ORDER BY t.grau DESC, t.ender, t.cod), '[]'::jsonb)
      FROM top t);
END $function$;

COMMIT;
