"""Ensaio GoTrue REAL (local, descartável) da F2b "Entrar como" (cartão t_aa17eb0f). Nunca homologação/produção.

Pré-requisito: GoTrue v2.197.0 numa rede Docker INTERNA (sem internet), apontando para um Postgres descartável
com F1 + F2 + F2b e a montagem fictícia da F1 (ecp-*@example.test), com o Custom Access Token Hook =
public.login_so_google_hook.
Uso: python3 -I ensaio-gotrue-entrar-como-vinculo.py <url-gotrue> <container-postgres>
O segredo JWT é o do GoTrue LOCAL (variável ENSAIO_JWT_SECRET).

Trava do alvo ANTES de qualquer escrita: URL só http:// com IP privado; o container Postgres e o container do
GoTrue (achado pelo IP da URL) só em redes Docker internas (Internal=true); identificador do banco diferente do
da homologação; GoTrue respondendo /health. Qualquer falha = mensagem fixa, sem corpo de resposta, stderr,
token ou e-mail.

Privacidade: o SEGREDO da prova nunca sai deste processo. O banco recebe só a prova (sha256 do segredo), que é
uma credencial: vai pelo stdin do psql, nunca em argumento, log ou saída. A conferência do que foi gravado é
feita AQUI, lendo o hash guardado e comparando em memória (nada de mandar segredo ou prova para comparar).
Saída: só passos, códigos HTTP e booleanos. TOTAL = 17.
"""
import base64
import hashlib
import hmac
import ipaddress
import json
import os
import re
import secrets
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

HOMOLOGACAO = "7678069749886157684"
ORG_A = "00000000-0000-4000-8000-000000000001"
HOOK_URI = "pg-functions://postgres/public/login_so_google_hook"
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
TOTAL = 17


def pare(motivo):
    print(f"RESULTADO: FALHOU ({motivo})")
    sys.exit(1)


if len(sys.argv) != 3:
    pare("uso: ensaio-gotrue-entrar-como-vinculo.py <url-gotrue> <container-postgres>")
URL, PG = sys.argv[1].rstrip("/"), sys.argv[2]
if not re.fullmatch(r"[A-Za-z0-9_.-]{1,64}", PG):
    pare("nome de container invalido")
_u = urllib.parse.urlsplit(URL)
try:
    if _u.scheme != "http" or not _u.hostname or not ipaddress.ip_address(_u.hostname).is_private:
        raise ValueError
except ValueError:
    pare("URL do GoTrue fora da rede local")
if not os.environ.get("ENSAIO_JWT_SECRET"):
    pare("ENSAIO_JWT_SECRET ausente")
SEGREDO_JWT = os.environ["ENSAIO_JWT_SECRET"].encode()


def docker(*args):
    r = subprocess.run(["docker", *args], capture_output=True, text=True, check=False)
    if r.returncode != 0:
        pare("docker indisponivel ou container inexistente")
    return r.stdout.strip()


def redes_internas(container):
    try:
        redes = json.loads(docker("inspect", "-f", "{{json .NetworkSettings.Networks}}", container) or "{}")
    except ValueError:
        return False, set()
    ips = {v.get("IPAddress") for v in redes.values()}
    return bool(redes) and all(docker("network", "inspect", "-f", "{{.Internal}}", n) == "true" for n in redes), ips


ok_pg, _ = redes_internas(PG)
if not ok_pg:
    pare("container Postgres fora de rede interna")
GOTRUE = None
for nome in docker("ps", "--format", "{{.Names}}").splitlines():
    if not re.fullmatch(r"[A-Za-z0-9_.-]{1,64}", nome):
        continue
    ok_n, ips_n = redes_internas(nome)
    if _u.hostname in ips_n:
        if not ok_n:
            pare("GoTrue fora de rede interna")
        GOTRUE = nome
if GOTRUE is None:
    pare("GoTrue nao encontrado na rede interna")


def sql(q):
    """Roda SQL pelo stdin (nada de credencial em argumento). Falha = mensagem fixa, sem stderr."""
    r = subprocess.run(["docker", "exec", "-i", "-e", "PGOPTIONS=-cclient_min_messages=warning", PG, "psql",
                        "-U", "supabase_admin", "-d", "postgres", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"],
                       input=q, capture_output=True, text=True, check=False)
    if r.returncode != 0:
        pare("erro de SQL (detalhe omitido)")
    linhas = r.stdout.strip().splitlines()
    return linhas[-1] if linhas else ""


def svc_sql(q):
    return sql("SET ROLE service_role; SELECT set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false);\n" + q)


def rpc(q):
    try:
        x = json.loads(svc_sql(q))
    except ValueError:
        pare("resposta de RPC invalida")
    if not isinstance(x, dict) or not re.fullmatch(r"[a-z_]{1,30}", str(x.get("motivo", ""))):
        pare("resposta de RPC fora do formato")
    return x


ident = sql("select system_identifier from pg_control_system();")
if not ident.isdigit() or ident == HOMOLOGACAO:
    pare("identificador do banco recusado")


def b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def jwt_servico():
    h = b64(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    p = b64(json.dumps({"role": "service_role", "iss": "ensaio", "exp": int(time.time()) + 600}).encode())
    s = b64(hmac.new(SEGREDO_JWT, f"{h}.{p}".encode(), hashlib.sha256).digest())
    return f"{h}.{p}.{s}"


SVC = jwt_servico()


def chamar(metodo, caminho, corpo=None, admin=False, bearer=None):
    req = urllib.request.Request(URL + caminho, method=metodo,
                                 data=None if corpo is None else json.dumps(corpo).encode())
    req.add_header("Content-Type", "application/json")
    req.add_header("apikey", SVC)
    if admin:
        req.add_header("Authorization", "Bearer " + SVC)
    elif bearer:
        req.add_header("Authorization", "Bearer " + bearer)
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            try:
                return r.status, json.loads(r.read() or b"{}")
            except ValueError:
                return r.status, {}
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read() or b"{}")
        except ValueError:
            return e.code, {}
    except (urllib.error.URLError, TimeoutError, OSError):
        pare("GoTrue inacessivel")


if chamar("GET", "/health")[0] != 200:
    pare("GoTrue sem /health")


def claims(token):
    try:
        return json.loads(base64.urlsafe_b64decode(token.split(".")[1] + "=="))
    except (ValueError, IndexError, AttributeError):
        return {}


def sid_de(sess):
    s = claims(sess.get("access_token", "")).get("session_id", "")
    return s if UUID_RE.fullmatch(str(s)) else None


def magic(email):
    """O que o SERVIDOR faz: generate_link + verify do token_hash (o navegador nunca vê o link)."""
    st, link = chamar("POST", "/admin/generate_link", {"type": "magiclink", "email": email}, admin=True)
    th = link.get("hashed_token") or (link.get("properties") or {}).get("hashed_token")
    st2, sess = chamar("POST", "/verify", {"type": "magiclink", "token_hash": th})
    return st, st2, sess


def refresh(rt):
    """Devolve (http, nova sessão). Com rotação ligada, o refresh vigente passa a ser o da nova sessão."""
    return chamar("POST", "/token?grant_type=refresh_token", {"refresh_token": rt})


def existe_auth(sid):
    return sql(f"SELECT count(*) FROM auth.sessions WHERE id = '{sid}';") if sid else "-"


res = []


def passo(nome, ok, detalhe):
    res.append(bool(ok))
    print(("ok    " if ok else "FALHA ") + nome + " | " + detalhe)


GES = sql("SELECT md5('ecp-ges')::uuid;")
if not UUID_RE.fullmatch(GES) or sql(f"SELECT count(*) FROM auth.users WHERE id = '{GES}';") != "1":
    pare("montagem ficticia ausente")

# 1) Configuração EFETIVA do hook: só as duas variáveis do container do GoTrue (nenhum outro valor é lido).
try:
    env = json.loads(docker("inspect", "-f", "{{json .Config.Env}}", GOTRUE))
except ValueError:
    env = []
hook = {k: v for k, v in (e.split("=", 1) for e in env if "=" in e)
        if k in ("GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_ENABLED", "GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_URI")}
passo("configuracao efetiva do hook: ligado e apontando para public.login_so_google_hook",
      hook.get("GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_ENABLED") == "true" and hook.get("GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_URI") == HOOK_URI,
      "ligado=" + str(hook.get("GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_ENABLED") == "true"))

# Sobras de rodadas anteriores do gestor fictício: só reservas dele, pela própria RPC.
svc_sql("SELECT count(public.impersonation_cancelar_reserva(s.id, s.actor_user_id)) "
        f"FROM public.operational_impersonation_sessions s WHERE s.actor_user_id = '{GES}' "
        "AND s.status = 'pending' AND s.auth_session_id IS NULL;")

# 2) Corretor fictício novo na equipe do gestor fictício.
email = f"ecv-gotrue-{secrets.token_hex(4)}@example.test"
st, u = chamar("POST", "/admin/users", {"email": email, "email_confirm": True, "app_metadata": {"organization_id": ORG_A},
                                        "user_metadata": {"nome": "Teste ensaio"}}, admin=True)
uid = u.get("id") if UUID_RE.fullmatch(str(u.get("id", ""))) else None
passo("criar corretor ficticio pela API admin (gatilhos de auth.users da F2 + cadastro)", st == 200 and uid, f"http={st}")
if not uid:
    pare("montagem do corretor")
sql(f"INSERT INTO public.team_members (organization_id, team_id, membro_id) VALUES ('{ORG_A}', md5('ecp-team-g')::uuid, '{uid}');")

# ---- A) reserva -> login NORMAL do corretor no intervalo -> emissão do servidor -> vínculo.
r = rpc(f"SELECT public.impersonation_reservar('{GES}', '{uid}');")
sessao = r.get("sessao_id") if UUID_RE.fullmatch(str(r.get("sessao_id", ""))) else None
passo("reserva do lider antes do link", r["motivo"] == "ok" and sessao, "motivo=" + r["motivo"])
st, st2, s_norm = magic(email)                      # login normal DEPOIS da reserva e ANTES do bind
sid_norm = sid_de(s_norm)
passo("login normal do corretor entre a reserva e o vinculo (magic link, hook ligado)", st == 200 and st2 == 200 and sid_norm,
      f"http={st}/{st2}")
st, st2, s_como = magic(email)                      # emissão do SERVIDOR (o verifyOtp é dele)
sid_como = sid_de(s_como)
segredo = secrets.token_bytes(32)                   # fica só no servidor/cookie
prova = hashlib.sha256(segredo).digest()            # credencial: só por stdin, nunca impressa
v = rpc(f"SELECT public.impersonation_vincular('{sessao}', '{sid_como}', '{uid}', '\\x{prova.hex()}'::bytea);")
passo("vinculo com o sid do verifyOtp do servidor", st2 == 200 and sid_como and v["motivo"] == "ok",
      f"http={st2} motivo={v['motivo']}")
marcada = sql(f"SELECT count(*) FROM public.operational_impersonation_sessions WHERE auth_session_id = '{sid_norm}';")
passo("login normal do intervalo NAO recebeu marca", marcada == "0", "linhas=" + marcada)
guardado_hex = sql(f"SELECT encode(prova_hash, 'hex') FROM public.operational_impersonation_retorno WHERE sessao_id = '{sessao}';")
guardado = bytes.fromhex(guardado_hex) if re.fullmatch(r"[0-9a-f]{64}", guardado_hex) else b""
passo("banco guarda so o hash vinculado (nem segredo nem prova; conferido em memoria)",
      len(guardado) == 32 and guardado not in (segredo, prova, hashlib.sha256(prova).digest()), "tamanho=" + str(len(guardado)))
st, s_como2 = refresh(s_como.get("refresh_token", ""))
rt_vigente = s_como2.get("refresh_token", "")       # rotação: este é o refresh vigente da sessão "como"
passo("sessao vinculada e vigente: refresh (rotacao) passa pelo hook", st == 200 and rt_vigente and sid_de(s_como2) == sid_como,
      f"http={st}")
st, s_norm2 = refresh(s_norm.get("refresh_token", ""))
passo("login normal do intervalo segue utilizavel durante a sessao 'como' (refresh)", st == 200 and sid_de(s_norm2) == sid_norm,
      f"http={st}")

# ---- B) Retorno: ator exato; sessão Auth do alvo apagada; refresh VIGENTE (pós-rotação) recusado.
c = rpc(f"SELECT public.impersonation_retorno_consumir('{sessao}', '\\x{prova.hex()}'::bytea);")
passo("retorno consome a prova e devolve exatamente o ator", c["motivo"] == "ok" and c.get("ator") == GES,
      "motivo=" + c["motivo"] + " ator_confere=" + str(c.get("ator") == GES))
c2 = rpc(f"SELECT public.impersonation_retorno_consumir('{sessao}', '\\x{prova.hex()}'::bytea);")
passo("replay recusado", c2["motivo"] == "ja_usada", "motivo=" + c2["motivo"])
st, _ = refresh(rt_vigente)
passo("depois do retorno: refresh VIGENTE (pos-rotacao) da sessao 'como' recusado",
      st in (400, 401, 403, 404) and existe_auth(sid_como) == "0", f"http={st} auth_existe={existe_auth(sid_como)}")
st, s_norm3 = refresh(s_norm2.get("refresh_token", ""))
passo("depois do retorno: login normal do intervalo segue utilizavel", st == 200 and existe_auth(sid_norm) == "1", f"http={st}")

# ---- C) Falha depois da emissão: o servidor cancela a reserva (banco) e revoga SÓ a sessão que ele emitiu,
#         pelo logout com o PRÓPRIO token do seu verifyOtp. O login independente do corretor fica intacto.
r = rpc(f"SELECT public.impersonation_reservar('{GES}', '{uid}');")
sessao_c = r.get("sessao_id") if UUID_RE.fullmatch(str(r.get("sessao_id", ""))) else None
st, st2, s_emit = magic(email)
sid_emit = sid_de(s_emit)
cr = rpc(f"SELECT public.impersonation_cancelar_reserva('{sessao_c}', '{GES}');")
st_lo, _ = chamar("POST", "/logout?scope=local", {}, bearer=s_emit.get("access_token", ""))
estado_c = sql(f"SELECT status || '|' || (auth_session_id IS NULL) FROM public.operational_impersonation_sessions WHERE id = '{sessao_c}';")
passo("falha de emissao: reserva cancelada (failed, sem sid) e logout do servidor revoga so a sessao emitida",
      sessao_c and sid_emit and cr["motivo"] == "ok" and estado_c == "failed|true" and st_lo == 204
      and existe_auth(sid_emit) == "0" and existe_auth(sid_norm) == "1",
      f"cancelar={cr['motivo']} logout_http={st_lo}")
st, _ = refresh(s_norm3.get("refresh_token", ""))
st_e, _ = refresh(s_emit.get("refresh_token", ""))
passo("depois do cancelamento: login independente utilizavel e sessao emitida recusada",
      st == 200 and st_e in (400, 401, 403, 404), f"http_normal={st} http_emitida={st_e}")

# ---- D) Hook efetivo: sessão marcada encerrada SEM apagar auth.sessions é recusada pelo HOOK da F2 no refresh.
r = rpc(f"SELECT public.impersonation_reservar('{GES}', '{uid}');")
sessao_d = r.get("sessao_id") if UUID_RE.fullmatch(str(r.get("sessao_id", ""))) else None
st, st2, s_d = magic(email)
sid_d = sid_de(s_d)
v = rpc(f"SELECT public.impersonation_vincular('{sessao_d}', '{sid_d}', '{uid}', '\\x{hashlib.sha256(secrets.token_bytes(32)).hexdigest()}'::bytea);")
sql(f"UPDATE public.operational_impersonation_sessions SET status = 'ended', ended_at = now() WHERE id = '{sessao_d}';")
st, corpo = refresh(s_d.get("refresh_token", ""))
msg_hook = "Acesso encerrado" in json.dumps(corpo, ensure_ascii=False)
passo("hook efetivo: refresh de sessao 'como' encerrada (sessao Auth ainda existe) recusado pelo hook",
      sessao_d and v["motivo"] == "ok" and existe_auth(sid_d) == "1" and st >= 400 and msg_hook,
      f"http={st} mensagem_do_hook={msg_hook}")

# ---- E) Depois de tudo: login normal por magic link segue funcionando.
st_l, st_v, s_fim = magic(email)
passo("depois de tudo: login normal por magic link segue funcionando", st_l == 200 and st_v == 200 and sid_de(s_fim),
      f"http={st_l}/{st_v}")

print(f"TOTAL={len(res)} ok={sum(res)} falhas={len(res) - sum(res)}")
sys.exit(0 if all(res) and len(res) == TOTAL else 1)
