#!/usr/bin/env python3
"""Regressão de CONCORRÊNCIA da migration 20270328160000 (t_7729fdfd, revisão 2 item 1). Só banco DESCARTÁVEL.

Duas conexões reais gravam a MESMA pessoa quando ainda NÃO existe linha em corretor_contratos (o caso em que FOR UPDATE
não trava nada):
  1) A (admin) grava 60% com prazo final e segura a transação; B (super_admin) grava 70% sem prazo -> B tem de ESPERAR
     (lock confirmado em pg_stat_activity); depois do COMMIT de A, a linha fica 70%/sem prazo e os dois eventos são
     A: NULL->60 (não tinha prazo, tem prazo) e B: 60->70 (tinha prazo, não tem) — nunca NULL->70.
  2) A (admin) grava a DATA de início (contrato_corretor_salvar) e segura; B grava 60% com prazo final ANTES dessa data
     -> B espera e, depois do COMMIT de A, é recusado pela regra da RPC (22023), não pela constraint (23514): prova que
     as duas RPCs usam a mesma trava por imobiliária/pessoa e leem o estado já gravado.
ALVO (revisão 3, decisão MAX Principal): o script NÃO aceita banco de fora. Ele mesmo cria um contêiner descartável
(imagem CONC_IMAGEM, padrão f1r2-pg:base) com `--network none`, sem volume, sem porta e com um marcador aleatório desta
execução (rótulo ccp.conc.token). Antes de QUALQUER SQL confere no `docker inspect` do id que ele criou: marcador igual,
rede "none", nenhum mount (nem volume anônimo da imagem), nenhuma porta publicada/exposta. Depois, só leitura: banco sem
nenhum profile e sem corretor_contratos. Qualquer falha = alvo recusado: nenhum DDL, DML ou limpeza é enviado;
desfazer() só roda se o setup DESTA execução começou. No fim o contêiner criado (e só ele, pelo id) é removido.
PSQL_DOCKER (uso antigo, alvo externo) é recusado sem chamar o docker.
Saída só no protocolo do kit (ok/FALHA <rótulo> e TOTAL=); nunca imprime linha.
Uso: python3 supabase/tests/corretor_contratos_percentual_concorrencia.py
TOTAL esperado = 8. Regressão da guarda (docker falso): src/lib/corretor-contratos-concorrencia-guarda.test.ts.
"""
import json
import os
import secrets
import subprocess as sp
import sys
import time
from pathlib import Path

if os.environ.get("PSQL_DOCKER"):
    print("FALHA alvo_recusado: PSQL_DOCKER nao e aceito; o ensaio cria o proprio banco descartavel")
    sys.exit(2)
IMAGEM = os.environ.get("CONC_IMAGEM", "f1r2-pg:base")
TOKEN = secrets.token_hex(12)
NOME = "ccp-conc-" + TOKEN[:12]
ROTULO = "ccp.conc.token"
CONT = ""  # id do contêiner criado por ESTA execução (preenchido só depois da guarda)
ROOT = Path(__file__).resolve().parents[2]
MIG = ROOT / "supabase" / "migrations"
RB = ROOT / "supabase" / "rollback"
V1 = MIG / "20270328150000_corretor_contratos.sql"
V2 = MIG / os.environ.get("V2_ARQUIVO", "20270328160000_corretor_contratos_percentual.sql")
if os.environ.get("V2_CAMINHO"):  # controle negativo: mutante da v2
    V2 = Path(os.environ["V2_CAMINHO"])
FIX = ROOT / "supabase" / "tests" / "corretor_contratos_pct_rollback_ensaio.sql"


def db():
    if not CONT:  # nunca há psql antes de a guarda aprovar o contêiner desta execução
        raise RuntimeError("alvo nao aprovado")
    return ["docker", "exec", "-i", CONT, "psql", "-XqAt", "-U", "supabase_admin", "-d", "postgres",
            "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=sqlstate"]


class AlvoRecusado(Exception):
    pass


def docker(*args, timeout=120):
    return sp.run(["docker", *args], text=True, capture_output=True, timeout=timeout)


def criar():
    """Cria o contêiner descartável DESTA execução: sem rede, sem volume, sem porta, com marcador aleatório."""
    r = docker("run", "-d", "--name", NOME, "--network", "none", "--label", f"{ROTULO}={TOKEN}", IMAGEM)
    cid = r.stdout.strip()
    if r.returncode != 0 or not cid:
        raise AlvoRecusado("criar")
    return cid


def guarda(cid):
    """Só leitura. Recusa se o contêiner não for comprovadamente o desta execução e isolado."""
    r = docker("inspect", "--type", "container", cid, timeout=30)
    if r.returncode != 0:
        raise AlvoRecusado("inspect")
    try:
        info = json.loads(r.stdout)
        assert isinstance(info, list) and len(info) == 1
        c = info[0]
        hc = c.get("HostConfig") or {}
        ns = c.get("NetworkSettings") or {}
        cfg = c.get("Config") or {}
        checks = [
            c.get("Id", "").startswith(cid) or cid.startswith(c.get("Id", "")[:12]),
            c.get("Name") == "/" + NOME,
            (cfg.get("Labels") or {}).get(ROTULO) == TOKEN,
            hc.get("NetworkMode") == "none",
            set((ns.get("Networks") or {}).keys()) <= {"none"},
            not (c.get("Mounts") or []),
            not (hc.get("Binds") or []),
            not (hc.get("Mounts") or []),
            not (hc.get("VolumesFrom") or []),
            not (hc.get("Tmpfs") or {}),
            not (cfg.get("Volumes") or {}),
            not (hc.get("PortBindings") or {}),
            not hc.get("PublishAllPorts"),
            not any(v for v in (ns.get("Ports") or {}).values()),
            not hc.get("Privileged"),
        ]
    except (ValueError, AssertionError, AttributeError, TypeError):
        raise AlvoRecusado("inspect_formato")
    if not all(checks):
        raise AlvoRecusado("isolamento")


def banco_vazio(cid):
    """Só leitura (SELECT), depois de a guarda aprovar o contêiner."""
    global CONT
    CONT = cid
    pre = ""
    for _ in range(90):
        r = sp.run(db(), input="SELECT (SELECT count(*) FROM public.profiles) || '|' ||"
                   " (to_regclass('public.corretor_contratos') IS NULL)::text;", text=True,
                   capture_output=True, timeout=30)
        if r.returncode == 0:
            pre = r.stdout.strip()
            break
        time.sleep(1)
    if pre != "0|true":
        CONT = ""
        raise AlvoRecusado("banco_nao_vazio")


ORG = "c0000000-0000-4000-8000-0000000000c0"
ADM = "c0000000-0000-4000-8000-000000000001"   # admin (fictício)
SUP = "c0000000-0000-4000-8000-000000000002"   # super_admin (fictício)
ALVO1 = "c0000000-0000-4000-8000-000000000003"  # corretor sem contrato
ALVO2 = "c0000000-0000-4000-8000-000000000004"  # corretor sem contrato (caso 2)
TODOS = (ADM, SUP, ALVO1, ALVO2)

resultados = []


def ok(cond, rotulo):
    resultados.append((bool(cond), rotulo))


def run(sql):
    r = sp.run(db(), input=sql, text=True, capture_output=True, timeout=60)
    if r.returncode != 0:
        raise RuntimeError("psql falhou (rc=%d)" % r.returncode)
    return r.stdout.strip()


def sessao(app, ator, chamada):
    return (f"SET application_name='{app}'; BEGIN; SET LOCAL statement_timeout='15s';\n"
            f"SELECT set_config('request.jwt.claim.sub','{ator}',true),"
            f" set_config('request.jwt.claims','{{\"sub\":\"{ator}\",\"role\":\"authenticated\"}}',true),"
            f" set_config('mt.ctx','',true);\n"
            f"SET LOCAL ROLE authenticated;\nSELECT 'R=ok' FROM (SELECT {chamada}) x;\n")


def abrir():
    return sp.Popen(db(), stdin=sp.PIPE, stdout=sp.PIPE, stderr=sp.PIPE, text=True)


def escrever(p, texto, fechar=False):
    p.stdin.write(texto)
    p.stdin.flush()
    if fechar:
        p.stdin.close()


def ler_r(p):
    for _ in range(10):
        linha = p.stdout.readline()
        if not linha:
            return None
        if linha.startswith("R="):
            return linha.strip()
    return None


def esperando(app):
    for _ in range(100):
        n = run(f"SELECT count(*) FROM pg_stat_activity WHERE application_name='{app}' AND wait_event_type='Lock'"
                " AND cardinality(pg_blocking_pids(pid)) > 0;")
        if n == "1":
            return True
        time.sleep(0.1)
    return False


def fim(p):
    out, err = p.communicate(timeout=30)
    erro = next((l.split(":", 1)[0].strip() for l in err.splitlines() if l.startswith(("ERROR", "psql"))), "")
    # VERBOSITY=sqlstate: "ERROR:  22023" -> pega só o código.
    cod = next((l.split()[-1] for l in err.splitlines() if l.startswith("ERROR")), "")
    return p.returncode, ("R=ok" in out), cod or erro


def duas_conexoes(ator_a, chamada_a, ator_b, chamada_b):
    a = abrir()
    b = None
    try:
        escrever(a, sessao("ccp_conc_a", ator_a, chamada_a))
        ra = ler_r(a)
        b = abrir()
        escrever(b, sessao("ccp_conc_b", ator_b, chamada_b) + "COMMIT;\n", fechar=True)
        b_esperou = esperando("ccp_conc_b")
        escrever(a, "COMMIT;\n", fechar=True)
        rca, _, _ = fim(a)
        rcb, okb, codb = fim(b)
        return ra == "R=ok" and rca == 0, b_esperou, rcb, okb, codb
    finally:
        for p in (a, b):
            if p is not None and p.poll() is None:
                p.kill()


def preparar():
    sql = ("BEGIN; SET LOCAL client_min_messages=warning;\n" + V1.read_text() + FIX.read_text() + V2.read_text() +
           f"""
    SET LOCAL session_replication_role = replica;
    INSERT INTO auth.users (id) VALUES ('{ALVO2}');
    INSERT INTO public.profiles (id, nome, ativo, organization_id) VALUES ('{ALVO2}', 'Pessoa RB4', true, '{ORG}');
    INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES ('{ORG}', '{ALVO2}', true);
    SET LOCAL session_replication_role = origin;
    INSERT INTO public.user_roles(user_id, role, organization_id) VALUES
      ('{ADM}','admin','{ORG}'), ('{SUP}','super_admin','{ORG}'), ('{ALVO1}','corretor','{ORG}'),
      ('{ALVO2}','corretor','{ORG}');
    COMMIT;""")
    run(sql)


def desfazer():
    ids = ",".join(f"'{i}'" for i in TODOS)
    run(f"""BEGIN; SET LOCAL client_min_messages=warning;
    {(RB / '20270328160000_corretor_contratos_percentual.sql').read_text()}
    {(RB / '20270328150000_corretor_contratos.sql').read_text()}
    SET LOCAL session_replication_role = replica;
    DELETE FROM public.activity_logs WHERE organization_id = '{ORG}';
    DELETE FROM public.user_roles WHERE user_id IN ({ids});
    DELETE FROM public.organization_members WHERE user_id IN ({ids});
    DELETE FROM public.profiles WHERE id IN ({ids});
    DELETE FROM auth.users WHERE id IN ({ids});
    DELETE FROM public.organizations WHERE id = '{ORG}';
    COMMIT;""")
    pos = run("SELECT (SELECT count(*) FROM public.profiles) || '|' || (to_regclass('public.corretor_contratos') IS NULL)"
              f" || '|' || (SELECT count(*) FROM public.activity_logs WHERE organization_id = '{ORG}');")
    return pos == "0|true|0"


def eventos(alvo, acao):
    return run(
        "SELECT coalesce(string_agg(concat_ws(':', CASE autor_id WHEN '" + ADM + "' THEN 'adm' WHEN '" + SUP +
        "' THEN 'sup' ELSE 'outro' END, coalesce(payload->>'percentual_antes','NULL') || '>' || (payload->>'percentual'),"
        " payload->>'tinha_prazo_final', payload->>'tem_prazo_final'), ',' ORDER BY created_at, id), '')"
        f" FROM public.activity_logs WHERE organization_id='{ORG}' AND acao='{acao}' AND payload->>'alvo'='{alvo}';")


def principal():
    # 1) Primeira gravação concorrente sem linha: A 60% com prazo; B 70% sem prazo.
    a_ok, b_esperou, rcb, okb, codb = duas_conexoes(
        ADM, f"public.contrato_corretor_percentual_salvar('{ALVO1}', 60::smallint, DATE '2027-06-30')",
        SUP, f"public.contrato_corretor_percentual_salvar('{ALVO1}', 70::smallint, NULL)")
    ok(a_ok and b_esperou, "concorrencia_pct_b_espera_a_primeira_gravacao")
    ok(rcb == 0 and okb, "concorrencia_pct_b_conclui_depois_do_commit_de_a")
    linha = run("SELECT count(*) || '|' || max(percentual) || '|' || (max(prazo_final) IS NULL)::text || '|' ||"
                f" bool_and(atualizado_por = '{SUP}' AND criado_por = '{ADM}')::text"
                f" FROM public.corretor_contratos WHERE organization_id='{ORG}' AND user_id='{ALVO1}';")
    ok(linha == "1|70|true|true", "concorrencia_pct_linha_final_70_sem_prazo_autor_b")
    ev = eventos(ALVO1, "corretor_contrato_percentual_salvo")
    ok(ev.split(",")[0:1] == ["adm:NULL>60:false:true"], "concorrencia_pct_evento_a_null_60_autor_a")
    ok(ev.split(",")[1:] == ["sup:60>70:true:false"], "concorrencia_pct_evento_b_60_70_tinha_prazo_autor_b")
    # 2) Data de início (RPC antiga) x percentual com prazo final antes dela, mesma pessoa sem linha.
    a_ok, b_esperou, rcb, okb, codb = duas_conexoes(
        ADM, f"public.contrato_corretor_salvar('{ALVO2}', DATE '2027-01-10', 12::smallint)",
        SUP, f"public.contrato_corretor_percentual_salvar('{ALVO2}', 60::smallint, DATE '2026-12-31')")
    ok(a_ok and b_esperou, "concorrencia_data_x_pct_b_espera_a")
    linha2 = run("SELECT count(*) || '|' || max(data_contrato)::text || '|' || (max(percentual) IS NULL)::text || '|' ||"
                 " (max(prazo_final) IS NULL)::text"
                 f" FROM public.corretor_contratos WHERE organization_id='{ORG}' AND user_id='{ALVO2}';")
    ok(rcb != 0 and not okb and codb == "22023" and linha2 == "1|2027-01-10|true|true"
       and eventos(ALVO2, "corretor_contrato_percentual_salvo") == "",
       "concorrencia_data_x_pct_b_recusado_22023_sem_efeito")


def remover_proprio(cid):
    """Remove SÓ o contêiner criado e comprovado por esta execução (pelo id; marcador conferido antes)."""
    r = docker("inspect", "--type", "container", "--format", "{{index .Config.Labels \"%s\"}}" % ROTULO, cid,
               timeout=30)
    if r.returncode == 0 and r.stdout.strip() == TOKEN:
        docker("rm", "-f", "-v", cid, timeout=60)


limpo = False
cid = ""
setup_iniciado = False
try:
    try:
        cid = criar()
        guarda(cid)          # recusa = AlvoRecusado; nenhum psql foi chamado
        banco_vazio(cid)     # só SELECT; recusa = AlvoRecusado, CONT volta a vazio
        setup_iniciado = True
        preparar()
        try:
            principal()
        finally:
            limpo = desfazer()
    except AlvoRecusado as e:
        print("FALHA alvo_recusado: %s" % e.args[0])
        sys.exit(1)
    except Exception as e:  # noqa: BLE001 — saída sem dado, só o tipo do erro
        print("FALHA execucao: %s" % type(e).__name__)
        if setup_iniciado and not limpo:
            try:
                desfazer()
            except Exception:  # noqa: BLE001
                pass
        sys.exit(1)
finally:
    if cid:
        remover_proprio(cid)
ok(limpo, "concorrencia_banco_volta_ao_estado_inicial")

for c, rot in resultados:
    print(("ok    " if c else "FALHA ") + rot)
n = len(resultados)
f = sum(1 for c, _ in resultados if not c)
print("TOTAL=%d ok=%d falhas=%d" % (n, n - f, f))
sys.exit(0 if (n == 8 and f == 0) else 1)
