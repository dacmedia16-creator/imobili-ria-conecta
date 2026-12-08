#!/usr/bin/env python3
"""Gera o rollback da F2: DROP das 7 funções novas + corpo de produção LITERAL (08/12/2026) de
exclusive_set_signed_on, exclusive_confirmar_data_assinatura e exclusive_auto_registrar (F1).
Uso: python3 scripts/captacao-auto/gera-rollback-tela.py <dir prod> <migration F1> <saida.sql>"""
import re
import sys

d, mig_f1, saida = sys.argv[1:4]
f1 = open(mig_f1, encoding="utf-8").read()
m = re.search(r"CREATE OR REPLACE FUNCTION public\.exclusive_auto_registrar\(.*?END \$function\$;", f1, re.S)
if not m:
    raise SystemExit("registrar da F1 não encontrado")
out = """-- Rollback da F2 (20270327120000_captacao_auto_tela). Volta ao estado de produção de 08/12/2026:
-- remove as 7 funções novas e recria exclusive_set_signed_on, exclusive_confirmar_data_assinatura (pg_get_functiondef de
-- produção) e exclusive_auto_registrar (corpo da F1, 20270315120000). CREATE OR REPLACE preserva dono e ACL.
-- GERADO por scripts/captacao-auto/gera-rollback-tela.py. A suíte confere md5 = produção depois do rollback.
BEGIN;
DROP FUNCTION IF EXISTS public.exclusive_auto_enviar_gestor(uuid, boolean, uuid, timestamptz, boolean);
DROP FUNCTION IF EXISTS public.exclusive_auto_enviar(uuid);
DROP FUNCTION IF EXISTS public.exclusive_auto_data_vigente(uuid);
DROP FUNCTION IF EXISTS public.exclusive_auto_informar_data(uuid, date);
DROP FUNCTION IF EXISTS public.exclusive_auto_tela(uuid);
"""
for nome in ("exclusive_set_signed_on", "exclusive_confirmar_data_assinatura"):
    out += f"\n-- {nome}: produção\n" + open(f"{d}/{nome}.sql", encoding="utf-8").read().rstrip("\n") + "\n;\n"
out += "\n-- exclusive_auto_registrar: corpo da F1 (produção)\n" + m.group(0) + "\n"
out += ("\n-- Por último: o registrar da F1 já não usa o portão, e as RPCs de data já não usam a trava.\n"
        "DROP FUNCTION IF EXISTS public.exclusive_auto_portao(uuid);\n"
        "DROP FUNCTION IF EXISTS public.exclusive_auto_data_travada(uuid);\nCOMMIT;\n")
open(saida, "w", encoding="utf-8").write(out)
print("ok", saida)
