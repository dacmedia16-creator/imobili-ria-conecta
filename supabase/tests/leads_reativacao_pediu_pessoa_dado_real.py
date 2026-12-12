#!/usr/bin/env python3
"""Ensaio com DADO REAL (t_7ee27bc3, migration 20270415140000) numa cópia descartável do backup de produção.

Fail-closed, sem destino configurável:
  1. Lê e confere TODAS as entradas antes de criar qualquer coisa (dump, migration com exatamente 1 BEGIN;/COMMIT;,
     ensaio SQL). Não existe variável PSQL: o alvo é sempre o contêiner criado aqui.
  2. Cria o próprio contêiner (rede none, sem volume/porta, 1 GB, rótulos max.cartao + token aleatório) e confere o
     `docker inspect` DO ID CRIADO antes de qualquer exec/cp. Alvo não verificado = nenhuma escrita, nenhuma remoção.
  3. Restauração ESTRITA do dump (pg_restore --exit-on-error --single-transaction, stderr vazio em cada etapa):
     pre-data -> data -> auth.users só com os ids referenciados pelas FKs (sem nenhuma outra coluna) -> post-data
     (todas as FKs criadas e validadas). Única entrada omitida: `SCHEMA - public` (já existe na imagem).
  4. Reconciliação dump x cópia: para CADA tabela do dump, nº de linhas e md5 do bloco COPY iguais.
  5. Fingerprint (conexão própria) -> BEGIN; ensaio 'antes'; CORPO da migration; ensaio 'depois'; ROLLBACK ->
     fingerprint em NOVA conexão igual ao inicial.
  6. Valida a saída inteira (bytes, os dois canais, conjunto EXATO de chaves, tipos, unicidade e oráculos coerentes).
     O conjunto de NOMES de tabela da reconciliação tem de ser igual ao do TOC (não só a quantidade); qualquer
     divergência dá diagnóstico fixo, sem reimprimir nome/contagem vindos do cliente.
  7. Remove o contêiner (só o que tem o token) e confirma a ausência de forma POSITIVA: `docker ps -a -q` filtrado
     pelo token e pelo ID responde rc=0 com stdout e stderr vazios (e, antes do rm, a mesma consulta enxergou o
     contêiner). Falha de consulta nunca vale como ausência. Só então publica um relatório RECONSTRUÍDO a
     partir dos valores validados e um único veredito. Nada do stdout/stderr do cliente é reimpresso.

Uso: DUMP=/caminho/backup.dump python3 supabase/tests/leads_reativacao_pediu_pessoa_dado_real.py
     (DOCKER=<executável> só para o teste de regressão com docker falso.)
"""
import json
import os
import re
import secrets
import subprocess
import sys
import time

CARTAO = "t_7ee27bc3"
IMAGEM = "public.ecr.aws/supabase/postgres:17.6.1.165"
LEAD = "5f846ddc-7bd5-4bd6-acd6-6ff1af40515e"
DIR = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.dirname(os.path.dirname(DIR))
MIG = os.path.join(RAIZ, "supabase/migrations/20270415140000_leads_reativacao_pediu_pessoa_whats.sql")
ENSAIO = os.path.join(DIR, "leads_reativacao_pediu_pessoa_dado_real.sql")
BOOT = os.path.join(RAIZ, "supabase/multiempresa/clone-bootstrap.sql")
DOCKER = os.environ.get("DOCKER", "docker")
PSQL = ["psql", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-U", "supabase_admin", "-h", "127.0.0.1", "-d", "postgres"]
HEX32 = r"[0-9a-f]{32}"


class Falha(Exception):
    """Mensagem curta e FIXA (nunca conteúdo vindo do cliente)."""


def rodar(args, entrada=b"", timeout=900):
    try:
        p = subprocess.run([DOCKER] + args, input=entrada, capture_output=True, timeout=timeout)
    except (OSError, subprocess.TimeoutExpired):
        return 127, b"", b"x"
    return p.returncode, p.stdout, p.stderr


def exigir(args, etapa, entrada=b"", timeout=900, stdout_vazio=False):
    rc, out, err = rodar(args, entrada, timeout)
    if rc != 0:
        raise Falha(f"{etapa}: rc={rc}")
    if err:
        raise Falha(f"{etapa}: stderr não vazio")
    if stdout_vazio and out:
        raise Falha(f"{etapa}: stdout inesperado")
    return out


def ler(caminho, rotulo):
    try:
        with open(caminho, "rb") as f:
            return f.read()
    except OSError:
        raise Falha(f"leitura: {rotulo}")


# ---------- 1. entradas ----------
def entradas():
    dump = os.environ.get("DUMP", "")
    if not dump or not os.path.isfile(dump) or os.path.islink(dump):
        raise Falha("entrada: DUMP ausente ou não é arquivo regular")
    if ler(dump, "dump")[:5] != b"PGDMP":
        raise Falha("entrada: DUMP não é custom format")
    mig = ler(MIG, "migration").decode("utf-8")
    linhas = mig.split("\n")
    if linhas.count("BEGIN;") != 1 or linhas.count("COMMIT;") != 1:
        raise Falha("entrada: migration sem exatamente 1 BEGIN; e 1 COMMIT;")
    corpo = "\n".join(l for l in linhas if l not in ("BEGIN;", "COMMIT;"))
    # Comando de transação = palavra sozinha terminada em ';' (o BEGIN/END de bloco plpgsql não termina em ';').
    if re.search(r"(?im)^\s*(BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION|END|ABORT)(\s+(WORK|TRANSACTION))?\s*;", corpo) \
            or re.search(r"(?im)^\s*(SAVEPOINT|RELEASE|ROLLBACK\s+TO|PREPARE\s+TRANSACTION|COMMIT\s+PREPARED)\b", corpo):
        raise Falha("entrada: sobrou comando de transação no corpo da migration")
    ens = ler(ENSAIO, "ensaio").decode("utf-8")
    if re.search(r"(?im)^\s*(BEGIN|COMMIT|END)\s*;", ens) or LEAD not in ens:
        raise Falha("entrada: ensaio SQL inesperado")
    boot = ler(BOOT, "bootstrap").decode("utf-8").split("\n")
    i = next((n for n, l in enumerate(boot) if l.startswith("CREATE OR REPLACE FUNCTION auth.uid()")), None)
    j = next((n for n, l in enumerate(boot) if l.startswith("GRANT SELECT ON auth.users TO service_role;")), None)
    if i is None or j is None or j < i:
        raise Falha("entrada: bloco auth.* do clone-bootstrap não encontrado")
    return dump, corpo, ens, "\n".join(boot[i:j + 1]) + "\n"


# ---------- 2. alvo ----------
def criar_e_verificar(token):
    nome = f"pg-{CARTAO}-real-{token}"
    rc, out, err = rodar(["run", "-d", "--name", nome, "--label", f"max.cartao={CARTAO}", "--label",
                          f"max.ensaio={token}", "--network", "none", "--memory", "1g",
                          "-e", f"POSTGRES_PASSWORD={secrets.token_hex(16)}", IMAGEM], timeout=300)
    cid = out.decode("ascii", "replace").strip()
    if rc != 0 or not re.fullmatch(r"[0-9a-f]{64}", cid):
        raise Falha("alvo: docker run falhou")
    rc, out, err = rodar(["inspect", "--type", "container", cid], timeout=60)
    try:
        info = json.loads(out.decode("utf-8"))
        assert rc == 0 and not err and isinstance(info, list) and len(info) == 1
        c = info[0]
        hc, cfg, ns = c["HostConfig"], c["Config"], c["NetworkSettings"]
        ok = (c["Id"] == cid and c["Name"] == "/" + nome
              and (cfg.get("Labels") or {}).get("max.ensaio") == token
              and (cfg.get("Labels") or {}).get("max.cartao") == CARTAO
              and cfg.get("Image") == IMAGEM
              and hc.get("NetworkMode") == "none"
              and list((ns.get("Networks") or {}).keys()) in ([], ["none"])
              and not c.get("Mounts") and not hc.get("Binds") and not hc.get("Mounts")
              and not hc.get("Tmpfs") and not hc.get("VolumesFrom")
              and not hc.get("PortBindings") and not ns.get("Ports") and not hc.get("PublishAllPorts")
              and not hc.get("Privileged") and hc.get("Memory") == 1024 ** 3)
    except Exception:
        ok = False
    return cid, ok


def listar_do_token(token):
    """IDs (64 hex) dos contêineres com o rótulo desta execução. None = consulta não confiável (rc≠0, stderr,
    bytes fora do formato). Lista vazia só com rc=0 e os DOIS canais vazios."""
    rc, out, err = rodar(["ps", "-a", "-q", "--no-trunc", "--filter", f"label=max.ensaio={token}"], timeout=60)
    if rc != 0 or err:
        return None
    if out == b"":
        return []
    if not out.endswith(b"\n"):
        return None
    ids = out[:-1].split(b"\n")
    if not all(re.fullmatch(rb"[0-9a-f]{64}", i) for i in ids) or len(set(ids)) != len(ids):
        return None
    return [i.decode("ascii") for i in ids]


def remover(token, cid_criado):
    """Remove só contêineres com o token desta execução e CONFIRMA a ausência de forma positiva.

    Antes do rm, a mesma consulta por rótulo precisa ENXERGAR o contêiner criado (controle positivo: prova que a
    consulta funciona). Depois do rm, ela precisa responder rc=0 com stdout e stderr vazios, e a consulta pelo ID
    também. Falha de comunicação (rc≠0, timeout, stderr, saída estranha) NUNCA conta como ausência."""
    try:
        antes = listar_do_token(token)
        if antes is None:
            return False
        if cid_criado is not None and antes != [cid_criado]:
            return False
        for cid in antes:
            rc, out, err = rodar(["inspect", "--type", "container", "--format",
                                  '{{index .Config.Labels "max.ensaio"}}', cid], timeout=60)
            if rc != 0 or err or out != (token + "\n").encode("ascii"):
                return False
            rc, _, _ = rodar(["rm", "-f", "-v", cid], timeout=120)
            if rc != 0:
                return False
        if listar_do_token(token) != []:
            return False
        for cid in antes:
            rc, out, err = rodar(["ps", "-a", "-q", "--no-trunc", "--filter", f"id={cid}"], timeout=60)
            if rc != 0 or err or out != b"":
                return False
        return True
    except Exception:
        return False


# ---------- 3/4. restauração estrita + reconciliação ----------
def psql(cid, etapa, sql):
    return exigir(["exec", "-i", cid] + PSQL, etapa, ("-- etapa: " + etapa + "\n" + sql).encode("utf-8"))


def pronto(cid):
    seguidos = 0
    for _ in range(90):
        rc, out, err = rodar(["exec", "-i", cid] + PSQL, b"-- etapa: pronto\nSELECT 1;\n", timeout=30)
        seguidos = seguidos + 1 if (rc == 0 and out == b"1\n" and not err) else 0
        if seguidos == 3:
            return
        time.sleep(2)
    raise Falha("restauração: banco não ficou pronto")


PREP = """SET client_min_messages = warning;
CREATE SCHEMA IF NOT EXISTS academia;
CREATE OR REPLACE FUNCTION academia.is_platform() RETURNS boolean LANGUAGE sql STABLE AS 'SELECT false';
CREATE OR REPLACE FUNCTION academia.current_org() RETURNS uuid LANGUAGE sql STABLE AS 'SELECT NULL::uuid';
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;
CREATE ROLE mt_1b_definer NOLOGIN;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated, service_role;
"""

# Reconciliação dentro do contêiner: só "tabela|linhas|md5" (nunca conteúdo). Mesmo ambiente de sessão do pg_dump.
RECONC = r"""# etapa: reconciliar
set -euo pipefail
export LC_ALL=C PGOPTIONS='-c TimeZone=UTC -c DateStyle=ISO -c IntervalStyle=postgres -c extra_float_digits=3'
T=$(mktemp -d)
pg_restore --section=data -f - /tmp/d.dump > "$T/data.sql"
awk -v T="$T" '
  /^COPY public\.[a-z0-9_]+ \(.*\) FROM stdin;$/ { n++; f=T "/b" n; print > (T "/h" n); dentro=1; next }
  dentro && $0 == "\\." { close(f); dentro=0; next }
  dentro { print > f }' "$T/data.sql"
for h in "$T"/h*; do
  k=${h##*/h}; hd=$(cat "$h"); tb=${hd#COPY public.}; tb=${tb%% *}; cols=${hd#* (}; cols=${cols%) FROM stdin;}
  [ -f "$T/b$k" ] || : > "$T/b$k"
  d_n=$(wc -l < "$T/b$k"); d_m=$(sort "$T/b$k" | md5sum | cut -c1-32)
  psql -X -q -At -v ON_ERROR_STOP=1 -U supabase_admin -h 127.0.0.1 -d postgres \
    -c "COPY public.$tb ($cols) TO STDOUT" > "$T/c"
  c_n=$(wc -l < "$T/c"); c_m=$(sort "$T/c" | md5sum | cut -c1-32)
  echo "$tb|$d_n|$d_m|$c_n|$c_m"
done
"""

FP = f"""SELECT 'fp=' || md5(concat_ws('|',
  md5(pg_get_functiondef('public.lead_ia_passar(uuid,text,text)'::regprocedure)),
  md5(pg_get_functiondef('public.lead_reativo_aviso_texto(uuid)'::regprocedure)),
  (SELECT count(*) FROM public.lead_avisos_corretor),
  (SELECT md5(string_agg(id::text || status || evento || user_id::text, ',' ORDER BY id)) FROM public.lead_avisos_corretor),
  (SELECT count(*) FROM public.notifications),
  (SELECT md5(string_agg(id::text || lida::text, ',' ORDER BY id)) FROM public.notifications),
  (SELECT count(*) FROM public.lead_eventos),
  (SELECT md5(string_agg(id::text || coalesce(responsavel_id::text, '-') || updated_at::text, ',' ORDER BY id)) FROM public.leads),
  (SELECT md5(string_agg(id::text || estado || coalesce(motivo_fim, '-') || passo, ',' ORDER BY id)) FROM public.lead_conversas)));
"""


def restaurar(cid, dump, boot):
    pronto(cid)
    exigir(["cp", dump, f"{cid}:/tmp/d.dump"], "cópia do dump", timeout=300)
    psql(cid, "preparo", PREP + boot)
    toc = exigir(["exec", cid, "pg_restore", "-l", "/tmp/d.dump"], "toc").decode("utf-8")
    alvo = [l for l in toc.split("\n") if re.match(r"^\d+; \d+ \d+ SCHEMA - public ", l)]
    if len(alvo) != 1:
        raise Falha("restauração: entrada SCHEMA public não única")
    # Tabelas com dado no TOC: nome no formato estrito e sem repetição; é o conjunto que a reconciliação tem de cobrir.
    dados_toc = [l for l in toc.split("\n") if re.match(r"^\d+; \d+ \d+ TABLE DATA ", l)]
    nomes = []
    for l in dados_toc:
        m_ = re.fullmatch(r"\d+; \d+ \d+ TABLE DATA public ([a-z0-9_]+) [a-z0-9_]+", l)
        if m_ is None:
            raise Falha("restauração: TOC com tabela fora do formato")
        nomes.append(m_.group(1))
    if not nomes:
        raise Falha("restauração: TOC sem tabelas")
    toc_tabs = set(nomes)
    if len(toc_tabs) != len(nomes):
        raise Falha("restauração: TOC com tabela repetida")
    lista = "\n".join(l for l in toc.split("\n") if l not in alvo) + "\n"
    exigir(["exec", "-i", cid, "bash", "-c", "cat > /tmp/toc.lst"], "toc gravado", lista.encode("utf-8"), stdout_vazio=True)
    base = ["exec", cid, "pg_restore", "--exit-on-error", "--single-transaction", "-U", "supabase_admin",
            "-h", "127.0.0.1", "-d", "postgres", "-L", "/tmp/toc.lst"]
    exigir(base + ["--section=pre-data", "/tmp/d.dump"], "restauração pre-data", timeout=1200, stdout_vazio=True)
    exigir(base + ["--section=data", "/tmp/d.dump"], "restauração data", timeout=1200, stdout_vazio=True)
    # auth.users: o dump é só do schema public. Só os ids referenciados pelas FKs public -> auth.users (lidas do
    # próprio dump), sem nenhuma outra coluna. Depois, post-data cria e VALIDA todas as FKs.
    post = exigir(["exec", cid, "pg_restore", "--section=post-data", "-f", "-", "/tmp/d.dump"], "post-data lida").decode("utf-8")
    fks = re.findall(r"ALTER TABLE ONLY public\.([a-z0-9_]+)\s+ADD CONSTRAINT [a-z0-9_]+ FOREIGN KEY \(([a-z0-9_]+)\) "
                     r"REFERENCES auth\.users\(id\)", post)
    if len(fks) != post.count("REFERENCES auth.users(id)") or not fks:
        raise Falha("restauração: FKs para auth.users não reconhecidas")
    uniao = "\nUNION ".join(f"SELECT {c} FROM public.{t} WHERE {c} IS NOT NULL" for t, c in sorted(set(fks)))
    ids = psql(cid, "auth.users", f"INSERT INTO auth.users (id) SELECT DISTINCT x.id FROM ({uniao}) AS x(id) "
                                  "ON CONFLICT DO NOTHING;\nSELECT 'ids=' || count(*) FROM auth.users;\n").decode("utf-8")
    m = re.fullmatch(r"ids=(\d+)\n", ids)
    if not m:
        raise Falha("restauração: contagem de auth.users")
    exigir(base + ["--section=post-data", "/tmp/d.dump"], "restauração post-data", timeout=1200, stdout_vazio=True)
    # Reconciliação dump x cópia.
    linhas = exigir(["exec", "-i", cid, "bash", "-s"], "reconciliação", RECONC.encode("utf-8"), timeout=1200).decode("utf-8")
    if not linhas.endswith("\n"):
        raise Falha("reconciliação: saída sem fim de linha")
    tabs = {}
    for l in linhas[:-1].split("\n"):
        mm = re.fullmatch(r"([a-z0-9_]+)\|(\d+)\|(" + HEX32 + r")\|(\d+)\|(" + HEX32 + r")", l)
        if not mm or mm.group(1) in tabs:
            raise Falha("reconciliação: linha fora do formato ou repetida")
        tabs[mm.group(1)] = mm.groups()[1:]
    # Conjunto EXATO: os nomes da reconciliação têm de ser os mesmos do TOC (não basta a cardinalidade).
    if set(tabs) != toc_tabs:
        raise Falha("reconciliação: conjunto de tabelas diferente do TOC")
    if any(d_n != c_n or d_m != c_m for d_n, d_m, c_n, c_m in tabs.values()):
        # Diagnóstico FIXO: nem nome de tabela nem contagem saem da saída do cliente.
        raise Falha("reconciliação: dump e cópia divergem")
    for t in ("leads", "lead_conversas", "lead_config", "lead_avisos_corretor", "notifications", "profiles", "user_roles"):
        if t not in tabs:
            raise Falha("reconciliação: tabela necessária ausente")
    linhas_total = sum(int(v[0]) for v in tabs.values())
    fp_rec = __import__("hashlib").md5("".join(f"{k}|{v[0]}|{v[1]}\n" for k, v in sorted(tabs.items())).encode()).hexdigest()
    return {"restauracao.etapas_estritas": "4", "restauracao.fks_auth_users": str(len(fks)),
            "restauracao.auth_users_ids": m.group(1), "reconciliacao.tabelas": str(len(tabs)),
            "reconciliacao.linhas": str(linhas_total), "reconciliacao.divergencias": "0",
            "reconciliacao.fp": fp_rec}


# ---------- 5/6. ensaio + validação ----------
TIPOS = {
    "conversa": r"[a-z_]+/[a-z_]+", "avisos_reativacao_pendentes_para_responsavel": r"\d+", "avisos_total": r"\d+",
    "sinos_ao_responsavel": r"\d+", "reservar_devolve": r"\d+", "texto_linha2_e_pediu_corretor": r"true|false",
    "telefone_valido": r"true|false", "texto_md5": HEX32 + r"|-", "responsavel_e_dono_reativo": r"true|false",
}
ORACULO = {
    "antes": {"conversa": "passada/pediu_pessoa", "avisos_reativacao_pendentes_para_responsavel": "0",
              "avisos_total": "0", "sinos_ao_responsavel": "1", "reservar_devolve": "0",
              "texto_linha2_e_pediu_corretor": "false", "telefone_valido": "false", "texto_md5": "-",
              "responsavel_e_dono_reativo": "true"},
    "depois": {"conversa": "passada/pediu_pessoa", "avisos_reativacao_pendentes_para_responsavel": "1",
               "avisos_total": "1", "sinos_ao_responsavel": "1", "reservar_devolve": "1",
               "texto_linha2_e_pediu_corretor": "true", "telefone_valido": "true", "texto_md5": None,
               "responsavel_e_dono_reativo": "true"},
}
CHAVES = {f"{p}.{k}" for p in ORACULO for k in TIPOS} | {"migration.md5_passar"}


def validar_saida(out, err):
    if err:
        raise Falha("ensaio: stderr não vazio")
    try:
        txt = out.decode("utf-8")
    except UnicodeDecodeError:
        raise Falha("ensaio: saída não UTF-8")
    if not txt.endswith("\n") or "\r" in txt:
        raise Falha("ensaio: saída sem fim de linha ou com fragmento")
    vals = {}
    for l in txt[:-1].split("\n"):
        mm = re.fullmatch(r"(antes|depois|migration)\.([a-z0-9_]+)=(.*)", l)
        if not mm:
            raise Falha("ensaio: linha fora do protocolo")
        chave, v = f"{mm.group(1)}.{mm.group(2)}", mm.group(3)
        if chave not in CHAVES:
            raise Falha("ensaio: chave desconhecida")
        if chave in vals:
            raise Falha("ensaio: chave repetida")
        tipo = HEX32 if chave == "migration.md5_passar" else TIPOS[mm.group(2)]
        if not re.fullmatch(tipo, v):
            raise Falha("ensaio: valor fora do tipo")
        vals[chave] = v
    if set(vals) != CHAVES:
        raise Falha("ensaio: chaves faltando")
    for parte, esp in ORACULO.items():
        for k, v in esp.items():
            if v is not None and vals[f"{parte}.{k}"] != v:
                raise Falha(f"ensaio: oráculo {parte}.{k}")
    if not re.fullmatch(HEX32, vals["depois.texto_md5"]):
        raise Falha("ensaio: oráculo depois.texto_md5")
    return vals


def fp(cid, etapa):
    out = psql(cid, etapa, FP).decode("utf-8", "replace")
    if not re.fullmatch(r"fp=" + HEX32 + r"\n", out):
        raise Falha(f"{etapa}: formato")
    return out[3:-1]


def ensaiar(cid, corpo, ens):
    ini = fp(cid, "fingerprint inicial")
    script = ("BEGIN;\nSET client_min_messages = warning;\n\\set parte antes\n" + ens + "\n" + corpo + "\n"
              "SELECT 'migration.md5_passar=' || md5(pg_get_functiondef('public.lead_ia_passar(uuid,text,text)'::regprocedure));\n"
              "\\set parte depois\n" + ens + "\nROLLBACK;\n")
    rc, out, err = rodar(["exec", "-i", cid] + PSQL, ("-- etapa: ensaio\n" + script).encode("utf-8"), timeout=600)
    if rc != 0:
        raise Falha(f"ensaio: rc={rc}")
    vals = validar_saida(out, err)
    fim = fp(cid, "fingerprint final")
    if fim != ini:
        raise Falha("ensaio: fingerprint final diferente do inicial (transação não desfeita)")
    vals["fp.inicial"], vals["fp.final_nova_conexao"] = ini, fim
    return vals


def main():
    token = secrets.token_hex(8)
    cid, tentou_criar, verificado, relatorio, erro = None, False, False, None, None
    try:
        dump, corpo, ens, boot = entradas()
        tentou_criar = True  # a partir daqui pode existir contêiner com o token, mesmo que o run falhe
        cid, verificado = criar_e_verificar(token)
        if not verificado:
            raise Falha("alvo: contêiner não verificado (nenhuma escrita feita)")
        rec = restaurar(cid, dump, boot)
        vals = ensaiar(cid, corpo, ens)
        relatorio = {**rec, **vals}
    except Falha as e:
        erro = str(e)
    except Exception:
        erro = "erro interno do runner"
    removido = not tentou_criar
    if tentou_criar:
        # remover() só apaga contêiner com o rótulo max.ensaio = token desta execução e só devolve True com a
        # ausência CONFIRMADA (consulta rc=0 e canais vazios); erro de consulta não vale como ausência.
        removido = remover(token, cid)
    if erro is None and not removido:
        erro = "limpeza: remoção do contêiner não confirmada"
    if erro is not None or relatorio is None:
        print(f"ENSAIO: FALHOU ({erro or 'relatório ausente'})")
        return 1
    print("linhas_begin_removidas=1 linhas_commit_removidas=1")
    for k in sorted(relatorio):
        print(f"{k}={relatorio[k]}")
    print("conteiner_removido=true")
    print("ENSAIO: OK (cópia íntegra; antes 0 aviso / depois 1 aviso reativacao ao responsável atual com a linha 🙋; "
          "sino preservado; fingerprint igual em nova conexão)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
