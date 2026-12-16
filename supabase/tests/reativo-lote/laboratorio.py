"""Laboratório sintético local. Não aceita URL, PSQL ou banco preexistente."""
import os, re, subprocess as sp
from pathlib import Path

here = Path(__file__).resolve().parent
repo = here.parents[2]
migrations = repo/'supabase/migrations'
task = os.environ.get('HERMES_KANBAN_TASK','t_4964cc4d')
if not re.fullmatch('t_[a-f0-9]{8}',task): raise SystemExit('cartão inválido')
name = 'pg-'+task
psql = ['docker','exec','-i',name,'psql','-U','postgres','-d','postgres']

def sql(command):
    r = sp.run(psql+['-XqAt','-v','ON_ERROR_STOP=1'],input=command,text=True,capture_output=True)
    if r.returncode or 'WARNING:' in r.stderr:
        raise RuntimeError(r.stderr[:450])
    return r.stdout.strip()

def legacy():
    code = (here/'base.sql').read_text()
    context, = migrations.glob('20261002000002_*.sql')
    session = re.search(r'CREATE FUNCTION public.mt_pc_auth_session\(\).*?END \$\$;',context.read_text(),re.S)
    if not session: raise ValueError('mt_pc_auth_session')
    code += session.group(0)+'\n'
    for version,names in {
        '20261025180000':'lead_ia_contatos', '20261122120100':'leads_enabled',
        '20261125120000':'lead_aquecer_horario lead_aquecer_nome lead_aquecer_teve_contato lead_aquecer_ultima_interacao',
        '20261126120000':'lead_aquecer_na_lista',
        '20270108120000':'lead_aquecer_reativacao_lead lead_aquecer_texto_ok',
        '20270115120000':'lead_reativo_e_dono lead_aquecer_texto',
        '20270121120000':'lead_aquecer_elegivel',
        '20270124120000':'lead_aquecer_preparar_chips',
    }.items():
        path, = migrations.glob(version+'_*.sql')
        for fn in names.split():
            match = re.search(r'CREATE OR REPLACE FUNCTION public\.'+fn+r'\(.*?\bAS (\$\w*\$).*?\1;',path.read_text(),re.S)
            if not match: raise ValueError(fn)
            code += match.group(0)+'\n'
    return code

if __name__=='__main__':
    info = sp.check_output(['docker','inspect','--format','{{.HostConfig.NetworkMode}} {{index .Config.Labels "max.cartao"}} {{.HostConfig.Memory}}',name], text=True)
    if info.strip()!=f'none {task} 1073741824': raise SystemExit('contêiner incorreto')
    if sql("select count(*) from pg_tables where schemaname='public'")!='0': raise SystemExit('não vazio')
    sql(legacy())
    before = (here/'antes.sql').read_text()
    try: sql('begin;'+before+'rollback;')
    except RuntimeError as e:
        if 'ERROR:  primeira sem lote' not in str(e): raise
        print('RED comprovado: primeira sem lote')
    else: raise SystemExit('faltou controle positivo legado')
    from provas import executar
    migration, = migrations.glob('20270502120000_*.sql')
    rollback, = (repo/'docs/sql/rollback').glob('20270502120000_*.sql')
    sql(migration.read_text())
    sql(before)
    sql('create database carga template postgres')
    psql[-1]='carga'
    medidas = executar(sql,psql,here,migration,rollback)
    psql[-1]='postgres'
    if len(medidas)!=5 or not all(type(x) is int for x in medidas): raise ValueError('medidas')
    sql('create table lab_resultado(reservas int,saldo_apos_cancelamento int,normal_ms int,stress_ms int,comprometidos_apos_reaplicar int); insert into lab_resultado values '+str(medidas))
    kit = Path('/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes')
    sp.run(['bash',kit/'runner-sql.sh',here/'suite.sql','110',here/'catalogo.txt',here/'provas.sql',here/'simulador.sql'],
           env={**os.environ,'PSQL':' '.join(psql)},check=True)
