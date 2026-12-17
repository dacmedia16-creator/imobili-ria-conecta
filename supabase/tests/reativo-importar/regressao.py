"""F4 · regressao F1/F2/F3a pelo kit COM a migration 20270507120000 aplicada (a F4 entra depois das medidas da F1, que esperam o gate fechado). Uso: regressao.py"""
import importlib.util, os, subprocess as sp, sys
from pathlib import Path

here = Path(__file__).resolve().parent.parent/'reativo-banco'
sys.path.insert(0, str(here.parent/'reativo-lote'))
import laboratorio as lab  # type: ignore
from provas import executar  # type: ignore
_s = importlib.util.spec_from_file_location('lab_f2', here.parent/'reativo-executor'/'laboratorio.py')
ex = importlib.util.module_from_spec(_s); _s.loader.exec_module(ex)
f1, mig, repo, kit = ex.f1, ex.mig, ex.repo, ex.kit
f1mig = next(mig.glob('20270502120000_*.sql')); f1rb = next((repo/'docs/sql/rollback').glob('20270502120000_*.sql'))
f2mig = next(mig.glob('20270503120000_*.sql')); f3 = next(mig.glob('20270506120000_*.sql'))
f4 = next(mig.glob('20270507120000_*.sql'))
lab.sql(lab.legacy()); lab.sql(ex.extras())
lab.sql(f1mig.read_text()); lab.sql(f2mig.read_text()); lab.sql(f3.read_text())
base = list(lab.psql)
lab.sql('create database carga template postgres'); lab.psql[-1] = 'carga'
lab.sql('alter table reativo_lote.rodada alter column ativo set default true')
try:
    medidas = executar(lab.sql, lab.psql, f1, f1mig, f1rb)
except BaseException as e:
    print('PROVAS F1 FALHARAM:', str(e)[:400]); raise SystemExit(3)
lab.sql('alter table reativo_lote.rodada alter column ativo set default false')
lab.psql[:] = base
if os.environ.get('SEM_F4') != '1':
    lab.sql(f4.read_text())  # F4 depois das medidas da F1 (a F1 espera o gate fechado por desenho)
    print('F4 aplicada no template antes das suítes', flush=True)
lab.sql('create table lab_resultado(reservas int,saldo_apos_cancelamento int,normal_ms int,stress_ms int,comprometidos_apos_reaplicar int); insert into lab_resultado values '+str(medidas))
env = {**os.environ, 'PSQL': ' '.join(lab.psql)}
ativar = here/'ativar.sql'
rc = {}
for nome, d, tot in (('F1', f1, '110'), ('F2', ex.here, '110'), ('F3a', here, None)):
    if tot is None:
        tot = str(len([x for x in (d/'catalogo.txt').read_text().split('\n') if x.strip() and not x.startswith('# ')]))
    print(f'== {nome} ({tot}) ==', flush=True)
    rc[nome] = sp.run(['bash', kit/'runner-sql.sh', d/'suite.sql', tot, d/'catalogo.txt', f1/'provas.sql', f1/'simulador.sql', ativar, Path(__file__).resolve().parent/'ativar_f4.sql'], env=env).returncode
print('RC', rc)
