"""Gera catalogo.txt a partir dos rótulos de pg_temp.ok(...) de suite.sql (um rótulo por chamada, sempre o último literal).
Rodar da raiz do checkout: python3 -I supabase/tests/locacao-imovel-locado/gerar_catalogo.py"""
from pathlib import Path
import re

HERE = Path(__file__).resolve().parent
txt = (HERE / 'suite.sql').read_text()
rotulos = []
for m in re.finditer(r'SELECT pg_temp\.ok\((.*?);\n', txt, re.S):
    corpo = m.group(1)
    # o rótulo é o último literal antes do ")" que fecha a chamada (ou antes de ") FROM ...")
    achou = re.search(r",\s*'([^']+)'\)(?:\s*FROM[^;]*)?$", corpo, re.S)
    assert achou, corpo[-80:]
    rotulos.append(achou.group(1))
assert len(rotulos) == len(set(rotulos)), 'rótulo repetido'
(HERE / 'catalogo.txt').write_text('\n'.join(rotulos) + '\n')
print(len(rotulos))
