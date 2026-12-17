"""Rodar apenas pelo laboratorio.sh. Ninguém fornece host, DSN ou banco persistente."""
import json
import os
import re
import select
import subprocess as sp
import sys
import time
from pathlib import Path


def check(ok, what):
    if not ok:
        raise RuntimeError(what)


cid = sys.argv[1]
card = os.environ['HERMES_KANBAN_TASK']
check(re.fullmatch('[0-9a-f]{64}', cid) and re.fullmatch('t_[0-9a-f]+', card), 'alvo')
info = json.loads(sp.check_output(['docker', 'inspect', cid]))[0]
check(info['Id'] == cid and info['Config']['Labels']['max.cartao'] == card and
      info['Name'].startswith('/foto-' + card + '-') and info['HostConfig']['NetworkMode'] == 'none'
      and info['HostConfig']['Memory'] == 1073741824, 'isolamento')
base = Path(__file__).parent
file = '20270501120000_agenda_fotos.sql'
up = (base.parents[1] / 'migrations' / file).read_text()
down = (base.parents[1] / 'rollback' / file).read_text()
cmd = ['docker', 'exec', '-i', cid, 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=sqlstate', '-U', 'postgres', '-d', 'postgres']
opts = "set timezone='America/Sao_Paulo';set statement_timeout='12s';set client_min_messages=warning;\n"


def finish(p, sql='', err=None):
    out, log = p.communicate(sql, timeout=20)
    if err:
        check(p.returncode == 3 and log.strip() == 'ERROR:  ' + err, 'esperava ' + err + ', rc=' + str(p.returncode) + ' estados=' + str(re.findall(r'ERROR:  (\w{5})', log)))
    else:
        check(p.returncode == 0 and not log, 'psql rc=' + str(p.returncode) + ' estados=' + str(re.findall(r'ERROR:  (\w{5})', log)))
    return out.strip()


def start():
    return sp.Popen(cmd, text=True, stdin=sp.PIPE, stdout=sp.PIPE, stderr=sp.PIPE)


def db(sql, err=None):
    return finish(start(), opts + sql, err)


def verify(q):
    check(db('select (' + q + ');') == 't', 'invariante: ' + q[:75])


def fingerprint():
    parts = ["select md5(string_agg(pg_get_functiondef(oid)||proowner::text||coalesce(proacl::text,''),'' order by oid::regprocedure::text)) from pg_proc where proname like 'photo_%' or pronamespace=to_regnamespace('foto_agenda')",
             "select md5(string_agg(indexdef,'' order by indexname)) from pg_indexes where tablename like 'photo_%'",
             "select md5(string_agg(p::text,'' order by tablename,policyname)) from pg_policies p where tablename like 'photo_%'",
             "select md5(string_agg(relname||relrowsecurity||coalesce(relacl::text,''),'' order by relname)) from pg_class where relkind='r' and relname like 'photo_%'",
             "select md5(string_agg(conname||pg_get_constraintdef(oid),'' order by conname)) from pg_constraint where conrelid::regclass::text like 'photo_%'"]
    for table in ['photo_sessions','photo_settings','photo_agenda','photo_history','photo_vouchers','photo_penalidades','notifications']:
        parts.append(f"select count(*),md5(coalesce(string_agg(t::text,'' order by t::text),'')) from {table} t")
    return db(';'.join(parts)+';')


def user(i):
    return f"set role authenticated;set request.jwt.claim.sub to '{uid[i]}';"


verify("not exists(select from organizations) and to_regnamespace('foto_agenda') is null")
uid = db('select md5(i::text)::uuid from generate_series(0,101)i').splitlines()
db('begin;'+(base/'base.sql').read_text()+'commit;')
d = "(date_trunc('week',current_date)::date+14)"


def ask(hour, cap=10, voucher=False):
    day = d + ('+1' if hour.startswith('00') else '')
    when = f"{day}+time '{hour}'"
    pay = ",md5('v1')::uuid" if voucher else ''
    return user(6 if cap == 39 else 1 + cap % 2) + f"select photo_agendar('{uid[cap]}',{when}{pay});"


def block(hour, end):
    return user(3)+f"select photo_faixa_salvar('bloqueio',{d}+time '{hour}',{d}+time '{end}');"


# Catálogo e estado em NOVA conexão depois de cada COMMIT.
db(user(3)+f"select photo_faixa_salvar('livre',{d},{d}+time '14:00');")
db(ask('08:00', voucher=True))
db(block('12:00','14:00'))
old = fingerprint()
now = time.monotonic()
db(up)
ms = round((time.monotonic()-now)*1000)
new = fingerprint()
check(new != old and old.splitlines()[5] == new.splitlines()[5], 'legado')
verify('not exists(select from photo_settings where agenda_automatica)')
db(down)
check(fingerprint() == old, 'reversão')
db(up)
check(fingerprint() == new, 'reaplicação')
print('aplica → reverte → reaplica OK; aplicação com conexão (ms):', ms, flush=True)


def reset():
    # O catálogo começou vazio; só o laboratório cria os dois registros de configuração.
    db("""begin;delete from notifications;delete from photo_history;delete from photo_sessions;
       delete from photo_agenda;delete from photo_penalidades;update photo_vouchers set status='disponivel';
       update photo_settings set agenda_automatica=true,fotografo_id=md5('3')::uuid where organization_id=md5('100')::uuid;
       update photo_settings set agenda_automatica=true where organization_id=md5('101')::uuid;commit;""")


def outcome(n, events, bells, confirmed=0, cancelled=0, refused=0, extra='true'):
    verify(f"""(select count(*)={n+confirmed+cancelled+refused} and count(*) filter(where status='aguardando')={n}
     and count(*) filter(where status='confirmada')={confirmed} and count(*) filter(where status='cancelada')={cancelled}
     and count(*) filter(where status='recusada')={refused} and count(cobranca_status)=0 and count(valor_congelado)=0 from photo_sessions)
     and (select count(*)={events} from photo_history) and (select count(*)={bells} from notifications)
     and not exists(select from photo_sessions s where (select count(*) from photo_history where session_id=s.id and acao='marcada')<>1)
     and (select count(*) from photo_vouchers where status='agendado')=(select count(voucher_id) from photo_sessions where status in ('aguardando','confirmada'))
     and ({extra})""")


cases = 0


def run(name, a, b, error=None, third=None, independent=False, cross=False):
    global cases
    first = start()
    if first.stdin is None or first.stdout is None:
        raise RuntimeError('sem conexão A')
    # Prender a transação do vencedor sem depender de sleep para provar espera.
    first.stdin.write(opts+"begin;"+a+"\n\\echo pronto\n")
    first.stdin.flush()
    while True:
        line = first.stdout.readline()
        check(line, 'primeira sessão '+name)
        if line.strip() == 'pronto':
            break
    pending = []
    for j, (q, err) in enumerate([(b,error)]+([third] if third else [])):
        p = start()
        if p.stdin is None or p.stdout is None:
            raise RuntimeError('sem conexão concorrente')
        tag = 'foto_fila'+str(j)
        p.stdin.write(opts+f"set application_name='{tag}';"+q+'\n')
        p.stdin.flush()
        if independent:
            check(select.select([p.stdout],[],[],3)[0] and p.stdout.readline().strip(), 'B não deve esperar A')
        else:
            for _ in range(30):
                if db(f"select exists(select from pg_stat_activity where application_name='{tag}' and wait_event_type='Lock' and cardinality(pg_blocking_pids(pid))>0)") == 't':
                    break
                check(p.poll() is None, 'não esperou '+name)
            else:
                raise RuntimeError('sem espera observada '+name)
        pending.append((p,err))
    if cross:
        time.sleep(1.1)
    finish(first,'commit;\n')
    for p, err in pending:
        finish(p,'',err)
    cases += 1
    print('ok',name,flush=True)


reset()
db(ask('15:00')); db(ask('14:00',11),'23P01'); outcome(1,1,1)
for x,y in [('14:00','14:00'),('15:00','14:00'),('15:00','16:00'),('15:00','14:30'),('23:30','00:45')]:
    for left,right in [(x,y),(y,x)]:
        reset(); run(left+' x '+right,ask(left),ask(right,11),'23P01'); outcome(1,1,1)
for name,a,b,error in [('imóvel',ask('14:00'),ask('18:00'),'22023'),('voucher',ask('14:00',voucher=True),ask('18:00',12,True),'22023')]:
    reset(); run(name,a,b,error); outcome(1,1,1)
for h,end in [('14:00','16:00'),('21:00','23:00')]:
    reset(); run('bloqueio primeiro '+h,block(h,end),ask(h),'23P01'); outcome(0,1,0)
    reset(); run('pedido primeiro '+h,ask(h),block(h,end)); outcome(1,2,1,extra='(select count(*)=1 from photo_agenda)')
reset(); slot=db(block('14:00','16:00'))
run('remover',user(3)+f"select photo_faixa_remover('{slot}');",ask('15:00')); outcome(1,3,1)
for key in ['resposta','cancelar','cancelada','recusa','pedido','troca','aceite']:
    reset(); sid=db(ask('14:00'))
    yes=user(3)+f"select photo_responder('{sid}',true);"
    no=user(3)+f"select photo_responder('{sid}',false);"
    cancel=user(1)+f"select photo_desmarcar('{sid}');"
    swap=user(4)+f"select photo_configurar('{uid[5]}',150);"
    if key=='resposta':
        run(key,yes,no,'22023'); outcome(0,2,2,confirmed=1)
    if key=='cancelar':
        run(key,yes,cancel); outcome(0,3,3,cancelled=1)
    if key=='cancelada':
        run(key,cancel,yes,'22023'); outcome(0,2,2,cancelled=1)
    if key=='recusa':
        run(key,no,ask('15:00',11)); outcome(1,3,3,refused=1)
    if key=='pedido':
        # Uma tentativa rejeitada solta a trava da subtransação. A RPC de configuração
        # com mesmo valor mantém a vez até a recusa concorrente estar na fila.
        denied = user(4)+f"select photo_configurar('{uid[3]}',150);reset role;"+user(2)+f"""
          do $$ begin
            perform photo_agendar('{uid[11]}',{d}+time '15:00');
            raise exception 'pedido sobreposto passou';
          exception when exclusion_violation then null; end $$;"""
        run(key,denied,no); outcome(0,3,2,refused=1)
    if key=='troca':
        run(key,swap,yes,'42501'); outcome(1,2,1)
    if key=='aceite':
        run(key,yes,swap); outcome(0,3,2,confirmed=1)
reset()
for _ in range(3):
    sid=db(ask('14:00'))
    cancel=user(1)+f"select photo_desmarcar('{sid}');"
    if _<2:
        db(cancel)
run('terceira',cancel,ask('18:00',12),'42501'); outcome(0,6,6,cancelled=3,extra='(select count(*)=1 from photo_penalidades)')
reset(); run('cruza início',block('14:00','16:00'),user(1)+f"select photo_agendar('{uid[10]}',clock_timestamp()+interval '1 second');",'22023',cross=True); outcome(0,1,0)
reset(); run('A/B',ask('14:00'),ask('14:00',39),independent=True); outcome(2,2,2)
reset(); run('tripla central',ask('15:00'),ask('14:00',11),'23P01',(ask('16:00',12),'23P01')); outcome(1,1,1)
reset(); run('tripla adjacentes',ask('14:00'),ask('15:00',11),'23P01',(ask('16:00',12),None)); outcome(2,2,2)
reset(); run('adjacentes',ask('08:00'),ask('10:00',11)); outcome(2,2,2)
prior=fingerprint(); db(down,'55000'); check(prior==fingerprint(),'recusa com adjacentes')
run('escrita x reversão',ask('16:00',12),down,'55000'); outcome(3,3,3)
print('disputas verificadas:',cases,'; reversão recusada com dados preservados')
