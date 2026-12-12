#!/usr/bin/env python3
"""Docker FALSO para as regressões do ensaio real (t_7ee27bc3). Registra argv + stdin de cada chamada em
$FALSO_DIR/log.jsonl e responde como o docker/psql de verdade no caminho feliz. $VARIANTE estraga UMA resposta.
Marcador sintético: MARCADOR_SINTETICO (nunca pode aparecer na saída do runner)."""
import json
import os
import sys

V = os.environ.get("VARIANTE", "controle")
D = os.environ["FALSO_DIR"]
CID = "c" * 64
TOKEN_ARQ = os.path.join(D, "token")
M = "MARCADOR_SINTETICO"
HEX = "a" * 32

args = sys.argv[1:]
entrada = sys.stdin.buffer.read() if not sys.stdin.isatty() else b""
with open(os.path.join(D, "log.jsonl"), "a") as f:
    f.write(json.dumps({"argv": args, "stdin": entrada.decode("utf-8", "replace")[:200]}) + "\n")


def sair(out="", err="", rc=0):
    sys.stdout.write(out)
    sys.stderr.write(err)
    sys.exit(rc)


def etapa():
    s = entrada.decode("utf-8", "replace")
    p = s.split("\n", 1)[0]
    return p.replace("-- etapa: ", "").replace("# etapa: ", "")


TOC = ("; cabeçalho\n146; 2615 2200 SCHEMA - public pg_database_owner\n"
       "1; 0 1 TABLE DATA public leads postgres\n2; 0 2 TABLE DATA public lead_conversas postgres\n"
       "3; 0 3 TABLE DATA public lead_config postgres\n4; 0 4 TABLE DATA public lead_avisos_corretor postgres\n"
       "5; 0 5 TABLE DATA public notifications postgres\n6; 0 6 TABLE DATA public profiles postgres\n"
       "7; 0 7 TABLE DATA public user_roles postgres\n")
POST = ("ALTER TABLE ONLY public.leads\n    ADD CONSTRAINT leads_r_fkey FOREIGN KEY (responsavel_id) REFERENCES auth.users(id);\n"
        "ALTER TABLE ONLY public.profiles\n    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id);\n")
TABS = ["leads", "lead_conversas", "lead_config", "lead_avisos_corretor", "notifications", "profiles", "user_roles"]
MK = "marcador_sintetico"  # minúsculo: casa o formato [a-z0-9_]+ de nome de tabela
if V in ("rec_troca_chave", "rec_troca_chave_divergente"):
    TOC += "8; 0 8 TABLE DATA public oitava postgres\n"
    TABS = TABS + ["oitava"]
if V == "rec_divergente_marcador":
    TOC += f"8; 0 8 TABLE DATA public {MK} postgres\n"
    TABS = TABS + [MK]
if V == "toc_tabela_repetida":
    TOC += "8; 0 8 TABLE DATA public leads postgres\n"
if V == "toc_fora_formato":
    TOC += f"8; 0 8 TABLE DATA public {M} postgres\n"
if V == "toc_sem_tabelas":
    TOC = "; cabeçalho\n146; 2615 2200 SCHEMA - public pg_database_owner\n"

ENSAIO = {
    "antes.conversa": "passada/pediu_pessoa", "antes.avisos_reativacao_pendentes_para_responsavel": "0",
    "antes.avisos_total": "0", "antes.responsavel_e_dono_reativo": "true", "antes.sinos_ao_responsavel": "1",
    "antes.reservar_devolve": "0", "antes.texto_linha2_e_pediu_corretor": "false", "antes.telefone_valido": "false",
    "antes.texto_md5": "-", "migration.md5_passar": HEX,
    "depois.conversa": "passada/pediu_pessoa", "depois.avisos_reativacao_pendentes_para_responsavel": "1",
    "depois.avisos_total": "1", "depois.responsavel_e_dono_reativo": "true", "depois.sinos_ao_responsavel": "1",
    "depois.reservar_devolve": "1", "depois.texto_linha2_e_pediu_corretor": "true", "depois.telefone_valido": "true",
    "depois.texto_md5": "b" * 32,
}

cmd = args[0] if args else ""

if cmd == "run":
    token = next(a.split("=", 1)[1] for a in args if a.startswith("max.ensaio="))
    with open(TOKEN_ARQ, "w") as f:
        f.write(token)
    if V == "run_id_invalido":
        sair(f"{M}\n")
    if V == "run_falha_criou":
        sair("", f"Error: {M}\n", 125)
    sair(CID + "\n")

REMOVIDO = os.path.exists(os.path.join(D, "removido"))

if cmd == "ps":
    token = open(TOKEN_ARQ).read() if os.path.exists(TOKEN_ARQ) else ""
    filtro = args[args.index("--filter") + 1]
    if REMOVIDO:
        # Consulta FINAL (depois do rm): variantes de indisponibilidade/ambiguidade.
        if V == "consulta_final_indisponivel" or (V == "ps_id_final_indisponivel" and filtro.startswith("id=")):
            sair("", "", 127)
        if V == "ps_token_final_indisponivel" and filtro.startswith("label="):
            sair("", "", 127)
        if V == "ps_token_final_stderr" and filtro.startswith("label="):
            sair("", f"WARNING: {M}\n", 0)
        if V == "ps_final_stderr":
            sair("", f"WARNING: {M}\n", 0)
        if V == "ps_final_lixo":
            sair(f"{M}\n")
        if V == "ps_final_fragmento":
            sair("c" * 20)
        if V == "ps_final_ainda_existe" and filtro.startswith("label="):
            sair(CID + "\n")
        sair("")
    if V == "ps_antes_cego":
        sair("")  # a consulta não enxerga o contêiner que existe -> não serve para confirmar ausência
    if V == "ps_antes_outro_id":
        sair("d" * 64 + "\n")
    if filtro == f"label=max.ensaio={token}" or filtro == f"id={CID}":
        sair(CID + "\n")
    sair("")

if cmd == "inspect":
    token = open(TOKEN_ARQ).read() if os.path.exists(TOKEN_ARQ) else ""
    if REMOVIDO:
        # Reprodução da 2ª revisão: inspect indisponível depois do rm (rc=127) não pode virar "removido".
        sair("", "", 127 if V == "consulta_final_indisponivel" else 1)
    if "--format" in args:
        sair(("outro" if V == "token_trocado" else token) + "\n")
    c = {"Id": CID, "Name": "/pg-t_7ee27bc3-real-" + token,
         "Config": {"Labels": {"max.cartao": "t_7ee27bc3", "max.ensaio": token},
                    "Image": "public.ecr.aws/supabase/postgres:17.6.1.165"},
         "HostConfig": {"NetworkMode": "none", "Binds": None, "Mounts": None, "PortBindings": {},
                        "Privileged": False, "Memory": 1024 ** 3, "PublishAllPorts": False},
         "NetworkSettings": {"Networks": {"none": {}}, "Ports": {}}, "Mounts": []}
    if V == "alvo_rede":
        c["HostConfig"]["NetworkMode"] = "bridge"
    if V == "alvo_volume":
        c["Mounts"] = [{"Type": "bind", "Source": "/", "Destination": "/b"}]
    if V == "alvo_porta":
        c["HostConfig"]["PortBindings"] = {"5432/tcp": [{"HostPort": "5432"}]}
    if V == "alvo_label":
        c["Config"]["Labels"]["max.ensaio"] = "outro"
    if V == "alvo_json_invalido":
        sair(f"{M}\n")
    sair(json.dumps([c]))

if cmd == "rm":
    if V == "rm_falha":
        sair("", f"{M}\n", 1)
    open(os.path.join(D, "removido"), "w").close()
    sair(CID + "\n")

if cmd == "cp":
    if V == "cp_falha":
        sair("", f"{M}\n", 1)
    sair()

if cmd == "exec":
    rest = [a for a in args[1:] if a not in ("-i",)][1:]
    if rest[:2] == ["bash", "-c"]:
        sair()
    if rest[0] == "pg_restore":
        if "-l" in rest:
            sair(TOC)
        if "-f" in rest:
            sair(POST + (f"    ADD CONSTRAINT x FOREIGN KEY (a, b) REFERENCES auth.users(id);\n" if V == "fk_desconhecida" else ""))
        secao = next(a for a in rest if a.startswith("--section="))[10:]
        if V == f"restore_{secao}_rc":
            sair("", f"pg_restore: error: {M}\n", 1)
        if V == f"restore_{secao}_stderr":
            sair("", f"pg_restore: warning: {M}\n", 0)
        sair()
    if rest[:2] == ["bash", "-s"]:
        linhas = [f"{t}|10|{HEX}|10|{HEX}" for t in TABS]
        if V == "rec_divergente":
            linhas[0] = f"leads|10|{HEX}|9|{'c' * 32}"
        if V == "rec_faltando":
            linhas = linhas[1:]
        if V == "rec_extra":
            linhas.append(f"{M}")
        if V == "rec_repetida":
            linhas.append(linhas[0])
        if V == "rec_troca_chave":
            linhas[-1] = f"{MK}|10|{HEX}|10|{HEX}"
        if V == "rec_troca_chave_divergente":
            linhas[-1] = f"{MK}|10|{HEX}|9|{'c' * 32}"
        if V == "rec_divergente_marcador":
            linhas[-1] = f"{MK}|10|{HEX}|9|{'c' * 32}"
        if V == "rec_stderr":
            sair("\n".join(linhas) + "\n", f"NOTICE: {M}\n")
        sair("\n".join(linhas) + "\n")
    # psql
    e = etapa()
    if e == "pronto":
        sair("1\n")
    if e == "preparo":
        if V == "preparo_stderr":
            sair("", f"WARNING: {M}\n")
        sair()
    if e == "auth.users":
        sair(f"{M}\n" if V == "auth_saida" else "ids=3\n")
    if e.startswith("fingerprint"):
        n = os.path.join(D, "fp_n")
        k = int(open(n).read()) if os.path.exists(n) else 0
        open(n, "w").write(str(k + 1))
        fp = "f" * 32
        if V == "fp_final_diferente" and e == "fingerprint final":
            fp = "e" * 32
        if V == "fp_linha_extra" and e == "fingerprint final":
            sair(f"fp={fp}\n{M}\n")
        sair(f"fp={fp}\n")
    if e == "ensaio":
        d = dict(ENSAIO)
        extra, err, rc, fim = [], "", 0, "\n"
        if V == "ens_chave_desconhecida":
            extra.append(f"depois.telefone={M}")
        if V == "ens_duplicata_contraditoria":
            extra.append("depois.reservar_devolve=0")
        if V == "ens_duplicata_igual":
            extra.append("depois.reservar_devolve=1")
        if V == "ens_chave_desconhecida_tipada":
            extra.append("depois.extra=1")
        if V == "ens_total_2_telefone_invalido":
            d["depois.avisos_total"] = "2"
            d["depois.telefone_valido"] = "false"
        if V == "ens_incompleto":
            del d["depois.texto_linha2_e_pediu_corretor"]
        if V == "ens_linha_livre":
            extra.append(M)
        if V == "ens_stderr":
            err = f"NOTICE: {M}\n"
        if V == "ens_fragmento":
            fim = f"\n{M}"
        if V == "ens_rc":
            rc = 3
        if V == "ens_sem_linha_pediu":
            d["depois.texto_linha2_e_pediu_corretor"] = "false"
        if V == "ens_destinatario_outro":
            d["depois.responsavel_e_dono_reativo"] = "false"
        if V == "ens_sino_perdido":
            d["depois.sinos_ao_responsavel"] = "0"
        if V == "ens_valor_tipo":
            d["depois.avisos_total"] = f"1 {M}"
        txt = "\n".join([f"{k}={v}" for k, v in d.items()] + extra) + fim
        sair(txt, err, rc)
    sair("", f"etapa desconhecida {M}\n", 9)

sair("", f"comando desconhecido {M}\n", 9)
