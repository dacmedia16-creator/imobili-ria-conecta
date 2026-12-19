-- Locação / Documentação — anexo "Comprovante de estado civil" (certidão de nascimento OU de casamento) para locatário,
-- proprietário e fiador PESSOA FÍSICA (t_23222cf1, tópico 6238, pedido de Denis 18/12/2026).
-- LOCAL-ONLY: aplicar em produção só depois da revisão e do "pode publicar".
--
-- Rollback: supabase/rollback/20270530120000_locacao_comprovante_estado_civil.rollback.sql
-- Teste:    supabase/tests/locacao-comprovante-estado-civil/ (testar.py + kit runner-sql.sh; banco descartável; nunca produção).
--
-- Regra nova: 3 itens, um por parte (os nomes são por parte porque o checklist junta as 3 listas e identifica o dono pelo nome):
--   "Comprovante de estado civil do locatário" | "... do proprietário" | "... do fiador".
-- Obrigatório em todo estado civil. PJ não tem o item. Substitui "Certidão de casamento do fiador (se casado)":
--   * a regra "(se casado)" deixa de existir (locacao_doc_conjugal passa a devolver sempre falso);
--   * anexo já feito no nome antigo continua valendo como entregue (locacao_item_equiv), sem apagar e sem pedir de novo.
-- O que muda:
--  1) Backup da configuração (locacao_config_documentos_bkp_20270530) das imobiliárias que têm lista salva, e troca idempotente
--     do item antigo pelo novo (no mesmo lugar) nas listas locatario/proprietario/fiador; quem não tinha o item o ganha no fim.
--  2) locacao_docs_grupo garante o item nas 3 listas PF (mesmo se a imobiliária editar a lista depois) e o tira das listas _pj.
--  3) "Falta" (locacao_docs_faltando), entregue do checklist (locacao_partes_json), plano de troca de garantia e link do cliente
--     tratam o nome antigo como equivalente do novo. Checklist, progresso, link, trava de envio e Detalhe leem essas mesmas funções.
--  4) locacao_docs_padrao (lista de quem não tem linha salva) ganha o item.
-- As funções existentes são alteradas por troca de trecho sobre o texto VIGENTE (pg_get_functiondef), conferida uma única
-- vez: se o texto de produção for outro, a migration aborta sem mudar nada. ACL: CREATE OR REPLACE mantém a de produção;
-- as funções novas ficam fechadas ao navegador (REVOKE) e nenhum GRANT novo é criado.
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

-- 1) funções novas ---------------------------------------------------------------------------------------------------
CREATE FUNCTION public.locacao_comprovante_item(_grupo text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT CASE _grupo WHEN 'locatario' THEN 'Comprovante de estado civil do locatário'
                     WHEN 'proprietario' THEN 'Comprovante de estado civil do proprietário'
                     WHEN 'fiador' THEN 'Comprovante de estado civil do fiador' END
$$;

CREATE FUNCTION public.locacao_comprovantes_ec() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT ARRAY['Comprovante de estado civil do locatário', 'Comprovante de estado civil do proprietário',
               'Comprovante de estado civil do fiador']
$$;

-- Itens que contam como o mesmo documento: o novo do fiador aceita o anexo antigo "(se casado)".
CREATE FUNCTION public.locacao_item_equiv(_item text) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT CASE WHEN _item = 'Comprovante de estado civil do fiador'
    THEN ARRAY[_item, 'Certidão de casamento do fiador (se casado)'] ELSE ARRAY[_item] END
$$;

REVOKE ALL ON FUNCTION public.locacao_comprovante_item(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.locacao_comprovantes_ec() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.locacao_item_equiv(text) FROM PUBLIC, anon, authenticated;

-- 2) backup e troca nas listas salvas por imobiliária ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.locacao_config_documentos_bkp_20270530 (
  organization_id uuid PRIMARY KEY,
  documentos jsonb NOT NULL,
  salvo_em timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.locacao_config_documentos_bkp_20270530 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.locacao_config_documentos_bkp_20270530 FROM PUBLIC, anon, authenticated;

-- Primeiro backup vale (reaplicar não sobrescreve o original).
INSERT INTO public.locacao_config_documentos_bkp_20270530 (organization_id, documentos)
  SELECT organization_id, documentos FROM public.locacao_config
  ON CONFLICT (organization_id) DO NOTHING;

CREATE FUNCTION pg_temp.lista_nova(_v jsonb, _novo text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT CASE WHEN _v IS NULL OR jsonb_typeof(_v) <> 'array' THEN _v
    ELSE (SELECT jsonb_agg(to_jsonb(z.x) ORDER BY z.n)
            FROM (SELECT DISTINCT ON (s.x) s.x, s.n
                    FROM (SELECT CASE WHEN t.x = 'Certidão de casamento do fiador (se casado)' THEN _novo ELSE t.x END AS x, t.n::int AS n
                            FROM jsonb_array_elements_text(_v) WITH ORDINALITY t(x, n)
                          UNION ALL SELECT _novo, 1000000) s
                   ORDER BY s.x, s.n) z) END
$$;

UPDATE public.locacao_config c
   SET documentos = c.documentos
        || CASE WHEN c.documentos ? 'locatario' THEN jsonb_build_object('locatario',
             pg_temp.lista_nova(c.documentos->'locatario', 'Comprovante de estado civil do locatário')) ELSE '{}'::jsonb END
        || CASE WHEN c.documentos ? 'proprietario' THEN jsonb_build_object('proprietario',
             pg_temp.lista_nova(c.documentos->'proprietario', 'Comprovante de estado civil do proprietário')) ELSE '{}'::jsonb END
        || CASE WHEN c.documentos ? 'fiador' THEN jsonb_build_object('fiador',
             pg_temp.lista_nova(c.documentos->'fiador', 'Comprovante de estado civil do fiador')) ELSE '{}'::jsonb END
 WHERE jsonb_typeof(c.documentos) = 'object'
   AND (c.documentos ? 'locatario' OR c.documentos ? 'proprietario' OR c.documentos ? 'fiador');

-- 3) a regra "(se casado)" deixa de existir ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.locacao_doc_conjugal(_item text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT false
$$;

-- 4) lista por grupo: item sempre nas 3 listas PF, nunca nas _pj, sem o nome antigo -----------------------------------
SELECT pg_temp.troca('public.locacao_docs_grupo(uuid,text)'::regprocedure,
  $a$RETURN _r;$a$,
  $b$-- t_23222cf1: Comprovante de estado civil obrigatório para PF; o item antigo "(se casado)" foi absorvido por ele.
  _r := ARRAY(SELECT t.x FROM unnest(_r) WITH ORDINALITY t(x, n)
               WHERE t.x <> 'Certidão de casamento do fiador (se casado)' ORDER BY t.n);
  IF right(_grupo, 3) = '_pj' THEN
    _r := ARRAY(SELECT t.x FROM unnest(_r) WITH ORDINALITY t(x, n)
                 WHERE NOT t.x = ANY (public.locacao_comprovantes_ec()) ORDER BY t.n);
  ELSIF public.locacao_comprovante_item(_grupo) IS NOT NULL AND NOT (public.locacao_comprovante_item(_grupo) = ANY (_r)) THEN
    _r := _r || public.locacao_comprovante_item(_grupo);
  END IF;
  RETURN _r;$b$);

-- 5) "falta" e "entregue" com o nome antigo equivalente ---------------------------------------------------------------
SELECT pg_temp.troca('public.locacao_docs_faltando(public.locacoes)'::regprocedure,
  $a$d.item = t.i$a$, $b$d.item = ANY (public.locacao_item_equiv(t.i))$b$);
SELECT pg_temp.troca('public.locacao_partes_json(public.locacoes)'::regprocedure,
  $a$d.item = i.x$a$, $b$d.item = ANY (public.locacao_item_equiv(i.x))$b$);
SELECT pg_temp.troca('public.locacao_troca_plano(public.locacoes,jsonb)'::regprocedure,
  $a$d.item = t.i AND d.removido_em IS NULL);$a$, $b$d.item = ANY (public.locacao_item_equiv(t.i)) AND d.removido_em IS NULL);$b$);
SELECT pg_temp.troca('public.locacao_link_ler(text,text)'::regprocedure,
  $a$AND a.item = x.i AND a.registrado_em IS NOT NULL)) ORDER BY x.n)$a$,
  $b$AND a.item = x.i AND a.registrado_em IS NOT NULL)
        OR (x.i = ANY (public.locacao_comprovantes_ec()) AND EXISTS (SELECT 1 FROM public.locacao_documentos d
              WHERE d.locacao_id = _k.locacao_id AND d.item = ANY (public.locacao_item_equiv(x.i))
                AND d.removido_em IS NULL AND d.arquivado_troca_id IS NULL))) ORDER BY x.n)$b$);

-- 6) lista padrão (quem não tem linha salva) --------------------------------------------------------------------------
SELECT pg_temp.troca('public.locacao_docs_padrao()'::regprocedure,
  $a$"Certidão de casamento do fiador (se casado)"]$a$, $b$"Comprovante de estado civil do fiador"]$b$);
SELECT pg_temp.troca('public.locacao_docs_padrao()'::regprocedure,
  $a$"Comprovante de residência do locatário"]$a$, $b$"Comprovante de residência do locatário","Comprovante de estado civil do locatário"]$b$);
SELECT pg_temp.troca('public.locacao_docs_padrao()'::regprocedure,
  $a$"Último IPTU / conta de consumo"]$a$, $b$"Último IPTU / conta de consumo","Comprovante de estado civil do proprietário"]$b$);
COMMIT;
