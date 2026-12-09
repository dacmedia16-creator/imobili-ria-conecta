#!/usr/bin/env python3
"""Regressão de CONCORRÊNCIA da migration 20270407120000 (t_9c25788e, revisão 1 item 1). Só banco descartável.

Duas conexões reais gravam no MESMO corretor/ano quando ainda NÃO existe linha (o caso em que FOR UPDATE não trava):
  A) diretoria grava vgc=100 e segura a transação aberta;
  B) gestor da equipe grava vgc=200 -> tem de ESPERAR (lock confirmado em pg_stat_activity) e, depois do COMMIT de A,
     registrar 100 -> 200 (não NULL -> 200).
  C) depois, as duas conexões gravam o MESMO valor 300 em paralelo -> 1 linha de histórico (200 -> 300), a outra
     chamada devolve alterado=false; o "último ajuste" é de quem gravou de fato.
Saída só no protocolo do kit (ok/FALHA <rótulo> e TOTAL=). Nunca imprime linha de tabela. Uso:
  PSQL_DOCKER=<container> python3 supabase/tests/metas_quadro_concorrencia.py
O banco precisa ter o fixture (metas_quadro_fixture.sql) e a migration aplicados e COMMITADOS; o script apaga ao final
só as linhas que ele criou (corretor c_a2 da equipe A fictícia).
TOTAL esperado = 4.
"""
import os
import subprocess as sp
import sys
import time

CONT = os.environ.get("PSQL_DOCKER", "")
if not CONT:
    print("FALHA configuracao: defina PSQL_DOCKER")
    sys.exit(2)
DB = ["docker", "exec", "-i", CONT, "psql", "-XqAt", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"]
ALVO = "a9000000-0000-4000-8000-000000000005"   # c_a2 (equipe A) — fictício
ADM = "a9000000-0000-4000-8000-000000000001"    # diretoria
GEST = "a9000000-0000-4000-8000-000000000002"   # gestor da equipe A

resultados = []


def ok(cond, rotulo):
    resultados.append((bool(cond), rotulo))


def run(sql):
    r = sp.run(DB, input=sql, text=True, capture_output=True, timeout=30)
    if r.returncode != 0:
        raise RuntimeError("psql falhou (rc=%d)" % r.returncode)
    return r.stdout.strip()


def ajustar(ator, valor, app):
    return (f"SET application_name='{app}'; BEGIN; SET LOCAL statement_timeout='15s';"
            f"SELECT set_config('request.jwt.claim.sub','{ator}',true), set_config('mt.ctx','',true);"
            f"SET LOCAL ROLE authenticated;"
            f"SELECT 'R=' || (public.metas_quadro_ajustar('{ALVO}',2027,'vgc',{valor})->>'alterado');\n")


def limpar():
    run(f"DELETE FROM public.metas_quadro_historico WHERE user_id='{ALVO}';"
        f"DELETE FROM public.metas_quadro_ajuste WHERE user_id='{ALVO}';")


def ler_r(p):
    """Lê a saída da conexão aberta até a linha R=… (ignora a linha do set_config)."""
    assert p.stdout is not None
    for _ in range(10):
        linha = p.stdout.readline()
        if not linha:
            return None
        if linha.startswith("R="):
            return linha.strip()
    return None


def abrir():
    return sp.Popen(DB, stdin=sp.PIPE, stdout=sp.PIPE, stderr=sp.PIPE, text=True)


def escrever(p, texto, fechar=False):
    assert p.stdin is not None
    p.stdin.write(texto)
    p.stdin.flush()
    if fechar:
        p.stdin.close()


def esperando(app):
    for _ in range(100):
        n = run(f"SELECT count(*) FROM pg_stat_activity WHERE application_name='{app}' AND wait_event_type='Lock';")
        if n == "1":
            return True
        time.sleep(0.1)
    return False


def saida_r(p):
    out, _ = p.communicate(timeout=30)
    linhas = [l for l in out.splitlines() if l.startswith("R=")]
    return p.returncode, (linhas[0][2:] if linhas else None)


def cadeia():
    return run("SELECT coalesce(string_agg(coalesce(valor_antes::text,'-') || '>' || valor_depois::text || ':' || por_papel,"
               f" ',' ORDER BY id), '') FROM public.metas_quadro_historico WHERE user_id='{ALVO}' AND campo='vgc';")


def duas_conexoes(ator_a, valor_a, ator_b, valor_b):
    """A grava e segura a transação; B grava o mesmo corretor e tem de esperar; A faz COMMIT; B termina."""
    a = abrir()
    try:
        escrever(a, ajustar(ator_a, valor_a, "mq_conc_a"))
        ra = ler_r(a)
        b = abrir()
        escrever(b, ajustar(ator_b, valor_b, "mq_conc_b") + "COMMIT;\n", fechar=True)
        b_esperou = esperando("mq_conc_b")
        escrever(a, "COMMIT;\n", fechar=True)
        rca, _ = saida_r(a)
        rcb, rb = saida_r(b)
        return ra, rb, rca, rcb, b_esperou
    finally:
        if a.poll() is None:
            a.kill()


def principal():
    limpar()
    # 1) Primeira gravação concorrente, sem linha existente: B espera A e registra 100 -> 200.
    ra, rb, rca, rcb, b_esperou = duas_conexoes(ADM, 100, GEST, 200)
    ok(ra == "R=true" and rca == 0 and rcb == 0 and rb == "true" and b_esperou,
       "concorrencia_primeira_gravacao_espera")
    linha = run(f"SELECT count(*) || '|' || vgc || '|' || updated_por_papel || '|' || (updated_by = '{GEST}')::text"
                f" FROM public.metas_quadro_ajuste WHERE user_id='{ALVO}' GROUP BY vgc, updated_por_papel, updated_by;")
    ok(cadeia() == "->100.00:diretoria,100.00>200.00:gestor" and linha == "1|200.00|gestor|true",
       "concorrencia_cadeia_null_100_200")
    # 2) Mesmo valor gravado em paralelo: só 1 histórico; a outra devolve alterado=false; último autor coerente.
    ra, rb, rca, rcb, b_esperou = duas_conexoes(GEST, 300, ADM, 300)
    ok(ra == "R=true" and rb == "false" and rca == 0 and rcb == 0 and b_esperou
       and cadeia() == "->100.00:diretoria,100.00>200.00:gestor,200.00>300.00:gestor",
       "concorrencia_mesmo_valor_nao_duplica")
    # 3) Último autor/data = gravação efetiva: updated_at da linha = "em" do último histórico, e os "em" crescem
    #    na ordem dos ids (hora real da gravação, não a do início da transação).
    r = run("SELECT (a.updated_at = (SELECT max(h.em) FROM public.metas_quadro_historico h WHERE h.user_id = a.user_id))"
            " AND a.updated_por_papel = 'gestor'"
            " AND (SELECT bool_and(d) FROM (SELECT em >= lag(em) OVER (ORDER BY id) AS d FROM public.metas_quadro_historico"
            f" WHERE user_id = a.user_id) x WHERE d IS NOT NULL) FROM public.metas_quadro_ajuste a WHERE a.user_id='{ALVO}';")
    ok(r == "t", "concorrencia_ultimo_autor_e_data_efetivos")
    limpar()


try:
    principal()
except Exception as e:  # noqa: BLE001 — saída sem dado, só o tipo do erro
    print("FALHA execucao: %s" % type(e).__name__)
    sys.exit(1)

for c, rot in resultados:
    print(("ok    " if c else "FALHA ") + rot)
n = len(resultados)
f = sum(1 for c, _ in resultados if not c)
print("TOTAL=%d ok=%d falhas=%d" % (n, n - f, f))
sys.exit(0 if (n == 4 and f == 0) else 1)
