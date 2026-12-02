-- t_33900b4d — Captação exclusiva: "Outros documentos" (certidão, procuração, planta, habite-se…).
-- Decisões de Denis (02/12/2026): só o corretor envia, durante a criação (mesma regra dos outros
-- documentos: rascunho/devolvida, exclusive_is_editor); gestor só vê e baixa; entra no PDF completo.
--
-- 1) exclusive_documents aceita kind 'outros'. Cada arquivo ocupa uma vaga owner_index -1..-10:
--    vários arquivos (nenhum substitui o anterior) e o limite de 10 fica garantido pelo UNIQUE
--    (capture_id, kind, owner_index). Vaga negativa de propósito: exclusive_remove_owner apaga e
--    renumera documentos por owner_index >= 2 e nunca toca nesses.
-- 2) Coluna descricao: obrigatória só nos 'outros' (1 a 80 caracteres); nula nos demais.
-- 3) exclusive_register_outro: registra um arquivo já enviado ao bucket, na 1ª vaga livre.
-- 4) exclusive_remove_document: mesma função e mesmas travas; só aceita também a vaga dos 'outros'.
-- RLS de leitura, policies do Storage e leitura pela venda não mudam (valem para qualquer kind
-- fora de gerado/assinado).
-- Rollback: supabase/rollback/20270125120000_captacao_outros_documentos.rollback.sql
BEGIN;

ALTER TABLE public.exclusive_documents ADD COLUMN IF NOT EXISTS descricao text;

ALTER TABLE public.exclusive_documents DROP CONSTRAINT IF EXISTS exclusive_documents_kind_check;
ALTER TABLE public.exclusive_documents ADD CONSTRAINT exclusive_documents_kind_check
  CHECK (kind IN ('rg','cpf','cnh','residencia','iptu','matricula','gerado','assinado','outros'));

ALTER TABLE public.exclusive_documents DROP CONSTRAINT IF EXISTS exclusive_documents_owner_index_check;
ALTER TABLE public.exclusive_documents ADD CONSTRAINT exclusive_documents_owner_index_check
  CHECK (owner_index BETWEEN -10 AND 60);

ALTER TABLE public.exclusive_documents DROP CONSTRAINT IF EXISTS exclusive_documents_check;
ALTER TABLE public.exclusive_documents ADD CONSTRAINT exclusive_documents_check CHECK (
  (kind IN ('rg','cpf','cnh') AND owner_index BETWEEN 1 AND 60)
  OR (kind = 'residencia' AND owner_index BETWEEN 0 AND 60)
  OR (kind = 'outros' AND owner_index BETWEEN -10 AND -1)
  OR (kind NOT IN ('rg','cpf','cnh','residencia','outros') AND owner_index = 0));

ALTER TABLE public.exclusive_documents DROP CONSTRAINT IF EXISTS exclusive_documents_descricao_check;
ALTER TABLE public.exclusive_documents ADD CONSTRAINT exclusive_documents_descricao_check CHECK (
  (kind = 'outros') = (descricao IS NOT NULL)
  AND (descricao IS NULL OR length(btrim(descricao)) BETWEEN 1 AND 80));

CREATE OR REPLACE FUNCTION public.exclusive_register_outro(_id uuid, _path text, _file_name text, _descricao text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _mime text; _slot integer; _doc uuid; _desc text := btrim(coalesce(_descricao, ''));
BEGIN
  PERFORM 1 FROM public.exclusive_captures WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR NOT public.exclusive_can_view(_id, auth.uid()) THEN RAISE EXCEPTION 'Captação não disponível'; END IF;
  IF NOT public.exclusive_is_editor(_id, auth.uid()) THEN RAISE EXCEPTION 'Upload não autorizado'; END IF;
  IF length(_desc) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Descreva o documento em até 80 caracteres';
  END IF;
  IF _file_name IS NULL OR length(btrim(_file_name)) NOT BETWEEN 1 AND 180
    OR _path !~ ('^' || public.current_org_id()::text || '/' || _id::text || '/[0-9a-f-]{36}[.](pdf|jpg|jpeg|png|webp)$')
  THEN RAISE EXCEPTION 'Documento inválido'; END IF;
  SELECT metadata->>'mimetype' INTO _mime FROM storage.objects
    WHERE bucket_id = 'exclusive-captures' AND name = _path;
  IF NOT FOUND OR _mime NOT IN ('application/pdf','image/jpeg','image/png','image/webp')
  THEN RAISE EXCEPTION 'Arquivo ausente ou formato inválido'; END IF;
  -- 1ª vaga livre (a captação está travada acima: dois envios ao mesmo tempo não pegam a mesma).
  SELECT min(s) INTO _slot FROM generate_series(1, 10) s
   WHERE NOT EXISTS (SELECT 1 FROM public.exclusive_documents d
                      WHERE d.capture_id = _id AND d.kind = 'outros' AND d.owner_index = -s);
  IF _slot IS NULL THEN RAISE EXCEPTION 'Limite de 10 outros documentos por captação'; END IF;
  INSERT INTO public.exclusive_documents(capture_id,kind,owner_index,storage_path,file_name,uploaded_by,descricao)
    VALUES (_id,'outros',-_slot,_path,btrim(_file_name),auth.uid(),_desc)
    RETURNING id INTO _doc;
  INSERT INTO public.exclusive_history(capture_id,actor_id,action,detail)
    VALUES (_id,auth.uid(),'documento_anexado','outros:' || (-_slot)::text);
  RETURN _doc;
END $function$;
REVOKE ALL ON FUNCTION public.exclusive_register_outro(uuid,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exclusive_register_outro(uuid,text,text,text) TO authenticated;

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
          (_kind IN ('iptu','matricula','gerado','assinado') AND _owner = 0) OR
          (_kind = 'outros' AND _owner BETWEEN -10 AND -1))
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
