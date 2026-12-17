"""t_4efb8cf0 · parada antecipada em 300 aptos (migration 20270509120000) no laboratório efêmero (contêiner do cartão, rede none).
Aplica F1→F2a→F3a→F4→parada e roda a suíte SQL pelo kit. Uso: provar_parada.py ensaio | suite   (sem rede, sem dado real).
SEM_PARADA=1 = controle RED (suíte sem a migration nova)."""
import importlib.util, os, subprocess as sp, sys
from pathlib import Path

here = Path(__file__).resolve().parent
sys.path.insert(0, str(here.parent/'reativo-lote'))
import laboratorio as lab  # type: ignore

_s = importlib.util.spec_from_file_location('lab_f2', here.parent/'reativo-executor'/'laboratorio.py')
assert _s and _s.loader
ex = importlib.util.module_from_spec(_s); _s.loader.exec_module(ex)
f1, mig, repo, kit = ex.f1, ex.mig, ex.repo, ex.kit
g = lambda v: next(mig.glob(v+'_*.sql'))
modo = sys.argv[1]
V = '20270509120000'
nova = g(V)
rollback = next((repo/'docs/sql/rollback').glob(V+'_*.sql'))

if lab.sql("select count(*) from pg_tables where schemaname='public'") != '0': raise SystemExit('não vazio')
lab.sql(lab.legacy()); lab.sql(ex.extras())
for v in ('20270502120000', '20270503120000', '20270506120000', '20270507120000'): lab.sql(g(v).read_text())
print('F1..F4 aplicadas')
if os.environ.get('SEM_PARADA') != '1':
    lab.sql(nova.read_text())
    print('parada aplicada')
base = list(lab.psql)

fotografia = ("select (select count(*) from pg_proc where oid='reativo_lote.classificar_baixa(uuid,uuid,timestamptz)'::regprocedure)::text||'|'"
              "||(select position('classificar_baixa' in prosrc)>0 from pg_proc where oid='reativo_lote.importar_gravar(uuid,uuid)'::regprocedure)::text||'|'"
              "||(select position('antecipada' in prosrc)>0 from pg_proc where oid='reativo_lote.importar_pagina(uuid,uuid,integer,jsonb,jsonb,boolean)'::regprocedure)::text")

if modo == 'ensaio':
    a = lab.sql(fotografia); lab.sql(rollback.read_text())
    try: b = lab.sql(fotografia)
    except RuntimeError: b = 'sem_classificar'
    lab.sql(nova.read_text()); c = lab.sql(fotografia)
    print('aplica   ', a); print('reverte  ', b); print('reaplica ', c)
    if a != '1|true|true' or b not in ('sem_classificar', '0|false|false') or c != a:
        raise SystemExit('ensaio falhou')
    print('ENSAIO OK (aplica -> reverte -> aplica)')
    sys.exit(0)

lab.sql('create database carga template postgres'); lab.psql[-1] = 'carga'
lab.sql((f1/'provas.sql').read_text()+(here/'fixture.sql').read_text())
lab.psql[:] = base
env = {**os.environ, 'PSQL': ' '.join(lab.psql[:-1]+['carga'])}
linhas = (here/'catalogo_parada.txt').read_text().split('\n')
total = str(len([x for x in linhas if x.strip() and not x.startswith('# ')]))
sp.run(['bash', kit/'runner-sql.sh', here/'suite_parada.sql', total, here/'catalogo_parada.txt'], env=env, check=True)
