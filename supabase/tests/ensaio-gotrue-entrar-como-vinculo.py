"""Ensaio GoTrue REAL (local, descartável) da F2b "Entrar como" (cartão t_aa17eb0f). Nunca homologação/produção.

Pré-requisito: GoTrue v2.197.0 numa rede Docker INTERNA (sem internet), apontando para um Postgres descartável
com F1 + F2 + F2b e a montagem fictícia da F1 (ecp-*@example.test), com o Custom Access Token Hook =
public.login_so_google_hook.
Uso: python3 -I ensaio-gotrue-entrar-como-vinculo.py <url-gotrue> <container-postgres>
O segredo JWT é o do GoTrue LOCAL (variável ENSAIO_JWT_SECRET).

Trava do PAR descartável ANTES de qualquer escrita via GoTrue (revisão 2 do PR #566):
  - URL só http://<IP privado>:9999, sem caminho, query, usuário ou fragmento;
  - o container Postgres e o container do GoTrue (achado pelo IP da URL, um só) só em redes Docker internas e
    numa rede EM COMUM; imagem do GoTrue = gotrue:v2.197.0; o host do banco configurado no GoTrue = o container
    Postgres informado (só o host é comparado, nada é impresso);
  - identificador do banco diferente do da homologação;
  - vínculo Auth<->PG provado em tempo real: um nonce aleatório gravado no app_metadata do gestor fictício
    NESTE Postgres tem de voltar pela API admin DESTE GoTrue (só leitura no GoTrue);
  - cliente HTTP sem proxy (ignora variáveis de ambiente) e sem seguir redirecionamento (3xx = falha), rota fixa.
Qualquer falha (inclusive entrada malformada ou exceção inesperada) = mensagem fixa, sem traceback, corpo de
resposta, stderr, token ou e-mail.

Privacidade: o SEGREDO da prova nunca sai deste processo. A prova (sha256 do segredo) é credencial: vai ao banco
só como PARÂMETRO do protocolo estendido (psql \\bind, pelo stdin), nunca no texto do SQL, em argv, log ou
saída; a sessão ainda zera log_parameter_max_length(_on_error). Um marcador sintético é enviado do mesmo jeito
numa chamada que dá certo e numa que dá ERRO (o Postgres ensaiado tem log_min_error_statement=error); no fim, os
logs do Postgres e do GoTrue (docker logs), tudo o que os clientes devolveram e a própria saída são varridos:
nem marcador, nem prova, nem segredo, nem os TOKENS Auth realmente usados (JWT de serviço, access/refresh
tokens e hashed_token devolvidos pelo GoTrue, bearer e refresh enviados) podem aparecer — conferido só em memória.
Coleta de logs (revisão 3): `docker logs` dos DOIS containers tem de sair com código 0, senão o ensaio para
com mensagem fixa e a evidência de privacidade NÃO é publicada; e cada log precisa provar que é o log certo:
no Postgres, o statement do erro provocado; no GoTrue, uma rota-sonda aleatória chamada por este processo.
Negativos isolados destes dois pontos: teste-privacidade-ensaio-gotrue.py.
Saída: só passos, códigos HTTP e booleanos. TOTAL = 21.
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
from typing import NoReturn

HOMOLOGACAO = "7678069749886157684"
ORG_A = "00000000-0000-4000-8000-000000000001"
HOOK_URI = "pg-functions://postgres/public/login_so_google_hook"
IMAGEM_GOTRUE = "public.ecr.aws/supabase/gotrue:v2.197.0"
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
NOME_RE = re.compile(r"[A-Za-z0-9_.-]{1,64}")
TOTAL = 21

# Tudo o que os clientes (psql) devolvem fica SÓ aqui, em memória, para a varredura final; nunca impresso.
TRANSCRITO = []
CREDENCIAIS = []  # formas de segredo, prova e marcador que nunca podem aparecer em log/saída
SAIDA = []        # cópia do que este processo imprimiu


class Pare(Exception):
    pass


def guardar(*vals):
    """Registra em memória credenciais que nunca podem aparecer em log/saída (strings curtas são ignoradas)."""
    for v in vals:
        if isinstance(v, str) and len(v) >= 8 and v not in CREDENCIAIS:
            CREDENCIAIS.append(v)


def guardar_resposta(x):
    """Tokens enviados/devolvidos ao GoTrue (em qualquer nível do JSON) entram na lista de credenciais."""
    if isinstance(x, dict):
        for k, v in x.items():
            if k in ("access_token", "refresh_token", "hashed_token", "provider_token", "provider_refresh_token",
                     "action_link", "email_otp", "token_hash"):
                guardar(v)
            guardar_resposta(v)
    elif isinstance(x, list):
        for v in x:
            guardar_resposta(v)


def ler_logs(cont, executar):
    """`docker logs` com código 0 obrigatório; qualquer falha = mensagem fixa (nada do diagnóstico é usado)."""
    try:
        lg = executar(["docker", "logs", cont], capture_output=True, text=True, check=False)
    except (OSError, ValueError):
        pare("coleta de logs falhou")
    if getattr(lg, "returncode", 1) != 0:
        pare("coleta de logs falhou")
    return (lg.stdout or "") + (lg.stderr or "")


def avaliar_logs(pg, gotrue, sonda_gotrue, executar=subprocess.run):
    """Devolve (statement_do_erro_no_log_pg, sonda_no_log_gotrue, ocorrencias_de_credencial). Nada é impresso."""
    log_pg = ler_logs(pg, executar)
    log_gt = ler_logs(gotrue, executar)
    erro_logado = "impersonation_retorno_consumir($1::uuid" in log_pg
    sonda_ok = bool(sonda_gotrue) and sonda_gotrue in log_gt
    vazou = sum(any(c_ in bloco for c_ in CREDENCIAIS) for bloco in [log_pg, log_gt] + TRANSCRITO + SAIDA)
    del log_pg, log_gt
    return erro_logado, sonda_ok, vazou


PASSO_PRIVACIDADE = ("credencial fora dos logs: marcador/prova/segredo/tokens Auth ausentes nos logs do Postgres "
                     "e do GoTrue e na saida")


def privacidade(pg, gotrue, sonda, chamada_ok, chamada_erro, executar=subprocess.run):
    """Último passo do ensaio. Devolve (ok, detalhe só com booleanos/contagens). Falha de coleta = Pare."""
    erro_logado, sonda_ok, vazou = avaliar_logs(pg, gotrue, sonda, executar)
    ok = bool(chamada_ok and chamada_erro and erro_logado and sonda_ok and vazou == 0)
    return ok, (f"chamada_ok={bool(chamada_ok)} chamada_erro={bool(chamada_erro)} "
                f"statement_do_erro_no_log={erro_logado} sonda_no_log_gotrue={sonda_ok} "
                f"credenciais_conferidas={len(CREDENCIAIS)} ocorrencias={vazou}")


def pare(motivo) -> NoReturn:
    raise Pare(motivo)


def diga(linha):
    SAIDA.append(linha)
    print(linha)


class SemRedirecionar(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        pare("GoTrue tentou redirecionar")


ABRIDOR = urllib.request.build_opener(urllib.request.ProxyHandler({}), SemRedirecionar())


def docker(*args):
    r = subprocess.run(["docker", *args], capture_output=True, text=True, check=False)
    if r.returncode != 0:
        pare("docker indisponivel ou container inexistente")
    return r.stdout.strip()


def redes(container):
    try:
        x = json.loads(docker("inspect", "-f", "{{json .NetworkSettings.Networks}}", container) or "{}")
    except ValueError:
        pare("inspecao de rede invalida")
    if not isinstance(x, dict):
        pare("inspecao de rede invalida")
    return {n: (v or {}).get("IPAddress") for n, v in x.items()}


def interna(rede):
    return NOME_RE.fullmatch(rede or "") is not None and docker("network", "inspect", "-f", "{{.Internal}}", rede) == "true"


def main():
    if len(sys.argv) != 3:
        pare("uso: ensaio-gotrue-entrar-como-vinculo.py <url-gotrue> <container-postgres>")
    url_in, pg = sys.argv[1], sys.argv[2]
    if not NOME_RE.fullmatch(pg):
        pare("nome de container invalido")
    try:
        u = urllib.parse.urlsplit(url_in)
        ip = ipaddress.ip_address(u.hostname or "")
        porta = u.port
    except ValueError:
        pare("URL do GoTrue invalida")
    if (u.scheme != "http" or not ip.is_private or porta != 9999 or u.path not in ("", "/") or u.query
            or u.fragment or u.username or u.password):
        pare("URL do GoTrue fora do par descartavel")
    url = f"http://{ip}:9999"
    segredo_jwt = os.environ.get("ENSAIO_JWT_SECRET", "")
    if not segredo_jwt:
        pare("ENSAIO_JWT_SECRET ausente")

    # ---- Par descartável: redes internas, rede em comum, imagem, host do banco do GoTrue = este Postgres.
    r_pg = redes(pg)
    if not r_pg or not all(interna(n) for n in r_pg):
        pare("container Postgres fora de rede interna")
    gotrue = None
    for nome in docker("ps", "--format", "{{.Names}}").splitlines():
        if NOME_RE.fullmatch(nome) and str(ip) in redes(nome).values():
            if gotrue is not None:
                pare("mais de um container com o IP do GoTrue")
            gotrue = nome
    if gotrue is None:
        pare("GoTrue nao encontrado")
    r_gt = redes(gotrue)
    rede_gt = [n for n, i in r_gt.items() if i == str(ip)]
    if not r_gt or not all(interna(n) for n in r_gt) or not rede_gt or rede_gt[0] not in r_pg:
        pare("GoTrue fora da rede interna do Postgres")
    if docker("inspect", "-f", "{{.Config.Image}}", gotrue) != IMAGEM_GOTRUE:
        pare("imagem do GoTrue inesperada")
    try:
        env = json.loads(docker("inspect", "-f", "{{json .Config.Env}}", gotrue))
        cfg = dict(e.split("=", 1) for e in env if isinstance(e, str) and "=" in e)
        host_db = urllib.parse.urlsplit(cfg.get("GOTRUE_DB_DATABASE_URL", "")).hostname
        hook = {k: cfg.get(k) for k in ("GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_ENABLED", "GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_URI")}
    except (ValueError, TypeError):
        pare("configuracao do GoTrue ilegivel")
    del env, cfg
    if host_db not in (pg, r_pg.get(rede_gt[0])):
        pare("GoTrue aponta para outro banco")

    def sql(q, binds=(), erro_ok=False):
        """SQL pelo stdin. Credenciais SÓ em `binds` (parâmetros do protocolo estendido via \\bind), nunca no
        texto. Falha = mensagem fixa (detalhe omitido). Devolve (rc, última linha)."""
        texto = "SET log_parameter_max_length = 0; SET log_parameter_max_length_on_error = 0;\n" + q
        if binds:
            if not all(re.fullmatch(r"[0-9a-f-]{1,64}", b) for b in binds):
                pare("parametro fora do formato")
            texto = texto.rstrip().rstrip(";") + " \\bind " + " ".join(binds) + " \\g\n"
        r = subprocess.run(["docker", "exec", "-i", "-e", "PGOPTIONS=-cclient_min_messages=warning", pg, "psql",
                            "-U", "supabase_admin", "-d", "postgres", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1",
                            "-v", "VERBOSITY=sqlstate"],
                           input=texto, capture_output=True, text=True, check=False)
        TRANSCRITO.append(r.stdout)
        TRANSCRITO.append(r.stderr)
        if r.returncode != 0 and not erro_ok:
            pare("erro de SQL (detalhe omitido)")
        linhas = r.stdout.strip().splitlines()
        return r.returncode, (linhas[-1] if linhas else "")

    def q1(qq, binds=()):
        return sql(qq, binds)[1]

    def svc(qq, binds=()):
        return q1("SET ROLE service_role; SELECT set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false);\n"
                  + qq, binds)

    def rpc(qq, binds=()):
        try:
            x = json.loads(svc(qq, binds))
        except ValueError:
            pare("resposta de RPC invalida")
        if not isinstance(x, dict) or not re.fullmatch(r"[a-z_]{1,30}", str(x.get("motivo", ""))):
            pare("resposta de RPC fora do formato")
        return x

    ident = q1("select system_identifier from pg_control_system();")
    if not ident.isdigit() or ident == HOMOLOGACAO:
        pare("identificador do banco recusado")

    def b64(b):
        return base64.urlsafe_b64encode(b).rstrip(b"=").decode()

    h = b64(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    p = b64(json.dumps({"role": "service_role", "iss": "ensaio", "exp": int(time.time()) + 900}).encode())
    svc_jwt = f"{h}.{p}." + b64(hmac.new(segredo_jwt.encode(), f"{h}.{p}".encode(), hashlib.sha256).digest())
    guardar(svc_jwt, segredo_jwt)

    def chamar(metodo, caminho, corpo=None, admin=False, bearer=None):
        if not caminho.startswith("/") or "//" in caminho or "@" in caminho:
            pare("rota HTTP invalida")
        req = urllib.request.Request(url + caminho, method=metodo,
                                     data=None if corpo is None else json.dumps(corpo).encode())
        req.add_header("Content-Type", "application/json")
        req.add_header("apikey", svc_jwt)
        if admin:
            req.add_header("Authorization", "Bearer " + svc_jwt)
        elif bearer:
            guardar(bearer)
            req.add_header("Authorization", "Bearer " + bearer)
        if isinstance(corpo, dict):
            guardar_resposta(corpo)   # refresh_token / token_hash enviados também são credenciais
        try:
            with ABRIDOR.open(req, timeout=20) as r:
                if r.geturl() != url + caminho:
                    pare("GoTrue respondeu de outra rota")
                st, raw = r.status, r.read()
        except urllib.error.HTTPError as e:
            st, raw = e.code, e.read()
        except (urllib.error.URLError, TimeoutError, OSError):
            pare("GoTrue inacessivel")
        if 300 <= st < 400:
            pare("GoTrue tentou redirecionar")
        try:
            x = json.loads(raw or b"{}")
        except ValueError:
            return st, {}
        guardar_resposta(x)
        return st, x

    if chamar("GET", "/health")[0] != 200:
        pare("GoTrue sem /health")

    ges = q1("SELECT md5('ecp-ges')::uuid;")
    if not UUID_RE.fullmatch(ges) or q1(f"SELECT count(*) FROM auth.users WHERE id = '{ges}';") != "1":
        pare("montagem ficticia ausente")

    res = []

    def passo(nome, ok, detalhe):
        res.append(bool(ok))
        diga(("ok    " if ok else "FALHA ") + nome + " | " + detalhe)

    # 1) Vínculo Auth<->PG: nonce gravado NESTE Postgres volta pela API admin DESTE GoTrue (só leitura no GoTrue).
    #    O gestor fictício foi inserido por SQL (montagem da F1) com colunas de token NULL, que o GoTrue não lê:
    #    no banco descartável (já conferido acima) elas viram '' antes da leitura.
    nonce = secrets.token_hex(16)
    q1(f"UPDATE auth.users SET raw_app_meta_data = coalesce(raw_app_meta_data, '{{}}'::jsonb) "
       f"|| jsonb_build_object('ensaio_nonce', '{nonce}'), confirmation_token = coalesce(confirmation_token, ''), "
       "recovery_token = coalesce(recovery_token, ''), email_change_token_new = coalesce(email_change_token_new, ''), "
       "email_change = coalesce(email_change, ''), email_change_token_current = coalesce(email_change_token_current, ''), "
       "phone_change = coalesce(phone_change, ''), phone_change_token = coalesce(phone_change_token, ''), "
       "email_change_token = coalesce(email_change_token, ''), "
       "email_change_confirm_status = coalesce(email_change_confirm_status, 0), "
       f"reauthentication_token = coalesce(reauthentication_token, '') WHERE id = '{ges}';")
    st, u_ges = chamar("GET", f"/admin/users/{ges}", admin=True)
    par_ok = st == 200 and (u_ges.get("app_metadata") or {}).get("ensaio_nonce") == nonce
    q1(f"UPDATE auth.users SET raw_app_meta_data = raw_app_meta_data - 'ensaio_nonce' WHERE id = '{ges}';")
    passo("par descartavel: nonce gravado neste Postgres volta pela API admin deste GoTrue", par_ok, f"http={st}")
    if not par_ok:
        pare("GoTrue e Postgres nao formam o par descartavel")

    # 2) Configuração EFETIVA do hook (só as duas variáveis foram guardadas).
    passo("configuracao efetiva do hook: ligado e apontando para public.login_so_google_hook",
          hook.get("GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_ENABLED") == "true"
          and hook.get("GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_URI") == HOOK_URI,
          "ligado=" + str(hook.get("GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_ENABLED") == "true"))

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
        st1, link = chamar("POST", "/admin/generate_link", {"type": "magiclink", "email": email}, admin=True)
        th = link.get("hashed_token") or (link.get("properties") or {}).get("hashed_token")
        if not re.fullmatch(r"[0-9a-f]{20,128}", str(th or "")):
            return st1, 0, {}
        st2, sess = chamar("POST", "/verify", {"type": "magiclink", "token_hash": th})
        return st1, st2, sess

    def refresh(rt):
        """Devolve (http, nova sessão). Com rotação ligada, o refresh vigente passa a ser o da nova sessão."""
        return chamar("POST", "/token?grant_type=refresh_token", {"refresh_token": rt or "x"})

    def existe_auth(sid):
        return q1(f"SELECT count(*) FROM auth.sessions WHERE id = '{sid}';") if sid else "-"

    def nova_prova():
        segredo = secrets.token_bytes(32)          # fica só no servidor/cookie
        prova = hashlib.sha256(segredo).digest()   # credencial: só como parâmetro \bind, nunca impressa
        for b in (segredo, prova):
            CREDENCIAIS.extend([b.hex(), b.hex().upper(), base64.b64encode(b).decode(), b64(b)])
        return prova

    def reservar(uid):
        r = rpc(f"SELECT public.impersonation_reservar('{ges}', '{uid}');")
        return r, (r.get("sessao_id") if UUID_RE.fullmatch(str(r.get("sessao_id", ""))) else None)

    def vincular(sessao, sid, uid, prova):
        return rpc("SELECT public.impersonation_vincular($1::uuid, $2::uuid, $3::uuid, decode($4, 'hex'));",
                   (sessao or "-", sid or "-", uid, prova.hex()))

    def consumir(sessao, prova):
        return rpc("SELECT public.impersonation_retorno_consumir($1::uuid, decode($2, 'hex'));", (sessao, prova.hex()))

    # Sobras de rodadas anteriores do gestor fictício: só reservas dele, pela própria RPC.
    svc("SELECT count(public.impersonation_cancelar_reserva(s.id, s.actor_user_id)) "
        f"FROM public.operational_impersonation_sessions s WHERE s.actor_user_id = '{ges}' "
        "AND s.status = 'pending' AND s.auth_session_id IS NULL;")

    # 3) Corretor fictício novo na equipe do gestor fictício.
    email = f"ecv-gotrue-{secrets.token_hex(4)}@example.test"
    st, u = chamar("POST", "/admin/users", {"email": email, "email_confirm": True,
                                            "app_metadata": {"organization_id": ORG_A},
                                            "user_metadata": {"nome": "Teste ensaio"}}, admin=True)
    uid = u.get("id") if UUID_RE.fullmatch(str(u.get("id", ""))) else None
    passo("criar corretor ficticio pela API admin (gatilhos de auth.users da F2 + cadastro)", st == 200 and uid, f"http={st}")
    if not uid:
        pare("montagem do corretor")
    q1(f"INSERT INTO public.team_members (organization_id, team_id, membro_id) VALUES ('{ORG_A}', md5('ecp-team-g')::uuid, '{uid}');")

    # ---- A) reserva -> login NORMAL do corretor no intervalo -> emissão do servidor -> vínculo.
    r, sessao = reservar(uid)
    passo("reserva do lider antes do link", r["motivo"] == "ok" and sessao, "motivo=" + r["motivo"])
    st, st2, s_norm = magic(email)                      # login normal DEPOIS da reserva e ANTES do bind
    sid_norm = sid_de(s_norm)
    passo("login normal do corretor entre a reserva e o vinculo (magic link, hook ligado)",
          st == 200 and st2 == 200 and sid_norm, f"http={st}/{st2}")
    st, st2, s_como = magic(email)                      # emissão do SERVIDOR (o verifyOtp é dele)
    sid_como = sid_de(s_como)
    prova = nova_prova()
    v = vincular(sessao, sid_como, uid, prova)
    passo("vinculo com o sid do verifyOtp do servidor (prova so como parametro \\bind)",
          st2 == 200 and sid_como and v["motivo"] == "ok", f"http={st2} motivo={v['motivo']}")
    marcada = q1(f"SELECT count(*) FROM public.operational_impersonation_sessions WHERE auth_session_id = '{sid_norm}';")
    passo("login normal do intervalo NAO recebeu marca", marcada == "0", "linhas=" + marcada)
    guardado_hex = q1(f"SELECT encode(prova_hash, 'hex') FROM public.operational_impersonation_retorno WHERE sessao_id = '{sessao}';")
    guardado = bytes.fromhex(guardado_hex) if re.fullmatch(r"[0-9a-f]{64}", guardado_hex) else b""
    passo("banco guarda so o hash vinculado (nem segredo nem prova; conferido em memoria)",
          len(guardado) == 32 and guardado.hex() not in CREDENCIAIS and guardado != hashlib.sha256(prova).digest(),
          "tamanho=" + str(len(guardado)))
    st, s_como2 = refresh(s_como.get("refresh_token"))
    rt_vigente = s_como2.get("refresh_token", "")       # rotação: este é o refresh vigente da sessão "como"
    passo("sessao vinculada e vigente: refresh (rotacao) passa pelo hook",
          st == 200 and rt_vigente and sid_de(s_como2) == sid_como, f"http={st}")
    st, s_norm2 = refresh(s_norm.get("refresh_token"))
    passo("login normal do intervalo segue utilizavel durante a sessao 'como' (refresh)",
          st == 200 and sid_de(s_norm2) == sid_norm, f"http={st}")

    # ---- B) Retorno: ator exato; sessão Auth do alvo apagada; refresh VIGENTE (pós-rotação) recusado.
    c = consumir(sessao, prova)
    passo("retorno consome a prova e devolve exatamente o ator", c["motivo"] == "ok" and c.get("ator") == ges,
          "motivo=" + c["motivo"] + " ator_confere=" + str(c.get("ator") == ges))
    c2 = consumir(sessao, prova)
    passo("replay recusado", c2["motivo"] == "ja_usada", "motivo=" + c2["motivo"])
    st, _ = refresh(rt_vigente)
    ex = existe_auth(sid_como)
    passo("depois do retorno: refresh VIGENTE (pos-rotacao) da sessao 'como' recusado",
          st in (400, 401, 403, 404) and ex == "0", f"http={st} auth_existe={ex}")
    st, s_norm3 = refresh(s_norm2.get("refresh_token"))
    passo("depois do retorno: login normal do intervalo segue utilizavel", st == 200 and existe_auth(sid_norm) == "1", f"http={st}")

    # ---- C) Falha depois da emissão: o servidor cancela a reserva (banco) e revoga SÓ a sessão que ele emitiu,
    #         pelo logout com o PRÓPRIO token do seu verifyOtp. O login independente do corretor fica intacto.
    r, sessao_c = reservar(uid)
    st, st2, s_emit = magic(email)
    sid_emit = sid_de(s_emit)
    cr = rpc(f"SELECT public.impersonation_cancelar_reserva('{sessao_c}', '{ges}');")
    st_lo, _ = chamar("POST", "/logout?scope=local", {}, bearer=s_emit.get("access_token") or "x")
    estado_c = q1(f"SELECT status || '|' || (auth_session_id IS NULL) FROM public.operational_impersonation_sessions WHERE id = '{sessao_c}';")
    passo("falha de emissao: reserva cancelada (failed, sem sid) e logout do servidor revoga so a sessao emitida",
          sessao_c and sid_emit and cr["motivo"] == "ok" and estado_c == "failed|true" and st_lo == 204
          and existe_auth(sid_emit) == "0" and existe_auth(sid_norm) == "1",
          f"cancelar={cr['motivo']} logout_http={st_lo}")
    st, s_norm4 = refresh(s_norm3.get("refresh_token"))
    st_e, _ = refresh(s_emit.get("refresh_token"))
    passo("depois do cancelamento: login independente utilizavel e sessao emitida recusada",
          st == 200 and st_e in (400, 401, 403, 404), f"http_normal={st} http_emitida={st_e}")

    # ---- D) CRON PRIMEIRO com sessão já emitida: o cron vence a reserva antes do cancelamento; o cancelamento
    #         recusa sem gravar ('ja_encerrada'), e o servidor revoga mesmo assim SÓ a emissão da tentativa
    #         (logout com o próprio token). O login normal do corretor segue utilizável.
    r, sessao_d = reservar(uid)
    st, st2, s_cron = magic(email)
    sid_cron = sid_de(s_cron)
    q1(f"BEGIN; SET LOCAL session_replication_role = replica; UPDATE public.operational_impersonation_sessions "
       f"SET expires_at = now() WHERE id = '{sessao_d}'; COMMIT;")   # só no banco descartável: o prazo chega agora
    venc = q1("SELECT public.impersonation_expirar();")
    foto = q1(f"SELECT md5(s::text) FROM public.operational_impersonation_sessions s WHERE id = '{sessao_d}';")
    cr = rpc(f"SELECT public.impersonation_cancelar_reserva('{sessao_d}', '{ges}');")
    foto2 = q1(f"SELECT md5(s::text) FROM public.operational_impersonation_sessions s WHERE id = '{sessao_d}';")
    estado_d = q1(f"SELECT status || '|' || (auth_session_id IS NULL) FROM public.operational_impersonation_sessions WHERE id = '{sessao_d}';")
    sess_antes = existe_auth(sid_cron)
    st_lo, _ = chamar("POST", "/logout?scope=local", {}, bearer=s_cron.get("access_token") or "x")
    st_c, _ = refresh(s_cron.get("refresh_token"))
    st_n, _ = refresh(s_norm4.get("refresh_token"))
    passo("cron primeiro: reserva vencida sem sid, cancelar recusa sem gravar, logout revoga so a emissao",
          bool(sessao_d and sid_cron) and venc.isdigit() and int(venc) >= 1 and estado_d == "expired|true"
          and cr["motivo"] == "ja_encerrada" and foto == foto2 and sess_antes == "1" and st_lo == 204
          and existe_auth(sid_cron) == "0" and st_c in (400, 401, 403, 404),
          f"cancelar={cr['motivo']} sem_escrita={foto == foto2} logout_http={st_lo} http_emitida={st_c}")
    passo("cron primeiro: login normal do corretor segue utilizavel", st_n == 200 and existe_auth(sid_norm) == "1",
          f"http={st_n}")

    # ---- E) Hook efetivo: sessão marcada encerrada SEM apagar auth.sessions é recusada pelo HOOK da F2 no refresh.
    r, sessao_e = reservar(uid)
    st, st2, s_e = magic(email)
    sid_e = sid_de(s_e)
    v = vincular(sessao_e, sid_e, uid, nova_prova())
    q1(f"UPDATE public.operational_impersonation_sessions SET status = 'ended', ended_at = now() WHERE id = '{sessao_e}';")
    st, corpo = refresh(s_e.get("refresh_token"))
    msg_hook = "Acesso encerrado" in json.dumps(corpo, ensure_ascii=False)
    passo("hook efetivo: refresh de sessao 'como' encerrada (sessao Auth ainda existe) recusado pelo hook",
          bool(sessao_e) and v["motivo"] == "ok" and existe_auth(sid_e) == "1" and st >= 400 and msg_hook,
          f"http={st} mensagem_do_hook={msg_hook}")

    # ---- F) Depois de tudo: login normal por magic link segue funcionando.
    st_l, st_v, s_fim = magic(email)
    passo("depois de tudo: login normal por magic link segue funcionando", st_l == 200 and st_v == 200 and sid_de(s_fim),
          f"http={st_l}/{st_v}")

    # ---- G) Credencial fora dos logs: marcador sintético enviado como a prova (parâmetro \bind) numa chamada
    #         que dá certo e numa que dá ERRO (o statement do erro vai para o log; os parâmetros não).
    marcador = nova_prova()
    ok_m = rpc("SELECT public.impersonation_retorno_consumir($1::uuid, decode($2, 'hex'));",
               ("00000000-0000-4000-8000-0000000000ee", marcador.hex()))
    rc_err, _ = sql("SELECT public.impersonation_retorno_consumir($1::uuid, decode($2, 'hex'));",
                    ("0-0", marcador.hex()), erro_ok=True)
    # Sonda do log do GoTrue: rota aleatória (404) chamada por este processo tem de aparecer no log coletado,
    # senão o texto coletado não é o log deste GoTrue.
    sonda = "/ensaio-sonda-" + secrets.token_hex(8)
    chamar("GET", sonda)
    time.sleep(1)  # o GoTrue grava o log da requisição de forma assíncrona
    passo(PASSO_PRIVACIDADE, *privacidade(pg, gotrue, sonda, ok_m["motivo"] == "sem_prova", rc_err != 0))

    diga(f"TOTAL={len(res)} ok={sum(res)} falhas={len(res) - sum(res)}")
    return 0 if all(res) and len(res) == TOTAL else 1


def executar(fn=None):
    """Roda `fn` (padrão: main) com saída fixa em qualquer falha. Devolve o código de saída."""
    try:
        return (fn or main)()
    except Pare as e:
        print(f"RESULTADO: FALHOU ({e})")
        return 1
    except BaseException:  # noqa: BLE001 - nada de traceback: só mensagem fixa
        print("RESULTADO: FALHOU (erro interno, detalhe omitido)")
        return 1


if __name__ == "__main__":
    sys.exit(executar())
