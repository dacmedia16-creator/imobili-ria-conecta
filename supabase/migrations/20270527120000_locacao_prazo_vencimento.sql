-- Locação — tela "Prazo e vencimento" (t_0ee44044, tópico 6238, pedido de Denis 18/12/2026).
-- Só CREATE OR REPLACE de 3 funções; nenhum DROP, nenhum dado alterado.
--  1) locacao_contrato_chaves: passa a aceitar 'isencao_multa_meses' nos dados do contrato (o corretor informa a
--     isenção da multa rescisória na Documentação; a montagem lê o mesmo valor — sem segunda regra).
--  2) locacao_contrato_valor_ok: 'isencao_multa_meses' = vazio ou 1 a 3 dígitos (mesma regra da montagem).
--  3) locacao_contrato_faltando: 'início do contrato' deixa de travar a Documentação (a data é informada na
--     montagem, que continua barrando sem início). Resto do corpo idêntico ao de 20270209120000.
-- Rollback: supabase/rollback/20270527120000_locacao_prazo_vencimento.rollback.sql (texto de produção; dados intactos).
-- Permissões: CREATE OR REPLACE mantém a ACL de produção (base 20261112120000: fechadas a PUBLIC, anon e authenticated); REVOKE final repete exatamente a ACL de produção; nenhum GRANT.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.locacao_contrato_chaves() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT ARRAY[
    'loc_nome', 'loc_cpf', 'loc_rg', 'loc_nascimento', 'loc_nacionalidade', 'loc_estado_civil', 'loc_regime',
    'loc_profissao', 'loc_endereco', 'loc_email', 'loc_telefone',
    'prop_nome', 'prop_cpf', 'prop_rg', 'prop_nascimento', 'prop_nacionalidade', 'prop_estado_civil', 'prop_regime',
    'prop_profissao', 'prop_endereco', 'prop_email', 'prop_telefone',
    'prop_conj_nome', 'prop_conj_cpf', 'prop_conj_rg', 'prop_conj_nascimento', 'prop_conj_nacionalidade', 'prop_conj_profissao',
    'fia_nome', 'fia_cpf', 'fia_rg', 'fia_nascimento', 'fia_nacionalidade', 'fia_estado_civil', 'fia_regime',
    'fia_profissao', 'fia_endereco', 'fia_email', 'fia_telefone',
    'fia_conj_nome', 'fia_conj_cpf', 'fia_conj_rg', 'fia_conj_nascimento', 'fia_conj_nacionalidade', 'fia_conj_profissao',
    'fia_matricula', 'fia_cartorio',
    'imv_inscricao', 'imv_energia', 'imv_agua', 'imv_gas', 'imv_vagas',
    'prazo_meses', 'inicio', 'isencao_multa_meses', 'dia_vencimento', 'moradores',
    'seg_seguradora', 'seg_apolice', 'cau_tipo', 'cau_valor', 'cau_meses', 'cau_forma', 'cau_favorecido',
    'cauc_nome', 'cauc_cpf', 'cauc_rg', 'cauc_nacionalidade', 'cauc_estado_civil', 'cauc_profissao', 'cauc_endereco',
    'cauc_imovel_descricao', 'cauc_imovel_matricula', 'cauc_imovel_cartorio', 'loft_numero']::text[]
$$;
-- locacao_contrato_valor_ok: base 20261112120000_locacao_documentos_ia.sql
CREATE OR REPLACE FUNCTION public.locacao_contrato_valor_ok(_k text, _v text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path TO '' AS $$
DECLARE _d date;
BEGIN
  IF _k IS NULL OR NOT (_k = ANY (public.locacao_contrato_chaves())) THEN RETURN false; END IF;
  IF _v IS NULL OR _v = '' THEN RETURN true; END IF;
  IF length(_v) > (CASE WHEN _k IN ('moradores', 'cauc_imovel_descricao') THEN 2000 ELSE 300 END) THEN RETURN false; END IF;
  IF _k = 'inicio' OR _k LIKE '%nascimento' THEN
    IF _v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN false; END IF;
    BEGIN _d := _v::date; EXCEPTION WHEN others THEN RETURN false; END;
    RETURN to_char(_d, 'YYYY-MM-DD') = _v AND _d BETWEEN DATE '1900-01-01' AND DATE '2100-12-31';
  END IF;
  IF _k = 'prazo_meses' THEN RETURN _v ~ '^[0-9]{1,3}$' AND _v::integer BETWEEN 1 AND 240; END IF;
  IF _k = 'dia_vencimento' THEN RETURN _v ~ '^[0-9]{1,2}$' AND _v::integer BETWEEN 1 AND 28; END IF;
  IF _k = 'isencao_multa_meses' THEN RETURN _v ~ '^[0-9]{1,3}$'; END IF;
  IF _k = 'seg_seguradora' THEN RETURN _v IN ('porto', 'pottencial', 'tokio', 'almada'); END IF;
  IF _k = 'cau_tipo' THEN RETURN _v IN ('dinheiro', 'imovel'); END IF;
  IF _k = 'cau_valor' THEN RETURN _v ~ '^[0-9]{1,7}([.][0-9]{1,2})?$' AND _v::numeric > 0; END IF;
  IF _k = 'cau_meses' THEN RETURN _v ~ '^[0-9]{1,2}$' AND _v::integer BETWEEN 1 AND 12; END IF;
  RETURN true;
END $$;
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

-- ACL de produção repetida (base 20261112120000): fechadas a PUBLIC, anon e authenticated. Sem GRANT.
REVOKE ALL ON FUNCTION public.locacao_contrato_chaves() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.locacao_contrato_valor_ok(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.locacao_contrato_faltando(public.locacoes) FROM PUBLIC, anon, authenticated;
COMMIT;
