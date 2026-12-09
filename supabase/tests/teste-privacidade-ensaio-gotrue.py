"""Negativos isolados da evidência de privacidade do ensaio GoTrue da F2b (cartão t_aa17eb0f, revisão 3).

Exercita o MESMO código do último passo do ensaio (`privacidade`/`avaliar_logs`/`executar` de
ensaio-gotrue-entrar-como-vinculo.py), trocando só o executor de `docker logs` por um simulado. Sem Docker,
sem rede, sem banco. Cada caso roda num processo filho (código de saída real) e a saída do filho é conferida
aqui, em memória; o marcador sintético nunca é impresso.

Casos (TOTAL=6):
  P1 controle positivo: os dois logs coletados (rc 0), statement do erro no PG, sonda no GoTrue, sem
     credencial => rc 0 e passo "ok".
  N1 falha SÓ no `docker logs` do GoTrue (rc 1, diagnóstico com o marcador) => rc != 0, mensagem fixa
     "coleta de logs falhou", nenhum passo "ok", marcador ausente da saída.
  N2 marcador de TOKEN Auth (access_token devolvido pelo GoTrue) presente no log coletado do GoTrue =>
     rc != 0, passo "FALHA", ocorrencias >= 1, marcador ausente da saída.
  N3 falha SÓ no `docker logs` do Postgres => mesma exigência de N1.
  N4 log do GoTrue coletado com rc 0 mas sem a sonda (não é o log deste GoTrue) => rc != 0, passo "FALHA".
  N5 refresh_token ENVIADO pelo ensaio (corpo da requisição) aparece no log do PG => rc != 0, passo "FALHA".
Uso: python3 -I supabase/tests/teste-privacidade-ensaio-gotrue.py
"""
import importlib.util
import os
import secrets
import subprocess
import sys

AQUI = os.path.dirname(os.path.abspath(__file__))
ENSAIO = os.path.join(AQUI, "ensaio-gotrue-entrar-como-vinculo.py")
STMT = "ERROR: ... STATEMENT: SELECT public.impersonation_retorno_consumir($1::uuid, decode($2, 'hex'));"


def carregar():
    spec = importlib.util.spec_from_file_location("ensaio_gotrue", ENSAIO)
    if spec is None or spec.loader is None:
        raise RuntimeError("ensaio ausente")
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


class R:
    def __init__(self, rc, out="", err=""):
        self.returncode, self.stdout, self.stderr = rc, out, err


def filho(caso, marcador):
    m = carregar()
    sonda = "/ensaio-sonda-" + secrets.token_hex(8)
    log_gt_ok = f'{{"level":"info","path":"{sonda}","status":404}}\n'
    pg_log, gt = R(0, STMT + "\n"), R(0, log_gt_ok)
    if caso == "N1":
        gt = R(1, "", f"Error response from daemon: {marcador}\n")
    elif caso == "N2":
        m.guardar_resposta({"access_token": marcador, "user": {"id": "x"}})   # como o GoTrue devolve
        gt = R(0, log_gt_ok + f'{{"msg":"token {marcador}"}}\n')
    elif caso == "N3":
        pg_log = R(1, "", f"Error: No such container {marcador}\n")
    elif caso == "N4":
        gt = R(0, '{"level":"info","path":"/health","status":200}\n')
    elif caso == "N5":
        m.guardar_resposta({"refresh_token": marcador})                       # como o ensaio envia
        pg_log = R(0, STMT + f"\nLOG: refresh {marcador}\n")

    def executar(cmd, **_k):
        assert cmd[:2] == ["docker", "logs"]
        return pg_log if cmd[2] == "pg" else gt

    def fim():
        ok, det = m.privacidade("pg", "gt", sonda, True, True, executar)
        m.diga(("ok    " if ok else "FALHA ") + m.PASSO_PRIVACIDADE + " | " + det)
        return 0 if ok else 1

    return m.executar(fim)


def main():
    if len(sys.argv) == 3:
        sys.exit(filho(sys.argv[1], sys.argv[2]))
    esperado = {"P1": 0, "N1": 1, "N2": 1, "N3": 1, "N4": 1, "N5": 1}
    res = []
    for caso, rc_esp in esperado.items():
        marcador = "MARCA" + secrets.token_hex(16)
        r = subprocess.run([sys.executable, "-I", os.path.abspath(__file__), caso, marcador],
                           capture_output=True, text=True, check=False)
        saida = r.stdout + r.stderr
        sem_marca = marcador not in saida
        sem_traceback = "Traceback" not in saida
        if caso == "P1":
            ok = r.returncode == 0 and "ok    credencial fora dos logs" in saida and "ocorrencias=0" in saida
        elif caso in ("N1", "N3"):
            ok = (r.returncode != 0 and "RESULTADO: FALHOU (coleta de logs falhou)" in saida
                  and "ok    " not in saida)
        elif caso == "N4":
            ok = r.returncode != 0 and "FALHA credencial" in saida and "sonda_no_log_gotrue=False" in saida
        else:
            ok = (r.returncode != 0 and "FALHA credencial" in saida and "ocorrencias=0" not in saida
                  and "ok    " not in saida)
        ok = ok and sem_marca and sem_traceback
        res.append(ok)
        print(("ok    " if ok else "FALHA ") + f"{caso} | rc={r.returncode} marcador_na_saida={not sem_marca}")
    print(f"TOTAL={len(res)} ok={sum(res)} falhas={len(res) - sum(res)}")
    sys.exit(0 if all(res) and len(res) == len(esperado) else 1)


if __name__ == "__main__":
    main()
