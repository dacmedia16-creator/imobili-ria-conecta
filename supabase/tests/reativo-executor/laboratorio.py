"""F2 · laboratório sintético local (rede none, 1 GiB, contêiner do cartão). Sem URL, credencial ou transporte.

Ordem: base F1 + funções reais → controle RED da F1 → F1 → controle RED da F2 (fila comum) → F2a →
regressão F1 (provas + suíte 110) → ensaio aplica/reverte/reaplica da F2a → suíte F2 110 pelo kit.
"""
import os, re, subprocess as sp, sys
from pathlib import Path

here = Path(__file__).resolve().parent
f1 = here.parent/'reativo-lote'
sys.path.insert(0, str(f1))
import laboratorio as lab  # noqa: E402  (F1, sem alteração)

repo = here.parents[2]
mig = repo/'supabase/migrations'
kit = Path('/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes')

# Entradas da fila comum/antiga e o resultado do executor, extraídas das migrations (última definição).
EXTRAS = {
    '20261030220000': 'lead_ia_liberado lead_ia_primeira_auto_proximo',
    '20261031200000': 'lead_ia_reengajar_reservar',
    '20261031190000': 'lead_ia_toque15_elegivel',
    '20261027200000': 'lead_ia_espera_preparar',
    '20261125120000': 'lead_ia_envio_reservar lead_aquecer_pausar_interno',
    '20270304120000': 'lead_ia_iniciar',
    '20261127120000': 'lead_aquecer_resultado lead_aquecer_pausar_chip',
    '20270108120000': 'lead_aquecer_chip_do_lead lead_aquecer_freio',
}

def extras():
    code = 'set check_function_bodies=off;\n'+(here/'base.sql').read_text()
    for version, names in EXTRAS.items():
        path, = mig.glob(version+'_*.sql')
        text = path.read_text()
        for fn in names.split():
            found = list(re.finditer(r'CREATE OR REPLACE FUNCTION public\.'+fn+r'\(.*?\bAS (\$\w*\$).*?\1;', text, re.S))
            if not found: raise ValueError(fn)
            code += found[-1].group(0)+'\n'
    return code+'reset check_function_bodies;\n'

def red(arquivo, marca):
    try: lab.sql('begin;'+arquivo.read_text()+'rollback;')
    except RuntimeError as e:
        if marca not in str(e): raise
        return True
    return False

if __name__ == '__main__':
    info = sp.check_output(['docker','inspect','--format','{{.HostConfig.NetworkMode}} {{index .Config.Labels "max.cartao"}} {{.HostConfig.Memory}}',lab.name], text=True)
    if info.strip() != f'none {lab.task} 1073741824': raise SystemExit('contêiner incorreto')
    if lab.sql("select count(*) from pg_tables where schemaname='public'") != '0': raise SystemExit('não vazio')
    lab.sql(lab.legacy())
    lab.sql(extras())
    if not red(f1/'antes.sql', 'primeira sem lote'): raise SystemExit('faltou controle RED da F1')
    f1mig, = mig.glob('20270502120000_*.sql')
    f1rb, = (repo/'docs/sql/rollback').glob('20270502120000_*.sql')
    lab.sql(f1mig.read_text())
    lab.sql('begin;'+(f1/'antes.sql').read_text()+'rollback;')
    if not red(here/'antes.sql', 'fila comum sem lote'): raise SystemExit('faltou controle RED da F2')
    print('RED comprovado: fila comum sem lote (antes da F2a)')
    f2mig, = mig.glob('20270503120000_*.sql')
    f2rb, = (repo/'docs/sql/rollback').glob('20270503120000_*.sql')
    lab.sql(f2mig.read_text())
    lab.sql('begin;'+(here/'antes.sql').read_text()+'rollback;')
    print('GREEN: fila comum não escolhe nem reserva primeira da Reativação (depois da F2a)')
    # Ensaio da F2a em cópia própria: aplica → reverte → reaplica, preservando trava e histórico.
    lab.sql('create database ensaio template postgres')
    psql_base = list(lab.psql)
    lab.psql[-1] = 'ensaio'
    lab.sql((f1/'provas.sql').read_text()+(f1/'simulador.sql').read_text())
    lab.sql("select login(1); select lead_reativo_lote_iniciar(conferir(array[uid(1001)])); select count(*) from preparar();"
            "select lead_reativo_saida(envio) from reativo_lote.membro;"
            "select lead_reativo_conciliar(envio,'sem_id',null,null) from reativo_lote.membro;")
    antes = lab.sql("select count(*) filter(where saida is not null)||'|'||max(resposta)||'|'||reativo_lote.consumo(uid(-1)) from reativo_lote.membro")
    lab.sql(f2rb.read_text())
    meio = lab.sql("select reativo_lote.executor_pronto()::text||'|'||has_function_privilege('service_role','lead_reativo_conciliar(uuid,text,text,timestamptz)','execute')::text"
                   "||'|'||(select count(*) from reativo_lote.membro where saida is not null and resposta='sem_id')"
                   "||'|'||reativo_lote.barrado((select l from leads l where id=uid(1002)))::text")
    lab.sql(f2mig.read_text()); lab.sql(f2mig.read_text())
    depois = lab.sql("select count(*) filter(where saida is not null)||'|'||max(resposta)||'|'||reativo_lote.consumo(uid(-1))||'|'||"
                     "has_function_privilege('service_role','lead_reativo_conciliar(uuid,text,text,timestamptz)','execute')::text||'|'||reativo_lote.executor_pronto()::text from reativo_lote.membro")
    if antes != '1|sem_id|1' or meio != 'false|false|1|true' or depois != '1|sem_id|1|true|false':
        raise SystemExit(f'ensaio: {antes} / {meio} / {depois}')
    print(f'ensaio F2a aplica={antes} reverte={meio} reaplica={depois}')
    lab.psql[:] = psql_base
    # Regressão F1 completa, com a F2a aplicada (mesmas provas, mesma suíte 110 do kit).
    lab.sql('create database carga template postgres')
    lab.psql[-1] = 'carga'
    from provas import executar  # F1, sem alteração
    medidas = executar(lab.sql, lab.psql, f1, f1mig, f1rb)
    lab.psql[:] = psql_base
    if len(medidas) != 5 or not all(type(x) is int for x in medidas): raise ValueError('medidas')
    lab.sql('create table lab_resultado(reservas int,saldo_apos_cancelamento int,normal_ms int,stress_ms int,comprometidos_apos_reaplicar int); insert into lab_resultado values '+str(medidas))
    env = {**os.environ, 'PSQL': ' '.join(lab.psql)}
    print('== regressão F1 (SQL 110) ==', flush=True)
    sp.run(['bash',kit/'runner-sql.sh',f1/'suite.sql','110',f1/'catalogo.txt',f1/'provas.sql',f1/'simulador.sql'], env=env, check=True)
    print('== F2 (SQL 110) ==', flush=True)
    sp.run(['bash',kit/'runner-sql.sh',here/'suite.sql','110',here/'catalogo.txt',f1/'provas.sql',f1/'simulador.sql'], env=env, check=True)
