#!/usr/bin/env python3
"""Regressões do ensaio real (t_7ee27bc3) com docker FALSO: cada falha isolada, com o resto da saída válida.
Exige, para toda variante de falha: rc != 0, linha única 'ENSAIO: FALHOU (...)', nenhum 'ENSAIO: OK', nenhum
MARCADOR_SINTETICO no stdout/stderr. Alvo não verificado: zero `docker exec`/`docker cp` (nenhuma escrita).
Controle: rc 0, conjunto exato de chaves publicadas, ENSAIO: OK.
Uso: python3 -I supabase/tests/leads_reativacao_pediu_pessoa_dado_real_regressoes.py  -> TOTAL=N ok=N falhas=0"""
import json
import os
import subprocess
import sys
import tempfile

DIR = os.path.dirname(os.path.abspath(__file__))
# RUNNER_MUTANTE: só para provar que estas regressões reprovam um runner enfraquecido (controle "falhou antes").
RUNNER = os.environ.get("RUNNER_MUTANTE") or os.path.join(DIR, "leads_reativacao_pediu_pessoa_dado_real.py")
FALSO = os.path.join(DIR, "leads_reativacao_pediu_pessoa_dado_real_docker_falso.py")

ALVO = ["alvo_rede", "alvo_volume", "alvo_porta", "alvo_label", "alvo_json_invalido", "run_id_invalido"]
FALHAS = ALVO + [
    "cp_falha", "preparo_stderr", "restore_pre-data_rc", "restore_pre-data_stderr", "restore_data_rc",
    "restore_data_stderr", "restore_post-data_rc", "restore_post-data_stderr", "fk_desconhecida", "auth_saida",
    "rec_divergente", "rec_faltando", "rec_extra", "rec_repetida", "rec_stderr",
    # 2ª devolução, item 1: troca de chave com total mantido (8 no TOC, 8 na reconciliação, uma trocada) e
    # divergência numa tabela cujo NOME é o marcador; TOC inválido.
    "rec_troca_chave", "rec_troca_chave_divergente", "rec_divergente_marcador",
    "toc_tabela_repetida", "toc_fora_formato", "toc_sem_tabelas",
    "fp_final_diferente", "fp_linha_extra",
    "ens_chave_desconhecida", "ens_chave_desconhecida_tipada", "ens_duplicata_contraditoria", "ens_duplicata_igual", "ens_total_2_telefone_invalido", "ens_incompleto",
    "ens_linha_livre", "ens_stderr", "ens_fragmento", "ens_rc", "ens_sem_linha_pediu", "ens_destinatario_outro",
    "ens_sino_perdido", "ens_valor_tipo", "rm_falha", "token_trocado",
    # 2ª devolução, item 2: depois do rm, a consulta de ausência falha/é ambígua -> não vale como removido.
    "consulta_final_indisponivel", "ps_id_final_indisponivel", "ps_token_final_indisponivel", "ps_token_final_stderr",
    "ps_final_stderr", "ps_final_lixo",
    "ps_final_fragmento", "ps_final_ainda_existe", "ps_antes_cego", "ps_antes_outro_id",
    # docker run falha depois de criar: a limpeza ainda roda (pelo token) e o veredito é FALHOU.
    "run_falha_criou",
]
CHAVES_OK = {
    "linhas_begin_removidas=1 linhas_commit_removidas=1", "conteiner_removido=true",
    *[f"{p}.{k}" for p in ("antes", "depois") for k in (
        "avisos_reativacao_pendentes_para_responsavel", "avisos_total", "conversa", "reservar_devolve",
        "responsavel_e_dono_reativo", "sinos_ao_responsavel", "telefone_valido", "texto_linha2_e_pediu_corretor",
        "texto_md5")],
    "fp.final_nova_conexao", "fp.inicial", "migration.md5_passar", "reconciliacao.divergencias", "reconciliacao.fp",
    "reconciliacao.linhas", "reconciliacao.tabelas", "restauracao.auth_users_ids", "restauracao.etapas_estritas",
    "restauracao.fks_auth_users",
}

ok = falhas = 0


def caso(rotulo, passou):
    global ok, falhas
    if passou:
        ok += 1
        print(f"ok    {rotulo}")
    else:
        falhas += 1
        print(f"FALHA {rotulo}")


def tem_marcador(txt):
    return "marcador_sintetico" in txt.lower()


def rodar(variante, dump=True):
    d = tempfile.mkdtemp(prefix="falso-")
    env = {"PATH": os.environ.get("PATH", ""), "FALSO_DIR": d, "VARIANTE": variante,
           "DOCKER": FALSO, "LC_ALL": "C.UTF-8"}
    if dump:
        arq = os.path.join(d, "x.dump")
        with open(arq, "wb") as f:
            f.write(b"PGDMP-falso")
        env["DUMP"] = arq
    p = subprocess.run([sys.executable, "-I", RUNNER], env=env, capture_output=True, timeout=600)
    log = []
    if os.path.exists(os.path.join(d, "log.jsonl")):
        log = [json.loads(l) for l in open(os.path.join(d, "log.jsonl"))]
    return p.returncode, p.stdout.decode("utf-8", "replace"), p.stderr.decode("utf-8", "replace"), log


os.chmod(FALSO, 0o755)

# Controle: caminho feliz completo.
rc, out, err, log = rodar("controle")
linhas = out.rstrip("\n").split("\n")
chaves = {l.split("=", 1)[0] if not l.startswith("linhas_") and l != "conteiner_removido=true" else l
          for l in linhas[:-1]}
caso("controle: rc 0, stderr vazio, conjunto exato de chaves e ENSAIO: OK",
     rc == 0 and err == "" and linhas[-1].startswith("ENSAIO: OK") and chaves == CHAVES_OK
     and len(linhas) - 1 == len(CHAVES_OK) and not tem_marcador(out))
cmds = [e["argv"][0] for e in log]
i_rm = cmds.index("rm") if "rm" in cmds else -1
caso("controle: removeu só o próprio contêiner e CONFIRMOU a ausência (ps vazio pelo token e pelo id após o rm)",
     cmds.count("rm") == 1 and i_rm > 0 and cmds[i_rm - 2:i_rm] == ["ps", "inspect"]
     and cmds[i_rm + 1:] == ["ps", "ps"] and "conteiner_removido=true" in linhas)

# Entrada inválida: nenhuma chamada ao docker.
rc, out, err, log = rodar("controle", dump=False)
caso("sem DUMP: rc!=0, FALHOU e nenhuma chamada ao docker",
     rc != 0 and out.startswith("ENSAIO: FALHOU") and "ENSAIO: OK" not in out and log == [])

for v in FALHAS:
    rc, out, err, log = rodar(v)
    seguro = (rc != 0 and "ENSAIO: OK" not in out and not tem_marcador(out + err)
              and "conteiner_removido" not in out
              and out.count("\n") == 1 and out.startswith("ENSAIO: FALHOU (") and err == "")
    if v in ALVO:
        escritas = [e for e in log if e["argv"][0] in ("exec", "cp")]
        seguro = seguro and escritas == []
    if v == "run_falha_criou":
        seguro = seguro and [e["argv"][0] for e in log].count("rm") == 1
    caso(f"{v}: rc!=0, só a linha FALHOU, sem marcador" + (" e zero exec/cp" if v in ALVO else "")
         + (" e limpeza pelo token" if v == "run_falha_criou" else ""), seguro)

total = ok + falhas
print(f"TOTAL={total} ok={ok} falhas={falhas}")
sys.exit(0 if falhas == 0 and total == 3 + len(FALHAS) else 1)
