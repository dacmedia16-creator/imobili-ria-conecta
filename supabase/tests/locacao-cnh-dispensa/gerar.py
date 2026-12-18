"""Gera suite.sql + catalogo.txt da suíte "CNH dispensa CPF/RG" (t_cf31351f). Dados 100% fictícios.
Rodar da raiz do checkout: python3 -I supabase/tests/locacao-cnh-dispensa/gerar.py
Reaproveita base.py/seed.sql do locacao-ciclo. Protocolo kit v3: 1 rótulo = 1 pg_temp.ok."""
from pathlib import Path

HERE = Path(__file__).resolve().parent
RC = 'RG/CNH do locatário'
CP = 'CPF do locatário'
RGS, CNS = 'RG do locatário', 'CNH do locatário'
T = []  # (rótulo, sql | None, passo)


def t(label, sql):
    assert label not in [x[0] for x in T], label
    assert "'" not in label
    T.append((label, sql, None))


def passo(sql):
    T.append((None, None, sql))


def falta(loc, item):
    return f"(select '{item}' = any(locacao_docs_faltando(l)) from locacoes l where l.id=ensaio.id({loc}))"


def disp(loc, item):
    return f"(select locacao_item_dispensado(l, '{item}') from locacoes l where l.id=ensaio.id({loc}))"


def parte(loc, item, campo):
    return (f"(select i->>'{campo}' from locacoes l, jsonb_array_elements(locacao_partes_json(l)) p, "
            f"jsonb_array_elements(p->'itens') i where l.id=ensaio.id({loc}) and p->>'parte'='locatario' and i->>'item'='{item}')")


def como(n, expr):
    return f"(select pg_temp.err({expr}) from (select ensaio.login({n})) x)"


def marcar(n, doc, v):
    return como(n, f"format('select public.locacao_documento_marcar_cnh(%L,%L)', {doc}, '{v}')")


def doc(loc, item):
    return f"ensaio.docid(ensaio.id({loc}), '{item}')"


def gravar(loc, item, tipo):
    return (f"(select public.locacao_leitura_gravar(ensaio.docid(ensaio.id({loc}),'{item}')::uuid, ensaio.id(3), 'ok', null, "
            f"'{{\"tipo_documento\":\"{tipo}\"}}'::jsonb))")


def e_cnh(loc, item=RC):
    return f"(select e_cnh from locacao_documentos where locacao_id=ensaio.id({loc}) and item='{item}' and removido_em is null)"


def origem(loc, item=RC):
    return f"(select e_cnh_origem from locacao_documentos where locacao_id=ensaio.id({loc}) and item='{item}' and removido_em is null)"


# --- 1) CNH anexada dispensa CPF (combinado)
t('cnh no combinado: o CPF do locatário não é cobrado', f"not {falta(310, CP)}")
t('cnh no combinado: o RG/CNH conta como entregue', f"not {falta(310, RC)}")
t('cnh no combinado: a parte mostra o CPF dispensado por cnh', f"{parte(310, CP, 'dispensado')} = 'cnh'")
t('cnh no combinado: o CPF segue obrigatório e não entregue na parte',
  f"{parte(310, CP, 'obrigatorio')} = 'true' and {parte(310, CP, 'entregue')} = 'false'")
t('cnh no combinado: outro item não é dispensado (renda segue cobrada)', f"{falta(310, 'Comprovante de renda do locatário')}")
t('cnh no combinado: a dispensa não vaza para o CPF do proprietário', f"{disp(310, 'CPF do proprietário')} is null")
t('cnh no combinado: a dispensa não vaza para o RG do fiador', f"{disp(310, 'RG do fiador')} is null")
# --- 2) RG no combinado: CPF continua cobrado
t('rg no combinado: o CPF continua cobrado', falta(311, CP))
t('rg no combinado: o item RG/CNH fica completo', f"not {falta(311, RC)}")
t('rg no combinado: o CPF não aparece dispensado', f"{parte(311, CP, 'dispensado')} is null")
t('sem anexo nenhum: RG/CNH e CPF são cobrados', f"{falta(314, RC)} and {falta(314, CP)}")
t('sem anexo nenhum: nada dispensado', f"{disp(314, CP)} is null")
# --- 3) Remoção volta a cobrar
t('remover a cnh: o CPF volta a ser cobrado', f"{falta(312, CP)}")
t('trocar a cnh por rg (arquivo novo sem marca): o CPF continua cobrado', f"{falta(312, CP)} and {disp(312, CP)} is null")
t('cnh e cpf anexados: nada falta do par', f"not {falta(313, RC)} and not {falta(313, CP)}")
t('cnh e cpf anexados: removendo o CPF, segue dispensado pela cnh', f"not {falta(313, CP)}")
# --- 4) Itens separados (config com RG, CNH e CPF)
passo("create temp table cfg_bak as select organization_id, documentos from locacao_config where organization_id = ensaio.id(101);")
passo("update locacao_config set documentos = jsonb_build_object('locatario', jsonb_build_array('RG do locatário','CNH do locatário','CPF do locatário')) where organization_id = ensaio.id(101);")
t('separados: sem nada, RG, CNH e CPF são cobrados',
  f"{falta(315, RGS)} and {falta(315, CNS)} and {falta(315, CP)}")
t('separados: RG + CPF anexados dispensam a CNH (rg_cpf)', f"{disp(316, CNS)} = 'rg_cpf'")
t('separados: RG + CPF anexados, a CNH não é cobrada', f"not {falta(316, CNS)}")
t('separados: RG + CPF anexados, a parte mostra a CNH dispensada por rg_cpf', f"{parte(316, CNS, 'dispensado')} = 'rg_cpf'")
t('separados: só o RG anexado, a CNH segue cobrada', f"{falta(317, CNS)} and {disp(317, CNS)} is null")
t('separados: só o CPF anexado, a CNH segue cobrada', f"{falta(318, CNS)} and {disp(318, CNS)} is null")
t('separados: CNH anexada dispensa CPF e RG', f"{disp(319, CP)} = 'cnh' and {disp(319, RGS)} = 'cnh'")
t('separados: CNH anexada, CPF e RG não são cobrados', f"not {falta(319, CP)} and not {falta(319, RGS)}")
t('separados: CNH anexada, a CNH está entregue', f"not {falta(319, CNS)}")
t('separados: removendo o RG, a CNH volta a ser cobrada', f"{falta(320, CNS)}")
t('separados: RG/CNH combinado sem marca + CPF dispensam a CNH separada', f"{disp(321, CNS)} = 'rg_cpf'")
t('separados: RG/CNH combinado marcado como CNH não dispensa a CNH por rg_cpf', f"{disp(322, CNS)} is null")
passo("update locacao_config c set documentos = b.documentos from cfg_bak b where c.organization_id = b.organization_id;")
# --- 5) Marcação manual
t('marcar: corretor da locação marca como CNH', f"{marcar(3, doc(311, RC), 'true')} is null")
t('marcar: ficou e_cnh com origem manual', f"{e_cnh(311)} and {origem(311)} = 'manual'")
t('marcar: com a marca, o CPF passa a ser dispensado', f"not {falta(311, CP)} and {disp(311, CP)} = 'cnh'")
t('marcar: desmarcar é aceito', f"{marcar(3, doc(311, RC), 'false')} is null")
t('marcar: desmarcado, e_cnh falso', f"not {e_cnh(311)}")
t('marcar: desmarcado, o CPF volta a ser cobrado', falta(311, CP))
t('marcar: desmarcado, nada dispensado', f"{disp(311, CP)} is null")
t('marcar: o evento do histórico tem só o nome do item',
  f"(select count(*)>=1 from locacao_eventos where locacao_id=ensaio.id(311) and descricao like 'Documento marcado como%{RC}')")
t('marcar: administrador também marca', f"{marcar(1, doc(311, RC), 'true')} is null")
t('marcar: marcado pelo administrador, e_cnh verdadeiro', e_cnh(311))
t('marcar: outro corretor (ator 8) não marca (42501)', f"{marcar(8, doc(311, RC), 'false')} = '42501'")
t('marcar: sem login não marca (42501)', f"{marcar(18, doc(311, RC), 'false')} = '42501'")
t('marcar: outra imobiliária (ator 17) não marca', f"{marcar(17, doc(311, RC), 'false')} is not null")
t('marcar: os negados não mudaram nada', f"{e_cnh(311)}")
t('marcar: só o item RG/CNH pode ser marcado (22023)', f"{marcar(3, doc(313, CP), 'true')} = '22023'")
t('marcar: valor nulo é recusado (22023)',
  como(3, f"format('select public.locacao_documento_marcar_cnh(%L,null)', {doc(311, RC)})") + " = '22023'")
t('marcar: etapa errada é recusada (22023)', f"{marcar(3, doc(323, RC), 'true')} = '22023'")
t('marcar: o navegador sem login não executa a função (ACL)',
  "not has_function_privilege('anon','public.locacao_documento_marcar_cnh(uuid,boolean)','execute') and has_function_privilege('authenticated','public.locacao_documento_marcar_cnh(uuid,boolean)','execute')")
t('regra: a função da regra não é executável pelo navegador',
  "not has_function_privilege('authenticated','public.locacao_item_dispensado(public.locacoes,text)','execute') and not has_function_privilege('anon','public.locacao_item_dispensado(public.locacoes,text)','execute')")
# --- 6) IA
passo(f"perform {gravar(324, RC, 'cnh')};")
t('ia: leitura com tipo cnh marca o anexo como CNH', f"{e_cnh(324)} and {origem(324)} = 'ia'")
t('ia: com cnh lida, o CPF é dispensado', f"not {falta(324, CP)}")
passo(f"perform {gravar(324, RC, 'rg')};")
t('ia: nova leitura com tipo rg desmarca (origem ia)', f"not {e_cnh(324)} and {origem(324)} = 'ia'")
t('ia: com rg lido, o CPF volta a ser cobrado', falta(324, CP))
t('ia: corretor marca à mão como CNH antes da leitura', f"{marcar(3, doc(325, RC), 'true')} is null")
passo(f"perform {gravar(325, RC, 'rg')};")
t('ia: manual vence a ia (marcado à mão, ia diz rg, segue CNH)', f"{e_cnh(325)} and {origem(325)} = 'manual'")
passo(f"perform {gravar(311, RC, 'passaporte')};")
t('ia: tipo inválido é ignorado', e_cnh(311))
passo(f"perform {gravar(313, CP, 'cnh')};")
t('ia: tipo cnh em item que não é RG/CNH não marca nada', f"not {e_cnh(313, CP)}")
t('ia: a função de gravar leitura segue fechada ao navegador',
  "not has_function_privilege('authenticated','public.locacao_leitura_gravar(uuid,uuid,text,text,jsonb)','execute') and not has_function_privilege('anon','public.locacao_leitura_gravar(uuid,uuid,text,text,jsonb)','execute')")
# --- 7) Detalhe, trava e data
t('detalhe: o documento traz e_cnh e a origem',
  "(select d->>'e_cnh' = 'true' and d->>'e_cnh_origem' = 'manual' from (select ensaio.login(3)) x, jsonb_array_elements(public.locacao_detalhe(ensaio.id(325))->'documentos') d where d->>'item'='RG/CNH do locatário')")
t('detalhe: faltando do detalhe não traz o CPF dispensado',
  "(select not (public.locacao_detalhe(ensaio.id(325))->'faltando' ? 'CPF do locatário') from (select ensaio.login(3)) x)")
t('trava: enviar com CNH e sem CPF não é barrado pelo CPF',
  "(select not ('CPF do locatário' = any(locacao_docs_faltando(l))) from locacoes l where l.id=ensaio.id(326))")
t('data: com CNH anexada e os demais itens, a documentação fica completa', "(select docs_completos_em is not null from locacoes where id=ensaio.id(326))")
t('data: remover a CNH é aceito', "(select pg_temp.err(format('select public.locacao_documento_remover(%L)', ensaio.docid(ensaio.id(326), 'RG/CNH do locatário'))) from (select ensaio.login(3)) x) is null")
t('data: removida a CNH, a documentação volta a ficar incompleta', "(select docs_completos_em is null from locacoes where id=ensaio.id(326))")
t('nada some: o arquivo da CNH removida fica marcado, não apagado',
  "(select count(*)=1 from locacao_documentos where locacao_id=ensaio.id(326) and item='RG/CNH do locatário' and removido_em is not null)")
t('legado: anexo criado sem a marca nasce com e_cnh falso e sem origem (nada inferido)',
  "(select not e_cnh and e_cnh_origem is null from locacao_documentos where locacao_id=ensaio.id(317) and item='RG do locatário')")
t('legado: a coluna e_cnh é obrigatória com padrão falso',
  "(select is_nullable='NO' and column_default='false' from information_schema.columns where table_schema='public' and table_name='locacao_documentos' and column_name='e_cnh')")

PRE = """-- Locação · CNH dispensa CPF/RG (t_cf31351f). Gerado por gerar.py; protocolo kit v3.
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text), pg_temp.err(text) TO authenticated, anon;
create function ensaio.docid(l uuid, i text) returns text language sql security definer as $f$
  select id::text from public.locacao_documentos where locacao_id=l and item=i and removido_em is null limit 1 $f$;
grant execute on function ensaio.docid(uuid,text) to authenticated, anon;
create function ensaio.anexo(l int, i text, cnh boolean default false) returns void language sql as $f$
  insert into public.locacao_documentos(organization_id,locacao_id,item,storage_path,nome_arquivo,e_cnh)
  values (ensaio.id(101), ensaio.id(l), i, ensaio.id(101)||'/'||ensaio.id(l)||'/'||gen_random_uuid()||'.pdf', 'arquivo.pdf', cnh) $f$;
insert into locacoes(id,organization_id,corretor_id,imovel_tipo) select ensaio.id(x),ensaio.id(101),ensaio.id(3),'casa' from generate_series(310,326)x;
update locacoes set garantia='seguro_fianca', etapa='documentacao' where id in (select ensaio.id(x) from generate_series(310,326)x where x<>323);
update locacoes set garantia='seguro_fianca', etapa='pos_assinatura' where id=ensaio.id(323);
select ensaio.anexo(310,'RG/CNH do locatário',true);
select ensaio.anexo(311,'RG/CNH do locatário',false);
select ensaio.anexo(312,'RG/CNH do locatário',true);
update locacao_documentos set removido_em=now() where locacao_id=ensaio.id(312);
select ensaio.anexo(312,'RG/CNH do locatário',false);
select ensaio.anexo(313,'RG/CNH do locatário',true);
select ensaio.anexo(313,'CPF do locatário');
select ensaio.anexo(316,'RG do locatário'); select ensaio.anexo(316,'CPF do locatário');
select ensaio.anexo(317,'RG do locatário');
select ensaio.anexo(318,'CPF do locatário');
select ensaio.anexo(319,'CNH do locatário');
select ensaio.anexo(320,'RG do locatário'); select ensaio.anexo(320,'CPF do locatário');
update locacao_documentos set removido_em=now() where locacao_id=ensaio.id(320) and item='RG do locatário';
select ensaio.anexo(321,'RG/CNH do locatário',false); select ensaio.anexo(321,'CPF do locatário');
select ensaio.anexo(322,'RG/CNH do locatário',true); select ensaio.anexo(322,'CPF do locatário');
select ensaio.anexo(323,'RG/CNH do locatário',false);
select ensaio.anexo(324,'RG/CNH do locatário',false);
select ensaio.anexo(325,'RG/CNH do locatário',false);
-- 326: todos os itens obrigatórios do checklist entregues, menos o CPF (a CNH dispensa)
select ensaio.anexo(326, t.i, t.i = 'RG/CNH do locatário') from locacoes l, unnest(locacao_checklist_l(l)) t(i)
 where l.id=ensaio.id(326) and not locacao_doc_opcional(t.i) and t.i <> 'CPF do locatário';
select locacao_docs_situacao(ensaio.id(326));
reset role;
do $$begin
"""
corpo = ''
for label, sql, p in T:
    corpo += f"  {p}\n  reset role;\n" if p else f"  perform pg_temp.ok({sql}, '{label}');\n  reset role;\n"
POS = """end$$;
-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
"""
(HERE / 'suite.sql').write_text(PRE + corpo + POS)
(HERE / 'catalogo.txt').write_text('\n'.join(l for l, _, p in T if l) + '\n')
print('TOTAL', len([1 for l, _, p in T if l]))
