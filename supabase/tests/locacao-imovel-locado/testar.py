"""Suíte SQL da CNH que dispensa CPF/RG da Locação, só em contêiner novo e sem rede. Rodar da raiz do checkout:
   bash $F/resumir.sh python3 supabase/tests/locacao-cnh-dispensa/testar.py [--sem-migration]
Reaproveita base.py/seed.sql do locacao-ciclo (recorte sintético; sem dado real)."""
import json
import os
from pathlib import Path
import re
import secrets
import subprocess as sp
import sys
import time

HERE = Path(__file__).resolve().parent
CICLO = HERE.parent / 'locacao-ciclo'
ROOT = HERE.parents[1]
MIG_CICLO = (ROOT / 'migrations/20270430120000_locacao_ciclo.sql').read_text()
PILHA = [(ROOT / 'migrations' / f).read_text() for f in (
    '20270521120000_locacao_matricula_ate_3_arquivos.sql', '20270522120000_locacao_dados_bancarios.sql',
    '20270523120000_locacao_link_avisa_nao_aceitos.sql', '20270524120000_locacao_caucao_docs_pos_assinatura.sql',
    '20270525120000_locacao_cnh_dispensa.sql', '20270527120000_locacao_prazo_vencimento.sql', '20270528120000_locacao_moradores_ficha_unica.sql')]
MIG = (ROOT / 'migrations/20270529120000_locacao_imovel_locado_anexos.sql').read_text()
RB = (ROOT / 'rollback/20270529120000_locacao_imovel_locado_anexos.rollback.sql').read_text()
KIT = '/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes/runner-sql.sh'
IMAGE = 'public.ecr.aws/supabase/postgres:17.6.1.165'
card = os.environ['HERMES_KANBAN_TASK']
if not re.fullmatch(r't_[a-f0-9]{8}', card):
    raise SystemExit('Cartão inválido')
sem_migration = '--sem-migration' in sys.argv
nonce = secrets.token_hex(8)
N = len((HERE / 'catalogo.txt').read_text().split('\n')) - 1


def docker(*a):
    return sp.check_output(['docker', *a], text=True, timeout=60).strip()


def psql(user='postgres'):
    return ['docker', 'exec', '-i', cid, 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-U', user, '-d', 'postgres']


def sql(q, user='postgres'):
    r = sp.run(psql(user), input='set client_min_messages=warning;\n' + q + '\n', text=True, capture_output=True, timeout=120)
    if r.returncode or r.stderr:
        raise RuntimeError('SQL: ' + str(r.returncode) + ' ' + str(re.findall(r'(?:ERROR:  |WARNING:  )([^\n]{0,80})', r.stderr)[:4]))
    return r.stdout.strip()


def fp():
    return sql("""select md5(string_agg(pg_get_functiondef(oid)||has_function_privilege('anon',oid,'execute')::text||has_function_privilege('authenticated',oid,'execute')::text,'' order by oid)) from pg_proc
      where pronamespace='public'::regnamespace and proname in ('locacao_contrato_chaves','locacao_contrato_valor_ok','locacao_contrato_faltando','locacao_docs_parte','locacao_partes','locacao_link_salvar','locacao_link_preparar','locacao_link_ler');""")


cid = docker('run', '-d', '--pull', 'never', '--name', 'pg-imv-' + card + '-' + nonce, '--memory', '1g', '--label',
             'max.cartao=' + card, '--network', 'none', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', IMAGE)
try:
    for _ in range(60):
        if sp.run(['docker', 'exec', cid, 'pg_isready', '-U', 'postgres', '-h', '127.0.0.1'], capture_output=True).returncode == 0:
            break
        time.sleep(.5)
    else:
        raise RuntimeError('banco não iniciou')
    sql(sp.check_output([sys.executable, str(CICLO / 'base.py')], text=True), user='supabase_admin')
    sql('begin;' + (CICLO / 'seed.sql').read_text() + 'commit;')
    sql(MIG_CICLO)
    for m in PILHA:
        sql(m)
    if not sem_migration:
        original = fp()
        sql(MIG)
        aplicada = fp()
        assert aplicada != original
        # aplica → reverte → reaplica
        sql(RB)
        assert sql("select to_regprocedure('public.locacao_imovel_fotos(public.locacoes)') is null and to_regprocedure('public.locacao_link_itens_extra(public.locacoes,text)') is null") == 't'
        assert fp() == original, 'rollback não devolveu o texto anterior'
        sql(MIG)
        assert fp() == aplicada
        print('ROLLBACK_OK: aplica → reverte (funções idênticas às anteriores, 2 funções novas removidas) → reaplica', flush=True)
    r = sp.run(['bash', KIT, str(HERE / 'suite.sql'), str(N), str(HERE / 'catalogo.txt')],
               env={**os.environ, 'PSQL': ' '.join(psql())})
    print('rc=', r.returncode)
    sys.exit(r.returncode)
finally:
    docker('rm', '-fv', cid)
