#!/usr/bin/env python3
"""t_ca0a10a7 (G1): ensaio SOMENTE LEITURA na produção (BEGIN READ ONLY ... ROLLBACK), como o amplo.py do t_645aa651.

Por que as funções são "abertas" dentro da consulta: o canal autorizado de leitura (endpoint read-only da API de
gestão do Supabase, usuário supabase_read_only_user) LÊ tabelas e catálogo, mas NÃO tem EXECUTE nas funções
public.lead_* (42501). Não ampliamos permissão nem usamos canal de escrita. Por isso o ensaio:
  1. lê, no mesmo canal, os corpos VIGENTES (pg_get_functiondef) das funções usadas e confere o md5 de cada um com o
     valor fixado abaixo (o mesmo da suíte SQL, extra (f)); qualquer diferença = FALHOU, sem contagem;
  2. pega da migration os corpos das 6 funções novas (sem cópia da regra aqui);
  3. "abre" (inline) cada chamada public.f(arg) como subconsulta com o corpo da função, recursivamente, até a consulta
     não chamar nenhuma função public.* (conferido);
  4. roda a classificação de HOJE e a NOVA na 1ª resposta (texto) de cada lead da Reativação, numa transação
     BEGIN READ ONLY ... ROLLBACK, conferindo transaction_read_only = on em cada linha da resposta;
  5. compara linha a linha (em memória, sem imprimir texto) com o protótipo t_645aa651/proto.py, mantendo separados
     o interesse por "sim" e o interesse por sinal claro (sem juntar sim x outro).
Publica SÓ contagens. Nenhum texto, nome, telefone ou id sai na saída.

A equivalência "inline = função real" é provada no banco descartável pelo runner
(run-leads-reativacao-interesse-real.sh, passo 4): a expressão gerada aqui (--defs-json) aplicada a todas as falas da
fixture tem de dar exatamente o mesmo resultado das funções instaladas pela migration.

Uso (somente leitura; o token fica num arquivo fora do repositório):
  python3 -I supabase/tests/leads_reativacao_interesse_real_ensaio_prod.py \\
      --ref <ref do projeto> --env-file <arquivo com SUPABASE_ACCESS_TOKEN=...> [--proto <caminho do proto.py>]
  SO_SQL=1 ... imprime só a consulta dos corpos vigentes (sem rede), para revisão.
"""
import argparse, hashlib, json, os, re, urllib.error, urllib.request
from collections import Counter

RAIZ = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MIG = os.path.join(RAIZ, "supabase", "migrations", "20270419120000_leads_reativacao_interesse_real.sql")

# Corpos vigentes conferidos (produção 12/12/2026; mesmos md5 da suíte SQL, extra (f), e da trava da migration).
VIGENTES = {
    "lead_ia_norm": "5d47b4b97b7cb14b44757a298caf02f0",
    "lead_ia_e_optout": "bc3e718a81bf351e4c21bfd6f6b5b3dd",
    "lead_aquecer_resposta_tipo": "4cbb79255d263826c7f7702bef9bb18a",
    "lead_aquecer_busca_ativa": "ccb88dc618b11dfc368476a51101c7ee",
    "lead_aquecer_recusa": "c5a068306549831867f9b75148472be2",
    "lead_aquecer_desistencia": "087973ed54138ec88f2f440d2b20edda",
    "lead_aquecer_neutra": "19b617789299d6778e2316278c7ab9a1",
    "lead_aquecer_corretor": "49e704a6ed7c1c33d83309a1626ff581",
    "lead_aquecer_motivo_nao": "499e27217f8b177d171f9e63edc25b28",
}
NOVAS = ["lead_aquecer_adiamento", "lead_aquecer_recusa_clara", "lead_aquecer_nao_claro",
         "lead_aquecer_motivo_reativacao", "lead_aquecer_sinal_claro", "lead_aquecer_duvida"]
HOJE = ("optout", "nao", "pergunta_neutra", "interesse_sim", "interesse_outro")
NOVO = ("optout", "nao", "pergunta_neutra", "pergunta_duvida", "interesse_sim", "interesse_sinal")
COLUNAS = ("n", "tipo", "neutra", "corretor", "nao_claro", "duvida", "sinal", "motivo_reat")


def falha(motivo):
    raise SystemExit(f"ENSAIO: FALHOU ({motivo})")


# ------------------------------------------------------------------ SQL: varredura ciente de strings e comentários
def _pedacos(s):
    """Gera (tipo, texto) com tipo em {'str', 'com', 'cod'}; strings '...' com '' de escape; comentários -- até o fim."""
    i, n, buf = 0, len(s), []
    while i < n:
        c = s[i]
        if c == "'":
            if buf:
                yield "cod", "".join(buf); buf = []
            j = i + 1
            while True:
                if j >= n: falha("string sem fim no corpo")
                if s[j] == "'":
                    if j + 1 < n and s[j + 1] == "'":
                        j += 2; continue
                    break
                j += 1
            yield "str", s[i:j + 1]; i = j + 1
        elif s.startswith("--", i):
            if buf:
                yield "cod", "".join(buf); buf = []
            j = s.find("\n", i)
            j = n if j < 0 else j
            yield "com", s[i:j]; i = j
        else:
            buf.append(c); i += 1
    if buf:
        yield "cod", "".join(buf)


def sem_comentarios(s):
    return "".join(t for k, t in _pedacos(s) if k != "com")


def trocar_param(corpo, param, arg):
    rx = re.compile(r"(?<![\w.$])" + re.escape(param) + r"(?!\w)")
    return "".join(rx.sub(lambda _m: "(" + arg + ")", t) if k == "cod" else t for k, t in _pedacos(corpo))


def _fecha(s, i):
    """i aponta para '('; devolve o índice do ')' correspondente (ignorando strings)."""
    prof, j, n = 0, i, len(s)
    while j < n:
        c = s[j]
        if c == "'":
            j += 1
            while True:
                if j >= n: falha("string sem fim")
                if s[j] == "'":
                    if j + 1 < n and s[j + 1] == "'":
                        j += 2; continue
                    break
                j += 1
        elif c == "(":
            prof += 1
        elif c == ")":
            prof -= 1
            if prof == 0: return j
        j += 1
    falha("parêntese sem par")


def _proxima_chamada(s, nomes):
    pos = 0
    rx = re.compile(r"public\.(" + "|".join(map(re.escape, nomes)) + r")\(")
    for k, t in _pedacos(s):
        if k == "cod":
            m = rx.search(t)
            if m: return pos + m.start(), m.group(1), pos + m.end() - 1
        pos += len(t)
    return None


def inline(expr, defs, prof=0):
    if prof > 30: falha("recursão demais ao abrir funções")
    while True:
        ach = _proxima_chamada(expr, list(defs))
        if not ach: return expr
        ini, nome, abre = ach
        fim = _fecha(expr, abre)
        arg = inline(expr[abre + 1:fim], defs, prof + 1)
        param, corpo = defs[nome]
        aberto = inline(trocar_param(corpo, param, arg), defs, prof + 1)
        expr = expr[:ini] + "(" + aberto + "\n)" + expr[fim + 1:]


def corpo_de(defn, nome):
    m = re.search(r"FUNCTION public\." + nome + r"\((\w+) text\)\n RETURNS (?:text|boolean)\n LANGUAGE sql\n IMMUTABLE\n"
                  r" SET search_path TO ''\nAS \$function\$\n(.*?)\n\$function\$", defn, re.S)
    if not m: falha("corpo de função em formato inesperado")
    corpo = sem_comentarios(m.group(2)).strip()
    if not corpo.startswith("SELECT "): falha("corpo não começa com SELECT")
    return m.group(1), corpo


def defs_novas():
    sql = open(MIG, encoding="utf-8").read()
    out = {}
    for nome in NOVAS:
        m = re.search(r"CREATE OR REPLACE FUNCTION public\." + nome + r"\(.*?\n\$function\$;", sql, re.S)
        if not m: falha("função nova não encontrada na migration")
        out[nome] = corpo_de(m.group(0).replace("CREATE OR REPLACE FUNCTION", "FUNCTION"), nome)
    return out


def expressoes(defs, t="p.t"):
    """Expressões SQL (sem chamar função public.*) para uma coluna de texto t."""
    e = {
        "n": f"public.lead_ia_norm({t})",
        "tipo": f"public.lead_aquecer_resposta_tipo({t})",
        "neutra": f"public.lead_aquecer_neutra({t})",
        "corretor": f"public.lead_aquecer_corretor({t})",
        "nao_claro": f"public.lead_aquecer_nao_claro({t})",
        "duvida": f"public.lead_aquecer_duvida({t})",
        "sinal": f"public.lead_aquecer_sinal_claro({t})",
        "motivo_reat": f"public.lead_aquecer_motivo_reativacao({t})",
    }
    out = {k: inline(v, defs) for k, v in e.items()}
    for v in out.values():
        if re.search(r"public\.\w+\(", sem_comentarios(v)): falha("sobrou chamada de função na consulta")
    return out


def consulta(defs):
    x = expressoes(defs)
    sel = ",\n  ".join(f"{x[k]} AS {k}" for k in COLUNAS)
    return f"""begin read only;
with p as (select distinct on (a.lead_id) a.lead_id, m.texto t
  from public.lead_aquecer a join public.leads l on l.id = a.lead_id join public.lead_conversas c on c.lead_id = a.lead_id
  join public.lead_mensagens m on m.conversa_id = c.id and m.autor = 'cliente' and m.created_at >= a.enviado_em
  where l.reativacao and a.enviado_em is not null and m.texto not like '[%'
  order by a.lead_id, m.created_at)
select current_setting('transaction_read_only') AS ro,
  {sel}
from p;
rollback;"""


def q_vigentes():
    nomes = ",".join(f"'public.{n}(text)'" for n in VIGENTES)
    return ("begin read only;\nselect current_setting('transaction_read_only') AS ro, p.proname::text AS nome, "
            "md5(pg_get_functiondef(p.oid)) AS md5, pg_get_functiondef(p.oid) AS def from pg_proc p "
            f"where p.oid in (select unnest(array[{nomes}]::regprocedure[]));\nrollback;")


# ------------------------------------------------------------------ classificação (mesma ordem do retorno_receber)
def hoje(r):
    if r["tipo"] == "optout": return "optout"
    if r["tipo"] == "nao": return "nao"
    if r["corretor"] and r["tipo"] in ("outro", "sim"): return "nao"
    if r["tipo"] == "outro" and r["neutra"]: return "pergunta_neutra"
    return "interesse_sim" if r["tipo"] == "sim" else "interesse_outro"


def novo(r):
    if r["tipo"] == "optout": return "optout"
    if r["tipo"] == "nao": return "nao"
    if r["tipo"] in ("outro", "sim") and (r["corretor"] or r["nao_claro"]): return "nao"
    if r["duvida"]: return "pergunta_duvida"
    if r["tipo"] == "outro" and r["neutra"]: return "pergunta_neutra"
    return "interesse_sim" if r["tipo"] == "sim" else "interesse_sinal"


def proto_fn(caminho):
    src = open(caminho, encoding="utf-8").read().split("def simular")[0].split("# ---- proposta ----")[1]
    ns = {"re": re}
    exec(src, ns)
    f = ns["novo"]
    mapa = {"optout": "optout", "nao": "nao", "neutra": "pergunta_neutra", "duvida": "pergunta_duvida"}
    return lambda r: mapa.get(f(r)) or ("interesse_sim" if r["tipo"] == "sim" else "interesse_sinal")


# ------------------------------------------------------------------ canal somente leitura
def ler(ref, token, sql):
    url = f"https://api.supabase.com/v1/projects/{ref}/database/query/read-only"
    req = urllib.request.Request(url, data=json.dumps({"query": sql}).encode(), method="POST",
                                 headers={"Authorization": "Bearer " + token, "Content-Type": "application/json",
                                          "User-Agent": "max-ensaio-g1"})
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            d = json.load(r)
    except urllib.error.HTTPError as e:
        falha(f"canal somente leitura respondeu HTTP {e.code}")
    except (urllib.error.URLError, ValueError, TimeoutError):
        falha("canal somente leitura indisponível ou resposta fora do formato")
    if not isinstance(d, list) or not d: falha("resposta vazia ou fora do formato")
    if any(not isinstance(x, dict) or x.get("ro") != "on" for x in d): falha("transação não era somente leitura")
    return d


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ref")
    ap.add_argument("--env-file")
    ap.add_argument("--proto", default="/data/hermes-workspaces/max-tecnologia/t_645aa651/proto.py")
    ap.add_argument("--prova-inline", nargs=2, metavar=("DEFS_JSON", "SAIDA_SQL"),
                    help="(banco descartável) com os corpos vigentes {nome: def}, grava a suíte que prova inline = funções")
    a = ap.parse_args()
    nov = defs_novas()
    if a.prova_inline:
        vig = json.load(open(a.prova_inline[0], encoding="utf-8"))
        for n, h in VIGENTES.items():
            if hashlib.md5(str(vig.get(n)).encode()).hexdigest() != h: falha("corpo vigente diferente do conferido")
        defs = {**{n: corpo_de(vig[n], n) for n in VIGENTES}, **nov}
        x = expressoes(defs, "fala_g1.t")
        real = {"n": "public.lead_ia_norm(fala_g1.t)", "tipo": "public.lead_aquecer_resposta_tipo(fala_g1.t)",
                "neutra": "public.lead_aquecer_neutra(fala_g1.t)", "corretor": "public.lead_aquecer_corretor(fala_g1.t)",
                "nao_claro": "public.lead_aquecer_nao_claro(fala_g1.t)", "duvida": "public.lead_aquecer_duvida(fala_g1.t)",
                "sinal": "public.lead_aquecer_sinal_claro(fala_g1.t)", "motivo_reat": "public.lead_aquecer_motivo_reativacao(fala_g1.t)"}
        fix = json.load(open(os.path.join(RAIZ, "supabase", "tests", "fixtures", "leads_reativacao_interesse_real.json"),
                             encoding="utf-8"))
        textos = sorted({t for c in fix for t in c["cliente"]} | {
            "Mais", "SAIR", "Não estou procurando imóvel.", "Não, obrigado. Vou aguardar.", "Vou deixar pro ano que vem",
            "Mas também decidi esperar.", "Vai estamos procurando mais, obrigado.", "Qual o valor?",
            "Sou corretor de imóveis, tenho clientes procurando apartamento", "apartamento ja comprei", ""})
        lit = "array[" + ",".join("'" + t.replace("'", "''") + "'" for t in textos) + "]::text[]"
        cmp_ = " AND ".join(f"({x[k]}) IS NOT DISTINCT FROM ({real[k]})" for k in COLUNAS)
        rot = "ensaio: expressão inline do ensaio = funções da migration em todas as falas da fixture e extras"
        open(a.prova_inline[1], "w", encoding="utf-8").write(
            "-- Gerado por leads_reativacao_interesse_real_ensaio_prod.py --prova-inline (não editar).\n"
            "CREATE TEMP TABLE r(ok bool, msg text);\n"
            f"INSERT INTO r SELECT coalesce(bool_and({cmp_}), false) AND count(*) = {len(textos)}, '{rot}'\n"
            f"  FROM unnest({lit}) AS fala_g1(t);\n"
            "SELECT CASE WHEN ok THEN 'ok    ' ELSE 'FALHA ' END || msg FROM r;\n"
            "SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;\n")
        return
    if os.environ.get("SO_SQL") == "1":
        print(q_vigentes())
        return
    if not (a.ref and re.fullmatch(r"[a-z]{20}", a.ref) and a.env_file): falha("uso: --ref <ref> --env-file <arquivo>")
    tok = None
    for l in open(a.env_file, encoding="utf-8"):
        if l.startswith("SUPABASE_ACCESS_TOKEN="): tok = l.split("=", 1)[1].strip().strip("\"'")
    if not tok: falha("token ausente no arquivo")
    vig = ler(a.ref, tok, q_vigentes())
    if sorted(x.get("nome") or "" for x in vig) != sorted(VIGENTES): falha("funções vigentes ausentes")
    for x in vig:
        if x.get("md5") != VIGENTES[x["nome"]] or hashlib.md5(str(x.get("def")).encode()).hexdigest() != x["md5"]:
            falha("corpo vigente diferente do conferido")
    defs = {**{x["nome"]: corpo_de(x["def"], x["nome"]) for x in vig}, **nov}
    linhas = ler(a.ref, tok, consulta(defs))
    for r in linhas:
        if set(r) != {"ro", *COLUNAS} or r["tipo"] not in ("optout", "nao", "sim", "outro") or not isinstance(r["n"], str) \
           or any(not isinstance(r[k], bool) for k in ("neutra", "corretor", "nao_claro", "duvida", "sinal")) \
           or r["motivo_reat"] not in ("corretor", "ja_comprou", "sem_interesse", "desistiu"):
            falha("linha inválida")
    pr = proto_fn(a.proto)
    cruz, div, mot = Counter(), Counter(), Counter()
    for r in linhas:
        h, nv, p = hoje(r), novo(r), pr(r)
        cruz[(h, nv)] += 1
        if nv != p: div[(nv, p)] += 1
        if nv == "nao" and h != "nao": mot[r["motivo_reat"]] += 1
    print(f"primeiras_respostas={len(linhas)}")
    for k in HOJE: print(f"hoje {k}={sum(v for (h, _), v in cruz.items() if h == k)}")
    for k in NOVO: print(f"novo {k}={sum(v for (_, n), v in cruz.items() if n == k)}")
    for (h, nv), v in sorted(cruz.items()): print(f"hoje->novo {h}->{nv}={v}")
    print(f"interesse_hoje={sum(v for (h, _), v in cruz.items() if h.startswith('interesse'))} "
          f"interesse_novo={sum(v for (_, n), v in cruz.items() if n.startswith('interesse'))}")
    for k, v in sorted(mot.items()): print(f"motivo dos novos nao: {k}={v}")
    print(f"sql_x_prototipo_divergencias={sum(div.values())} (por linha; interesse_sim separado de interesse_sinal)")
    for (s, p), v in sorted(div.items()): print(f"diverge sql={s} proto={p}: {v}")
    print("ENSAIO: OK (canal somente leitura, BEGIN READ ONLY/ROLLBACK, corpos vigentes conferidos por md5; só contagens)")


if __name__ == "__main__":
    main()
