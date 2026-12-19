-- Desfaz 20270530120000_locacao_comprovante_estado_civil (t_23222cf1). Rodar em transação, DEPOIS de voltar o código do site.
-- 1) As listas salvas por imobiliária voltam do backup (locacao_config_documentos_bkp_20270530); o backup é apagado no fim
--    (reaplicar a migration faz um backup novo, atual). Config criada depois da migration (sem linha no backup) não é tocada.
-- 2) locacao_docs_grupo, locacao_docs_faltando, locacao_partes_json, locacao_troca_plano, locacao_link_ler e locacao_docs_padrao
--    voltam pela troca inversa (mesmos trechos, conferidos uma única vez; se a definição vigente for outra, aborta sem mudar nada).
-- 3) locacao_doc_conjugal volta a reconhecer "(se casado)". As 3 funções novas são apagadas. Nenhum arquivo anexado é tocado.
-- Conferência: o md5 das funções (pg_get_functiondef + ACL) tem de ser igual ao de antes da migration.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION pg_temp.troca(_f regprocedure, _a text, _b text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE _d text := pg_get_functiondef(_f);
BEGIN
  IF (length(_d) - length(replace(_d, _a, ''))) <> length(_a) THEN
    RAISE EXCEPTION 'trecho nao encontrado exatamente uma vez em %', _f;
  END IF;
  EXECUTE replace(_d, _a, _b);
END $$;

-- 1) listas salvas
UPDATE public.locacao_config c SET documentos = b.documentos
  FROM public.locacao_config_documentos_bkp_20270530 b WHERE b.organization_id = c.organization_id;

-- 2) funções (troca inversa)
SELECT pg_temp.troca('public.locacao_docs_grupo(uuid,text)'::regprocedure,
  $b$-- t_23222cf1: Comprovante de estado civil obrigatório para PF; o item antigo "(se casado)" foi absorvido por ele.
  _r := ARRAY(SELECT t.x FROM unnest(_r) WITH ORDINALITY t(x, n)
               WHERE t.x <> 'Certidão de casamento do fiador (se casado)' ORDER BY t.n);
  IF right(_grupo, 3) = '_pj' THEN
    _r := ARRAY(SELECT t.x FROM unnest(_r) WITH ORDINALITY t(x, n)
                 WHERE NOT t.x = ANY (public.locacao_comprovantes_ec()) ORDER BY t.n);
  ELSIF public.locacao_comprovante_item(_grupo) IS NOT NULL AND NOT (public.locacao_comprovante_item(_grupo) = ANY (_r)) THEN
    _r := _r || public.locacao_comprovante_item(_grupo);
  END IF;
  RETURN _r;$b$,
  $a$RETURN _r;$a$);
SELECT pg_temp.troca('public.locacao_docs_faltando(public.locacoes)'::regprocedure,
  $b$d.item = ANY (public.locacao_item_equiv(t.i))$b$, $a$d.item = t.i$a$);
SELECT pg_temp.troca('public.locacao_partes_json(public.locacoes)'::regprocedure,
  $b$d.item = ANY (public.locacao_item_equiv(i.x))$b$, $a$d.item = i.x$a$);
SELECT pg_temp.troca('public.locacao_troca_plano(public.locacoes,jsonb)'::regprocedure,
  $b$d.item = ANY (public.locacao_item_equiv(t.i)) AND d.removido_em IS NULL);$b$, $a$d.item = t.i AND d.removido_em IS NULL);$a$);
SELECT pg_temp.troca('public.locacao_link_ler(text,text)'::regprocedure,
  $b$AND a.item = x.i AND a.registrado_em IS NOT NULL)
        OR (x.i = ANY (public.locacao_comprovantes_ec()) AND EXISTS (SELECT 1 FROM public.locacao_documentos d
              WHERE d.locacao_id = _k.locacao_id AND d.item = ANY (public.locacao_item_equiv(x.i))
                AND d.removido_em IS NULL AND d.arquivado_troca_id IS NULL))) ORDER BY x.n)$b$,
  $a$AND a.item = x.i AND a.registrado_em IS NOT NULL)) ORDER BY x.n)$a$);
SELECT pg_temp.troca('public.locacao_docs_padrao()'::regprocedure,
  $b$"Comprovante de estado civil do fiador"]$b$, $a$"Certidão de casamento do fiador (se casado)"]$a$);
SELECT pg_temp.troca('public.locacao_docs_padrao()'::regprocedure,
  $b$"Comprovante de residência do locatário","Comprovante de estado civil do locatário"]$b$, $a$"Comprovante de residência do locatário"]$a$);
SELECT pg_temp.troca('public.locacao_docs_padrao()'::regprocedure,
  $b$"Último IPTU / conta de consumo","Comprovante de estado civil do proprietário"]$b$, $a$"Último IPTU / conta de consumo"]$a$);

-- 3) regra antiga e limpeza
CREATE OR REPLACE FUNCTION public.locacao_doc_conjugal(_item text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT coalesce(_item ~* '[(][[:space:]]*se[[:space:]]+casad', false)
$$;
DROP FUNCTION public.locacao_item_equiv(text);
DROP FUNCTION public.locacao_comprovantes_ec();
DROP FUNCTION public.locacao_comprovante_item(text);
DROP TABLE public.locacao_config_documentos_bkp_20270530;
COMMIT;
