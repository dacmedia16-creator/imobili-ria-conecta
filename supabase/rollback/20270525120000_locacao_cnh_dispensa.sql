-- Desfaz 20270525120000_locacao_cnh_dispensa (t_cf31351f). Rodar em transação, DEPOIS de voltar o código do site.
-- 1) locacao_docs_faltando, locacao_partes_json, locacao_leitura_gravar e locacao_detalhe voltam pela troca inversa
--    (os mesmos trechos, conferidos uma única vez; se a definição vigente for outra, aborta sem mudar nada).
-- 2) As funções novas e as colunas e_cnh/e_cnh_origem são apagadas. As marcações "é CNH" se perdem (o arquivo não).
-- 3) A data "documentação completa" das locações ativas na Documentação é recalculada. Nenhum arquivo é tocado.
-- Conferência: o md5 das 4 funções (pg_get_functiondef + ACL) tem de ser igual ao de antes da migration.
BEGIN;
SELECT set_config('lock_timeout', '5s', true);

DO $rb$
DECLARE
  _t record;
  _def text;
BEGIN
  FOR _t IN
    SELECT * FROM (VALUES
      ('public.locacao_docs_faltando(public.locacoes)'::regprocedure,
       $a$AND NOT (t.i = public.locacao_item_dados_bancarios() AND public.locacao_dados_bancarios_ok(_l))
     AND public.locacao_item_dispensado(_l, t.i) IS NULL$a$,
       $b$AND NOT (t.i = public.locacao_item_dados_bancarios() AND public.locacao_dados_bancarios_ok(_l))$b$),
      ('public.locacao_partes_json(public.locacoes)'::regprocedure,
       $a$public.locacao_dados_bancarios_ok(_l)),
          'dispensado', public.locacao_item_dispensado(_l, i.x)) ORDER BY i.n)$a$,
       $b$public.locacao_dados_bancarios_ok(_l))) ORDER BY i.n)$b$),
      ('public.locacao_leitura_gravar(uuid,uuid,text,text,jsonb)'::regprocedure,
       $a$IF _status = 'ok' AND jsonb_typeof(_sugestoes) = 'object' AND _d.item LIKE 'RG/CNH %'
       AND _sugestoes->>'tipo_documento' IN ('cnh', 'rg') AND _d.e_cnh_origem IS DISTINCT FROM 'manual' THEN
      UPDATE public.locacao_documentos SET e_cnh = (_sugestoes->>'tipo_documento' = 'cnh'), e_cnh_origem = 'ia' WHERE id = _d.id;
      PERFORM public.locacao_docs_situacao(_l.id);
    END IF;
    IF _status = 'ok' THEN$a$,
       $b$IF _status = 'ok' THEN$b$),
      ('public.locacao_detalhe(uuid)'::regprocedure,
       $a$'preenchidos', lr.preenchidos, 'e_cnh', d.e_cnh, 'e_cnh_origem', d.e_cnh_origem)$a$,
       $b$'preenchidos', lr.preenchidos)$b$)
    ) v(fn, velho, novo)
  LOOP
    _def := pg_get_functiondef(_t.fn);
    CONTINUE WHEN position(_t.novo IN _def) > 0 AND position(_t.velho IN _def) = 0;
    IF (length(_def) - length(replace(_def, _t.velho, ''))) <> length(_t.velho) THEN
      RAISE EXCEPTION 'Definição vigente inesperada em %: trecho não encontrado exatamente uma vez.', _t.fn;
    END IF;
    EXECUTE replace(_def, _t.velho, _t.novo);
  END LOOP;
END
$rb$;

DROP FUNCTION IF EXISTS public.locacao_documento_marcar_cnh(uuid, boolean);
DROP FUNCTION IF EXISTS public.locacao_item_dispensado(public.locacoes, text);
ALTER TABLE public.locacao_documentos DROP CONSTRAINT IF EXISTS locacao_documentos_e_cnh_origem_check;
ALTER TABLE public.locacao_documentos DROP COLUMN IF EXISTS e_cnh_origem;
ALTER TABLE public.locacao_documentos DROP COLUMN IF EXISTS e_cnh;

SELECT public.locacao_docs_situacao(l.id) FROM public.locacoes l WHERE l.situacao = 'ativa' AND l.etapa = 'documentacao';

COMMIT;
