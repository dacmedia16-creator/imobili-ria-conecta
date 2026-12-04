#!/usr/bin/env python3
"""Somente registra o resultado da checagem já existente; não entra em portal, não envia WhatsApp.
Instalar ao lado de vespera-portais.sh APENAS depois de aprovação de publicação/migration.
Usa a credencial já existente do coletor da Única; outras imobiliárias exigem coletor autorizado próprio.
"""
import datetime
import json
import os
import sys
import urllib.request

PORTALS = {'zap', 'imovelweb', 'cliqueimudei', 'chavesnamao'}
STATES = {'connected', 'disconnected'}
REF = 'xvvymgurpchhlmbpjbgc'
ORG = os.environ.get('ADM_PORTAL_ORG_ID', '00000000-0000-4000-8000-000000000001')

def report(portal, state, expiry=None):
    if portal not in PORTALS or state not in STATES:
        raise ValueError('portal/status inválido')
    if expiry is not None:
        datetime.datetime.fromisoformat(expiry.replace('Z', '+00:00'))
    env_file = '/root/.hermes/profiles/max/.env'
    with open(env_file, encoding='utf-8') as f:
        matches = [line.split('=', 1)[1].strip().strip('"\'') for line in f
                   if line.startswith('ADM_MAX_SUPABASE_ACCESS_TOKEN=')]
    if not matches or not matches[-1]:
        raise RuntimeError('token do coletor ausente')
    args = [_sql(ORG) + '::uuid', _sql(portal), _sql(state), 'now()',
            _sql(expiry) + '::timestamptz' if expiry else 'NULL']
    payload = json.dumps({'query': 'select public.portal_connection_report(' + ','.join(args) + ')'}).encode()
    req = urllib.request.Request(f'https://api.supabase.com/v1/projects/{REF}/database/query',
                                 data=payload, method='POST', headers={
                                     'Authorization': 'Bearer ' + matches[-1],
                                     'Content-Type': 'application/json', 'User-Agent': 'max-portal-status/1'})
    with urllib.request.urlopen(req, timeout=20) as response:
        if response.status != 200:
            raise RuntimeError('status do banco não confirmado')
    print('STATUS_REGISTRADO', portal, state)

def _sql(value):
    return "'" + value.replace("'", "''") + "'"

if __name__ == '__main__':
    try:
        report(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None)
    except (IndexError, ValueError, RuntimeError, OSError) as exc:
        print('STATUS_NAO_REGISTRADO', type(exc).__name__, file=sys.stderr)
        sys.exit(1)
