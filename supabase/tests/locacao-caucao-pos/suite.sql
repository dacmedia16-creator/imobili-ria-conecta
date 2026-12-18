-- Locação · caução no Pós-assinatura (t_1700b91e). Gerado por gerar.py; protocolo kit v3.
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text), pg_temp.err(text) TO authenticated, anon;
-- Montagem (como dono do banco)
create function ensaio.docid(l uuid, i text) returns text language sql security definer as $f$
  select id::text from public.locacao_documentos where locacao_id=l and item=i and removido_em is null limit 1 $f$;
grant execute on function ensaio.docid(uuid,text) to authenticated, anon;
insert into locacoes(id,organization_id,corretor_id,imovel_tipo) select ensaio.id(x),ensaio.id(101),ensaio.id(3),'casa' from generate_series(308,309)x;
update locacoes set garantia='caucao', etapa='documentacao' where id in (ensaio.id(301), ensaio.id(306), ensaio.id(307));
update locacoes set garantia='fiador', etapa='documentacao' where id=ensaio.id(302);
update locacoes set garantia='caucao', etapa='pos_assinatura' where id=ensaio.id(303);
update locacoes set garantia='seguro_fianca', etapa='pos_assinatura' where id=ensaio.id(308);
update locacoes set garantia='caucao', etapa='pre_analise' where id=ensaio.id(309);
insert into storage.objects(bucket_id,name)
  select 'locacao-documentos', ensaio.id(101)::text||'/'||ensaio.id(303)::text||'/'||ensaio.id(k)::text||'.pdf' from generate_series(401,403) k;
-- 306: documento antigo do item da caução (anexado quando era da Documentação)
insert into locacao_documentos(organization_id,locacao_id,item,storage_path,nome_arquivo)
  values(ensaio.id(101),ensaio.id(306),'Termo de caução assinado pelo locatário',ensaio.id(101)||'/'||ensaio.id(306)||'/antigo.pdf','antigo.pdf');
-- 307: todos os itens obrigatórios do checklist atual entregues (os 2 da caução não existem mais nele)
insert into locacao_documentos(organization_id,locacao_id,item,storage_path,nome_arquivo)
  select ensaio.id(101),ensaio.id(307),t.i,ensaio.id(101)||'/'||ensaio.id(307)||'/'||t.n||'.pdf',t.n||'.pdf'
    from locacoes l, unnest(locacao_checklist_l(l)) with ordinality t(i,n)
   where l.id=ensaio.id(307) and not locacao_doc_opcional(t.i);
select locacao_docs_situacao(ensaio.id(307));
reset role;
do $$begin
  perform pg_temp.ok((select not ('Comprovante do depósito da caução' = any(locacao_checklist_l(l))) from locacoes l where l.id=ensaio.id(301)), 'documentação: checklist da caução não lista o comprovante do depósito');
  reset role;
  perform pg_temp.ok((select not ('Termo de caução assinado pelo locatário' = any(locacao_checklist_l(l))) from locacoes l where l.id=ensaio.id(301)), 'documentação: checklist da caução não lista o termo de caução');
  reset role;
  perform pg_temp.ok((select not (locacao_docs_faltando(l) && array['Comprovante do depósito da caução','Termo de caução assinado pelo locatário']) from locacoes l where l.id=ensaio.id(301)), 'documentação: faltando não cobra os 2 itens da caução');
  reset role;
  perform pg_temp.ok((select count(*)=0 from locacoes l, jsonb_array_elements(locacao_partes_json(l)) p where l.id=ensaio.id(301) and p->>'parte'='caucao'), 'documentação: partes do checklist não têm a parte da garantia caução');
  reset role;
  perform pg_temp.ok((select count(*)=2 from locacoes l, jsonb_array_elements(locacao_partes_json(l)) p where l.id=ensaio.id(301) and p->>'parte' in ('locatario','proprietario')), 'documentação: locatário e proprietário continuam no checklist da caução');
  reset role;
  perform pg_temp.ok((select 'Comprovante de renda do locatário' = any(locacao_docs_faltando(l)) from locacoes l where l.id=ensaio.id(301)), 'documentação: comprovante de renda do locatário segue obrigatório na caução');
  reset role;
  perform pg_temp.ok((select not (locacao_docs_padrao() ? 'caucao')), 'padrão: lista padrão da imobiliária não tem o grupo caucao');
  reset role;
  perform pg_temp.ok((select locacao_docs_padrao() ?& array['fiador','locatario','proprietario','locatario_pj','proprietario_pj']), 'padrão: demais grupos da lista padrão continuam (fiador, locatário, proprietário)');
  reset role;
  perform pg_temp.ok((select 'RG/CNH do fiador' = any(locacao_docs_faltando(l)) from locacoes l where l.id=ensaio.id(302)), 'controle: fiador continua pedindo os documentos do fiador');
  reset role;
  perform pg_temp.ok((select locacao_caucao_pos_itens() = array['Comprovante do depósito da caução','Termo de caução assinado pelo locatário'] and not has_function_privilege('authenticated','public.locacao_caucao_pos_itens()','execute') and not has_function_privilege('anon','public.locacao_caucao_pos_itens()','execute')), 'função auxiliar: lista os 2 itens e o navegador não executa');
  reset role;
  perform pg_temp.ok((select not has_table_privilege('authenticated','public.locacao_config_caucao_backup','select') and not has_table_privilege('anon','public.locacao_config_caucao_backup','select') and (select relrowsecurity from pg_class where oid='public.locacao_config_caucao_backup'::regclass)), 'backup: tabela de backup sem acesso pelo navegador');
  reset role;
  perform pg_temp.ok((select pg_temp.err(format('select public.locacao_documento_preparar(%L,%L,%L)', ensaio.id(303)::text, 'Comprovante do depósito da caução', 'pdf')) from (select ensaio.login(1)) x) is null, 'pós-assinatura: Administrador (ator 1) prepara o comprovante do depósito');
  reset role;
  perform pg_temp.ok((select pg_temp.err(format('select public.locacao_documento_preparar(%L,%L,%L)', ensaio.id(303)::text, 'Termo de caução assinado pelo locatário', 'pdf')) from (select ensaio.login(1)) x) is null, 'pós-assinatura: Administrador (ator 1) prepara o termo de caução');
  reset role;
  perform pg_temp.ok((select pg_temp.err(format('select public.locacao_documento_preparar(%L,%L,%L)', ensaio.id(303)::text, 'Comprovante do depósito da caução', 'pdf')) from (select ensaio.login(3)) x) is null, 'pós-assinatura: Corretor da locação (ator 3) prepara o comprovante do depósito');
  reset role;
  perform pg_temp.ok((select pg_temp.err(format('select public.locacao_documento_preparar(%L,%L,%L)', ensaio.id(303)::text, 'Termo de caução assinado pelo locatário', 'pdf')) from (select ensaio.login(3)) x) is null, 'pós-assinatura: Corretor da locação (ator 3) prepara o termo de caução');
  reset role;
  perform pg_temp.ok((select pg_temp.err(format('select public.locacao_documento_preparar(%L,%L,%L)', ensaio.id(303)::text, 'RG/CNH do locatário', 'pdf')) from (select ensaio.login(3)) x) = '22023', 'pós-assinatura: item fora dos 2 da caução é recusado (22023)');
  reset role;
  perform pg_temp.ok((select pg_temp.err(format('select public.locacao_documento_registrar(%L,%L,%L,%L)', ensaio.id(303)::text, 'RG/CNH do locatário', ensaio.id(101)::text || '/' || ensaio.id(303)::text || '/' || ensaio.id(411)::text || '.pdf', 'comprovante.pdf')) from (select ensaio.login(3)) x) = '22023', 'pós-assinatura: registrar item fora dos 2 da caução é recusado (22023)');
  reset role;
  perform pg_temp.ok((select pg_temp.err(format('select public.locacao_documento_preparar(%L,%L,%L)', ensaio.id(303)::text, 'Comprovante do depósito da caução', 'pdf')) from (select ensaio.login(8)) x) = '42501', 'pós-assinatura: Corretor de outra locação (ator 8) não prepara o comprovante (42501)');
  reset role;
  perform pg_temp.ok((select pg_temp.err(format('select public.locacao_documento_preparar(%L,%L,%L)', ensaio.id(303)::text, 'Comprovante do depósito da caução', 'pdf')) from (select ensaio.login(18)) x) = '42501', 'pós-assinatura: sem login (ator 18) não prepara o comprovante (42501)');
  reset role;
  perform pg_temp.ok((select pg_temp.err(format('select public.locacao_documento_preparar(%L,%L,%L)', ensaio.id(303)::text, 'Comprovante do depósito da caução', 'pdf')) from (select ensaio.login(17)) x) is not null, 'pós-assinatura: outra imobiliária (ator 17) não prepara o comprovante');
  reset role;
  perform pg_temp.ok((select pg_temp.err(format('select public.locacao_documento_preparar(%L,%L,%L)', ensaio.id(308)::text, 'Comprovante do depósito da caução', 'pdf')) from (select ensaio.login(3)) x) = '22023', 'garantia não é caução: pós-assinatura não aceita os 2 itens (22023)');
  reset role;
  perform pg_temp.ok((select pg_temp.err(format('select public.locacao_documento_preparar(%L,%L,%L)', ensaio.id(301)::text, 'Comprovante do depósito da caução', 'pdf')) from (select ensaio.login(3)) x) = '22023', 'documentação: caução não aceita mais o comprovante nesta etapa (22023)');
  reset role;
  perform pg_temp.ok((select pg_temp.err(format('select public.locacao_documento_preparar(%L,%L,%L)', ensaio.id(309)::text, 'Comprovante do depósito da caução', 'pdf')) from (select ensaio.login(3)) x) = '22023', 'pré-análise: item dos 2 não vale na pré-análise (22023)');
  reset role;
  perform pg_temp.ok((select pg_temp.err(format('select public.locacao_documento_registrar(%L,%L,%L,%L)', ensaio.id(303)::text, 'Comprovante do depósito da caução', ensaio.id(101)::text || '/' || ensaio.id(303)::text || '/' || ensaio.id(401)::text || '.pdf', 'comprovante.pdf')) from (select ensaio.login(3)) x) is null, 'registrar: corretor anexa o comprovante no pós-assinatura');
  reset role;
  perform pg_temp.ok((select count(*)=1 from locacao_documentos where locacao_id=ensaio.id(303) and item='Comprovante do depósito da caução' and removido_em is null), 'registrar: o documento ficou gravado 1 vez, com o item certo');
  reset role;
  perform pg_temp.ok((select count(*)>=1 from locacao_eventos where locacao_id=ensaio.id(303) and descricao='Documento anexado: Comprovante do depósito da caução'), 'registrar: o evento do histórico tem só o nome do item');
  reset role;
  perform pg_temp.ok((select pg_temp.err(format('select public.locacao_documento_registrar(%L,%L,%L,%L)', ensaio.id(303)::text, 'Termo de caução assinado pelo locatário', ensaio.id(101)::text || '/' || ensaio.id(303)::text || '/' || ensaio.id(402)::text || '.pdf', 'comprovante.pdf')) from (select ensaio.login(8)) x) = '42501', 'registrar: outro corretor (ator 8) não registra (42501)');
  reset role;
  perform pg_temp.ok((select pg_temp.err(format('select public.locacao_documento_registrar(%L,%L,%L,%L)', ensaio.id(303)::text, 'Termo de caução assinado pelo locatário', ensaio.id(101)::text || '/' || ensaio.id(303)::text || '/' || ensaio.id(402)::text || '.pdf', 'comprovante.pdf')) from (select ensaio.login(18)) x) = '42501', 'registrar: sem login não registra (42501)');
  reset role;
  perform pg_temp.ok((select count(*)=1 from locacao_documentos where locacao_id=ensaio.id(303)), 'registrar: nada foi gravado pelos negados');
  reset role;
  perform pg_temp.ok((select pg_temp.err(format('select public.locacao_documento_registrar(%L,%L,%L,%L)', ensaio.id(303)::text, 'Termo de caução assinado pelo locatário', ensaio.id(101)::text || '/' || ensaio.id(303)::text || '/' || ensaio.id(403)::text || '.pdf', 'comprovante.pdf')) from (select ensaio.login(1)) x) is null, 'registrar: Administrador (ator 1) anexa o termo');
  reset role;
  perform pg_temp.ok((select pg_temp.err(format('select public.locacao_documento_remover(%L)', ensaio.docid(ensaio.id(303), 'Comprovante do depósito da caução'))) from (select ensaio.login(8)) x) = '42501', 'remover: outro corretor (ator 8) não remove (42501)');
  reset role;
  perform pg_temp.ok((select pg_temp.err(format('select public.locacao_documento_remover(%L)', ensaio.docid(ensaio.id(303), 'Comprovante do depósito da caução'))) from (select ensaio.login(18)) x) = '42501', 'remover: sem login não remove (42501)');
  reset role;
  perform pg_temp.ok((select count(*)=1 from locacao_documentos where locacao_id=ensaio.id(303) and item='Comprovante do depósito da caução' and removido_em is null), 'remover: o documento continua depois dos negados');
  reset role;
  perform pg_temp.ok((select pg_temp.err(format('select public.locacao_documento_remover(%L)', ensaio.docid(ensaio.id(303), 'Comprovante do depósito da caução'))) from (select ensaio.login(3)) x) is null, 'remover: corretor da locação remove o comprovante no pós-assinatura');
  reset role;
  perform pg_temp.ok((select count(*)=1 from locacao_documentos where locacao_id=ensaio.id(303) and item='Comprovante do depósito da caução' and removido_em is not null), 'remover: o arquivo removido fica marcado, não apagado');
  reset role;
  perform pg_temp.ok((select count(*)=1 from locacao_documentos where locacao_id=ensaio.id(306) and item='Termo de caução assinado pelo locatário' and removido_em is null), 'nada some: documento já anexado do item da caução segue em locacao_documentos');
  reset role;
  perform pg_temp.ok((select not (locacao_docs_faltando(l) && array['Comprovante do depósito da caução','Termo de caução assinado pelo locatário']) from locacoes l where l.id=ensaio.id(306)), 'nada some: esse item não é cobrado na Documentação');
  reset role;
  perform pg_temp.ok((select docs_completos_em is not null from locacoes where id=ensaio.id(307)), 'completa: sem os 2 itens, a data da documentação completa é gravada');
  reset role;
  perform pg_temp.ok((select count(*)=1 from locacao_eventos where locacao_id=ensaio.id(307) and descricao like 'Documentação completa%'), 'completa: um evento de documentação completa');
  reset role;
end$$;
-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
