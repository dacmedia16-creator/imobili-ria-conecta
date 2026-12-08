#!/usr/bin/env python3
"""Gera a migration da F2 (tela do corretor) a partir do corpo LITERAL de produção de
exclusive_set_signed_on e exclusive_confirmar_data_assinatura (pg_get_functiondef, 08/12/2026), inserindo
só o portão AUTO_DATA_TRAVADA depois da checagem de papel. Uso:
  python3 scripts/captacao-auto/gera-migration-tela.py <dir com set_signed_on.sql e confirmar.sql> <parte1.sql> <saida.sql>
A suíte confere que o corpo novo = produção + exatamente essa linha (md5)."""
import sys

PORTAO = ("  IF _captor AND NOT _gestor AND coalesce(public.exclusive_auto_data_travada(_id), false) THEN "
          "RAISE EXCEPTION 'A data veio do contrato assinado: só o gestor corrige'; END IF; -- AUTO_DATA_TRAVADA")


def com_portao(corpo: str) -> str:
    linhas = corpo.split("\n")
    viu_captor = False
    for i, l in enumerate(linhas):
        if l.strip().startswith("_captor :="):
            viu_captor = True
        elif viu_captor and "'Ação não permitida'; END IF;" in l:
            return "\n".join(linhas[: i + 1] + [PORTAO] + linhas[i + 1 :])
    raise SystemExit("ponto do portão não encontrado")


d, parte1, saida = sys.argv[1:4]
out = open(parte1, encoding="utf-8").read()
for nome in ("exclusive_set_signed_on", "exclusive_confirmar_data_assinatura"):
    corpo = open(f"{d}/{nome}.sql", encoding="utf-8").read().rstrip("\n")
    out += f"\n-- {nome}: corpo de PRODUÇÃO (08/12/2026) + 1 linha (AUTO_DATA_TRAVADA). Dono/ACL preservados.\n"
    out += com_portao(corpo) + "\n;\n"
out += "\nCOMMIT;\n"
open(saida, "w", encoding="utf-8").write(out)
print("ok", saida)
