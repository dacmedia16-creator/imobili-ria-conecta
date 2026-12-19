-- Desfaz 20270528120000_locacao_moradores_ficha_unica (t_b6bfb842). Volta ao texto de PRODUÇÃO das 3 funções
-- (faltando de 20270527120000; itens de 20261216120000; salvar = definição atual de produção, com os ganchos loc_ciclo) e remove a coluna e a função nova.
-- Perde apenas a resposta "locatário não mora" (coluna). Fichas de moradores e documentos ficam intactos.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL client_min_messages = warning;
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
                (7, 'prazo_meses', 'prazo (meses)'), (8, 'dia_vencimento', 'dia de vencimento')) AS t(n, k, nome) ORDER BY n LOOP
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
REVOKE ALL ON FUNCTION public.locacao_contrato_faltando(public.locacoes) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.locacao_morador_itens(_l public.locacoes) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce(array_agg(public.locacao_morador_item(p->>'nome') ORDER BY n), ARRAY[]::text[])
    FROM public.locacao_moradores m, jsonb_array_elements(m.pessoas) WITH ORDINALITY x(p, n)
   WHERE m.locacao_id = _l.id AND m.organization_id = _l.organization_id
     AND public.locacao_morador_adulto(p->>'nascimento', coalesce(m.referencia, public.locacao_hoje_sp()))
$$;
REVOKE ALL ON FUNCTION public.locacao_morador_itens(public.locacoes) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.locacao_moradores_salvar(_id uuid, _pessoas jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _l public.locacoes := public.locacao_pega(_id); _p jsonb; _ant jsonb; _d date; _adulto boolean; _txt text;
  _hoje date := public.locacao_hoje_sp();
BEGIN perform loc_ciclo.atual(_l);
  PERFORM public.locacao_exige(_l, ARRAY['documentacao'], 'corretor');
  IF _pessoas IS NULL OR jsonb_typeof(_pessoas) <> 'array' OR jsonb_array_length(_pessoas) > 20 THEN
    RAISE EXCEPTION 'Lista de moradores inválida (até 20).' USING ERRCODE = '22023';
  END IF;
  FOR _p IN SELECT value FROM jsonb_array_elements(_pessoas) LOOP
    -- Lista fechada: id + 5 campos, todos texto.
    IF jsonb_typeof(_p) <> 'object' OR NOT (_p ?& ARRAY['id', 'nome', 'cpf', 'nascimento', 'email', 'telefone'])
       OR (SELECT count(*) FROM jsonb_object_keys(_p)) <> 6
       OR EXISTS (SELECT 1 FROM jsonb_each(_p) e WHERE jsonb_typeof(e.value) <> 'string') THEN
      RAISE EXCEPTION 'Ficha de morador inválida.' USING ERRCODE = '22023';
    END IF;
    IF _p->>'id' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'Ficha de morador inválida.' USING ERRCODE = '22023';
    END IF;
    IF length(btrim(_p->>'nome')) NOT BETWEEN 3 AND 120 OR btrim(_p->>'nome') ~ '[[:cntrl:]]' THEN
      RAISE EXCEPTION 'Informe o nome completo de cada morador.' USING ERRCODE = '22023';
    END IF;
    IF NOT public.locacao_cpf_ok(btrim(_p->>'cpf')) THEN
      RAISE EXCEPTION 'CPF inválido: %', btrim(_p->>'nome') USING ERRCODE = '22023';
    END IF;
    BEGIN perform loc_ciclo.atual(_l);
      _d := CASE WHEN _p->>'nascimento' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (_p->>'nascimento')::date END;
    EXCEPTION WHEN others THEN _d := NULL;
    END;
    IF _d IS NULL OR to_char(_d, 'YYYY-MM-DD') <> _p->>'nascimento' OR _d < DATE '1900-01-01' OR _d > _hoje THEN
      RAISE EXCEPTION 'Data de nascimento inválida: %', btrim(_p->>'nome') USING ERRCODE = '22023';
    END IF;
    _adulto := public.locacao_morador_adulto(_p->>'nascimento', _hoje);
    -- E-mail e telefone: obrigatórios para maiores de 18 (a administradora cadastra); opcionais para menores.
    IF (_adulto OR btrim(_p->>'email') <> '') AND (length(btrim(_p->>'email')) > 200 OR btrim(_p->>'email') !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$') THEN
      RAISE EXCEPTION 'E-mail inválido: %', btrim(_p->>'nome') USING ERRCODE = '22023';
    END IF;
    IF (_adulto OR btrim(_p->>'telefone') <> '') AND length(regexp_replace(_p->>'telefone', '[^0-9]', '', 'g')) NOT BETWEEN 10 AND 13 THEN
      RAISE EXCEPTION 'Telefone inválido: %', btrim(_p->>'nome') USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF (SELECT count(DISTINCT p->>'id') FROM jsonb_array_elements(_pessoas) p) <> jsonb_array_length(_pessoas)
     OR (SELECT count(DISTINCT regexp_replace(p->>'cpf', '[^0-9]', '', 'g')) FROM jsonb_array_elements(_pessoas) p) <> jsonb_array_length(_pessoas)
     OR (SELECT count(DISTINCT lower(btrim(p->>'nome'))) FROM jsonb_array_elements(_pessoas) p) <> jsonb_array_length(_pessoas) THEN
    RAISE EXCEPTION 'Morador repetido (mesmo nome ou CPF).' USING ERRCODE = '22023';
  END IF;
  -- O RG anexado fica preso ao morador (nome + CPF): trocar o nome ou o CPF, ou tirar o morador, exige remover o RG antes.
  SELECT pessoas INTO _ant FROM public.locacao_moradores WHERE locacao_id = _l.id FOR UPDATE;
  FOR _p IN SELECT value FROM jsonb_array_elements(coalesce(_ant, '[]'::jsonb)) LOOP
    IF EXISTS (SELECT 1 FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.removido_em IS NULL
                 AND d.item = public.locacao_morador_item(_p->>'nome'))
       AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(_pessoas) q WHERE btrim(q->>'nome') = btrim(_p->>'nome')
                         AND regexp_replace(q->>'cpf', '[^0-9]', '', 'g') = regexp_replace(_p->>'cpf', '[^0-9]', '', 'g')) THEN
      RAISE EXCEPTION 'Remova a cópia do RG de % antes de trocar o nome ou o CPF, ou de tirar o morador.', btrim(_p->>'nome')
        USING ERRCODE = '22023';
    END IF;
  END LOOP;
  -- Guarda os textos já aparados e o CPF com máscara (sem espaço sobrando no contrato nem no item do RG).
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', p->>'id', 'nome', btrim(p->>'nome'), 'cpf', public.locacao_cpf_mascara(p->>'cpf'),
      'nascimento', p->>'nascimento', 'email', btrim(p->>'email'), 'telefone', btrim(p->>'telefone')) ORDER BY n), '[]'::jsonb)
    INTO _pessoas FROM jsonb_array_elements(_pessoas) WITH ORDINALITY x(p, n);
  _txt := public.locacao_moradores_texto(_pessoas);
  IF length(_txt) > 2000 THEN RAISE EXCEPTION 'Lista de moradores grande demais para o contrato.' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.locacao_moradores (locacao_id, organization_id, pessoas, atualizado_por)
  VALUES (_l.id, _l.organization_id, _pessoas, auth.uid())
  ON CONFLICT (locacao_id) DO UPDATE SET pessoas = EXCLUDED.pessoas, referencia = NULL, atualizado_em = now(),
    atualizado_por = EXCLUDED.atualizado_por;
  -- Contrato: mesmo campo e mesmo formato de hoje ("Nome — CPF 000.000.000-00", um por linha).
  INSERT INTO public.locacao_contrato_dados (locacao_id, organization_id) VALUES (_l.id, _l.organization_id)
  ON CONFLICT (locacao_id) DO NOTHING;
  UPDATE public.locacao_contrato_dados
     SET valores = CASE WHEN _txt = '' THEN valores - 'moradores' ELSE valores || jsonb_build_object('moradores', _txt) END,
         origem = CASE WHEN _txt = '' THEN origem - 'moradores' ELSE origem || '{"moradores": {"o": "manual"}}'::jsonb END,
         atualizado_em = now(), atualizado_por = auth.uid()
   WHERE locacao_id = _l.id;
  PERFORM public.locacao_evento(_l, 'corretor', 'Ficha de moradores salva (' || jsonb_array_length(_pessoas) || ' morador(es))');
  PERFORM public.locacao_docs_situacao(_l.id);
  RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('ok', true, 'rgs', to_jsonb(public.locacao_morador_itens(
    (SELECT x FROM public.locacoes x WHERE x.id = _l.id))));
END $function$;
REVOKE ALL ON FUNCTION public.locacao_moradores_salvar(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.locacao_moradores_salvar(uuid, jsonb) TO authenticated;
DROP FUNCTION IF EXISTS public.locacao_locatario_mora_definir(uuid, boolean);
ALTER TABLE public.locacoes DROP COLUMN IF EXISTS locatario_nao_mora;
COMMIT;
