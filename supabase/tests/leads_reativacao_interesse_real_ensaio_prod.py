#!/usr/bin/env python3
"""t_ca0a10a7 (G1): ensaio SOMENTE LEITURA na produção (BEGIN READ ONLY ... ROLLBACK), como o amplo.py do t_645aa651.

Pega a 1ª resposta (texto) de cada lead da Reativação e compara a classificação de HOJE (funções vigentes) com a NOVA
(as 4 funções novas da migration, aplicadas como expressões dentro da própria consulta, porque uma transação só leitura
não cria função). As expressões são lidas da migration (não há cópia da regra aqui). Publica SÓ contagens.

Uso: python3 -I supabase/tests/leads_reativacao_interesse_real_ensaio_prod.py <comando-que-lê-SQL-do-stdin>
     (ex.: o ro.py do t_645aa651, que chama a API de consulta da produção em modo read-only).
"""
import json, os, re, subprocess, sys

RAIZ = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MIG = os.path.join(RAIZ, "supabase", "migrations", "20270419120000_leads_reativacao_interesse_real.sql")


def corpo(sql, nome, arg):
    m = re.search(r"CREATE OR REPLACE FUNCTION public\." + nome + r"\(" + arg + r" text\).*?AS \$function\$\n(.*?)\n\$function\$;", sql, re.S)
    if not m:
        raise SystemExit("ENSAIO: FALHOU (corpo não encontrado na migration)")
    return m.group(1).strip()


def montar():
    sql = open(MIG, encoding="utf-8").read()
    def expr(nome, arg, x):
        b = corpo(sql, nome, arg)
        assert b.startswith("SELECT ")
        return "(" + re.sub(r"(?<![\w$])" + arg + r"(?!\w)", x, b) + ")"
    adia = lambda x: expr("lead_aquecer_adiamento", "_n", x)
    def nao_claro(x):
        e = expr("lead_aquecer_nao_claro", "_t", x)
        return e.replace("public.lead_aquecer_adiamento(n)", adia("n"))
    sinal = lambda x: expr("lead_aquecer_sinal_claro", "_t", x)
    def duvida(x):
        e = expr("lead_aquecer_duvida", "_t", x)
        e = e.replace("public.lead_aquecer_nao_claro(_t)", nao_claro(x)) if "public.lead_aquecer_nao_claro(_t)" in e else e
        e = e.replace("public.lead_aquecer_nao_claro(" + x + ")", nao_claro(x))
        e = e.replace("public.lead_aquecer_sinal_claro(" + x + ")", sinal(x))
        return e
    for f in (nao_claro("p.t"), duvida("p.t")):
        assert "lead_aquecer_adiamento(" not in f and "lead_aquecer_nao_claro(" not in f and "lead_aquecer_sinal_claro(" not in f
    return f"""begin read only;
with p as (select distinct on (a.lead_id) a.lead_id, m.texto t
  from public.lead_aquecer a join public.leads l on l.id = a.lead_id join public.lead_conversas c on c.lead_id = a.lead_id
  join public.lead_mensagens m on m.conversa_id = c.id and m.autor = 'cliente' and m.created_at >= a.enviado_em
  where l.reativacao and a.enviado_em is not null and m.texto not like '[%'
  order by a.lead_id, m.created_at),
c as (select public.lead_aquecer_resposta_tipo(p.t) tipo, public.lead_aquecer_neutra(p.t) neutra,
             public.lead_aquecer_corretor(p.t) corretor, {nao_claro('p.t')} nao_claro, {duvida('p.t')} duvida from p),
h as (select case when tipo = 'optout' then 'optout' when corretor and tipo in ('outro','sim') then 'nao'
                  when tipo = 'nao' then 'nao' when tipo = 'outro' and neutra then 'pergunta_de_novo' else 'interesse' end hoje,
             case when tipo = 'optout' then 'optout' when corretor and tipo in ('outro','sim') then 'nao'
                  when tipo in ('outro','sim') and nao_claro then 'nao' when tipo = 'nao' then 'nao'
                  when tipo = 'outro' and neutra then 'pergunta_de_novo' when duvida then 'pergunta_de_novo' else 'interesse' end novo
        from c)
select hoje, novo, count(*)::int n from h group by 1, 2 order by 1, 2;
rollback;"""


def main():
    if len(sys.argv) < 2:
        raise SystemExit("uso: ensaio_prod.py <comando que lê SQL do stdin>")
    q = montar()
    if os.environ.get("SO_SQL") == "1":
        print(q); return
    p = subprocess.run(sys.argv[1:], input=q, capture_output=True, text=True, timeout=180)
    linhas = []
    for l in p.stdout.splitlines():
        try:
            d = json.loads(l)
        except ValueError:
            raise SystemExit("ENSAIO: FALHOU (resposta fora do formato)")
        if not (isinstance(d, dict) and set(d) == {"hoje", "novo", "n"} and isinstance(d["n"], int)
                and d["hoje"] in ("optout", "nao", "pergunta_de_novo", "interesse")
                and d["novo"] in ("optout", "nao", "pergunta_de_novo", "interesse")):
            raise SystemExit("ENSAIO: FALHOU (linha inválida)")
        linhas.append(d)
    if p.returncode != 0 or p.stderr.strip() or not linhas:
        raise SystemExit("ENSAIO: FALHOU (consulta)")
    tot = sum(d["n"] for d in linhas)
    hoje, novo = {}, {}
    for d in linhas:
        hoje[d["hoje"]] = hoje.get(d["hoje"], 0) + d["n"]; novo[d["novo"]] = novo.get(d["novo"], 0) + d["n"]
    print(f"primeiras_respostas={tot}")
    for k in ("interesse", "pergunta_de_novo", "nao", "optout"):
        print(f"{k}: hoje={hoje.get(k, 0)} novo={novo.get(k, 0)}")
    for d in linhas:
        if d["hoje"] != d["novo"]:
            print(f"mudou {d['hoje']}->{d['novo']}={d['n']}")
    print(f"interesse_que_virou_nao={sum(d['n'] for d in linhas if d['hoje'] == 'interesse' and d['novo'] == 'nao')}")
    print("ENSAIO: OK (só leitura, desfeito; só contagens)")


if __name__ == "__main__":
    main()
