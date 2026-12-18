"""Gera suite.sql e catalogo.txt da suíte de dados bancários da Locação (t_d4dc2208). Rodar: python3 gerar.py"""
from pathlib import Path

HERE = Path(__file__).resolve().parent
# Quem a função locacao_pode_ver já libera (não ampliamos): 1 admin, 3 corretor da locação, 5 gestora, 6 contratos,
# 7 vistoria, 10 financeiro global, 12/13 gestor e team leader líderes do corretor.
VEEM = {1: 'Administrador', 3: 'Corretor da locação', 5: 'Gestora', 6: 'Contratos', 7: 'Vistoria',
        9: 'Staff (locacao_pode_ver já libera)', 10: 'Financeiro global', 12: 'Gestor líder', 13: 'Team Leader líder'}
NAO = {4: 'Outro corretor da mesma org', 8: 'Corretor da equipe que não é o dono',
       11: 'Financeiro só Locação', 14: 'Gestor não líder', 15: 'TL não líder', 16: 'Jurídico',
       17: 'Administrador de OUTRA organização', 18: 'Sem login (anon)', 19: 'Inativo', 20: 'Módulo desligado'}
VALIDO = '{"titular":"Teste Fictício","documento":"123.456.789-09","pix_tipo":"cpf","pix_chave":"12345678909"}'
ITEM = "'Formulário do proprietário (dados bancários p/ repasse)'"
LOC = 'ensaio.id(301)'

rotulos = []
corpo = []


def t(rotulo, expr):
    rotulos.append(rotulo)
    corpo.append(f"  perform pg_temp.ok({expr}, '{rotulo}');")


def como(n):
    return f"perform ensaio.login({n});"


# --- estado inicial (como dono do banco): item faltando, tabela vazia
t('base: item aparece no checklist e falta', f"(select {ITEM} = any(locacao_docs_faltando(l)) from locacoes l where l.id={LOC})")
t('base: sem linha de dados bancários', "(select count(*)=0 from locacao_dados_bancarios)")

# --- matriz vê / não vê (ver e salvar)
for n, nome in VEEM.items():
    t(f'ver: {nome} (ator {n}) pode', f"""(select pg_temp.err('select public.locacao_dados_bancarios_ver(''' || {LOC} || ''')') is null from (select ensaio.login({n})) x)""")
    corpo.append("  reset role;")
    t(f'salvar: {nome} (ator {n}) pode', f"""(select pg_temp.err('select public.locacao_dados_bancarios_salvar(''' || {LOC} || ''',''{VALIDO}'')') is null from (select ensaio.login({n})) x)""")
    corpo.append("  reset role;")
for n, nome in NAO.items():
    t(f'ver: {nome} (ator {n}) NÃO pode', f"""(select pg_temp.err('select public.locacao_dados_bancarios_ver(''' || {LOC} || ''')') in ('42501','42883') from (select ensaio.login({n})) x)""")
    corpo.append("  reset role;")
    t(f'salvar: {nome} (ator {n}) NÃO pode', f"""(select pg_temp.err('select public.locacao_dados_bancarios_salvar(''' || {LOC} || ''',''{VALIDO}'')') in ('42501','42883') from (select ensaio.login({n})) x)""")
    corpo.append("  reset role;")

# --- efeito ausente: negados não gravaram; ver devolve o que o corretor salvou, e nunca a outros
t('efeito: negado não alterou o registro salvo', "(select count(*)=1 and min(titular)='Teste Fictício' and min(documento)='12345678909' from locacao_dados_bancarios)")
corpo.append(como(3))
t('ver: dono recebe o que salvou', f"(public.locacao_dados_bancarios_ver({LOC})->>'titular' = 'Teste Fictício' and public.locacao_dados_bancarios_ver({LOC})->>'documento'='12345678909')")
corpo.append("  reset role;")
t('ver: locação sem dados devolve nulo', f"(select ensaio.login(3) is not null) and public.locacao_dados_bancarios_ver(ensaio.id(302)) is null")
corpo.append("  reset role;")
t('outra locação: corretor de outra locação (ator 4) não vê', "(select pg_temp.err('select public.locacao_dados_bancarios_ver(ensaio.id(301))') is not null from (select ensaio.login(4)) x)")
corpo.append("  reset role;")

# --- validação (mesma regra da tela)
casos = [
    ('sem titular', '{"documento":"12345678909","pix_tipo":"cpf","pix_chave":"1"}'),
    ('sem CPF/CNPJ', '{"titular":"A","pix_tipo":"cpf","pix_chave":"1"}'),
    ('CPF/CNPJ com 12 dígitos', '{"titular":"A","documento":"123456789012","pix_tipo":"cpf","pix_chave":"1"}'),
    ('sem PIX nem conta', '{"titular":"A","documento":"12345678909"}'),
    ('PIX sem tipo', '{"titular":"A","documento":"12345678909","pix_chave":"1"}'),
    ('banco sem conta', '{"titular":"A","documento":"12345678909","banco":"341","agencia":"1"}'),
    ('campo desconhecido', '{"titular":"A","documento":"12345678909","pix_tipo":"cpf","pix_chave":"1","x":"y"}'),
    ('tipo de conta inválido', '{"titular":"A","documento":"12345678909","banco":"1","agencia":"1","conta":"1","tipo_conta":"x"}'),
    ('e-mail PIX inválido', '{"titular":"A","documento":"12345678909","pix_tipo":"email","pix_chave":"nao-e-email"}'),
]
for nome, js in casos:
    t(f'validação: {nome} é recusado (22023)', f"""(select pg_temp.err('select public.locacao_dados_bancarios_salvar(''' || {LOC} || ''',''{js}'')')='22023' from (select ensaio.login(3)) x)""")
    corpo.append("  reset role;")
t('validação: recusa não alterou o registro', "(select count(*)=1 and min(titular)='Teste Fictício' from locacao_dados_bancarios)")
t('validação: CNPJ de 14 dígitos com banco+agência+conta é aceito', f"""(select pg_temp.err('select public.locacao_dados_bancarios_salvar(''' || {LOC} || ''',''{{"titular":"Empresa Teste","documento":"12.345.678/0001-95","tipo_conta":"poupanca","banco":"341 - Itaú","agencia":"1234","conta":"56789-0"}}'')') is null from (select ensaio.login(3)) x)""")
corpo.append("  reset role;")
t('salvar de novo substitui (1 linha por locação)', "(select count(*)=1 and min(tipo_conta)='poupanca' and min(pix_chave) is null and min(documento)='12345678000195' from locacao_dados_bancarios)")

# --- tabela fechada e eventos sem valores
t('tabela: RLS ligado', "(select relrowsecurity from pg_class where oid='public.locacao_dados_bancarios'::regclass)")
t('tabela: authenticated e anon sem acesso direto', "(not has_table_privilege('authenticated','public.locacao_dados_bancarios','select,insert,update,delete') and not has_table_privilege('anon','public.locacao_dados_bancarios','select,insert,update,delete'))")
corpo.append(como(3))
t('tabela: select direto negado (42501)', "pg_temp.err('select * from public.locacao_dados_bancarios')='42501'")
corpo.append("  reset role;")
t('rpc: anon sem EXECUTE em ver/salvar', "(not has_function_privilege('anon','public.locacao_dados_bancarios_ver(uuid)','execute') and not has_function_privilege('anon','public.locacao_dados_bancarios_salvar(uuid,jsonb)','execute'))")
t('rpc: auxiliares internos sem EXECUTE para authenticated', "(not has_function_privilege('authenticated','public.locacao_dados_bancarios_ok(public.locacoes)','execute') and not has_function_privilege('authenticated','public.locacao_item_dados_bancarios()','execute'))")
t('rpc: SECURITY DEFINER com search_path vazio', "(select count(*)=2 and bool_and(prosecdef) and bool_and(proconfig=array['search_path=\"\"']) from pg_proc where oid in ('public.locacao_dados_bancarios_ver(uuid)'::regprocedure,'public.locacao_dados_bancarios_salvar(uuid,jsonb)'::regprocedure))")
t('evento: só o texto fixo, sem valores', f"(select count(*)>=1 and bool_and(descricao='Dados bancários atualizados') from locacao_eventos where locacao_id={LOC} and descricao ilike '%bancári%') and not exists(select 1 from locacao_eventos where descricao like '%12345678%' or descricao like '%Teste Fictício%')")
t('link do cliente: nenhuma outra função lê a tabela', "(select count(*)=0 from pg_proc where pronamespace='public'::regnamespace and prosrc ~* 'public[.]locacao_dados_bancarios([^_a-z]|$)' and proname not in ('locacao_dados_bancarios_ver','locacao_dados_bancarios_salvar','locacao_dados_bancarios_ok','locacao_docs_completos_em'))")
t('link do cliente: anon não executa leitura de dados bancários', "(not has_function_privilege('anon','public.locacao_dados_bancarios_ver(uuid)','execute'))")

# --- checklist: entregue por dados OU por arquivo
t('faltando: com dados salvos o item não falta', f"(select not ({ITEM} = any(locacao_docs_faltando(l))) from locacoes l where l.id={LOC})")
t('partes_json: item entregue por dados', f"(select bool_or((i->>'entregue')::boolean) from locacoes l, jsonb_array_elements(locacao_partes_json(l)) p, jsonb_array_elements(p->'itens') i where l.id={LOC} and i->>'item'={ITEM})")
t('faltando: outra locação sem dados continua faltando', f"(select {ITEM} = any(locacao_docs_faltando(l)) from locacoes l where l.id=ensaio.id(302))")
corpo.append(f"""  insert into locacao_documentos(organization_id,locacao_id,item,storage_path,nome_arquivo)
    values(ensaio.id(101),ensaio.id(302),{ITEM},ensaio.id(101)||'/'||ensaio.id(302)||'/antigo.pdf','antigo.pdf');""")
t('faltando: arquivo antigo (compatibilidade) conta como entregue', f"(select not ({ITEM} = any(locacao_docs_faltando(l))) from locacoes l where l.id=ensaio.id(302))")
t('partes_json: item entregue por arquivo', f"(select bool_or((i->>'entregue')::boolean) from locacoes l, jsonb_array_elements(locacao_partes_json(l)) p, jsonb_array_elements(p->'itens') i where l.id=ensaio.id(302) and i->>'item'={ITEM})")
corpo.append("  update locacao_documentos set removido_em=now() where locacao_id=ensaio.id(302);")
t('faltando: arquivo removido não conta', f"(select {ITEM} = any(locacao_docs_faltando(l)) from locacoes l where l.id=ensaio.id(302))")
t('partes_json: arquivo removido não conta como entregue', f"(select not coalesce(bool_or((i->>'entregue')::boolean),false) from locacoes l, jsonb_array_elements(locacao_partes_json(l)) p, jsonb_array_elements(p->'itens') i where l.id=ensaio.id(302) and i->>'item'={ITEM})")
t('faltando: dados salvos em OUTRA locação não valem aqui', f"(select {ITEM} = any(locacao_docs_faltando(l)) from locacoes l where l.id=ensaio.id(303))")

# --- "documentação completa": anexa tudo menos o formulário; salvar os dados grava a data e UM evento
corpo.append(f"""  insert into locacao_documentos(organization_id,locacao_id,item,storage_path,nome_arquivo)
    select ensaio.id(101),ensaio.id(307),t.i,ensaio.id(101)||'/'||ensaio.id(307)||'/'||t.n||'.pdf',t.n||'.pdf'
      from locacoes l, unnest(locacao_checklist_l(l)) with ordinality t(i,n)
     where l.id=ensaio.id(307) and not locacao_doc_opcional(t.i) and t.i<>{ITEM};
  perform locacao_docs_situacao(ensaio.id(307));""")
t('completa: só falta o formulário e a data ainda é nula', f"(select locacao_docs_faltando(l)=array[{ITEM}] and l.docs_completos_em is null from locacoes l where l.id=ensaio.id(307))")
t('completa: salvar os dados como corretor da locação é aceito', f"""(select pg_temp.err('select public.locacao_dados_bancarios_salvar(''' || ensaio.id(307) || ''',''{VALIDO}'')') is null from (select ensaio.login(3)) x)""")
corpo.append("  reset role;")
t('completa: docs_completos_em deixou de ser nulo', "(select docs_completos_em is not null from locacoes where id=ensaio.id(307))")
t('completa: existe 1 evento de documentação completa', "(select count(*)=1 from locacao_eventos where locacao_id=ensaio.id(307) and descricao like 'Documentação completa%')")
t('completa: a data é a do formulário (último a ser entregue)', "(select l.docs_completos_em = b.atualizado_em from locacoes l join locacao_dados_bancarios b on b.locacao_id=l.id where l.id=ensaio.id(307))")

suite = f"""-- Locação · dados bancários do proprietário (t_d4dc2208). Gerado por gerar.py; protocolo kit v3.
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated, anon;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text), pg_temp.err(text) TO authenticated, anon;
do $$begin
{chr(10).join(corpo)}
end$$;
-- Relatório (não mude): só nome, ok/FALHA e contagem.
SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA' END || ' ' || msg FROM r;
SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;
"""
(HERE / 'suite.sql').write_text(suite)
(HERE / 'catalogo.txt').write_text('\n'.join(rotulos) + '\n')
assert len(set(rotulos)) == len(rotulos)
print(len(rotulos))
