#!/usr/bin/env python3
"""Docker FALSO para a regressão da guarda do ensaio de concorrência (t_7729fdfd, revisão 3).

Nunca chama Docker nem banco. Registra cada chamada em $FAKE_LOG (uma linha JSON: argv + stdin dos `exec`).
$FAKE_MODO escolhe o que o "contêiner" aparenta ser:
  ok_vazio      isolado, marcador certo, banco vazio (controle positivo: o ensaio PASSA da guarda e escreve)
  ok_povoado    isolado, marcador certo, mas banco já povoado (1 profile, tabela existe)
  rede          NetworkMode=bridge
  volume        um mount de volume
  porta         porta publicada
  marcador      rótulo com token diferente do desta execução
  run_falha     `docker run` falha
No modo ok_vazio, qualquer psql depois do SELECT de pré-condição sai 1 (simula falha no meio do setup), para provar
que a limpeza só roda quando o setup DESTA execução começou.
"""
import json
import os
import sys

MODO = os.environ.get("FAKE_MODO", "")
LOG = os.environ["FAKE_LOG"]
ESTADO = LOG + ".estado"
argv = sys.argv[1:]
entrada = ""
if argv[:1] == ["exec"]:
    entrada = sys.stdin.read()
with open(LOG, "a", encoding="utf-8") as f:
    f.write(json.dumps({"argv": argv, "stdin": entrada}) + "\n")

CID = "f" * 64


def estado():
    try:
        with open(ESTADO, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return {}


if argv[:1] == ["run"]:
    if MODO == "run_falha":
        sys.exit(125)
    nome = argv[argv.index("--name") + 1]
    rot = argv[argv.index("--label") + 1]
    with open(ESTADO, "w", encoding="utf-8") as f:
        json.dump({"nome": nome, "rotulo": rot}, f)
    print(CID)
    sys.exit(0)

if argv[:1] == ["inspect"]:
    e = estado()
    k, _, v = e.get("rotulo", "=").partition("=")
    if MODO == "marcador":
        v = "outro" + v
    if "--format" in argv:  # remover_proprio: só o valor do rótulo
        print(v)
        sys.exit(0)
    c = {
        "Id": CID, "Name": "/" + e.get("nome", ""),
        "Config": {"Labels": {k: v}, "Volumes": None},
        "HostConfig": {"NetworkMode": "bridge" if MODO == "rede" else "none", "Binds": None, "Mounts": None,
                       "VolumesFrom": None, "Tmpfs": None, "PublishAllPorts": False, "Privileged": False,
                       "PortBindings": {"5432/tcp": [{"HostPort": "5432"}]} if MODO == "porta" else {}},
        "NetworkSettings": {"Networks": {"bridge" if MODO == "rede" else "none": {}},
                            "Ports": {"5432/tcp": [{"HostPort": "5432"}]} if MODO == "porta" else {}},
        "Mounts": [{"Type": "volume", "Destination": "/var/lib/postgresql/data"}] if MODO == "volume" else [],
    }
    print(json.dumps([c]))
    sys.exit(0)

if argv[:1] == ["exec"]:
    if "SELECT (SELECT count(*) FROM public.profiles)" in entrada and "to_regclass" in entrada \
            and "BEGIN" not in entrada:
        print("0|true" if MODO == "ok_vazio" else "1|false")
        sys.exit(0)
    sys.exit(1)

if argv[:1] == ["rm"]:
    sys.exit(0)
sys.exit(99)
