-- Retirada da F4 (importar lote / enviar). Fecha as RPCs novas, desliga a chave e volta a prova estrita e o gate fechado.
-- MANTÉM: tabelas e colunas novas com os dados (importacao*, base_legal, liberado_*), leads já importados, coorte, prova,
-- selo, membros, reservas e histórico. Não apaga lead nenhum (para isso use docs/reativacao-lote-desfazer.md).
-- Reaplicar a migration 20270507120000 é idempotente.
BEGIN;
SET LOCAL search_path = pg_catalog, reativo_lote;

UPDATE reativo_lote.rodada SET ativo=false;   -- nada pode seguir enviando sem o gate da migration

DROP FUNCTION IF EXISTS public.lead_reativo_importar_estado(), public.lead_reativo_importar_iniciar(boolean),
  public.lead_reativo_importar_pagina(uuid,int,jsonb,jsonb,boolean), public.lead_reativo_importar_gravar(uuid),
  public.lead_reativo_importar_desfazer(uuid), public.lead_reativo_enviar(int), public.lead_reativo_parar();
DROP TRIGGER IF EXISTS desligar_ao_fim ON reativo_lote.membro;
DROP FUNCTION IF EXISTS reativo_lote.desligar_ao_fim();

-- Volta o gate fechado e a prova estrita (por âncora exata; idempotente).
CREATE OR REPLACE FUNCTION reativo_lote.executor_pronto() RETURNS boolean LANGUAGE sql SET search_path='' AS $$SELECT false$$;

DO $rollback$
DECLARE p record; fn regprocedure; ddl text; original text; modificado text; n integer;
BEGIN
  FOR p IN SELECT * FROM (VALUES
    ('reativo_lote.fichas(uuid,timestamptz,uuid[],uuid)','AND p.arquivado AND p.data_arquivo BETWEEN',
     $a$AND p.arquivado AND p.data_arquivo BETWEEN$a$, $b$AND p.arquivado AND p.evento IS NOT NULL AND p.data_arquivo BETWEEN$b$),
    ('reativo_lote.fichas(uuid,timestamptz,uuid[],uuid)','AND p.arquivado AND p.data_arquivo BETWEEN',
     $a$) IS NOT TRUE THEN 'arquivo'$a$,
     $b$AND p.conferida BETWEEN p.data_arquivo AND t AND p.vigente_ate>t AND isfinite(p.vigente_ate)) IS NOT TRUE THEN 'arquivo'$b$),
    ('reativo_lote.fichas(uuid,timestamptz,uuid[],uuid)','AND p.arquivado AND p.data_arquivo BETWEEN',
     $a$WHEN (x.fone ~$a$, $b$WHEN (p.whatsapp AND x.fone ~$b$),
    ('reativo_lote.fichas(uuid,timestamptz,uuid[],uuid)','AND p.arquivado AND p.data_arquivo BETWEEN',
     $a$p.finalidade='reativacao' AND (SELECT r.base_legal=reativo_lote.base_legal_texto() FROM reativo_lote.rodada r WHERE r.org=o) AND p.revogada IS NOT TRUE)$a$,
     $b$p.finalidade='reativacao' AND p.documento IS NOT NULL AND p.data_base<=t AND isfinite(p.data_base) AND NOT p.revogada)$b$),
    ('reativo_lote.impedimento(uuid,timestamptz)','NOT BETWEEN 1 AND 300',
     $a$WHERE org=o) NOT BETWEEN 1 AND 300$a$, $b$WHERE org=o)<>300$b$)
  ) v(assinatura,marca,de,para) LOOP
    fn:=p.assinatura::regprocedure;
    SELECT prosrc INTO original FROM pg_proc WHERE oid=fn;
    CONTINUE WHEN position(p.para IN original)>0;   -- este trecho já foi revertido (idempotente)
    n:=(length(original)-length(replace(original,p.de,'')))/length(p.de);
    IF n<>1 THEN RAISE EXCEPTION 'Trecho de % encontrado % vezes',p.assinatura,n; END IF;
    modificado:=replace(original,p.de,p.para);
    ddl:=pg_get_functiondef(fn);
    EXECUTE replace(ddl,original,modificado);
  END LOOP;
END $rollback$;

DROP FUNCTION IF EXISTS reativo_lote.enviar(uuid,int), reativo_lote.parar(uuid), reativo_lote.falha_envio(uuid,text,jsonb),
  reativo_lote.rotacionar(uuid), reativo_lote.rpc2(text,jsonb), reativo_lote.importar_estado(uuid),
  reativo_lote.importar_iniciar(uuid,boolean), reativo_lote.importar_pagina(uuid,uuid,int,jsonb,jsonb,boolean),
  reativo_lote.importar_gravar(uuid,uuid), reativo_lote.importar_desfazer(uuid,uuid), reativo_lote.preparar_canal_modelo(uuid,timestamptz),
  reativo_lote.pendentes(uuid), reativo_lote.somar_contagens(jsonb), reativo_lote.importacao_json(reativo_lote.importacao);
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA reativo_lote FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
