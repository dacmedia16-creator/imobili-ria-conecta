"""Emite DDL offline para PG Supabase novo. Só migrações de Locação e dependências de autorização."""
from pathlib import Path
import re

root = Path(__file__).resolve().parents[2]
mig = root/'migrations'
print(Path(__file__).with_suffix('.sql').read_text())

def helpers(version, names, folder=mig):
    file, = [p for p in folder.glob(version+'*.sql') if '.down.' not in p.name]
    for name in names.split():
        match = re.search(r'CREATE (?:OR REPLACE )?FUNCTION public\.'+name+r'\(.*?\bAS (\$\w*\$).*?\1;',file.read_text(),re.S|re.I)
        assert match, name
        print(match[0])

helpers('20261002000002','mt_pc_auth_session mt_pc_context_id mt_pc_context_org')
helpers('20270201120500','mu_sessao_org')
helpers('20270201120600','mt_ctx_org')
helpers('20260928110000','mt_in_ctx_org current_org_id mt_1b_gate', root/'multiempresa/migrations')
helpers('20270201120300','eh_so_fotografo eh_so_locacao has_any_role')
helpers('20261122120100','is_active_user so_locacao_ativo')
helpers('20260804112650','is_lead_of')
for p in sorted(mig.glob('202*_locacao_*.sql')):
    if '20261110' <= p.name[:8] <= '20270211' and p.name[14:].startswith('_locacao_'):
        print(p.read_text())
        if p.name.startswith('20261110120000'):
            helpers('20261122120100','locacao_ctx')
