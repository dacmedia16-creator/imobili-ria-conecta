"""Ensaio GoTrue REAL (local, descartável) da F2b "Entrar como" (cartão t_aa17eb0f). Nunca homologação/produção.

Pré-requisito: GoTrue v2.197.0 em rede Docker interna, apontando para um Postgres descartável com F1 + F2 + F2b
e a montagem fictícia da F1 (ecp-*@example.test), com o Custom Access Token Hook = public.login_so_google_hook.
Uso: python3 -I ensaio-gotrue-entrar-como-vinculo.py <url-gotrue> <container-postgres>
O segredo JWT é o do GoTrue LOCAL (variável ENSAIO_JWT_SECRET). Saída: só passos, códigos HTTP e booleanos;
nenhum token, segredo, e-mail ou nome é impresso.
"""
import base64
import hashlib
import hmac
import json
import os
import secrets
import subprocess
import sys
import time
import urllib.error
import urllib.request

URL, PG = sys.argv[1].rstrip("/"), sys.argv[2]
SEGREDO_JWT = os.environ["ENSAIO_JWT_SECRET"].encode()
ORG_A = "00000000-0000-4000-8000-000000000001"


def b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def jwt_servico():
    h = b64(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    p = b64(json.dumps({"role": "service_role", "iss": "ensaio", "exp": int(time.time()) + 600}).encode())
    s = b64(hmac.new(SEGREDO_JWT, f"{h}.{p}".encode(), hashlib.sha256).digest())
    return f"{h}.{p}.{s}"


SVC = jwt_servico()


def chamar(metodo, caminho, corpo=None, admin=False):
    req = urllib.request.Request(URL + caminho, method=metodo,
                                 data=None if corpo is None else json.dumps(corpo).encode())
    req.add_header("Content-Type", "application/json")
    req.add_header("apikey", SVC)
    if admin:
        req.add_header("Authorization", "Bearer " + SVC)
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        return e.code, {}


def sql(q):
    r = subprocess.run(["docker", "exec", "-i", "-e", "PGOPTIONS=-cclient_min_messages=warning", PG, "psql",
                        "-U", "supabase_admin", "-d", "postgres", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"],
                       input=q, capture_output=True, text=True, check=False)
    if r.returncode != 0:
        raise SystemExit("ERRO sql (detalhe omitido)")
    return r.stdout.strip().splitlines()[-1] if r.stdout.strip() else ""


def svc_sql(q):
    return sql("SET ROLE service_role; SELECT set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false);\n" + q)


def claims(token):
    return json.loads(base64.urlsafe_b64decode(token.split(".")[1] + "=="))


def magic(email):
    st, link = chamar("POST", "/admin/generate_link", {"type": "magiclink", "email": email}, admin=True)
    th = link.get("hashed_token") or (link.get("properties") or {}).get("hashed_token")
    st2, sess = chamar("POST", "/verify", {"type": "magiclink", "token_hash": th})
    return st, st2, sess


def refresh(rt):
    return chamar("POST", "/token?grant_type=refresh_token", {"refresh_token": rt})[0]


res = []


def passo(nome, ok, detalhe):
    res.append(ok)
    print(("ok    " if ok else "FALHA ") + nome + " | " + detalhe)


# Usuário fictício novo, corretor da equipe do gestor fictício (ecp-ges) na agência A.
email = f"ecv-gotrue-{secrets.token_hex(4)}@example.test"
st, u = chamar("POST", "/admin/users", {"email": email, "email_confirm": True,
                                        "app_metadata": {"organization_id": ORG_A},
                                        "user_metadata": {"nome": "Teste ensaio"}}, admin=True)
uid = u.get("id")
passo("criar corretor ficticio pela API admin (gatilhos de auth.users da F2 + cadastro)", st == 200 and bool(uid), f"http={st}")
sql(f"INSERT INTO public.team_members (organization_id, team_id, membro_id) VALUES ('{ORG_A}', md5('ecp-team-g')::uuid, '{uid}');")

# 1) Login normal por magic link (hook roda) + refresh.
st, st2, s_norm = magic(email)
sid_norm = claims(s_norm["access_token"])["session_id"] if s_norm.get("access_token") else None
passo("login normal: generate_link + verify (magic link) com hook ligado", st == 200 and st2 == 200 and bool(sid_norm), f"http={st}/{st2}")
st = refresh(s_norm.get("refresh_token", ""))
passo("login normal: refresh do token passa pelo hook", st == 200, f"http={st}")

# 2) F2b: reserva ANTES do link; servidor consome o OTP; vincula; só então haveria entrega ao navegador.
#    Sobras de rodadas anteriores do mesmo gestor fictício: canceladas pela própria RPC (só pending sem sid).
svc_sql("SELECT count(public.impersonation_cancelar_reserva(s.id, s.actor_user_id, NULL)) "
        "FROM public.operational_impersonation_sessions s WHERE s.actor_user_id = md5('ecp-ges')::uuid "
        "AND s.status = 'pending' AND s.auth_session_id IS NULL;")
r = json.loads(svc_sql(f"SELECT public.impersonation_reservar(md5('ecp-ges')::uuid, '{uid}');"))
sessao = r.get("sessao_id")
passo("reserva do lider antes do link", r.get("motivo") == "ok" and bool(sessao), "motivo=" + str(r.get("motivo")))
st, st2, s_como = magic(email)
sid_como = claims(s_como["access_token"])["session_id"] if s_como.get("access_token") else None
segredo = secrets.token_bytes(32)                  # fica só no servidor/cookie; o banco recebe sha256
prova = hashlib.sha256(segredo).hexdigest()
v = json.loads(svc_sql(f"SELECT public.impersonation_vincular('{sessao}', '{sid_como}', '{uid}', '\\x{prova}'::bytea);"))
passo("vinculo com o sid do verifyOtp do servidor", st2 == 200 and v.get("motivo") == "ok", f"http={st2} motivo={v.get('motivo')}")
marcada_norm = sql(f"SELECT count(*) FROM public.operational_impersonation_sessions WHERE auth_session_id = '{sid_norm}';")
passo("login normal do corretor no intervalo NAO recebeu marca", marcada_norm == "0", "linhas=" + marcada_norm)
guardou = sql(f"SELECT count(*) FROM public.operational_impersonation_retorno WHERE prova_hash = '\\x{prova}'::bytea "
              f"OR prova_hash = sha256('\\x{segredo.hex()}'::bytea);")
passo("banco guarda so o hash vinculado (nem segredo nem prova)", guardou == "0", "coincidencias=" + guardou)
st = refresh(s_como.get("refresh_token", ""))
passo("sessao vinculada e vigente: refresh passa pelo hook", st == 200, f"http={st}")

# 3) Retorno: consome a prova; sessão Auth do alvo apagada; refresh dela recusado; login normal segue.
c = json.loads(svc_sql(f"SELECT public.impersonation_retorno_consumir('{sessao}', '\\x{prova}'::bytea);"))
passo("retorno consome a prova e devolve o ator", c.get("motivo") == "ok" and c.get("ator") is not None, "motivo=" + str(c.get("motivo")))
c2 = json.loads(svc_sql(f"SELECT public.impersonation_retorno_consumir('{sessao}', '\\x{prova}'::bytea);"))
passo("replay recusado", c2.get("motivo") == "ja_usada", "motivo=" + str(c2.get("motivo")))
st = refresh(s_como.get("refresh_token", ""))
passo("depois do retorno: refresh da sessao 'como' recusado", st in (400, 401, 403, 404), f"http={st}")
st_l, st_v, s_norm2 = magic(email)
passo("depois de tudo: login normal por magic link segue funcionando", st_l == 200 and st_v == 200 and bool(s_norm2.get("access_token")), f"http={st_l}/{st_v}")

print(f"TOTAL={len(res)} ok={sum(res)} falhas={len(res) - sum(res)}")
sys.exit(0 if all(res) else 1)
