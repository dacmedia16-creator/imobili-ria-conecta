"""F3a · aplica F1→F2a→F3a no laboratório efêmero (contêiner do cartão, rede none) e roda suítes SQL pelo kit.
Uso: provar.py regressao | ensaio | f3a   (sem rede, sem dado real)."""
import importlib.util, os, subprocess as sp, sys
from pathlib import Path

here = Path(__file__).resolve().parent
sys.path.insert(0, str(here.parent/'reativo-lote'))
import laboratorio as lab  # type: ignore  # F1 (carregado primeiro; o da F2 reutiliza este módulo)
from provas import executar  # type: ignore  # F1, sem alteração

_s = importlib.util.spec_from_file_location('lab_f2', here.parent/'reativo-executor'/'laboratorio.py')
assert _s and _s.loader
ex = importlib.util.module_from_spec(_s); _s.loader.exec_module(ex)
f1, mig, repo, kit = ex.f1, ex.mig, ex.repo, ex.kit
f1mig = next(mig.glob('20270502120000_*.sql')); f1rb = next((repo/'docs/sql/rollback').glob('20270502120000_*.sql'))
f2mig = next(mig.glob('20270503120000_*.sql'))
f3 = next(mig.glob('20270506120000_*.sql')); f3rb = next((repo/'docs/sql/rollback').glob('20270506120000_*.sql'))
modo = sys.argv[1]

if lab.sql("select count(*) from pg_tables where schemaname='public'") != '0': raise SystemExit('não vazio')
lab.sql(lab.legacy()); lab.sql(ex.extras())
lab.sql(f1mig.read_text()); lab.sql(f2mig.read_text())
if os.environ.get('SEM_F3A') != '1': lab.sql(f3.read_text()); lab.sql(f3.read_text())  # idempotente (SEM_F3A=1 = controle RED)
if os.environ.get('SEM_F3A') != '1' and lab.sql('select reativo_lote.executor_pronto()') != 'f': raise SystemExit('executor_pronto deveria ser false')
print('executor_pronto=false (migration, antes do simulador)')
base = list(lab.psql)

if modo == 'ensaio':
    lab.sql('create database ensaio template postgres'); lab.psql[-1] = 'ensaio'
    lab.sql((f1/'provas.sql').read_text()+(f1/'simulador.sql').read_text())
    lab.sql('update reativo_lote.rodada set ativo=true')
    lab.sql("select login(1); select lead_reativo_lote_iniciar(conferir(array[uid(1001)])); select count(*) from preparar();")
    lab.sql(f3.read_text())  # o simulador liga o gate; a migration o fecha de novo
    q = ("select reativo_lote.executor_pronto()::text||'|'||(select ativo::text from reativo_lote.rodada where org=uid(-1))||'|'"
         "||(to_regprocedure('public.lead_reativo_limpar_erro(uuid)') is not null)::text||'|'||(select count(*) from reativo_lote.membro)"
         "||'|'||(select count(*) from reativo_lote.selo)||'|'||reativo_lote.consumo(uid(-1))")
    a = lab.sql(q); lab.sql(f3rb.read_text()); b = lab.sql(q)
    lab.sql(f3.read_text()); c = lab.sql(q)
    print('aplica', a, '| reverte', b, '| reaplica', c)
    # reverte: mantém chave, selo, membro e consumo; a RPC nova perde a concessão; executor_pronto segue false.
    if a != c or a != 'false|true|true|1|1|1' or b != 'false|true|true|1|1|1': raise SystemExit('ensaio falhou')
    print('ENSAIO OK')
    sys.exit(0)

# Regressão e suíte nova: mesma carga/medidas da F2 (banco carga). A chave é ligada só dentro da transação desfeita do runner.
lab.sql('create database carga template postgres'); lab.psql[-1] = 'carga'
lab.sql('alter table reativo_lote.rodada alter column ativo set default true')  # só no laboratório: as provas da F1 são anteriores à chave
medidas = executar(lab.sql, lab.psql, f1, f1mig, f1rb)
lab.sql('alter table reativo_lote.rodada alter column ativo set default false')
lab.psql[:] = base
lab.sql('create table lab_resultado(reservas int,saldo_apos_cancelamento int,normal_ms int,stress_ms int,comprometidos_apos_reaplicar int); insert into lab_resultado values '+str(medidas))
env = {**os.environ, 'PSQL': ' '.join(lab.psql)}
ativar = here/'ativar.sql'
if modo == 'regressao':
    print('== regressão F1 (SQL 110) ==', flush=True)
    sp.run(['bash',kit/'runner-sql.sh',f1/'suite.sql','110',f1/'catalogo.txt',f1/'provas.sql',f1/'simulador.sql',ativar], env=env, check=True)
    print('== regressão F2 (SQL 110) ==', flush=True)
    sp.run(['bash',kit/'runner-sql.sh',ex.here/'suite.sql','110',ex.here/'catalogo.txt',f1/'provas.sql',f1/'simulador.sql',ativar], env=env, check=True)
else:
    print('== F3a (SQL) ==', flush=True)
    linhas = (here/'catalogo.txt').read_text().split('\n')
    total = str(len([x for x in linhas if x.strip() and not x.startswith('# ')]))
    sp.run(['bash',kit/'runner-sql.sh',here/'suite.sql',total,here/'catalogo.txt',f1/'provas.sql',f1/'simulador.sql',ativar], env=env, check=True)
