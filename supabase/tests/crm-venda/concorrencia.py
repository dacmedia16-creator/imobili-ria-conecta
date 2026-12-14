"""Somente pelo laboratorio.sh, após o kit. Sem driver externo nem rede."""
import json
import os
import re
import subprocess as sp
import sys
import time
from hashlib import md5
from pathlib import Path
from uuid import UUID


def check(ok, caso):
    if not ok:
        raise SystemExit('FALHA: ' + caso)


c = sys.argv[1]
check(re.fullmatch('[a-f0-9]{64}', c), 'id')
meta = json.loads(sp.check_output(['docker', 'inspect', c]))[0]
card = os.environ['HERMES_KANBAN_TASK']
check(meta['Id'] == c and meta['Config']['Labels']['max.cartao'] == card
      and meta['Name'].startswith('/venda-' + card + '-') and meta['HostConfig']['NetworkMode'] == 'none'
      and meta['HostConfig']['Memory'] == 1073741824, 'isolamento')
psql = ['docker', 'exec', '-i', c, 'psql', '-XqAt', '-U', 'postgres', '-d', 'postgres',
        '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=sqlstate']


def sql(cmd, expected=''):
    r = sp.run(psql, input=cmd, capture_output=True, text=True, timeout=30)
    check(r.returncode == 0 and not r.stderr and r.stdout == expected, 'psql: ' + str(re.findall(r'ERROR:  ([A-Z0-9]{5})', r.stderr)))


def logs():
    output = sp.check_output(['docker', 'logs', c], stderr=sp.STDOUT, text=True)
    ops = {'crm_venda_quadro', 'crm_venda_temperatura_definir', 'crm_venda_quentes_por_corretor'}
    ended, start, volumes = set(), {}, set()
    for line in output.splitlines():
        if ' LOG:  ' not in line:
            continue
        msg = line.split(' LOG:  ', 1)[1]
        if re.fullmatch(r'volume [PG] ms=\d+\.\d+ bytes=\d+', msg):
            volumes.add(msg.split()[1])
            print(msg)
        if msg.startswith('statement: ') or ('crm_venda_' not in msg and not msg.startswith('{')):
            continue
        e = json.loads(msg)
        check(set(e) == {'id', 'ms', 'org', 'operacao', 'resultado'} | ({'codigo'} if e['resultado'] != 'inicio' else set()), 'log campos')
        op, key = e['operacao'], UUID(e['id'])
        check(op in ops and (e['org'] is None or UUID(e['org'])) and e['ms'] >= 0, 'log')
        if e['resultado'] == 'inicio':
            check(key not in start, 'correlação')
            start[key] = (op, e['org'])
        else:
            check(start.pop(key) == (op, e['org']) and re.fullmatch('[0-9A-Z]{5}', e['codigo']), 'par de logs')
            ended.add((op, e['resultado']))
    check(not start and volumes == {'P', 'G'} and ended == {(o, r) for o in ops for r in ('ok', 'erro')}, 'cobertura logs')
    print('OK logs: três operações, início/fim e erro, campos fechados')


logs()
root = Path('supabase/tests/crm-venda')
prefix = '20270429120000_crm_venda_temperaturas'
off = Path('docs/sql/rollback/' + prefix + '.rollback.sql').read_text()
on = Path('docs/sql/rollback/' + prefix + '.reativar.sql').read_text()
sql("SELECT NOT EXISTS(SELECT FROM organizations) AND to_regclass('crm_venda_temperaturas') IS NULL;", 't\n')
sql('BEGIN; SET LOCAL client_min_messages=warning;\n' + (root / 'antes.sql').read_text() +
    "DELETE FROM leads WHERE id<>pg_temp.id('lcg'); COMMIT;")
sql(Path('supabase/migrations/' + prefix + '.sql').read_text())


def uid(k):
    return f"md5('venda:{k}')::uuid"


def actor(k):
    return f"SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub TO '{ident[k]}';"


ident = {k: UUID(md5(('venda:' + k).encode()).hexdigest()) for k in ['cg', 'admin', 'c1']}
l = uid('lcg')
transferir = f"SELECT lead_atribuir({l},{uid('c1')})={uid('c1')};"
arquivar = f"SELECT lead_arquivar({l},{uid('motivo')}) IS NOT NULL;"
marcar = f"SELECT crm_venda_temperatura_definir({l},'quente',0,NULL)=jsonb_build_object('lead_id',{l},'temperatura','quente','revisao',1);"


def disputa(nome, primeira, segunda, erro=None):
    # A mantém a transação aberta até um terceiro backend observar a espera de B em A.
    with sp.Popen(psql, stdin=sp.PIPE, stdout=sp.PIPE, stderr=sp.PIPE, text=True) as a:
        if a.stdin is None or a.stdout is None:
            raise SystemExit('FALHA: sessão A')
        a.stdin.write("BEGIN; SET LOCAL application_name='venda_a';" + actor('cg') + primeira + '\n')
        a.stdin.flush()
        check(a.stdout.readline() == 't\n', nome + ' primeira')
        with sp.Popen(psql, stdin=sp.PIPE, stdout=sp.PIPE, stderr=sp.PIPE, text=True) as b:
            if b.stdin is None:
                raise SystemExit('FALHA: sessão B')
            try:
                b.stdin.write("SET application_name='venda_b'; SET statement_timeout='15s';" + segunda + '\n')
                b.stdin.flush()
                for _ in range(60):
                    probe = sp.run(psql, input="""SELECT EXISTS(SELECT FROM pg_stat_activity a,pg_stat_activity b
                     WHERE a.application_name='venda_a' AND b.application_name='venda_b'
                     AND b.wait_event_type='Lock' AND a.pid=ANY(pg_blocking_pids(b.pid)));""",
                                   capture_output=True, text=True, timeout=5, check=True)
                    check(not probe.stderr, 'barreira')
                    if probe.stdout == 't\n':
                        break
                    time.sleep(.05)
                else:
                    raise SystemExit('FALHA: sem espera ' + nome)
            finally:
                out, err = a.communicate('COMMIT;\n', timeout=10)
                check(not a.returncode and not out and not err, 'commit A')
            out, err = b.communicate(timeout=15)
            if erro:
                check(b.returncode != 0 and err.strip() == 'ERROR:  ' + erro and not out, nome + ' recusa')
            else:
                check(not b.returncode and not err and out == ('' if segunda == off else 't\n'), nome + ' segunda')


def conferir(dono, quente, arquivo=False, eventos=0):
    # Outra conexão: população total, grupo exato, carteira e leitura direta, efeito no legado.
    grupo = f"jsonb_build_array(jsonb_build_object('responsavel_id',{uid(dono)},'quentes',{int(quente)},'atrasados_quentes',0,'sem_proximo_quentes',{int(quente)}))"
    sql(f"""SELECT (SELECT count(*) FROM leads)=1 AND EXISTS(SELECT FROM leads WHERE id={l}
         AND responsavel_id={uid(dono)} AND (arquivado_em IS NOT NULL)={arquivo} AND (aceito_em IS NULL)={dono == 'c1'}
         AND etapa='novo' AND proximo_contato_em IS NULL AND (ultima_interacao_em IS NOT NULL)={eventos == 2})
         AND (SELECT count(*) FROM lead_eventos)={eventos} AND (SELECT count(*) FROM crm_venda_temperaturas)={int(quente)}
         AND NOT EXISTS(SELECT FROM crm_venda_temperaturas WHERE lead_id<>{l} OR revisao<>1 OR temperatura IS DISTINCT FROM 'quente');
         BEGIN; {actor('admin')}
         SELECT crm_venda_quentes_por_corretor('todos')=jsonb_build_object('hoje_sp',crm_hoje(),'total_grupos',{int(not arquivo)},'grupos',{'jsonb_build_array()' if arquivo else grupo})
          AND (SELECT count(lead_id) FROM crm_venda_temperaturas)={int(quente and not arquivo)};
         COMMIT; BEGIN; {actor(dono)}
         SELECT (crm_venda_quadro()->>'total')::int={int(not arquivo)} AND
          (SELECT count(lead_id) FROM crm_venda_temperaturas)={int(quente and not arquivo)};
         COMMIT;""", 't\nt\nt\n')


for nome, a, b, erro in [
    ('transferir/W', transferir, marcar, '42501'), ('W/transferir', marcar, transferir, None),
    ('W/W inicial', marcar, marcar.replace('quente', 'frio'), '40001'),
    ('arquivar/W', arquivar, marcar, '42501'), ('W/arquivar', marcar, arquivar, None),
    ('W/suspender', marcar, off, None),
]:
    sql(f"""DELETE FROM crm_venda_temperaturas;
        UPDATE leads SET responsavel_id={uid('cg')},atribuido_em=NULL,aceito_em=now(),sem_prazo=false,
          arquivado_em=NULL,arquivado_por=NULL,arquivado_motivo_id=NULL,ultima_interacao_em=NULL;
        DELETE FROM lead_eventos;""")
    conferir('cg', False)
    disputa(nome, a, b if b == off else 'BEGIN;' + actor('cg') + b + 'COMMIT;', erro)
    if b == off:
        sql(f"""BEGIN; {actor('cg')}
            SELECT NOT has_function_privilege('crm_venda_quadro()','EXECUTE') AND NOT has_column_privilege('crm_venda_temperaturas','lead_id','SELECT')
            AND NOT has_function_privilege('crm_venda_temperatura_definir(uuid,text,bigint,timestamptz)','EXECUTE')
            AND NOT has_function_privilege('crm_venda_quentes_por_corretor(text)','EXECUTE') AND (SELECT count(id) FROM leads)=1; COMMIT;
            SELECT count(*)=1 AND bool_and(temperatura='quente' AND revisao=1) FROM crm_venda_temperaturas;""", 't\nt\n')
        sql(on)
    mudou = transferir in (a, b)
    arquivo = arquivar in (a, b)
    conferir('c1' if mudou else 'cg', a == marcar, arquivo, int(mudou or arquivo))
    if arquivo:
        sql('BEGIN;' + actor('admin') + f'SELECT lead_desarquivar({l}) IS NOT NULL; COMMIT;', 't\n')
        conferir('cg', a == marcar, False, 2)
    print('OK', nome, 'espera confirmada, B:', erro or 'commit', 'estado final conferido')

# A mesma matrícula e o mesmo lead continuam visíveis no Painel antigo. Só o CRM
# perde acesso enquanto W espera, para isolar a segunda checagem de contexto.
sql('DELETE FROM crm_venda_temperaturas;')
conferir('cg', False)
disputa('revogar/W', f"RESET ROLE; SELECT true FROM leads WHERE id={l} FOR UPDATE;"
        "UPDATE organization_modules SET enabled=false WHERE module='crm';",
        'BEGIN;' + actor('cg') + marcar + 'COMMIT;', '42501')
sql('BEGIN;' + actor('cg') + "SELECT NOT crm_enabled() AND (SELECT count(id) FROM leads)=1; COMMIT;"
    "SELECT NOT EXISTS(SELECT FROM crm_venda_temperaturas); UPDATE organization_modules SET enabled=true WHERE module='crm';", 't\nt\n')
conferir('cg', False)
print('OK revogar/W espera confirmada, B: 42501 estado final conferido')
