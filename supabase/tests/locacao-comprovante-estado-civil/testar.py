"""Suíte SQL do Comprovante de estado civil da Locação (t_23222cf1), só em contêiner novo e sem rede. Da raiz do checkout:
   bash $F/resumir.sh python3 -I supabase/tests/locacao-comprovante-estado-civil/testar.py [--sem-migration]
Ordem: pilha de produção → lista salva personalizada (dado antigo) → ACL de produção → migration → rollback (volta idêntico e
restaura a lista do backup) → migration de novo → suíte pelo kit. Dados 100% fictícios."""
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
    '20270525120000_locacao_cnh_dispensa.sql', '20270527120000_locacao_prazo_vencimento.sql',
    '20270528120000_locacao_moradores_ficha_unica.sql')]
MIG = (ROOT / 'migrations/20270530120000_locacao_comprovante_estado_civil.sql').read_text()
RB = (ROOT / 'rollback/20270530120000_locacao_comprovante_estado_civil.rollback.sql').read_text()
KIT = '/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes/runner-sql.sh'
IMAGE = 'public.ecr.aws/supabase/postgres:17.6.1.165'
card = os.environ['HERMES_KANBAN_TASK']
if not re.fullmatch(r't_[a-f0-9]{8}', card):
    raise SystemExit('Cartão inválido')
sem_migration = '--sem-migration' in sys.argv
nonce = secrets.token_hex(8)
N = len((HERE / 'catalogo.txt').read_text().split('\n')) - 1
FUNCS = ("'locacao_docs_grupo','locacao_docs_faltando','locacao_partes_json','locacao_troca_plano','locacao_link_ler',"
         "'locacao_docs_padrao','locacao_doc_conjugal'")
# Lista personalizada de uma imobiliária (dado "antigo", antes da migration): item exclusivo + item antigo do fiador.
ANTES = """insert into locacao_config(organization_id) values (ensaio.id(102)) on conflict (organization_id) do nothing;
update locacao_config set documentos = jsonb_build_object(
  'locatario', jsonb_build_array('RG/CNH do locatário','Item Exclusivo da Imobiliária'),
  'fiador', jsonb_build_array('RG/CNH do fiador','Certidão de casamento do fiador (se casado)'),
  'proprietario', jsonb_build_array('RG/CNH do proprietário'),
  'fiador_pj', jsonb_build_array('Contrato social do fiador'),
  'caucao', jsonb_build_array()) where organization_id = ensaio.id(102);"""
# ACL de produção: funções internas fechadas ao navegador (REVOKE de produção das funções tocadas).
ACL = """REVOKE ALL ON FUNCTION public.locacao_docs_faltando(public.locacoes), public.locacao_partes_json(public.locacoes),
  public.locacao_docs_grupo(uuid, text), public.locacao_docs_padrao(), public.locacao_doc_conjugal(text)
  FROM PUBLIC, anon, authenticated;"""


def docker(*a):
    return sp.check_output(['docker', *a], text=True, timeout=60).strip()


def psql(user='postgres'):
    return ['docker', 'exec', '-i', cid, 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-U', user, '-d', 'postgres']


def sql(q, user='postgres'):
    r = sp.run(psql(user), input='set client_min_messages=warning;\n' + q + '\n', text=True, capture_output=True, timeout=120)
    if r.returncode or r.stderr:
        raise RuntimeError('SQL: ' + str(r.returncode) + ' ' + str(re.findall(r'(?:ERROR:  |WARNING:  )([^\n]{0,120})', r.stderr)[:4]))
    return r.stdout.strip()


def fp_def():
    return sql(f"""select md5(string_agg(pg_get_functiondef(oid), '' order by oid)) from pg_proc
      where pronamespace='public'::regnamespace and proname in ({FUNCS});""")


def fp_acl():
    return sql(f"""select md5(string_agg(oid::regprocedure::text||has_function_privilege('anon',oid,'execute')::text
      ||has_function_privilege('authenticated',oid,'execute')::text||has_function_privilege('service_role',oid,'execute')::text,
      '' order by oid::regprocedure::text)) from pg_proc where pronamespace='public'::regnamespace and proname in ({FUNCS});""")


def cfg():
    return sql("select md5(string_agg(organization_id::text||documentos::text, '' order by organization_id)) from locacao_config")


cid = docker('run', '-d', '--pull', 'never', '--name', 'pg-comprov-' + card + '-' + nonce, '--memory', '1g', '--label',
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
    sql(ANTES)
    sql(ACL)
    if not sem_migration:
        d0, a0, c0 = fp_def(), fp_acl(), cfg()
        sql(MIG)
        d1, a1, c1 = fp_def(), fp_acl(), cfg()
        assert d1 != d0 and c1 != c0, 'a migration não mudou nada'
        assert a1 == a0, 'ACL de produção mudou com a migration'
        sql(RB)
        assert fp_def() == d0, 'rollback não devolveu o texto anterior das funções'
        assert fp_acl() == a0, 'rollback mudou a ACL'
        assert cfg() == c0, 'rollback não restaurou as listas salvas'
        assert sql("select to_regprocedure('public.locacao_item_equiv(text)') is null and to_regclass('public.locacao_config_documentos_bkp_20270530') is null") == 't'
        sql(MIG)
        assert fp_def() == d1 and cfg() == c1 and fp_acl() == a0
        print('ROLLBACK_OK: aplica → reverte (funções, ACL e listas idênticas às anteriores) → reaplica (idêntico à 1ª aplicação)', flush=True)
    r = sp.run(['bash', KIT, str(HERE / 'suite.sql'), str(N), str(HERE / 'catalogo.txt')],
               env={**os.environ, 'PSQL': ' '.join(psql())})
    print('rc=', r.returncode)
    sys.exit(r.returncode)
finally:
    docker('rm', '-fv', cid)
