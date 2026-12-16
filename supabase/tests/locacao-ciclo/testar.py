"""Teste destrutivo somente no contêiner novo, sem rede. Rodar da raiz do checkout."""
import json
import os
from pathlib import Path
import re
import secrets
import select
import subprocess as sp
import sys
import time

HERE = Path(__file__).resolve().parent
MIG = (HERE.parents[1]/'migrations/20270430120000_locacao_ciclo.sql').read_text()
RB = (HERE.parents[2]/'docs/sql/rollback/20270430120000_locacao_ciclo.rollback.sql').read_text()
KIT = '/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes/runner-sql.sh'
IMAGE = 'public.ecr.aws/supabase/postgres:17.6.1.165'
card = os.environ['HERMES_KANBAN_TASK']
if not re.fullmatch(r't_[a-f0-9]{8}', card) or not __debug__:
    raise SystemExit('Cartão/ambiente inválido')
nonce = secrets.token_hex(8)


def docker(*args):
    return sp.check_output(['docker', *args], text=True,timeout=45).strip()


def psql(db='postgres', user='postgres'):
    return ['docker','exec','-i',cid,'psql','-XqAt','-v','ON_ERROR_STOP=1','-U',user,'-d',db]


def sql(q,db='postgres',user='postgres'):
    result=sp.run(psql(db,user),input='\\set VERBOSITY verbose\nset client_min_messages=warning;\n'+q+'\n',text=True,capture_output=True,timeout=45)
    if result.returncode or result.stderr:
        # Não repetir linhas, argumentos nem mensagens livres do banco.
        raise RuntimeError('SQL: '+str(result.returncode)+' '+str(re.findall(r'(?:line |LINE |ERROR:  |WARNING:  |LOCATION: )([0-9A-Za-z_]+)',result.stderr)[:6]))
    return result.stdout.strip()


def check(q,db='postgres'):
    assert sql('select ('+q+');',db)=='t', 'oráculo de estado'


def dispute(first,second,expected,db):
    # A deixa a transação aberta só depois de confirmar o efeito. B precisa esperar POR A.
    with sp.Popen(psql(db),stdin=sp.PIPE,stdout=sp.PIPE,stderr=sp.PIPE,text=True) as a:
        assert a.stdin and a.stdout
        a.stdin.write("begin;set local application_name='primeira';"+first+"\n\\echo pronta\n")
        a.stdin.flush()
        assert select.select([a.stdout],[],[],8)[0] and a.stdout.readline().strip()=='pronta','primeira operação'
        with sp.Popen(psql(db),stdin=sp.PIPE,stdout=sp.PIPE,stderr=sp.PIPE,text=True) as b:
            assert b.stdin
            b.stdin.write("\\set VERBOSITY sqlstate\nbegin;set local application_name='segunda';"+second+'\ncommit;\n')
            b.stdin.flush()
            try:
                until=time.monotonic()+3
                while sql("""select exists(select from pg_stat_activity b join pg_stat_activity a on a.pid=any(pg_blocking_pids(b.pid))
                   where a.application_name='primeira' and b.application_name='segunda' and b.wait_event_type='Lock');""",db)!='t':
                    assert time.monotonic()<until and b.poll() is None,'sem espera'
            finally:
                out,err=a.communicate('commit;\n',timeout=8)
                assert a.returncode==0 and not out and not err
            out,err=b.communicate(timeout=9)
            assert not out
            if expected:
                assert b.returncode==3 and err.split()==['ERROR:',expected],('perdedor',b.returncode,re.findall(r'\b[0-9A-Z]{5}\b',err)[:2])
            else:
                assert b.returncode==0 and not err


def rollback():
    fp="""select md5(string_agg(pg_get_functiondef(oid)||coalesce(proacl::text,''),'' order by oid)) from pg_proc where pronamespace='public'::regnamespace and proname like 'locacao_%';
    select md5(string_agg(to_jsonb(l)::text,'' order by id)) from locacoes l;
    select md5(string_agg(to_jsonb(e)::text,'' order by id)) from locacao_eventos e;"""
    original=sql(fp)
    legado="""begin;
    insert into locacoes(id,organization_id,corretor_id,imovel_tipo,situacao,etapa)
    values(ensaio.id(308),ensaio.id(101),ensaio.id(3),'condominio','encerrada','aprovacao');
    select ensaio.arquivos(ensaio.id(308)); select ensaio.consultas(ensaio.id(308)); select ensaio.pacote(ensaio.id(308));
    update locacoes set etapa='assinatura' where id=ensaio.id(302);
    select ensaio.login(6); set local request.headers='{}';
    do $$begin if locacao_contratos_acao(ensaio.id(302),'registrar_envio','{"vist_junto":true}')
      is distinct from '{"ok":true,"etapa":"assinatura"}'::jsonb then raise exception 'legado'; end if; end$$; reset role;
    select ensaio.fila_antiga(); select ensaio.convites_legados(); select ensaio.documento_legado(); select ensaio.cadeia_legada(); rollback;"""
    sql(legado)
    sql(MIG)
    check('not exists(select from loc_ciclo.portas)')
    sql(legado)
    print('legado antes/depois: consultas, fila antiga, convites, documento e cadeias preservados, portas desligadas',flush=True)
    snapshot="select md5(string_agg((to_jsonb(f)-'revisao')::text,'' order by loc)) from loc_ciclo.ficha f;"
    before=sql(snapshot)
    assert before and len(original.splitlines())==3
    sql('begin;'+RB+'commit;')
    check("to_regnamespace('loc_ciclo') is null")
    assert sql(fp)==original
    sql(MIG)
    assert sql(snapshot)==before and sql(fp)!=original
    print('aplicar → reverter → reaplicar: catálogo, dados, eventos e classificação conferidos em novas conexões',flush=True)
    write="insert into locacoes(organization_id,corretor_id,imovel_tipo) values(ensaio.id(101),ensaio.id(3),'casa');"
    dispute(RB,write,None,'postgres')
    check("to_regnamespace('loc_ciclo') is null and (select count(*)=8 from locacoes)")
    sql(MIG)
    dispute(write,RB,'55000','postgres')
    check('(select count(*)=9 from loc_ciclo.ficha) and (select count(*)=9 from locacoes)')
    return 2


def save_races():
    # Outra conexão tenta gravar na mesma revisão. Só a primeira recebe a sucessora.
    db='postgres'
    count=0
    for a,b in [('tipo','pre'),('montagem','rascunho_salvar'),('montagem','regerar')]:
        for first,second in ((a,b),(b,a)):
            i=f'ensaio.id({800+count})'
            actor=3 if a=='tipo' else 6
            sql(f"""insert into locacoes(id,organization_id,corretor_id,imovel_tipo,garantia,etapa)
                values({i},ensaio.id(101),ensaio.id(3),'casa','seguro_fianca','{'pre_analise' if actor==3 else 'minuta'}');""")
            if actor==6:
                sql(f"""insert into locacao_documentos(organization_id,locacao_id,item,storage_path,nome_arquivo)
                    select l.organization_id,l.id,t,l.organization_id||'/'||l.id||'/'||gen_random_uuid()||'.pdf','teste.pdf'
                    from locacoes l cross join lateral unnest(locacao_docs_faltando(l)) t where l.id={i};""")
            v=sql(f"begin;select ensaio.login({actor});select (locacao_detalhe({i})#>>'{{ciclo,revisao}}')::uuid;commit;")
            assert re.fullmatch('[0-9a-f-]{36}',v)
            def save(name):
                cmd={'tipo':f"locacao_imovel_tipo_definir({i},'condominio')",
                     'pre':f'''locacao_salvar_pre({i},'{{"aluguel":1900}}')''',
                     'montagem':f'''locacao_montagem_salvar({i},'{{"numero":"1"}}')'''}.get(name,
                     f'''locacao_texto_{name}({i},'{{"v":1,"paragrafos":[{{"tipo":"p","trechos":[{{"t":"Teste"}}]}}]}}',0,'seguro_porto',0,'abcdef12','{{}}')''')
                return f"""do $$declare r jsonb;begin perform ensaio.login({actor},'{v}');r:={cmd};reset role;
                    insert into ensaio.sucessoras values({i},(r->>'revisao_ficha')::uuid);end$$;"""
            print('disputa de gravação',first,second,flush=True)
            dispute(save(first),save(second),'42501',db)
            check(f"""exists(select from ensaio.sucessoras join loc_ciclo.ficha using(loc,revisao)
                     where loc={i} and revisao<>'{v}') and
                (select (imovel_tipo='condominio')={first=='tipo'} and (aluguel is not distinct from 1900)={first=='pre'} from locacoes where id={i}) and
                exists(select from locacao_montagem where locacao_id={i})={first=='montagem'} and
                exists(select from locacao_minuta_textos where locacao_id={i})={first in ('regerar','rascunho_salvar')}""")
            count+=1
    return count


def races():
    db='postgres'
    sql('insert into loc_ciclo.portas values(ensaio.id(101),true,true,true,true);',db)
    pairs=[('excluir','enviar'),('link','excluir'),('upload','excluir'),('upload','arquivar'),('decidir','arquivar'),('reabrir','reabrir'),('corrigir','enviar'),('registrar','remover')]
    count=0
    convites=0
    for x,y in pairs:
        for first,second in ((x,y),(y,x)):
            print('disputa',first,second,flush=True)
            i=f'ensaio.id({500+count})'
            sql(f"""begin; insert into locacoes(id,organization_id,corretor_id,imovel_tipo,garantia,candidato,endereco,aluguel,ficha)
            values({i},ensaio.id(101),ensaio.id(3),'casa','seguro_fianca',ensaio.dados()->'candidato','Rua Teste 999',1200,jsonb_set(ensaio.dados()->'ficha','{{imovel_id}}','"CORRIDA"'));
            insert into locacao_eventos(organization_id,locacao_id,etapa,papel,descricao,ator_id) values(ensaio.id(101),{i},'pre_analise','corretor','Pré-análise iniciada',ensaio.id(3));commit;""",db)
            def action(name,other=False):
                v="'"+sql(f'select revisao from loc_ciclo.ficha where loc={i};',db)+"'::uuid"
                if name=='upload':
                    return f"set local role service_role;do $$begin perform locacao_ciclo_servico({i},'upload',{v});end$$;"
                cmd={'enviar':f'locacao_enviar_pre({i})','corrigir':f'''locacao_salvar_pre({i},'{{"aluguel":1900}}')''',
                     'registrar':f"locacao_documento_registrar({i},{item},'{caminho}','novo.pdf')",
                     'remover':f'locacao_documento_remover(ensaio.id({700+count}))',
                     'link':f"locacao_pre_links_emitir({i},'locatario')",'modo':f"locacao_pre_links_modo({i},'cliente')",
                     'cancelar':f"locacao_pre_links_modo({i},'corretor')",
                     'decidir':f'locacao_gestora_decidir({i},true,null)','reprovar':f"locacao_gestora_decidir({i},false,'motivo válido')",
                     'arquivar':f'locacao_arquivar({i},{v},gen_random_uuid())','reabrir':f'locacao_reabrir({i},{v},gen_random_uuid())',
                     'excluir':f"locacao_excluir({i},{v},'true',gen_random_uuid())"}[name]
                actor=5 if name in ('decidir','reprovar') or (name=='reabrir' and other) else 3
                return f"do $$begin perform ensaio.login({actor},{v});perform {cmd};end$$;"
            item=caminho=None
            eventos=0
            if x=='link': sql(action('modo'),db)
            if y=='arquivar' or x in ('reabrir','corrigir','registrar'):
                sql(action('enviar'),db)
            if x=='registrar':
                sql(action('decidir'),db)
                item=sql(f"select quote_literal((locacao_checklist_l(l))[1]) from locacoes l where id={i}")
                caminho=sql(f"select ensaio.id(101)||'/'||{i}||'/'||gen_random_uuid()||'.pdf'")
                sql(f"""insert into locacao_documentos(id,organization_id,locacao_id,item,storage_path,nome_arquivo)
                    values(ensaio.id({700+count}),ensaio.id(101),{i},{item},ensaio.id(101)||'/'||{i}||'/atual.pdf','atual.pdf');
                    insert into storage.objects values('locacao-documentos','{caminho}','{{"mimetype":"application/pdf"}}');""",db)
                sql(action('arquivar'),db);sql(action('reabrir'),db)
                eventos=int(sql(f'select count(*) from locacao_eventos where locacao_id={i}'))
            if x in ('reabrir','corrigir'):
                sql(action('reprovar'),db);sql(action('arquivar'),db)
                if x=='corrigir': sql(action('reabrir'),db)
            dispute(action(first,count%2==1),action(second,count%2==0),'42501',db)
            if x=='registrar':
                check(f"""(select count(*)={eventos+1} from locacao_eventos where locacao_id={i}) and
                    (select (removido_em is null)={first=='registrar'} from locacao_documentos where id=ensaio.id({700+count})) and
                    (select count(*)={int(first=='registrar')} from locacao_documentos where locacao_id={i} and storage_path='{caminho}')""",db)
                count+=1
                continue
            state={'excluir':f'not exists(select from locacoes where id={i}) and exists(select from loc_ciclo.limpezas where loc={i})',
                'link':f'exists(select from locacao_pre_links where locacao_id={i})',
                'enviar':f"exists(select from locacoes where id={i} and etapa='aprovacao' and aluguel=1200)",
                'corrigir':f"exists(select from locacoes where id={i} and etapa='pre_analise' and aluguel=1900)",
                'upload':f'exists(select from loc_ciclo.reservas where loc={i})',
                'arquivar':f'exists(select from loc_ciclo.ficha where loc={i} and arquivada is not null)',
                'decidir':f"exists(select from locacoes where id={i} and etapa='documentacao')",
                'reabrir':f"exists(select from locacoes where id={i} and devolvida and situacao='ativa')"}[first]
            check(state,db)
            notices=int(x in ('reabrir','corrigir'))+int(x=='corrigir' and first=='enviar')
            sent=int(x in ('reabrir','corrigir') or y=='arquivar')+int(first=='enviar')
            check(f"""(select count(*)={notices} from locacao_avisos where locacao_id={i}) and
            (select count(*) filter(where descricao='Pré-análise enviada à gestora')={sent} and
             count(*) filter(where descricao like 'Reaberta na Pré%')={int(x in ('reabrir','corrigir'))} from locacao_eventos where locacao_id={i})""",db)
            count+=1
            if x=='reabrir':
                # Duas abas da mesma revisão após P3: só a primeira escrita deve valer.
                sql(action('modo'),db)
                a,b=('link','cancelar') if convites==0 else ('cancelar','link')
                print('disputa após reabrir',a,b,flush=True)
                dispute(action(a),action(b),'42501',db)
                mode='cliente' if a=='link' else 'corretor'
                check(f"""(select modo='{mode}' from locacao_pre_modos where locacao_id={i}) and
                      (select count(*)={int(a=='link')} from locacao_pre_links where locacao_id={i})""",db)
                convites+=1
    sql("create table ensaio.sucessoras(loc uuid primary key,revisao uuid not null);")
    count+=save_races()
    # Duas intenções válidas para a mesma etapa e revisão; as duas ordens.
    for first,second in [('andamento','envio'),('envio','andamento')]:
        i=f'ensaio.id({850+count})'
        sql(f"""insert into locacoes(id,organization_id,corretor_id,imovel_tipo,etapa)
             values({i},ensaio.id(101),ensaio.id(3),'casa','assinatura');""")
        v=sql(f"begin;select ensaio.login(6);select (locacao_detalhe({i})#>>'{{ciclo,revisao}}')::uuid;commit;")
        assert re.fullmatch('[0-9a-f-]{36}',v)
        def operar(nome):
            cmd={'andamento':f"locacao_andamento_registrar({i},'Registro de teste')",
                 'envio':f"locacao_contratos_acao({i},'registrar_envio',jsonb_build_object('vist_junto',true))"}[nome]
            return f"do $$begin perform ensaio.login(6,'{v}');perform {cmd};end$$;"
        print('disputa operacional',first,second,flush=True)
        dispute(operar(first),operar(second),'42501','postgres')
        check(f"""(select revisao<>'{v}' from loc_ciclo.ficha where loc={i}) and
          (select count(*)=1 from locacao_eventos where locacao_id={i}) and
          (select count(*)={int(first=='andamento')} from locacao_andamentos where locacao_id={i}) and
          (select (assinatura->>'enviado_em' is not null)={first=='envio'} from locacoes where id={i})""")
        count+=1
    # Pós-commit em outras conexões. Recibo não é chave de execução.
    sql("""set role service_role;do $$declare a jsonb;begin a:=locacao_ciclo_servico(null,'limpar',null);
    if a->>'prefixo' is distinct from 'locacao-documentos/'||ensaio.id(101)||'/'||ensaio.id(500)||'/' then raise exception 'prefixo'; end if;
    perform locacao_ciclo_servico(null,'concluida',(a->>'reserva')::uuid);end$$;""",db)
    check("exists(select from loc_ciclo.limpezas where loc=ensaio.id(500) and estado='concluida' and reserva is null)",db)
    sql("""set role service_role;do $$declare a jsonb;begin loop
      a:=locacao_ciclo_servico(null,'limpar',null);exit when a is null;
      perform locacao_ciclo_servico(null,'concluida',(a->>'reserva')::uuid);
    end loop;end$$; reset role;delete from loc_ciclo.portas;""",db)
    assert convites==2
    return count+convites


cid=docker('run','-d','--pull','never','--name','pg-loc-'+card+'-'+nonce,'--memory','1g','--label','max.cartao='+card,'--label','ensaio='+nonce,'--network','none','-e','POSTGRES_HOST_AUTH_METHOD=trust',IMAGE)
assert re.fullmatch('[0-9a-f]{64}',cid)
try:
    info=json.loads(docker('inspect',cid))[0]
    assert info['Id']==cid and info['Config']['Labels']['ensaio']==nonce and info['Config']['Labels']['max.cartao']==card
    assert info['HostConfig']['NetworkMode']=='none' and info['HostConfig']['Memory']==2**30 and not info['HostConfig']['Binds']
    for _ in range(60):
        if sp.run(['docker','exec',cid,'pg_isready','-U','postgres','-h','127.0.0.1'],capture_output=True).returncode==0:break
        time.sleep(.5)
    else:raise RuntimeError('banco não iniciou')
    check("to_regclass('public.locacoes') is null")
    sql(sp.check_output([sys.executable,HERE/'base.py'],text=True),user='supabase_admin')
    sql('begin;'+(HERE/'seed.sql').read_text()+'commit;')
    n=rollback()+races()
    sql(f'create table ensaio.provas as select true reverteu,{n} disputas;')
    total=sql('select count(*) from loc_ciclo.ficha;')
    sp.run(['bash',KIT,HERE/'suite.sql','328',HERE/'catalogo.txt'],env={**os.environ,'PSQL':' '.join(psql())},check=True)
    check(f'not exists(select from loc_ciclo.portas) and (select count(*)={total} from loc_ciclo.ficha)')
finally:
    assert docker('rm','-fv',cid)==cid
    assert not docker('ps','-aq','--filter','id='+cid)
