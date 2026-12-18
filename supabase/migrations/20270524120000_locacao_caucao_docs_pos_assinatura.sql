-- Locação — comprovante do depósito da caução e termo de caução saem da Documentação e vão para o Pós-assinatura
-- (t_1700b91e, pedido de Denis 18/12, tópico 6238). LOCAL-ONLY: aplicar em produção só depois da revisão e do "pode publicar".
--
-- Rollback: supabase/rollback/20270524120000_locacao_caucao_docs_pos_assinatura.sql
-- Teste:    supabase/tests/run-locacao-caucao-pos-assinatura.sh (contêiner descartável, sem rede; nunca produção).
--
-- O que muda:
--  * locacao_partes: com garantia caução, a parte da garantia deixa de existir na Documentação. Checklist, "faltando"
--    (trava do Montar contrato), progresso e data da documentação completa saem desta função (mesmo texto da versão de
--    20261211120000, só o filtro da parte). A renda da caução é da pré-análise (grupo do locatário) e não muda.
--  * locacao_docs_padrao: a lista padrão deixa de ter o grupo caucao (as outras, iguais à de 20261129120000).
--  * locacao_caucao_pos_itens (nova, fechada ao navegador): os 2 itens que passam a ser pedidos no Pós-assinatura.
--  * locacao_documento_preparar/registrar/remover: com garantia caução, nas etapas pos_assinatura e chaves, aceitam SÓ
--    esses 2 itens, com o mesmo controle de antes (corretor da locação ou administrador). Nas outras etapas nada muda.
--    Método de 20270521120000: parte da definição VIGENTE (pg_get_functiondef) e troca só o trecho necessário, conferido
--    uma única vez; se a função vigente for outra a migration aborta sem mudar nada. Idempotente.
--  * Imobiliárias já configuradas: os 2 itens saem do grupo caucao de locacao_config.documentos; a lista original fica em
--    locacao_config_caucao_backup (sem acesso pelo navegador) para o rollback devolver.
--  * Nenhum arquivo é apagado: o que já foi anexado continua em locacao_documentos e no bucket privado.
--  * A data "documentação completa" das locações de caução ativas é recalculada.
BEGIN;
SELECT set_config('lock_timeout', '5s', true);

-- 1) Itens que passam ao Pós-assinatura ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.locacao_caucao_pos_itens() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT ARRAY['Comprovante do depósito da caução', 'Termo de caução assinado pelo locatário']
$$;
REVOKE ALL ON FUNCTION public.locacao_caucao_pos_itens() FROM PUBLIC, anon, authenticated;

-- 2) Partes do checklist: caução não tem parte de documentos na Documentação -----------------------------------------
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
  -- t_1700b91e: caução também não (comprovante do depósito e termo vão para o Pós-assinatura; a renda é da pré-análise).
  WHERE NOT (v.ordem = 2 AND v.parte IN ('seguro_fianca', 'caucao'))
    AND (v.ordem <> 4 OR _l.imovel_tipo = 'condominio')
    AND (v.ordem <> 5 OR public.locacao_tem_gas(_l))
$$;

-- 3) Lista padrão sem o grupo caucao ---------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.locacao_docs_padrao() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT '{
    "locatario":["RG/CNH do locatário","CPF do locatário","Comprovante de renda do locatário","Comprovante de residência do locatário"],
    "fiador":["RG/CNH do fiador","Comprovante de renda do fiador","Matrícula do imóvel do fiador (quitado)","Certidão de casamento do fiador (se casado)"],
    "proprietario":["RG/CNH do proprietário","Matrícula atualizada do imóvel","Formulário do proprietário (dados bancários p/ repasse)","Último IPTU / conta de consumo"],
    "locatario_pj":["Contrato social da empresa locatária (última alteração)","Cartão CNPJ da empresa locatária","Faturamento 12 meses ou extrato bancário da empresa locatária","IR da empresa locatária","RG/CNH dos representantes da empresa locatária","Certidão de estado civil dos representantes da locatária","RG/CNH dos moradores maiores de 18 anos"],
    "proprietario_pj":["Contrato social da empresa proprietária (última alteração)","RG/CNH do representante da empresa proprietária","Certidão de estado civil do representante da proprietária","Matrícula, escritura ou contrato de compra e venda do imóvel","Fatura CPFL do imóvel","Contracapa do IPTU do imóvel","Fatura SAAE do imóvel","Boleto do condomínio (opcional)","CND do condomínio (opcional)","Boleto do gás (opcional)"]
  }'::jsonb
$$;

-- 4) Imobiliárias já configuradas: guarda a lista da caução e tira os 2 itens ----------------------------------------
CREATE TABLE public.locacao_config_caucao_backup (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  itens jsonb NOT NULL,
  salvo_em timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.locacao_config_caucao_backup ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.locacao_config_caucao_backup FROM PUBLIC, anon, authenticated;

INSERT INTO public.locacao_config_caucao_backup (organization_id, itens)
SELECT c.organization_id, c.documentos->'caucao' FROM public.locacao_config c
 WHERE jsonb_typeof(c.documentos->'caucao') = 'array'
   AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(c.documentos->'caucao') x WHERE x = ANY (public.locacao_caucao_pos_itens()));
UPDATE public.locacao_config c SET documentos = jsonb_set(c.documentos, '{caucao}', (SELECT coalesce(jsonb_agg(t.x ORDER BY t.n), '[]'::jsonb) FROM jsonb_array_elements(c.documentos->'caucao') WITH ORDINALITY t(x, n)
            WHERE NOT (t.x #>> '{}') = ANY (public.locacao_caucao_pos_itens())))
 WHERE c.organization_id IN (SELECT organization_id FROM public.locacao_config_caucao_backup);

-- 5) Documentos: caução aceita os 2 itens no Pós-assinatura ----------------------------------------------------------
DO $mig$
DECLARE
  _t record;
  _def text;
BEGIN
  FOR _t IN
    SELECT * FROM (VALUES
      ('public.locacao_documento_preparar(uuid,text,text)'::regprocedure,
       $a$PERFORM public.locacao_exige(_l, ARRAY['documentacao', 'minuta', 'pre_analise'], 'corretor');$a$,
       $b$PERFORM public.locacao_exige(_l, ARRAY['documentacao', 'minuta', 'pre_analise', 'pos_assinatura', 'chaves'], 'corretor');$b$),
      ('public.locacao_documento_preparar(uuid,text,text)'::regprocedure,
       $a$ELSE _item = ANY (public.locacao_checklist_l(_l)) END) THEN$a$,
       $b$WHEN _l.etapa IN ('pos_assinatura', 'chaves')
       THEN _l.garantia = 'caucao' AND _item = ANY (public.locacao_caucao_pos_itens())
       ELSE _item = ANY (public.locacao_checklist_l(_l)) END) THEN$b$),
      ('public.locacao_documento_registrar(uuid,text,text,text)'::regprocedure,
       $a$PERFORM public.locacao_exige(_l, ARRAY['documentacao', 'minuta', 'pre_analise'], 'corretor');$a$,
       $b$PERFORM public.locacao_exige(_l, ARRAY['documentacao', 'minuta', 'pre_analise', 'pos_assinatura', 'chaves'], 'corretor');$b$),
      ('public.locacao_documento_registrar(uuid,text,text,text)'::regprocedure,
       $a$ELSE _item = ANY (public.locacao_checklist_l(_l)) END) THEN$a$,
       $b$WHEN _l.etapa IN ('pos_assinatura', 'chaves')
       THEN _l.garantia = 'caucao' AND _item = ANY (public.locacao_caucao_pos_itens())
       ELSE _item = ANY (public.locacao_checklist_l(_l)) END) THEN$b$),
      ('public.locacao_documento_remover(uuid)'::regprocedure,
       $a$  ELSE
    PERFORM public.locacao_exige(_l, ARRAY['documentacao'], 'corretor');
  END IF;$a$,
       $b$  ELSIF _l.garantia = 'caucao' AND _d.item = ANY (public.locacao_caucao_pos_itens())
        AND _l.etapa IN ('pos_assinatura', 'chaves') THEN
    PERFORM public.locacao_exige(_l, ARRAY['pos_assinatura', 'chaves'], 'corretor');
  ELSE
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

-- 6) Data da documentação completa das locações de caução ativas (nenhum arquivo é tocado) ---------------------------
SELECT public.locacao_docs_situacao(l.id) FROM public.locacoes l
 WHERE l.garantia = 'caucao' AND l.situacao = 'ativa';

COMMIT;
