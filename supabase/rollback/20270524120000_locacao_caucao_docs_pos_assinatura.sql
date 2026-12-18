-- Desfaz 20270524120000_locacao_caucao_docs_pos_assinatura (t_1700b91e). Rodar em transação, DEPOIS de voltar o código do site.
-- 1) locacao_partes e locacao_docs_padrao voltam com o texto exato de antes (20261211120000 e 20261129120000).
-- 2) preparar/registrar/remover voltam pela troca inversa (os mesmos trechos, conferidos uma única vez).
-- 3) Os 2 itens voltam ao grupo caucao de cada imobiliária a partir de locacao_config_caucao_backup (só onde a gestão
--    não gravou outra lista de caução depois); a tabela de backup e a função auxiliar são apagadas.
-- 4) A data "documentação completa" das locações de caução ativas é recalculada. Nenhum arquivo é tocado.
BEGIN;
SELECT set_config('lock_timeout', '5s', true);

CREATE OR REPLACE FUNCTION public.locacao_partes(_l public.locacoes)
RETURNS TABLE (ordem integer, parte text, grupo text, rotulo text)
LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT * FROM (VALUES
    (1, 'locatario',
        CASE WHEN _l.ficha->>'locatario_pessoa' = 'pj' THEN 'locatario_pj' ELSE 'locatario' END,
        CASE WHEN _l.ficha->>'locatario_pessoa' = 'pj' THEN 'Locatário PJ' ELSE 'Locatário PF' END),
    (2, _l.garantia,
        CASE WHEN _l.garantia = 'fiador' AND _l.ficha->>'fiador_pessoa' = 'pj' THEN 'fiador_pj' ELSE _l.garantia END,
        CASE WHEN _l.garantia = 'fiador' THEN CASE WHEN _l.ficha->>'fiador_pessoa' = 'pj' THEN 'Fiador PJ' ELSE 'Fiador PF' END
          ELSE 'Garantia — ' || public.locacao_garantia_rotulo(_l.garantia) END),
    (3, 'proprietario',
        CASE WHEN _l.ficha->>'proprietario_pessoa' = 'pj' THEN 'proprietario_pj' ELSE 'proprietario' END,
        CASE WHEN _l.ficha->>'proprietario_pessoa' = 'pj' THEN 'Proprietário PJ' ELSE 'Proprietário PF' END),
    -- t_8f09d406 + t_a0736d87: imóvel em condomínio pede o boleto (obrigatório) e a CND (opcional).
    (4, 'condominio', 'condominio', 'Condomínio'),
    -- t_a0736d87: boleto do gás só quando há código de gás nos dados do contrato.
    (5, 'gas', 'gas', 'Gás')
  ) v(ordem, parte, grupo, rotulo)
  -- t_d3e1c29f: seguro-fiança não pede documento na Documentação (apólice vai em "Seguro e condomínio").
  WHERE NOT (v.ordem = 2 AND v.parte = 'seguro_fianca')
    AND (v.ordem <> 4 OR _l.imovel_tipo = 'condominio')
    AND (v.ordem <> 5 OR public.locacao_tem_gas(_l))
$$;

CREATE OR REPLACE FUNCTION public.locacao_docs_padrao() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT '{
    "locatario":["RG/CNH do locatário","CPF do locatário","Comprovante de renda do locatário","Comprovante de residência do locatário"],
    "fiador":["RG/CNH do fiador","Comprovante de renda do fiador","Matrícula do imóvel do fiador (quitado)","Certidão de casamento do fiador (se casado)"],
    "caucao":["Comprovante do depósito da caução","Termo de caução assinado pelo locatário"],
    "proprietario":["RG/CNH do proprietário","Matrícula atualizada do imóvel","Formulário do proprietário (dados bancários p/ repasse)","Último IPTU / conta de consumo"],
    "locatario_pj":["Contrato social da empresa locatária (última alteração)","Cartão CNPJ da empresa locatária","Faturamento 12 meses ou extrato bancário da empresa locatária","IR da empresa locatária","RG/CNH dos representantes da empresa locatária","Certidão de estado civil dos representantes da locatária","RG/CNH dos moradores maiores de 18 anos"],
    "proprietario_pj":["Contrato social da empresa proprietária (última alteração)","RG/CNH do representante da empresa proprietária","Certidão de estado civil do representante da proprietária","Matrícula, escritura ou contrato de compra e venda do imóvel","Fatura CPFL do imóvel","Contracapa do IPTU do imóvel","Fatura SAAE do imóvel","Boleto do condomínio (opcional)","CND do condomínio (opcional)","Boleto do gás (opcional)"]
  }'::jsonb
$$;

DO $mig$
DECLARE
  _t record;
  _def text;
BEGIN
  FOR _t IN
    SELECT * FROM (VALUES
      ('public.locacao_documento_preparar(uuid,text,text)'::regprocedure,
       $a$PERFORM public.locacao_exige(_l, ARRAY['documentacao', 'minuta', 'pre_analise', 'pos_assinatura', 'chaves'], 'corretor');$a$,
       $b$PERFORM public.locacao_exige(_l, ARRAY['documentacao', 'minuta', 'pre_analise'], 'corretor');$b$),
      ('public.locacao_documento_preparar(uuid,text,text)'::regprocedure,
       $a$WHEN _l.etapa IN ('pos_assinatura', 'chaves')
       THEN _l.garantia = 'caucao' AND _item = ANY (public.locacao_caucao_pos_itens())
       ELSE _item = ANY (public.locacao_checklist_l(_l)) END) THEN$a$,
       $b$ELSE _item = ANY (public.locacao_checklist_l(_l)) END) THEN$b$),
      ('public.locacao_documento_registrar(uuid,text,text,text)'::regprocedure,
       $a$PERFORM public.locacao_exige(_l, ARRAY['documentacao', 'minuta', 'pre_analise', 'pos_assinatura', 'chaves'], 'corretor');$a$,
       $b$PERFORM public.locacao_exige(_l, ARRAY['documentacao', 'minuta', 'pre_analise'], 'corretor');$b$),
      ('public.locacao_documento_registrar(uuid,text,text,text)'::regprocedure,
       $a$WHEN _l.etapa IN ('pos_assinatura', 'chaves')
       THEN _l.garantia = 'caucao' AND _item = ANY (public.locacao_caucao_pos_itens())
       ELSE _item = ANY (public.locacao_checklist_l(_l)) END) THEN$a$,
       $b$ELSE _item = ANY (public.locacao_checklist_l(_l)) END) THEN$b$),
      ('public.locacao_documento_remover(uuid)'::regprocedure,
       $a$  ELSIF _l.garantia = 'caucao' AND _d.item = ANY (public.locacao_caucao_pos_itens())
        AND _l.etapa IN ('pos_assinatura', 'chaves') THEN
    PERFORM public.locacao_exige(_l, ARRAY['pos_assinatura', 'chaves'], 'corretor');
  ELSE
    PERFORM public.locacao_exige(_l, ARRAY['documentacao'], 'corretor');
  END IF;$a$,
       $b$  ELSE
    PERFORM public.locacao_exige(_l, ARRAY['documentacao'], 'corretor');
  END IF;$b$)
    ) v(fn, velho, novo)
  LOOP
    _def := pg_get_functiondef(_t.fn);
    CONTINUE WHEN position(_t.novo IN _def) > 0 AND position(_t.velho IN _def) = 0;  -- já feita: não faz nada
    IF (length(_def) - length(replace(_def, _t.velho, ''))) <> length(_t.velho) THEN
      RAISE EXCEPTION 'Definição vigente inesperada em %: trecho não encontrado exatamente uma vez.', _t.fn;
    END IF;
    EXECUTE replace(_def, _t.velho, _t.novo);
  END LOOP;
END
$mig$;

UPDATE public.locacao_config c SET documentos = jsonb_set(c.documentos, '{caucao}', b.itens)
  FROM public.locacao_config_caucao_backup b
 WHERE b.organization_id = c.organization_id AND c.documentos->'caucao' = (
   SELECT coalesce(jsonb_agg(t.x ORDER BY t.n), '[]'::jsonb) FROM jsonb_array_elements(b.itens) WITH ORDINALITY t(x, n)
    WHERE NOT (t.x #>> '{}') = ANY (public.locacao_caucao_pos_itens()));
DROP TABLE public.locacao_config_caucao_backup;
DROP FUNCTION public.locacao_caucao_pos_itens();

SELECT public.locacao_docs_situacao(l.id) FROM public.locacoes l
 WHERE l.garantia = 'caucao' AND l.situacao = 'ativa';

COMMIT;
