-- Locação / Documentação — CNH anexada dispensa CPF (e RG separado); RG + CPF anexados dispensam a CNH
-- (t_cf31351f, pedido de Denis 18/12, tópico 6238, com o complemento do mesmo dia). LOCAL-ONLY: aplicar em produção
-- só depois da revisão e do "pode publicar".
--
-- Rollback: supabase/rollback/20270525120000_locacao_cnh_dispensa.sql
-- Teste:    supabase/tests/run-locacao-cnh-dispensa.sh (contêiner descartável, sem rede; nunca produção).
--
-- Regra (genérica por par de nomes de item, igual para todas as partes, PF/PJ e imobiliárias). Para o mesmo sufixo S
-- (ex.: "do locatário"), os itens são "RG/CNH S" (combinado), "CPF S", "RG S" e "CNH S":
--  1) CNH anexada (arquivo ativo do "RG/CNH S" marcado como CNH, ou arquivo ativo do "CNH S") => "CPF S" e "RG S" ficam
--     dispensados (motivo 'cnh').
--  2) RG anexado (arquivo ativo do "RG S", ou do "RG/CNH S" não marcado como CNH) E "CPF S" anexado => "CNH S" fica
--     dispensado (motivo 'rg_cpf').
--  3) No combinado: RG deixa o item completo e o CPF continua cobrado; CNH dispensa o CPF (é a regra 1).
--  4) Cálculo ao vivo: remover/trocar o arquivo volta a cobrar o que faltar. Dispensado ainda aceita anexo.
--
-- O que muda:
--  * locacao_documentos.e_cnh (boolean, padrão false) e e_cnh_origem ('ia' | 'manual'). Arquivo antigo fica e_cnh=false
--    (sem inferir CNH de documento sem leitura): nada muda para as locações existentes até a IA ler ou o corretor marcar.
--  * locacao_item_dispensado (nova, fechada ao navegador): a regra acima.
--  * locacao_docs_faltando e locacao_partes_json: partem do texto VIGENTE (pg_get_functiondef) e trocam só o trecho
--    necessário, conferido uma única vez (se a função vigente for outra, a migration aborta sem mudar nada). A parte
--    ganha 'dispensado' por item. Checklist, progresso, trava de envio e data de "documentação completa" usam o "faltando".
--  * locacao_leitura_gravar: a leitura da IA pode trazer tipo_documento ('cnh' | 'rg'); grava e_cnh só no item
--    "RG/CNH ..." e nunca sobre marcação manual (manual vence a IA).
--  * locacao_documento_marcar_cnh (nova): o corretor marca/desmarca "é CNH" (manual).
--  * locacao_detalhe: o documento ganha e_cnh e e_cnh_origem.
--  * Nenhum arquivo é apagado ou movido.
BEGIN;
SELECT set_config('lock_timeout', '5s', true);

-- 1) Colunas ----------------------------------------------------------------------------------------------------------
ALTER TABLE public.locacao_documentos ADD COLUMN IF NOT EXISTS e_cnh boolean NOT NULL DEFAULT false;
ALTER TABLE public.locacao_documentos ADD COLUMN IF NOT EXISTS e_cnh_origem text;
DO $c$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'locacao_documentos_e_cnh_origem_check') THEN
    ALTER TABLE public.locacao_documentos ADD CONSTRAINT locacao_documentos_e_cnh_origem_check
      CHECK (e_cnh_origem IS NULL OR e_cnh_origem IN ('ia', 'manual'));
  END IF;
END $c$;

-- 2) A regra ----------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.locacao_item_dispensado(_l public.locacoes, _item text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _pref text := substring(_item FROM '^(RG/CNH|CPF|RG|CNH) '); _s text; _cnh boolean; _rg boolean; _cpf boolean;
BEGIN
  IF _pref IS NULL OR _pref = 'RG/CNH' THEN RETURN NULL; END IF;
  _s := substr(_item, length(_pref) + 2);
  IF _pref IN ('CPF', 'RG') THEN
    SELECT EXISTS (SELECT 1 FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.removido_em IS NULL
                      AND d.arquivado_troca_id IS NULL
                      AND ((d.item = 'RG/CNH ' || _s AND d.e_cnh) OR d.item = 'CNH ' || _s)) INTO _cnh;
    RETURN CASE WHEN _cnh THEN 'cnh' END;
  END IF;
  -- _pref = 'CNH': RG (separado ou combinado não marcado como CNH) + CPF.
  SELECT EXISTS (SELECT 1 FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.removido_em IS NULL
                    AND d.arquivado_troca_id IS NULL
                    AND (d.item = 'RG ' || _s OR (d.item = 'RG/CNH ' || _s AND NOT d.e_cnh))) INTO _rg;
  SELECT EXISTS (SELECT 1 FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.removido_em IS NULL
                    AND d.arquivado_troca_id IS NULL AND d.item = 'CPF ' || _s) INTO _cpf;
  RETURN CASE WHEN _rg AND _cpf THEN 'rg_cpf' END;
END $$;
REVOKE ALL ON FUNCTION public.locacao_item_dispensado(public.locacoes, text) FROM PUBLIC, anon, authenticated;

-- 3) Marcação manual "é CNH" ------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.locacao_documento_marcar_cnh(_doc uuid, _e_cnh boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE _d public.locacao_documentos; _l public.locacoes;
BEGIN
  IF _e_cnh IS NULL THEN RAISE EXCEPTION 'Informe se o documento é CNH.' USING ERRCODE = '22023'; END IF;
  SELECT * INTO _d FROM public.locacao_documentos WHERE id = _doc AND removido_em IS NULL AND arquivado_troca_id IS NULL;
  IF _d.id IS NULL THEN RAISE EXCEPTION 'Documento não encontrado.' USING ERRCODE = '22023'; END IF;
  _l := public.locacao_pega(_d.locacao_id);
  PERFORM loc_ciclo.atual(_l);
  PERFORM public.locacao_exige(_l, ARRAY['documentacao'], 'corretor');
  IF _d.item NOT LIKE 'RG/CNH %' THEN
    RAISE EXCEPTION 'Só o item RG/CNH pode ser marcado como CNH.' USING ERRCODE = '22023';
  END IF;
  UPDATE public.locacao_documentos SET e_cnh = _e_cnh, e_cnh_origem = 'manual' WHERE id = _d.id;
  PERFORM public.locacao_evento(_l, 'corretor',
    CASE WHEN _e_cnh THEN 'Documento marcado como CNH: ' ELSE 'Documento marcado como RG (não é CNH): ' END || _d.item);
  PERFORM public.locacao_docs_situacao(_l.id);
  RETURN loc_ciclo.sucessora(_l) || jsonb_build_object('ok', true, 'e_cnh', _e_cnh);
END $$;
REVOKE ALL ON FUNCTION public.locacao_documento_marcar_cnh(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.locacao_documento_marcar_cnh(uuid, boolean) TO authenticated;

-- 4) Funções vigentes: troca só dos trechos necessários (cada um conferido uma única vez) -----------------------------
DO $mig$
DECLARE
  _t record;
  _def text;
BEGIN
  FOR _t IN
    SELECT * FROM (VALUES
      ('public.locacao_docs_faltando(public.locacoes)'::regprocedure,
       $a$AND NOT (t.i = public.locacao_item_dados_bancarios() AND public.locacao_dados_bancarios_ok(_l))$a$,
       $b$AND NOT (t.i = public.locacao_item_dados_bancarios() AND public.locacao_dados_bancarios_ok(_l))
     AND public.locacao_item_dispensado(_l, t.i) IS NULL$b$),
      ('public.locacao_partes_json(public.locacoes)'::regprocedure,
       $a$public.locacao_dados_bancarios_ok(_l))) ORDER BY i.n)$a$,
       $b$public.locacao_dados_bancarios_ok(_l)),
          'dispensado', public.locacao_item_dispensado(_l, i.x)) ORDER BY i.n)$b$),
      ('public.locacao_leitura_gravar(uuid,uuid,text,text,jsonb)'::regprocedure,
       $a$IF _status = 'ok' THEN$a$,
       $b$IF _status = 'ok' AND jsonb_typeof(_sugestoes) = 'object' AND _d.item LIKE 'RG/CNH %'
       AND _sugestoes->>'tipo_documento' IN ('cnh', 'rg') AND _d.e_cnh_origem IS DISTINCT FROM 'manual' THEN
      UPDATE public.locacao_documentos SET e_cnh = (_sugestoes->>'tipo_documento' = 'cnh'), e_cnh_origem = 'ia' WHERE id = _d.id;
      PERFORM public.locacao_docs_situacao(_l.id);
    END IF;
    IF _status = 'ok' THEN$b$),
      ('public.locacao_detalhe(uuid)'::regprocedure,
       $a$'preenchidos', lr.preenchidos)$a$,
       $b$'preenchidos', lr.preenchidos, 'e_cnh', d.e_cnh, 'e_cnh_origem', d.e_cnh_origem)$b$)
    ) v(fn, velho, novo)
  LOOP
    _def := pg_get_functiondef(_t.fn);
    CONTINUE WHEN position(_t.novo IN _def) > 0 AND position(_t.velho IN _def) = 0;  -- já feita
    IF (length(_def) - length(replace(_def, _t.velho, ''))) <> length(_t.velho) THEN
      RAISE EXCEPTION 'Definição vigente inesperada em %: trecho não encontrado exatamente uma vez.', _t.fn;
    END IF;
    EXECUTE replace(_def, _t.velho, _t.novo);
  END LOOP;
END
$mig$;

-- 5) Locações ativas na Documentação: recalcula a data de "documentação completa" (nenhum arquivo é tocado) ------------
SELECT public.locacao_docs_situacao(l.id) FROM public.locacoes l WHERE l.situacao = 'ativa' AND l.etapa = 'documentacao';

COMMIT;
