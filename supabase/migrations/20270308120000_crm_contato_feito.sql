-- t_32c9eb41 (SPEC t_cdb7bcae, fatia A): botão "✅ Feito" no próximo contato do CRM.
-- 1) lead_eventos_tipo_check: os 15 tipos de PRODUÇÃO (lidos em 07/12/2026, md5 do pg_get_constraintdef
--    ee13a34e163a9c2b6eaddd0a6023420b) + 'contato_feito'. Nenhum tipo sai.
--    Evento 'contato_feito': para = resultado (falei | nao_atendeu | mensagem), nota = observação (até 500),
--    autor_id = quem registrou, created_at = quando. Sem coluna nova, sem tabela nova; leitura pela RLS de hoje
--    (lead_eventos_read = quem vê o lead).
-- 2) public.crm_contato_feito: NOVA, atômica (ou grava tudo, ou nada). Corpo = crm_proximo_contato de PRODUÇÃO
--    literal (md5 fe948123163fa67476f9f231d824bad8: crm_ctx, lead_pega, encerrado, sem responsável sem gestor,
--    crm_validar_proximo, lead_checar_atendimento, UPDATE, evento 'proximo_contato') + validação de _resultado/_obs,
--    trava otimista _visto_em (aba antiga) e o evento 'contato_feito'. Mesmos atributos de crm_proximo_contato:
--    plpgsql, VOLATILE, SECURITY DEFINER, search_path '', EXECUTE só para authenticated e service_role.
-- crm_proximo_contato ("Editar data/motivo"), crm_mover, RLS e demais funções NÃO mudam.
-- Rollback: docs/sql/rollback/20270308120000_crm_contato_feito.rollback.sql (aborta se já houver evento contato_feito).
BEGIN;

-- Trava (SPEC §14 / APRENDIZADOS 06/12): se outra migration já recriou o CHECK, aborta em vez de apagar tipo novo.
DO $$
BEGIN
  IF (SELECT md5(pg_get_constraintdef(oid)) FROM pg_constraint
       WHERE conname = 'lead_eventos_tipo_check' AND conrelid = 'public.lead_eventos'::regclass)
     IS DISTINCT FROM 'ee13a34e163a9c2b6eaddd0a6023420b' THEN
    RAISE EXCEPTION 'lead_eventos_tipo_check diferente do lido em producao (07/12): rever a lista antes de aplicar';
  END IF;
END $$;

ALTER TABLE public.lead_eventos DROP CONSTRAINT lead_eventos_tipo_check;
ALTER TABLE public.lead_eventos ADD CONSTRAINT lead_eventos_tipo_check
  CHECK (tipo IN ('criado', 'etapa', 'atribuido', 'nota', 'vinculo', 'aceite', 'devolvido_banco',
                  'redistribuido', 'ligacao', 'ia', 'proximo_contato', 'convertido', 'funil',
                  'arquivado', 'desarquivado', 'contato_feito'));

CREATE OR REPLACE FUNCTION public.crm_contato_feito(_lead uuid, _resultado text, _obs text, _proximo_em date,
                                                   _proximo_motivo text, _visto_em date DEFAULT NULL)
 RETURNS date
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE _org uuid := public.crm_ctx(); _me uuid := auth.uid(); _l public.leads; _m text; _conta boolean;
        _o text := nullif(btrim(coalesce(_obs, '')), '');
BEGIN
  IF _resultado IS NULL OR _resultado NOT IN ('falei', 'nao_atendeu', 'mensagem') THEN
    RAISE EXCEPTION 'Resultado do contato invalido' USING ERRCODE = '22023';
  END IF;
  IF char_length(_o) > 500 THEN
    RAISE EXCEPTION 'Observacao do contato longa demais' USING ERRCODE = '22023';
  END IF;
  _l := public.lead_pega(_lead, _org);
  IF _l.etapa IN ('ganho', 'perdido') THEN RAISE EXCEPTION 'Lead encerrado' USING ERRCODE = '42501'; END IF;
  IF _l.responsavel_id IS NULL AND NOT public.leads_gestor() THEN
    RAISE EXCEPTION 'Lead sem responsavel' USING ERRCODE = '42501';
  END IF;
  -- Aba antiga / clique duplo: a tela manda a data que estava vendo; se mudou, não grava nada.
  IF _visto_em IS NOT NULL AND _l.proximo_contato_em IS DISTINCT FROM _visto_em THEN
    RAISE EXCEPTION 'Proximo contato ja foi alterado' USING ERRCODE = '22023';
  END IF;
  _m := public.crm_validar_proximo(_proximo_em, _proximo_motivo);
  _conta := public.lead_checar_atendimento(_l, _me);
  UPDATE public.leads SET proximo_contato_em = _proximo_em, proximo_contato_motivo = _m, updated_at = now(),
         ultima_interacao_em = CASE WHEN _conta THEN now() ELSE ultima_interacao_em END
   WHERE id = _l.id;
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota, autor_id)
  VALUES (_org, _l.id, 'contato_feito', _resultado, _o, _me);
  INSERT INTO public.lead_eventos (organization_id, lead_id, tipo, para, nota, autor_id)
  VALUES (_org, _l.id, 'proximo_contato', to_char(_proximo_em, 'YYYY-MM-DD'), _m, _me);
  RETURN _proximo_em;
END $function$;

REVOKE ALL ON FUNCTION public.crm_contato_feito(uuid, text, text, date, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_contato_feito(uuid, text, text, date, text, date) TO authenticated, service_role;

COMMIT;
