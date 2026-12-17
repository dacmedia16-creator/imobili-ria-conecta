"""F4 fatia 1 · aplica F1→F2a→F3a→F4 no laboratório efêmero (contêiner do cartão, rede none) e roda a suíte SQL pelo kit.
Uso: provar.py aplicar | ensaio | suite    (sem rede, sem dado real).  SEM_F4=1 = controle RED (suíte sem a migration)."""
import importlib.util, os, subprocess as sp, sys
from pathlib import Path

here = Path(__file__).resolve().parent
sys.path.insert(0, str(here.parent/'reativo-lote'))
import laboratorio as lab  # type: ignore

_s = importlib.util.spec_from_file_location('lab_f2', here.parent/'reativo-executor'/'laboratorio.py')
assert _s and _s.loader
ex = importlib.util.module_from_spec(_s); _s.loader.exec_module(ex)
f1, mig, repo, kit = ex.f1, ex.mig, ex.repo, ex.kit
rb = repo/'docs/sql/rollback'
g = lambda v: next(mig.glob(v+'_*.sql'))
r = lambda v: next(rb.glob(v+'_*.sql'))
modo = sys.argv[1]

if lab.sql("select count(*) from pg_tables where schemaname='public'") != '0': raise SystemExit('não vazio')
lab.sql(lab.legacy()); lab.sql(ex.extras())
for v in ('20270502120000', '20270503120000', '20270506120000'): lab.sql(g(v).read_text())
if os.environ.get('SEM_F4') != '1':
    lab.sql(g('20270507120000').read_text())
print('migrations aplicadas')
base = list(lab.psql)
f4, f4rb = g('20270507120000'), r('20270507120000')

if modo == 'aplicar':
    sys.exit(0)

if modo == 'ensaio':
    # aplica -> reverte -> aplica, com fotografia do que importa nas três pontas
    lab.sql('create database ensaio template postgres'); lab.psql[-1] = 'ensaio'
    lab.sql((f1/'provas.sql').read_text())
    q = ("select reativo_lote.executor_pronto()::text||'|'||(select count(*) from reativo_lote.coorte)||'|'"
         "||(select count(*) from reativo_lote.prova)||'|'||(to_regprocedure('public.lead_reativo_enviar(integer)') is not null)::text||'|'"
         "||(select position('<>300' in prosrc)>0 from pg_proc where oid='reativo_lote.impedimento(uuid,timestamptz)'::regprocedure)::text||'|'"
         "||(select position('p.evento IS NOT NULL' in prosrc)>0 from pg_proc where oid='reativo_lote.fichas(uuid,timestamptz,uuid[],uuid)'::regprocedure)::text")
    a = lab.sql(q); lab.sql(f4rb.read_text()); b = lab.sql(q)
    lab.sql(f4.read_text()); c = lab.sql(q); lab.sql(f4.read_text()); d = lab.sql(q)
    print('aplica   ', a); print('reverte  ', b); print('reaplica ', c); print('reaplica2', d)
    if a != 'false|300|300|true|false|false' or b != 'false|300|300|false|true|true' or c != a or d != a:
        raise SystemExit('ensaio falhou')
    print('ENSAIO OK')
    sys.exit(0)

# suite: fixture nova (rodada sem coorte; a prova relaxada é gravada pela própria importação)
lab.sql('create database carga template postgres'); lab.psql[-1] = 'carga'
lab.sql((f1/'provas.sql').read_text()+(here/'fixture.sql').read_text())
lab.psql[:] = base
env = {**os.environ, 'PSQL': ' '.join(lab.psql[:-1]+['carga'])}
linhas = (here/'catalogo.txt').read_text().split('\n')
total = str(len([x for x in linhas if x.strip() and not x.startswith('# ')]))
sp.run(['bash', kit/'runner-sql.sh', here/'suite.sql', total, here/'catalogo.txt'], env=env, check=True)
