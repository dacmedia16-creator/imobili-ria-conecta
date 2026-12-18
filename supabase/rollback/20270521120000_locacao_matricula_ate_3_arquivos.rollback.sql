-- Rollback de 20270521120000_locacao_matricula_ate_3_arquivos.sql (t_2fd50925): troca inversa nas 4 funções, a partir da
-- definição vigente (mantém os remendos do ciclo e os GRANTs). Sem perda de dado (só funções). Idempotente: a função que
-- já está no texto antigo é ignorada.
BEGIN;
DO $rb$
DECLARE
  _t record;
  _def text;
BEGIN
  FOR _t IN
    SELECT * FROM (VALUES
      ('public.locacao_pre_link_preparar(text,text,text)'::regprocedure,
       $a$WHERE link_id = _k.id) >= 5))$a$,
       $b$WHERE link_id = _k.id AND registrado_em IS NOT NULL)
           + (SELECT count(*) FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.item = public.locacao_pre_item_matricula(_l) AND d.removido_em IS NULL) >= 3
        OR (SELECT count(*) FROM public.locacao_pre_link_arquivos WHERE link_id = _k.id) >= 5))$b$),
      ('public.locacao_pre_link_registrar(text,text,text,text)'::regprocedure,
       $a$AND registrado_em IS NOT NULL) >= 3)) THEN$a$,
       $b$AND registrado_em IS NOT NULL) >= 3))
    -- t_2fd50925: matrícula do fiador, no máximo 3 arquivos registrados.
    OR (_k.parte = 'fiador' AND (SELECT count(*) FROM public.locacao_pre_link_arquivos WHERE link_id = _k.id AND registrado_em IS NOT NULL)
        + (SELECT count(*) FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.item = public.locacao_pre_item_matricula(_l) AND d.removido_em IS NULL) >= 3) THEN$b$),
      ('public.locacao_documento_preparar(uuid,text,text)'::regprocedure,
       $a$RAISE EXCEPTION 'Limite de 3 arquivos do comprovante de renda.' USING ERRCODE = '22023';
  END IF;$a$,
       $b$RAISE EXCEPTION 'Limite de 3 arquivos do comprovante de renda.' USING ERRCODE = '22023';
  END IF;
  -- t_2fd50925: matrícula (pré-análise), no máximo 3 arquivos ativos.
  IF _l.etapa = 'pre_analise' AND _item IS NOT DISTINCT FROM public.locacao_pre_item_matricula(_l)
     AND (SELECT count(*) FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.item = _item AND d.removido_em IS NULL) >= 3 THEN
    RAISE EXCEPTION 'Limite de 3 arquivos da matrícula.' USING ERRCODE = '22023';
  END IF;$b$),
      ('public.locacao_documento_registrar(uuid,text,text,text)'::regprocedure,
       $a$RAISE EXCEPTION 'Limite de 3 arquivos do comprovante de renda.' USING ERRCODE = '22023';
  END IF;$a$,
       $b$RAISE EXCEPTION 'Limite de 3 arquivos do comprovante de renda.' USING ERRCODE = '22023';
  END IF;
  -- t_2fd50925: matrícula (pré-análise), no máximo 3 arquivos ativos.
  IF _l.etapa = 'pre_analise' AND _item IS NOT DISTINCT FROM public.locacao_pre_item_matricula(_l)
     AND (SELECT count(*) FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.item = _item AND d.removido_em IS NULL) >= 3 THEN
    RAISE EXCEPTION 'Limite de 3 arquivos da matrícula.' USING ERRCODE = '22023';
  END IF;$b$),
      ('public.locacao_pre_link_enviar(text,text)'::regprocedure,
       $a$WHERE a.link_id = _k.id AND a.registrado_em IS NOT NULL;
    END IF;
  END IF;$a$,
       $b$WHERE a.link_id = _k.id AND a.registrado_em IS NOT NULL
         ORDER BY a.registrado_em, a.path
         LIMIT greatest(0, 3 - (SELECT count(*) FROM public.locacao_documentos d WHERE d.locacao_id = _l.id AND d.item = public.locacao_pre_item_matricula(_l) AND d.removido_em IS NULL));
    END IF;
  END IF;$b$)
    ) v(fn, antigo, novo)
  LOOP
    _def := pg_get_functiondef(_t.fn);
    IF position(_t.novo IN _def) > 0 THEN
      EXECUTE replace(_def, _t.novo, _t.antigo);
    END IF;
  END LOOP;
END
$rb$;
COMMIT;
