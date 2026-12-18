"""Locação — link avisa o que não coube no limite de 3 (migration 20270523120000, t_97233feb).
Banco descartável (container com --memory 1g e label max.cartao), base do ciclo + seed + 20270521120000, e então:
  1) controle negativo (sem a migration: a suíte tem de falhar);  2) com a migration (kit runner-sql.sh, TOTAL esperado);
  3) ensaio aplica -> reaplica -> reverte -> aplica (impressão digital das funções + ACL + search_path).
Uso: python3 supabase/tests/run-locacao-link-nao-aceitos.py   (precisa de HERMES_KANBAN_TASK; nunca aponta para produção)."""
import os, re, secrets, subprocess as sp, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = ROOT / 'supabase/tests/locacao-ciclo'
KIT = '/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes/runner-sql.sh'
IMAGE = 'public.ecr.aws/supabase/postgres:17.6.1.165'
TOTAL = '78'
card = os.environ['HERMES_KANBAN_TASK']
V = '20270523120000'
PRE = ROOT / 'supabase/migrations/20270521120000_locacao_matricula_ate_3_arquivos.sql'
MIG = ROOT / f'supabase/migrations/{V}_locacao_link_avisa_nao_aceitos.sql'
RB = ROOT / f'supabase/rollback/{V}_locacao_link_avisa_nao_aceitos.rollback.sql'
SUITE = ROOT / 'supabase/tests/locacao-link-nao-aceitos.sql'
CAT = ROOT / 'supabase/tests/locacao-link-nao-aceitos.catalogo.txt'
FP = """select md5(string_agg(p.proname||md5(pg_get_functiondef(p.oid))||coalesce(p.proacl::text,'')||coalesce(p.proconfig::text,'')||p.prosecdef::text,',' order by p.proname))
 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('locacao_pre_link_ler','locacao_pre_link_enviar');"""


def docker(*a):
    return sp.check_output(['docker', *a], text=True, timeout=120).strip()


def psql(user='postgres'):
    return ['docker', 'exec', '-i', cid, 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-U', user, '-d', 'postgres']


def sql(q, user='postgres'):
    r = sp.run(psql(user), input='set client_min_messages=warning;\n' + q + '\n', text=True, capture_output=True, timeout=180)
    if r.returncode or r.stderr:
        raise RuntimeError('SQL rc=%s %s' % (r.returncode, re.findall(r'ERROR:\s+([^\n]{0,200})', r.stderr)[:3]))
    return r.stdout.strip()


def runner(label, *files):
    r = sp.run(['bash', KIT, str(SUITE), TOTAL, str(CAT), *map(str, files)],
               env={**os.environ, 'PSQL': ' '.join(psql())}, text=True, capture_output=True)
    print(f'--- {label}: rc={r.returncode}')
    print('\n'.join((r.stdout + r.stderr).strip().splitlines()[-8:]))
    return r.returncode


nonce = secrets.token_hex(4)
cid = docker('run', '-d', '--pull', 'never', '--name', f'pg-{card}-{nonce}', '--memory', '1g', '--label', 'max.cartao=' + card,
             '--network', 'none', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', IMAGE)
try:
    for _ in range(2):
        for _ in range(120):
            if sp.run(['docker', 'exec', cid, 'pg_isready', '-U', 'postgres', '-h', '127.0.0.1'], capture_output=True).returncode == 0:
                break
            time.sleep(.5)
        time.sleep(3)
    sql(sp.check_output([sys.executable, '-I', str(HERE / 'base.py')], text=True), user='supabase_admin')
    sql('begin;' + (HERE / 'seed.sql').read_text() + 'commit;')
    sql(PRE.read_text())
    fp0 = sql(FP)
    rc_neg = runner('CONTROLE NEGATIVO (sem a migration)')
    rc_pos = runner('COM A MIGRATION', MIG)
    print('FP antes', fp0[:12], 'depois dos runners', sql(FP)[:12], '(igual: o runner reverte)')
    sql(MIG.read_text()); fp1 = sql(FP)
    sql(MIG.read_text()); fp1b = sql(FP)
    sql(RB.read_text()); fp2 = sql(FP)
    sql(MIG.read_text()); fp3 = sql(FP)
    print('ensaio: original', fp0[:12], 'aplicada', fp1[:12], 'reaplicada', fp1b[:12], 'revertida', fp2[:12], 'aplicada de novo', fp3[:12])
    print('ROLLBACK_OK' if fp2 == fp0 and fp3 == fp1 == fp1b and fp1 != fp0 else 'ROLLBACK_DIVERGE')
    print(sql("""select p.proname||' secdef='||p.prosecdef||' cfg='||coalesce(p.proconfig::text,'')||' acl='||coalesce(p.proacl::text,'')
      from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('locacao_pre_link_ler','locacao_pre_link_enviar') order by 1;"""))
    print('neg rc', rc_neg, 'pos rc', rc_pos)
finally:
    docker('rm', '-fv', cid)
