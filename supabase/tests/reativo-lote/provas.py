"""Subcasos com commit, sessões concorrentes e relógio de teste (só banco efêmero)."""
import re
import subprocess as sp
import time


def exigir(cond, caso):
    if not cond:
        raise RuntimeError(caso)


def disputar(sql, psql, primeiro, segundo, esperado, bloqueia=True):
    # A mantém a transação até observar B bloqueada (ou SKIP LOCKED confirmado).
    with sp.Popen(psql+['-XqAt','-v','ON_ERROR_STOP=1'],stdin=sp.PIPE,stdout=sp.PIPE,stderr=sp.PIPE,text=True) as a:
        if not a.stdin or not a.stdout: raise RuntimeError('pipe')
        a.stdin.write('BEGIN;'+primeiro+";select 'pronta';\n")
        a.stdin.flush()
        exigir(a.stdout.readline().strip()=='pronta','sessão A')
        with sp.Popen(psql+['-XqAt','-v','ON_ERROR_STOP=1','-c',"set application_name='corrida6238';set statement_timeout='8s';"+segundo],stdout=sp.PIPE,stderr=sp.PIPE,text=True) as b:
            if bloqueia:
                for _ in range(35):
                    if sql("select count(*) from pg_stat_activity where application_name='corrida6238' and wait_event_type='Lock'")=='1': break
                    time.sleep(.03)
                else: raise RuntimeError('sem sobreposição')
            else:
                b.wait(timeout=8)
            out,err=a.communicate('COMMIT;\n',timeout=10)
            exigir(a.returncode==0 and not out and not err,'commit A')
            out,err=b.communicate(timeout=10)
            exigir(b.returncode==0 and not err and out.strip()==esperado,'resultado B')


def executar(sql,psql,here,migration,rollback):
    sql((here/'provas.sql').read_text())
    exigir(sql("select login(1);select lead_reativo_lote_previa(array[uid(1001)])->>'impedimento'")=='preparo','F1 fechada')
    sql((here/'simulador.sql').read_text())
    sql("insert into lead_aquecer_chips(organization_id,numero,pausado_em) values(uid(-1),'11900000004',now()); update lead_config set aquecer_rampa_inicio=10,aquecer_rampa_passo=1; update lead_aquecer_chips set rampa_desde=current_date-15; insert into reativo_lote.canal select uid(-1),id,numero,'oficial',gen_random_uuid(),now()+interval '1 hour' from lead_aquecer_chips where pausado_em is not null; insert into reativo_lote.modelo select distinct org,(select versao from reativo_lote.canal where numero='11900000004'),primeira,lembrete,gen_random_uuid(),vigente_ate from reativo_lote.modelo where versao=(select versao from reativo_lote.canal where numero='11900000001')")
    tempos=[]
    for total in (2072,3272):
        sql(f"insert into leads(id,organization_id,telefone,externo_id) select uid(i),uid(-1),'159'||(10000000+i),'c2s-reativ:'||i from generate_series(1302,1000+{total})i on conflict do nothing; analyze leads;")
        exigir(sql('select count(*) from leads')==str(total),'volume')
        inicio=time.monotonic()
        resposta=sql("""begin;set local statement_timeout='8s';select login(1);
          select lead_reativo_lote_iniciar(conferir(array[uid(1001),uid(1002),uid(1003)]))->>'total';
          select count(*) from preparar();rollback;""")
        duracao=time.monotonic()-inicio
        exigir(resposta=='3\n3' and duracao<8,'carga')
        tempos.append(int(duracao*1000))
        print(f'R2 {total}: {duracao:.3f}s, 3 reservas')
    sql('select usados(49)')
    exigir(sql('select login(1);select conferir(array[uid(1050),uid(1051)]) is null')=='t','49+2')
    rev=sql('select login(1);select conferir(array[uid(1050)])')
    exigir(re.fullmatch('[a-f0-9-]{36}',rev),'revisão')
    iniciar=f"lead_reativo_lote_iniciar('{rev}')"
    disputar(sql,psql,f'do $$begin perform login(1);perform {iniciar};end$$',f"select login(1);select {iniciar}->>'lote'",rev)
    exigir(sql('select count(*) from reativo_lote.membro')=='1','duplo início')
    # Disputa dos dois índices independentes, inclusive após alteração de identidade.
    for col in ('c2s','fone'):
        outro="'15940000000'" if col=='c2s' else "'novo'"
        campos='c2s,'+outro if col=='c2s' else outro+',fone'
        disputar(sql,psql,'select from reativo_lote.membro where false;do $$begin perform reativo_lote.travar(uid(-1),array[uid(1050)]);end$$',
          f"do $$begin perform pg_advisory_xact_lock(hashtextextended('{('identidade' if col=='c2s' else 'telefone')}:'||{col},6238)) from reativo_lote.membro;end$$;insert into reativo_lote.membro(org,lead,c2s,fone,ficha) select org,uid(1051),{campos},ficha from reativo_lote.membro on conflict do nothing;select count(*) from reativo_lote.membro",'1')
    # Cancelamento genuíno depois do débito (sem adaptador).
    sql("create function atrasar() returns trigger language plpgsql as $$begin perform pg_sleep(2); return new;end$$; create trigger atraso after update of envio on reativo_lote.membro for each row execute function atrasar()")
    try: sql("set statement_timeout='900ms'; select count(*) from preparar()")
    except RuntimeError as err:
        exigir('statement timeout' in str(err) and 'pg_sleep' in str(err),'cancelamento incorreto')
    else: raise RuntimeError('sem timeout')
    sql('drop trigger atraso on reativo_lote.membro')
    cancelado=sql('select reativo_lote.consumo(uid(-1)),(select count(*) from lead_aquecer),(select count(*) from lead_conversas)')
    exigir(cancelado=='49|0|0','resíduo')
    disputar(sql,psql,'do $$begin perform preparar();end$$','select count(*) from preparar()','0',False)
    corrida=sql('select reativo_lote.consumo(uid(-1)),count(*) from lead_aquecer_envios')
    exigir(corrida=='50|1','49+1')
    for change in (
        "update reativo_lote.prova set data_arquivo=reativo_lote.inicio(now())-interval '1 second'",
        "update reativo_lote.prova set evento=gen_random_uuid()",
        "update reativo_lote.prova set revogada=true",
        "insert into reativo_lote.historico select org,c2s,fone,now()-interval '1 year',gen_random_uuid(),true from reativo_lote.membro",
        "insert into lead_ia_optouts select uid(-2),fone from reativo_lote.membro",
        "update lead_aquecer_chips set pausado_em=now()",
    ):
        exigir(sql('begin;'+change+';select reativo_lote.saida(envio) from reativo_lote.membro;select count(*) from preparar();rollback;')=='f\n0','mudança antes da saída')
    exigir(sql('select reativo_lote.saida(envio) from reativo_lote.membro')=='t','primeira')
    exigir(sql('select reativo_lote.saida(envio) from reativo_lote.membro')=='f','replay')
    print('duplo início, duas chaves, timeout, concorrência 49+1, consumo único: OK')
    sql(rollback.read_text())
    exigir(sql("select has_function_privilege('authenticated','lead_reativo_lote_iniciar(uuid)','execute'),reativo_lote.executor_pronto(),reativo_lote.consumo(uid(-1))")=='f|f|50','reversão')
    sql(migration.read_text())
    exigir(sql("select login(1);set role authenticated;select lead_reativo_lote_estado()->>'lote'")==rev,'reaplicação')
    exigir(sql("update lead_aquecer_chips set proximo_em=null; update lead_aquecer_envios set created_at=now()-interval '1 day';select count(*) from preparar();select reativo_lote.consumo(uid(-1))")=='0\n50','virada')
    print('aplica → reverte → reaplica: mesmo selo e 50 comprometidos')
    return (int(corrida.split('|')[1]),int(cancelado.split('|')[0]),*tempos,int(sql('select reativo_lote.consumo(uid(-1))')))
