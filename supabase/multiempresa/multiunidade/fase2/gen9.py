#!/usr/bin/env python3
"""Gera a M9 (Fase 2 multiunidade) a partir das definições da cópia local: troca a prova de pertencimento
'profiles.organization_id = _org' (só unidade de origem) por 'vínculo ativo em organization_members' nas
funções que resolvem a unidade de quem age. Rollback = definição original (lida da cópia)."""
import subprocess, sys
C = "adm-fase2"
R = sys.argv[1]  # .../supabase
FN = {
    "public.cadastro_equipe_destino(uuid,uuid,app_role)": [(
        "    select 1 from public.profiles p\n    where p.id = _actor and p.organization_id = _org and p.ativo is true",
        "    -- Multiunidade Fase 2: a pessoa precisa estar ativa; a unidade vem do vínculo ativo acima (a 2ª unidade\n"
        "    -- também vale). Quem tem 1 unidade: vínculo = perfil (conferido nos dados reais), regra idêntica.\n"
        "    select 1 from public.profiles p\n    where p.id = _actor and p.ativo is true",
    )],
    "public.carreira_plano_admin_log(uuid,text,jsonb)": [(
        "SELECT 1 FROM public.profiles pr WHERE pr.id = auth.uid() AND pr.organization_id = _org)",
        "SELECT 1 FROM public.organization_members om WHERE om.user_id = auth.uid() AND om.organization_id = _org AND om.ativo)",
    )],
    "public.carreira_plano_reabrir(uuid,integer,text)": [(
        "SELECT 1 FROM public.profiles pr WHERE pr.id = _me AND pr.organization_id = _org)",
        "SELECT 1 FROM public.organization_members om WHERE om.user_id = _me AND om.organization_id = _org AND om.ativo)",
    )],
}

def q(sql):
    r = subprocess.run(["docker", "exec", "-i", C, "psql", "-X", "-U", "supabase_admin", "-h", "localhost", "-d",
                        "postgres", "-At", "-v", "ON_ERROR_STOP=1"], input=sql, capture_output=True, text=True)
    if r.returncode:
        sys.exit(r.stderr)
    return r.stdout.rstrip("\n")

up, down = [], []
for sig, reps in FN.items():
    d = q(f"SELECT pg_get_functiondef('{sig}'::regprocedure);")
    down.append(d + ";\n")
    for a, b in reps:
        if d.count(a) != 1:
            sys.exit(f"trecho não encontrado 1x em {sig}: {d.count(a)}")
        d = d.replace(a, b)
    up.append(d + ";\n")

head = ("-- ADM MAX — Multiunidade Fase 2 (M9: unidade ativa no servidor) — t_40749e8f — autorizado por Denis em 02/12/2026\n"
        "-- (\"pode a fase 2\"). Gerado de definições lidas da cópia restaurada de produção (02/12/2026 14:14 UTC) com M1–M8.\n"
        "-- Prova de pertencimento passa de profiles.organization_id (só origem) para vínculo ativo (organization_members).\n"
        "-- Desfazer: supabase/rollback/20270201120800_multiunidade_m9_servidor_unidade_ativa.rollback.sql\n")
guard = ("DO $g$ BEGIN\n  IF to_regprocedure('public.mu_multiunidade_pronta()') IS NULL THEN\n"
         "    RAISE EXCEPTION 'Multiunidade: aplique M1–M8 antes de M9';\n  END IF;\nEND $g$;\n")
name = "20270201120800_multiunidade_m9_servidor_unidade_ativa"
open(f"{R}/migrations/{name}.sql", "w").write(head + "BEGIN;\n" + guard + "\n".join(up) + "COMMIT;\n")
open(f"{R}/rollback/{name}.rollback.sql", "w").write(
    "-- Rollback da M9 multiunidade (t_40749e8f): devolve as 3 funções à definição anterior.\nBEGIN;\n"
    + "\n".join(down) + "COMMIT;\n")
print("ok", name)
