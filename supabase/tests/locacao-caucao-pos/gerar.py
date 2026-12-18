"""Gera suite.sql + catalogo.txt da suíte de caução no Pós-assinatura (t_1700b91e). Dados 100% fictícios.
Rodar da raiz do checkout: python3 -I supabase/tests/locacao-caucao-pos/gerar.py
Reaproveita base.py/seed.sql do locacao-ciclo (recorte sintético). Protocolo kit v3: 1 rótulo = 1 pg_temp.ok."""
from pathlib import Path

HERE = Path(__file__).resolve().parent
C1 = 'Comprovante do depósito da caução'
C2 = 'Termo de caução assinado pelo locatário'
OUTRO = 'RG/CNH do locatário'
T = []  # (rótulo, sql)


def t(label, sql):
    assert label not in [x[0] for x in T], label
    assert "'" not in label
    T.append((label, sql))


def chamada(fn, loc, *args):
    """format(...) do SELECT de uma função da ficha; %L cuida das aspas."""
    marcas = ','.join(['%L'] * (1 + len(args)))
    vals = ', '.join([f'ensaio.id({loc})::text'] + [f"'{a}'" for a in args])
    return f"format('select public.{fn}({marcas})', {vals})"


def como(n, expr):
    return f"(select pg_temp.err({expr}) from (select ensaio.login({n})) x)"


def prepara(n, loc, item):
    return como(n, chamada('locacao_documento_preparar', loc, item, 'pdf'))


def registra(n, loc, item, arq):
    expr = (f"format('select public.locacao_documento_registrar(%L,%L,%L,%L)', ensaio.id({loc})::text, '{item}', "
            f"{arq}, 'comprovante.pdf')")
    return como(n, expr)


def remover(n, loc, item):
    return como(n, f"format('select public.locacao_documento_remover(%L)', ensaio.docid(ensaio.id({loc}), '{item}'))")


PAT = "ensaio.id(101)::text || '/' || ensaio.id({loc})::text || '/' || ensaio.id({k})::text || '.pdf'"
ATORES = [(1, 'Administrador'), (3, 'Corretor da locação')]
NEGAM = [(8, 'Corretor de outra locação', '42501'), (18, 'sem login', '42501')]

# --- Caução na Documentação: os 2 itens não aparecem nem faltam
t('documentação: checklist da caução não lista o comprovante do depósito',
  f"(select not ('{C1}' = any(locacao_checklist_l(l))) from locacoes l where l.id=ensaio.id(301))")
t('documentação: checklist da caução não lista o termo de caução',
  f"(select not ('{C2}' = any(locacao_checklist_l(l))) from locacoes l where l.id=ensaio.id(301))")
t('documentação: faltando não cobra os 2 itens da caução',
  f"(select not (locacao_docs_faltando(l) && array['{C1}','{C2}']) from locacoes l where l.id=ensaio.id(301))")
t('documentação: partes do checklist não têm a parte da garantia caução',
  "(select count(*)=0 from locacoes l, jsonb_array_elements(locacao_partes_json(l)) p where l.id=ensaio.id(301) and p->>'parte'='caucao')")
t('documentação: locatário e proprietário continuam no checklist da caução',
  "(select count(*)=2 from locacoes l, jsonb_array_elements(locacao_partes_json(l)) p where l.id=ensaio.id(301) and p->>'parte' in ('locatario','proprietario'))")
t('documentação: comprovante de renda do locatário segue obrigatório na caução',
  "(select 'Comprovante de renda do locatário' = any(locacao_docs_faltando(l)) from locacoes l where l.id=ensaio.id(301))")
t('padrão: lista padrão da imobiliária não tem o grupo caucao', "(select not (locacao_docs_padrao() ? 'caucao'))")
t('padrão: demais grupos da lista padrão continuam (fiador, locatário, proprietário)',
  "(select locacao_docs_padrao() ?& array['fiador','locatario','proprietario','locatario_pj','proprietario_pj'])")
t('controle: fiador continua pedindo os documentos do fiador',
  "(select 'RG/CNH do fiador' = any(locacao_docs_faltando(l)) from locacoes l where l.id=ensaio.id(302))")
t('função auxiliar: lista os 2 itens e o navegador não executa',
  f"(select locacao_caucao_pos_itens() = array['{C1}','{C2}'] and not has_function_privilege('authenticated','public.locacao_caucao_pos_itens()','execute') and not has_function_privilege('anon','public.locacao_caucao_pos_itens()','execute'))")
t('backup: tabela de backup sem acesso pelo navegador',
  "(select not has_table_privilege('authenticated','public.locacao_config_caucao_backup','select') and not has_table_privilege('anon','public.locacao_config_caucao_backup','select') and (select relrowsecurity from pg_class where oid='public.locacao_config_caucao_backup'::regclass))")

# --- Pós-assinatura: preparar/registrar/remover
for n, nome in ATORES:
    t(f'pós-assinatura: {nome} (ator {n}) prepara o comprovante do depósito', f"{prepara(n, 303, C1)} is null")
    t(f'pós-assinatura: {nome} (ator {n}) prepara o termo de caução', f"{prepara(n, 303, C2)} is null")
t('pós-assinatura: item fora dos 2 da caução é recusado (22023)', f"{prepara(3, 303, OUTRO)} = '22023'")
t('pós-assinatura: registrar item fora dos 2 da caução é recusado (22023)', f"{registra(3, 303, OUTRO, PAT.replace('{loc}', '303').replace('{k}', '411'))} = '22023'")
for n, nome, cod in NEGAM:
    t(f'pós-assinatura: {nome} (ator {n}) não prepara o comprovante ({cod})', f"{prepara(n, 303, C1)} = '{cod}'")
t('pós-assinatura: outra imobiliária (ator 17) não prepara o comprovante', f"{prepara(17, 303, C1)} is not null")
t('garantia não é caução: pós-assinatura não aceita os 2 itens (22023)', f"{prepara(3, 308, C1)} = '22023'")
t('documentação: caução não aceita mais o comprovante nesta etapa (22023)', f"{prepara(3, 301, C1)} = '22023'")
t('pré-análise: item dos 2 não vale na pré-análise (22023)', f"{prepara(3, 309, C1)} = '22023'")
t('registrar: corretor anexa o comprovante no pós-assinatura', f"{registra(3, 303, C1, PAT.replace('{loc}', '303').replace('{k}', '401'))} is null")
t('registrar: o documento ficou gravado 1 vez, com o item certo',
  f"(select count(*)=1 from locacao_documentos where locacao_id=ensaio.id(303) and item='{C1}' and removido_em is null)")
t('registrar: o evento do histórico tem só o nome do item',
  f"(select count(*)>=1 from locacao_eventos where locacao_id=ensaio.id(303) and descricao='Documento anexado: {C1}')")
t('registrar: outro corretor (ator 8) não registra (42501)', f"{registra(8, 303, C2, PAT.replace('{loc}', '303').replace('{k}', '402'))} = '42501'")
t('registrar: sem login não registra (42501)', f"{registra(18, 303, C2, PAT.replace('{loc}', '303').replace('{k}', '402'))} = '42501'")
t('registrar: nada foi gravado pelos negados', f"(select count(*)=1 from locacao_documentos where locacao_id=ensaio.id(303))")
t('registrar: Administrador (ator 1) anexa o termo', f"{registra(1, 303, C2, PAT.replace('{loc}', '303').replace('{k}', '403'))} is null")
t('remover: outro corretor (ator 8) não remove (42501)', f"{remover(8, 303, C1)} = '42501'")
t('remover: sem login não remove (42501)', f"{remover(18, 303, C1)} = '42501'")
t('remover: o documento continua depois dos negados',
  f"(select count(*)=1 from locacao_documentos where locacao_id=ensaio.id(303) and item='{C1}' and removido_em is null)")
t('remover: corretor da locação remove o comprovante no pós-assinatura', f"{remover(3, 303, C1)} is null")
t('remover: o arquivo removido fica marcado, não apagado',
  f"(select count(*)=1 from locacao_documentos where locacao_id=ensaio.id(303) and item='{C1}' and removido_em is not null)")

# --- Nada some: troca de garantia e documentação completa
t('nada some: documento já anexado do item da caução segue em locacao_documentos',
  f"(select count(*)=1 from locacao_documentos where locacao_id=ensaio.id(306) and item='{C2}' and removido_em is null)")
t('nada some: esse item não é cobrado na Documentação',
  f"(select not (locacao_docs_faltando(l) && array['{C1}','{C2}']) from locacoes l where l.id=ensaio.id(306))")
t('completa: sem os 2 itens, a data da documentação completa é gravada',
  "(select docs_completos_em is not null from locacoes where id=ensaio.id(307))")
t('completa: um evento de documentação completa',
  "(select count(*)=1 from locacao_eventos where locacao_id=ensaio.id(307) and descricao like 'Documentação completa%')")

(HERE / 'catalogo.txt').write_text('\n'.join(l for l, _ in T) + '\n')

PRE = """-- Locação · caução no Pós-assinatura (t_1700b91e). Gerado por gerar.py; protocolo kit v3.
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
  values(ensaio.id(101),ensaio.id(306),'%s',ensaio.id(101)||'/'||ensaio.id(306)||'/antigo.pdf','antigo.pdf');
-- 307: todos os itens obrigatórios do checklist atual entregues (os 2 da caução não existem mais nele)
insert into locacao_documentos(organization_id,locacao_id,item,storage_path,nome_arquivo)
  select ensaio.id(101),ensaio.id(307),t.i,ensaio.id(101)||'/'||ensaio.id(307)||'/'||t.n||'.pdf',t.n||'.pdf'
    from locacoes l, unnest(locacao_checklist_l(l)) with ordinality t(i,n)
   where l.id=ensaio.id(307) and not locacao_doc_opcional(t.i);
select locacao_docs_situacao(ensaio.id(307));
reset role;
do $$begin
""" % C2

corpo = ''.join(f"  perform pg_temp.ok({sql}, '{label}');\n  reset role;\n" for label, sql in T)
POS = """end$$;
-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
"""
(HERE / 'suite.sql').write_text(PRE + corpo + POS)
print('TOTAL', len(T))
