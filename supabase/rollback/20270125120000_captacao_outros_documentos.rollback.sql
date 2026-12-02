-- Rollback de 20270125120000_captacao_outros_documentos (t_33900b4d): volta exclusive_remove_document ao
-- corpo de produção de 02/12/2026 (igual à 20261030120000), tira exclusive_register_outro, os CHECKs
-- novos e a coluna descricao.
-- ATENÇÃO: as linhas 'outros' saem da tabela (o CHECK antigo não as aceita). Os arquivos ficam no bucket
-- (o Storage não aceita DELETE por SQL); para guardar a lista antes, exporte:
--   SELECT capture_id, owner_index, descricao, file_name, storage_path FROM public.exclusive_documents WHERE kind = 'outros';
BEGIN;

DROP FUNCTION IF EXISTS public.exclusive_register_outro(uuid,text,text,text);

-- Antes de voltar os CHECKs antigos (senão eles recusam as linhas novas e o rollback falha).
ALTER TABLE public.exclusive_documents DROP CONSTRAINT IF EXISTS exclusive_documents_descricao_check;
ALTER TABLE public.exclusive_documents DROP CONSTRAINT IF EXISTS exclusive_documents_check;
ALTER TABLE public.exclusive_documents DROP CONSTRAINT IF EXISTS exclusive_documents_owner_index_check;
ALTER TABLE public.exclusive_documents DROP CONSTRAINT IF EXISTS exclusive_documents_kind_check;
DELETE FROM public.exclusive_documents WHERE kind = 'outros';

ALTER TABLE public.exclusive_documents ADD CONSTRAINT exclusive_documents_kind_check
  CHECK (kind IN ('rg','cpf','cnh','residencia','iptu','matricula','gerado','assinado'));
ALTER TABLE public.exclusive_documents ADD CONSTRAINT exclusive_documents_owner_index_check
  CHECK (owner_index BETWEEN 0 AND 60);
ALTER TABLE public.exclusive_documents ADD CONSTRAINT exclusive_documents_check CHECK (
  (kind IN ('rg','cpf','cnh') AND owner_index BETWEEN 1 AND 60)
  OR (kind = 'residencia' AND owner_index BETWEEN 0 AND 60)
  OR (kind NOT IN ('rg','cpf','cnh','residencia') AND owner_index = 0));

ALTER TABLE public.exclusive_documents DROP COLUMN IF EXISTS descricao;

CREATE OR REPLACE FUNCTION public.exclusive_remove_document(_id uuid, _kind text, _owner integer)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _status text; _manual boolean; _path text;
BEGIN
  SELECT status, manual INTO _status, _manual FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR NOT public.exclusive_can_view(_id, auth.uid()) THEN RAISE EXCEPTION 'Captação não disponível'; END IF;
  IF NOT ((_kind IN ('rg','cpf','cnh') AND _owner BETWEEN 1 AND 60) OR
          (_kind = 'residencia' AND _owner BETWEEN 0 AND 60) OR
          (_kind IN ('iptu','matricula','gerado','assinado') AND _owner = 0))
  THEN RAISE EXCEPTION 'Documento inválido'; END IF;
  IF _kind = 'gerado' OR (_kind = 'assinado' AND NOT _manual) THEN
    RAISE EXCEPTION 'Este documento não pode ser removido';
  END IF;
  IF _status NOT IN ('rascunho','devolvida') OR NOT public.exclusive_is_editor(_id, auth.uid()) THEN
    RAISE EXCEPTION 'Remoção não autorizada';
  END IF;
  DELETE FROM public.exclusive_documents
   WHERE capture_id = _id AND kind = _kind AND owner_index = _owner
  RETURNING storage_path INTO _path;
  IF _path IS NULL THEN RAISE EXCEPTION 'Documento não encontrado'; END IF;
  INSERT INTO public.exclusive_history(capture_id,actor_id,action,detail)
    VALUES (_id,auth.uid(),'documento_removido',_kind || ':' || _owner::text);
  RETURN _path;
END $function$;

COMMIT;
