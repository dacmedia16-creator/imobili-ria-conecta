"""Gera SQL para revisão. Não abre conexão nem executa o ensaio."""
from pathlib import Path
import re

pasta = Path(__file__).resolve().parent
modelo = Path(__file__).with_suffix('.sql').read_text()
migration = (pasta.parent / 'migrations/20270427120000_checklist_por_captacao.sql').read_text()
transacoes = re.compile(r'(?im)^\s*(BEGIN|COMMIT|ROLLBACK|START TRANSACTION)\s*;')
if transacoes.findall(migration) != ['BEGIN', 'COMMIT']:
    raise ValueError('Limites da migration inesperados')
corpo = transacoes.sub('', migration)
inicio = corpo.index('CREATE FUNCTION public.exclusive_capture_checklist_trava()')
partes = modelo.replace('-- INSERIR_DDL_F1B', corpo[:inicio]).replace('-- INSERIR_TRAVAS_E_RPCS_F1B', corpo[inicio:])
if corpo[:inicio] not in partes or corpo[inicio:] not in partes or transacoes.findall(partes) != ['BEGIN', 'ROLLBACK']:
    raise ValueError('Roteiro incompleto ou controle de transação inesperado')
print(partes)
