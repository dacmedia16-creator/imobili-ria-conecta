"""Gera suite.sql + catalogo.txt da suíte "Comprovante de estado civil" (t_23222cf1). Dados 100% fictícios.
Rodar da raiz do checkout: python3 -I supabase/tests/locacao-comprovante-estado-civil/gerar.py
Reaproveita base.py/seed.sql do locacao-ciclo. Protocolo kit v3: 1 rótulo = 1 pg_temp.ok."""
from pathlib import Path

HERE = Path(__file__).resolve().parent
LOC = 'Comprovante de estado civil do locatário'
PROP = 'Comprovante de estado civil do proprietário'
FIA = 'Comprovante de estado civil do fiador'
OLD = 'Certidão de casamento do fiador (se casado)'
T = []


def t(label, sql):
    assert label not in [x[0] for x in T], label
    assert "'" not in label
    T.append((label, sql))


def passo(sql):
    T.append((None, sql))


def falta(loc, item):
    return f"(select '{item}' = any(locacao_docs_faltando(l)) from locacoes l where l.id=ensaio.id({loc}))"


def lista(loc, item):
    return f"(select '{item}' = any(locacao_checklist_l(l)) from locacoes l where l.id=ensaio.id({loc}))"


def parte(loc, item, campo):
    return (f"(select i->>'{campo}' from locacoes l, jsonb_array_elements(locacao_partes_json(l)) p, "
            f"jsonb_array_elements(p->'itens') i where l.id=ensaio.id({loc}) and i->>'item'='{item}')")


def grupo(org, g, item):
    return f"(select '{item}' = any(locacao_docs_grupo(ensaio.id({org}), '{g}')))"


def cfg(org, g, item):
    return f"(select documentos->'{g}' ? '{item}' from locacao_config where organization_id=ensaio.id({org}))"


def pos(org, g, item):
    return (f"(select ord from locacao_config c, jsonb_array_elements_text(c.documentos->'{g}') with ordinality e(v, ord) "
            f"where c.organization_id=ensaio.id({org}) and v='{item}')")


def como(n, expr):
    return f"(select pg_temp.err({expr}) from (select ensaio.login({n})) x)"


# 330: fiador PF, locatário PF, proprietário PF, sem anexo. 331: fiador PJ. 332: locatário e proprietário PJ.
# 333: anexo antigo (se casado). 334: anexa o novo. 335: outra imobiliária com lista personalizada.
t('pf: o locatário PF tem o comprovante no checklist', lista(330, LOC))
t('pf: o proprietário PF tem o comprovante no checklist', lista(330, PROP))
t('pf: o fiador PF tem o comprovante no checklist', lista(330, FIA))
t('pf: o item antigo do fiador não está mais no checklist', f"not {lista(330, OLD)}")
t('pf: o comprovante é obrigatório (não é opcional) nas 3 partes',
  f"not locacao_doc_opcional('{LOC}') and not locacao_doc_opcional('{PROP}') and not locacao_doc_opcional('{FIA}')")
t('pf: sem anexo, falta nas 3 partes', f"{falta(330, LOC)} and {falta(330, PROP)} and {falta(330, FIA)}")
t('pf: a parte mostra o comprovante obrigatório e não entregue',
  f"{parte(330, FIA, 'obrigatorio')} = 'true' and {parte(330, FIA, 'entregue')} = 'false'")
t('pj: o fiador PJ não tem o comprovante no checklist', f"not {lista(331, FIA)} and {lista(331, LOC)}")
t('pj: o fiador PJ não tem falta do comprovante', f"not {falta(331, FIA)}")
t('pj: locatário e proprietário PJ não têm o comprovante',
  f"not {lista(332, LOC)} and not {lista(332, PROP)} and not {falta(332, LOC)} and not {falta(332, PROP)}")
t('pj: o link do locatário PJ não mostra o comprovante', f"not {grupo(101, 'locatario_pj', LOC)}")
t('pj: o link do proprietário PJ não mostra o comprovante', f"not {grupo(101, 'proprietario_pj', PROP)}")
t('pj: o link do fiador PJ não mostra o comprovante', f"not {grupo(101, 'fiador_pj', FIA)}")
t('link: o locatário PF vê o próprio item', grupo(101, 'locatario', LOC))
t('link: o locatário PF não vê o item das outras partes', f"not {grupo(101, 'locatario', PROP)} and not {grupo(101, 'locatario', FIA)}")
t('link: o proprietário PF vê só o próprio item', f"{grupo(101, 'proprietario', PROP)} and not {grupo(101, 'proprietario', LOC)} and not {grupo(101, 'proprietario', FIA)}")
t('link: o fiador PF vê só o próprio item', f"{grupo(101, 'fiador', FIA)} and not {grupo(101, 'fiador', LOC)} and not {grupo(101, 'fiador', PROP)}")
t('link: o fiador PF não vê mais o item antigo', f"not {grupo(101, 'fiador', OLD)}")
# anexo antigo vale
t('antigo: anexo no nome antigo conta como entregue (não falta)', f"not {falta(333, FIA)}")
t('antigo: a parte mostra o comprovante entregue pelo anexo antigo', f"{parte(333, FIA, 'entregue')} = 'true'")
t('antigo: o anexo antigo não é apagado nem arquivado',
  "(select count(*)=1 from locacao_documentos where locacao_id=ensaio.id(333) and item='" + OLD + "' and removido_em is null and arquivado_troca_id is null)")
t('antigo: o anexo antigo do fiador não vale para o locatário', f"{falta(333, LOC)} and {falta(333, PROP)}")
t('antigo: o link do fiador mostra o comprovante como enviado',
  f"(select count(*)=1 from locacoes l where l.id=ensaio.id(333) and public.locacao_item_equiv('{FIA}') @> ARRAY['{OLD}'])")
# link REAL (locacao_link_ler) na locação 333: anexo antigo do fiador, nenhum do locatário
passo("insert into public.locacao_link_modos(locacao_id, organization_id, modo) values (ensaio.id(333), ensaio.id(101), 'cliente');"
      " insert into public.locacao_links(locacao_id, organization_id, parte, token_hash, expira_em) select ensaio.id(333), ensaio.id(101), p.parte,"
      " encode(extensions.digest(repeat(p.c, 64), 'sha256'), 'hex'), now() + interval '1 day' from (values ('fiador','a'),('locatario','b')) p(parte, c);")


def lido(c, item):
    return (f"(select i->>'enviado' from jsonb_array_elements(public.locacao_link_ler(repeat('{c}', 64), repeat('1', 64))->'itens') i "
            f"where i->>'item'='{item}')")


t('antigo: o link do fiador (locacao_link_ler) volta o comprovante com enviado=true pelo anexo antigo', f"{lido('a', FIA)} = 'true'")
t('antigo: o link do locatário da mesma locação volta o comprovante do locatário com enviado=false', f"{lido('b', LOC)} = 'false'")
t('antigo: o link do locatário não traz o item do fiador', f"{lido('b', FIA)} is null")
t('antigo: o link do fiador não traz mais o nome antigo', f"{lido('a', OLD)} is null")
# falta some ao anexar
t('anexar: com o comprovante novo anexado, não falta', f"not {falta(334, FIA)}")
t('anexar: a parte mostra entregue', f"{parte(334, FIA, 'entregue')} = 'true'")
t('anexar: só o item anexado deixa de faltar (locatário e proprietário seguem cobrados)', f"{falta(334, LOC)} and {falta(334, PROP)}")
t('anexar: o número de itens faltando é o mesmo no checklist e na parte',
  "(select cardinality(locacao_docs_faltando(l)) = (select count(*) from jsonb_array_elements(locacao_partes_json(l)) p, jsonb_array_elements(p->'itens') i "
  "where (i->>'obrigatorio')::bool and not (i->>'entregue')::bool and i->>'dispensado' is null) from locacoes l where l.id=ensaio.id(330))")
passo(f"update locacao_documentos set removido_em=now() where locacao_id=ensaio.id(334) and item='{FIA}';")
t('anexar: removendo o anexo do fiador volta a faltar', falta(334, FIA))
passo(f"update locacao_documentos set removido_em=now() where locacao_id=ensaio.id(333) and item='{OLD}';")
t('antigo: removendo o anexo antigo volta a faltar', falta(333, FIA))
t('equiv: o comprovante do locatário não tem equivalente antigo', f"public.locacao_item_equiv('{LOC}') = ARRAY['{LOC}']")
# regra antiga
t('regra antiga: (se casado) deixou de existir (doc_conjugal falso)', f"not public.locacao_doc_conjugal('{OLD}')")
t('regra antiga: o comprovante nunca é conjugal', f"not public.locacao_doc_conjugal('{FIA}')")
# listas salvas
t('config: a imobiliária da lista personalizada ganhou o comprovante do locatário', cfg(102, 'locatario', LOC))
t('config: o comprovante do fiador entrou no lugar do item antigo (mesma posição)', f"{pos(102, 'fiador', FIA)} = 2")
t('config: o item antigo saiu da lista do fiador', f"not {cfg(102, 'fiador', OLD)}")
t('config: itens personalizados do locatário foram preservados',
  "(select documentos->'locatario' ?& array['RG/CNH do locatário','Item Exclusivo da Imobiliária'] from locacao_config where organization_id=ensaio.id(102))")
t('config: a ordem dos itens que ela já tinha foi preservada', f"{pos(102, 'locatario', 'Item Exclusivo da Imobiliária')} = 2")
t('config: a lista do proprietário ganhou o comprovante no fim', f"{pos(102, 'proprietario', PROP)} = 2")
t('config: o item do fiador não é duplicado',
  "(select jsonb_array_length(documentos->'fiador') = 2 from locacao_config where organization_id=ensaio.id(102))")
t('config: chaves que a imobiliária tinha fora das 3 listas foram preservadas',
  "(select documentos ? 'caucao' and documentos ? 'fiador_pj' from locacao_config where organization_id=ensaio.id(102))")
t('config: a lista _pj não ganhou o comprovante',
  f"(select not (documentos->'fiador_pj' ? '{FIA}') from locacao_config where organization_id=ensaio.id(102))")
t('config: a imobiliária com lista personalizada vê o comprovante no link do locatário', grupo(102, 'locatario', LOC))
t('config: a imobiliária com lista personalizada mantém o item exclusivo no link', grupo(102, 'locatario', 'Item Exclusivo da Imobiliária'))
t('config: a lista padrão da base nova traz os 3 comprovantes',
  f"(select (locacao_docs_padrao()->'locatario' ? '{LOC}') and (locacao_docs_padrao()->'proprietario' ? '{PROP}') and (locacao_docs_padrao()->'fiador' ? '{FIA}') and not (locacao_docs_padrao()->'fiador' ? '{OLD}'))")
t('config: a imobiliária da lista padrão (101) migrou junto', f"{cfg(101, 'fiador', FIA)} and not {cfg(101, 'fiador', OLD)}")
t('backup: existe linha de backup por imobiliária com lista', "(select count(*) >= 2 from locacao_config_documentos_bkp_20270530)")
t('backup: o backup guarda a lista original (com o item antigo)',
  f"(select documentos->'fiador' ? '{OLD}' from locacao_config_documentos_bkp_20270530 where organization_id=ensaio.id(102))")
t('backup: o backup não está aberto ao navegador (sem acesso do authenticated)',
  "not has_table_privilege('authenticated','public.locacao_config_documentos_bkp_20270530','select') and not has_table_privilege('anon','public.locacao_config_documentos_bkp_20270530','select')")
# o administrador edita a lista depois: o item continua exigido
t('robustez: se a imobiliária tirar o comprovante da lista PF, o link e o checklist ainda o trazem',
  "(select pg_temp.err(format('update locacao_config set documentos = documentos || jsonb_build_object(%L, %L::jsonb) where organization_id=%L', 'proprietario', '[\"Outro\"]', ensaio.id(102))) is null)"
  f" and {grupo(102, 'proprietario', PROP)}")
# permissões (matriz): quem lê o link e o checklist continuam sem acesso direto
for fn, args in [('locacao_docs_faltando', 'public.locacoes'), ('locacao_partes_json', 'public.locacoes'),
                 ('locacao_docs_grupo', 'uuid,text'), ('locacao_docs_padrao', ''), ('locacao_doc_conjugal', 'text'),
                 ('locacao_comprovante_item', 'text'), ('locacao_comprovantes_ec', ''), ('locacao_item_equiv', 'text')]:
    t(f'acl: {fn} fechada ao navegador sem login e ao autenticado (sem GRANT novo)',
      f"not has_function_privilege('anon','public.{fn}({args})','execute') and not has_function_privilege('authenticated','public.{fn}({args})','execute')")
t('acl: o link continua executável pelo navegador como antes (locacao_link_ler)',
  "has_function_privilege('anon','public.locacao_link_ler(text,text)','execute') = has_function_privilege('authenticated','public.locacao_link_ler(text,text)','execute')")
t('acl: o navegador sem login não lê o detalhe da locação (42501)',
  como(18, "format('select public.locacao_detalhe(%L)', ensaio.id(330))") + " = '42501'")
t('acl: outra imobiliária (ator 17) não lê o detalhe da locação 330',
  como(17, "format('select public.locacao_detalhe(%L)', ensaio.id(330))") + " is not null")
t('acl: o corretor da locação lê o detalhe com o comprovante na lista',
  f"(select (public.locacao_detalhe(ensaio.id(330))::text like '%{FIA}%') from (select ensaio.login(3)) x)")
t('acl: o detalhe do corretor mostra o mesmo faltando da função de falta',
  "(select jsonb_array_length(public.locacao_detalhe(ensaio.id(330))->'faltando') = cardinality(locacao_docs_faltando(l)) from (select ensaio.login(3)) x, locacoes l where l.id=ensaio.id(330))")
t('acl: o detalhe de cada imobiliária traz só a lista dela (101 sem o item exclusivo da 102)',
  "(select (public.locacao_detalhe(ensaio.id(335))::text like '%Item Exclusivo da Imobiliária%') from (select ensaio.login(17)) x)"
  " and (select not (public.locacao_detalhe(ensaio.id(330))::text like '%Item Exclusivo da Imobiliária%') from (select ensaio.login(3)) x)")

PRE = """-- Locação · Comprovante de estado civil (t_23222cf1). Gerado por gerar.py; protocolo kit v3.
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text), pg_temp.err(text) TO authenticated, anon;
create function ensaio.anexo(l int, i text) returns void language sql as $f$
  insert into public.locacao_documentos(organization_id,locacao_id,item,storage_path,nome_arquivo)
  values (ensaio.id(101), ensaio.id(l), i, ensaio.id(101)||'/'||ensaio.id(l)||'/'||gen_random_uuid()||'.pdf', 'arquivo.pdf') $f$;
insert into locacoes(id,organization_id,corretor_id,imovel_tipo) select ensaio.id(x),ensaio.id(101),ensaio.id(3),'casa' from generate_series(330,334)x;
insert into locacoes(id,organization_id,corretor_id,imovel_tipo) values (ensaio.id(335),ensaio.id(102),ensaio.id(17),'casa');
update locacoes set garantia='fiador', etapa='documentacao',
  ficha = jsonb_build_object('locatario_pessoa','pf','proprietario_pessoa','pf','fiador_pessoa','pf')
 where id in (select ensaio.id(x) from generate_series(330,335)x);
update locacoes set ficha = ficha || jsonb_build_object('fiador_pessoa','pj') where id = ensaio.id(331);
update locacoes set ficha = ficha || jsonb_build_object('locatario_pessoa','pj','proprietario_pessoa','pj') where id = ensaio.id(332);
select ensaio.anexo(333, 'Certidão de casamento do fiador (se casado)');
select ensaio.anexo(334, 'Comprovante de estado civil do fiador');
reset role;
do $$begin
"""
corpo = ''.join((f"  perform pg_temp.ok({sql}, '{label}');\n  reset role;\n" if label else f"  {sql}\n  reset role;\n") for label, sql in T)
POS = """end$$;
-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
"""
(HERE / 'suite.sql').write_text(PRE + corpo + POS)
(HERE / 'catalogo.txt').write_text('\n'.join(l for l, _ in T if l) + '\n')
print('TOTAL', len([1 for l, _ in T if l]))
