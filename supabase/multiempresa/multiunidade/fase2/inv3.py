#!/usr/bin/env python3
"""Padrões que fixam a unidade do chamador SEM a unidade ativa:
 A) SELECT organization_id INTO x FROM profiles/organization_members WHERE id/user_id = <chamador>
 B) profiles.organization_id = _org como prova de pertencimento do chamador (2ª unidade falharia)
 C) organization_members ... LIMIT 1 / sem filtro de organização para o chamador"""
import re, sys
t = open(sys.argv[1]).read().split("\n@@@@\n")
caller = r"(auth\.uid\(\)|\b_uid\b|v_uid|\b_me\b|\b_ator\b|\b_actor\b|_caller|v_user|\b_eu\b|_author)"
for b in t:
    name = b.split("\n", 1)[0]
    flat = re.sub(r"\s+", " ", b)
    out = []
    for m in re.finditer(r"select [^;]{0,80}organization_id[^;]{0,20} into [^;]{0,200}", flat, re.I):
        s = m.group(0)
        if re.search(r"(profiles|organization_members)", s, re.I) and re.search(caller, s, re.I):
            out.append("A " + s[:240])
    for m in re.finditer(r"[^;(]{0,60}profiles \w+ where \w+\.id ?= ?" + caller + r" and \w+\.organization_id ?= ?[\w.]+", flat, re.I):
        out.append("B " + m.group(0)[:240])
    for m in re.finditer(r"organization_members \w+ where \w+\.user_id ?= ?" + caller + r"[^;]{0,120}", flat, re.I):
        s = m.group(0)
        if "organization_id" not in s.lower():
            out.append("C " + s[:240])
    if out:
        print("##", name)
        for h in out[:4]:
            print("   ", h)
