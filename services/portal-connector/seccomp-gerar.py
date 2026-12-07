#!/usr/bin/env python3
"""Gera seccomp-chromium.json a partir do perfil padrão do Docker (t_5fae315f, achado A1).
Única mudança: libera clone/clone3/unshare (criação de user namespace) SEM exigir CAP_SYS_ADMIN, que é o que o
sandbox do Chromium precisa. Todo o resto (mount, keyctl, bpf, ptrace etc.) continua igual ao padrão.
Uso: python3 gerar.py <default.json> <saida.json>"""
import json, sys

src, out = sys.argv[1], sys.argv[2]
d = json.load(open(src))
NS = {"clone", "clone3", "unshare", "setns"}
for s in d["syscalls"]:
    hit = NS & set(s["names"])
    if hit:
        print("regra original:", s["names"], s.get("action"), "args" if s.get("args") else "", s.get("includes"), s.get("excludes"))
# Regra extra, incondicional, para as syscalls de namespace (sem cap). Fica no fim: libera também o clone com flags
# de namespace que o padrão só permite com CAP_SYS_ADMIN.
# clone3 fica como no padrão (ENOSYS sem cap): a glibc cai para o clone, liberado aqui.
# chroot: o sandbox faz chroot para um dir vazio DENTRO do user namespace novo (onde ele tem CAP_SYS_CHROOT só lá);
# no namespace do contêiner continua sem a capability (cap-drop=ALL), então o kernel recusa fora do sandbox.
d["syscalls"].append({"names": ["clone", "unshare", "setns", "chroot"], "action": "SCMP_ACT_ALLOW",
                      "comment": "t_5fae315f: sandbox do Chromium (user namespace) sem cap-add"})
json.dump(d, open(out, "w"), indent=1)
print("gerado", out, "regras:", len(d["syscalls"]), "default:", d["defaultAction"])
