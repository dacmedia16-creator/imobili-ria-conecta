// Oráculo de rede para os testes de rota real do "entrar como" (F3). NÃO é código de produção.
// Simula SÓ o transporte (PostgREST + GoTrue) com estado: cada resposta depende dos argumentos enviados.
// A política (quem pode entrar em quem) NÃO é recalculada aqui: é uma tabela fixa de pares permitidos
// (PODE), como se fosse a resposta da função do banco para aquelas fixtures. IDs/e-mails sintéticos.
import { createHash } from "node:crypto";

export const BASE = "https://exemplo-teste.supabase.co";
export const ORIGEM = "https://adm.exemplo-teste.invalid";

const id = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const ORG_A = id(900);
export const ORG_B = id(901);
export const U = {
  G1: id(1), // gestor A, lidera C1 e CI
  TL1: id(2), // team leader A, lidera C2
  C1: id(3),
  C2: id(4),
  C3: id(5), // corretor de outra equipe (A)
  CB: id(6), // corretor da imobiliária B
  TL2: id(7),
  ADM: id(8),
  SA: id(9),
  CI: id(10), // corretor inativo
  FIN: id(11),
  PLAT: id(12), // super-admin da plataforma
  GM: id(13), // gestor com 2ª unidade (origem A, ativa B)
} as const;
export const emailDe = (u: string) => `u${u.slice(-4)}@example.invalid`;

export type Linha = {
  id: string;
  organization_id: string;
  actor_user_id: string;
  target_user_id: string;
  auth_session_id: string | null;
  status: string;
  requested_at: string;
  started_at: string | null;
  ended_at: string | null;
  expires_at: string | null;
  legado: boolean;
};
export type Chamada = {
  url: string;
  path: string;
  method: string;
  body: unknown;
  auth: string | null;
  apikey: string | null;
};

export function criarOraculo() {
  const st = {
    pode: new Set<string>([`${U.G1}>${U.C1}`, `${U.TL1}>${U.C2}`, `${U.GM}>${U.C1}`]),
    plataforma: new Set<string>([U.PLAT]),
    platformContext: true as boolean,
    userOrg: new Map<string, string>([
      [U.G1, ORG_A],
      [U.TL1, ORG_A],
      [U.GM, ORG_A],
      [U.ADM, ORG_A],
      [U.SA, ORG_A],
      [U.FIN, ORG_A],
      [U.C1, ORG_A],
    ]),
    membros: new Map<string, string[]>([[U.GM, [ORG_A, ORG_B]]]),
    sessaoOrg: new Map<string, string>([[U.GM, ORG_B]]),
    perfis: new Map<string, { org: string; nome: string; ativo: boolean }>([
      [U.C1, { org: ORG_A, nome: "Pessoa sintética 1", ativo: true }],
      [U.C2, { org: ORG_A, nome: "Pessoa sintética 2", ativo: true }],
      [U.C3, { org: ORG_A, nome: "Pessoa sintética 3", ativo: true }],
      [U.CB, { org: ORG_B, nome: "Pessoa sintética 4", ativo: true }],
      [U.CI, { org: ORG_A, nome: "Pessoa sintética 5", ativo: false }],
    ]),
    linhas: [] as Linha[],
    retorno: new Map<
      string,
      { prova: string; sid: string; ator: string; alvo: string; ini: number; consumido: boolean }
    >(),
    authSessions: new Map<string, string>(), // sid -> user
    /** user_agent gravado pelo GoTrue em auth.sessions (sid -> user_agent). */
    userAgents: new Map<string, string>(),
    /** Intenções duráveis de revogação (20270414120000): sessao_id -> estado. */
    revogacao: new Map<
      string,
      { alvo: string; marca: string; tentativas: number; concluido: boolean }
    >(),
    tokens: new Map<string, { sid: string; user: string }>(), // access_token -> sessão
    emitidos: [] as { access: string; refresh: string; sid: string; user: string }[],
    falhas: {} as Partial<
      Record<
        | "generate_link"
        | "verify"
        | "pode_entrar"
        | "vincular_resposta_perdida"
        | "logout"
        | "cancelar"
        | "registrar_intencao"
        | "reconciliar"
        | "storage_remove",
        boolean
      >
    >,
    // Exclusão de venda (regressão da revisão 2): Storage e tabela sales com estado.
    arquivos: new Set<string>(),
    vendas: new Map<
      string,
      { id: string; corretor_id: string; status: string; organization_id: string }
    >(),
    docs: new Map<string, string[]>(), // sale_id -> storage_path[]
    revogarEntreEtapas: null as string | null,
    /** Gancho da revisão 3: muda o estado do "banco" ANTES de responder a uma rota (estado muda no meio). */
    antesDe: null as { path: string; f: () => void } | null,
    usados: new Set<string>(),
    calls: [] as Chamada[],
  };
  let seq = 0;
  const novoId = () => id(1000 + ++seq);
  const json = (v: unknown, status = 200) =>
    v === undefined
      ? new Response(null, { status: 204 })
      : new Response(JSON.stringify(v), {
          status,
          headers: { "content-type": "application/json" },
        });
  const aberta = (l: Linha) =>
    ["pending", "active"].includes(l.status) &&
    (l.expires_at === null || Date.parse(l.expires_at) > Date.now());
  const filtra = (rows: Linha[], q: URLSearchParams) =>
    rows.filter((r) => {
      for (const [k, v] of q) {
        if (["select", "limit", "order", "columns"].includes(k)) continue;
        if (k === "or") {
          // or=(col.is.null,col.gt.ISO) — usado pela versão anterior do servidor.
          const ok = v
            .slice(1, -1)
            .split(",")
            .some((t) => {
              const [col, op, ...rest] = t.split(".");
              const val = (r as unknown as Record<string, unknown>)[col];
              if (op === "is" && rest[0] === "null") return val === null;
              if (op === "gt")
                return val !== null && Date.parse(String(val)) > Date.parse(rest.join("."));
              return false;
            });
          if (!ok) return false;
          continue;
        }
        const val = (r as unknown as Record<string, unknown>)[k];
        const s = val === null || val === undefined ? null : String(val);
        if (v === "is.null") {
          if (s !== null) return false;
        } else if (v.startsWith("eq.")) {
          if (s !== v.slice(3)) return false;
        } else if (v.startsWith("in.(")) {
          if (!v.slice(4, -1).split(",").includes(String(s))) return false;
        } else return false;
      }
      return true;
    });
  const userDoBearer = (auth: string | null) =>
    st.tokens.get((auth ?? "").replace(/^Bearer /, ""))?.user ?? null;
  const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  /** Cria sessão Auth + access token (JWT HS256 sintético) do usuário. */
  const emitir = (uid: string, userAgent = "navegador") => {
    const sid = novoId();
    st.authSessions.set(sid, uid);
    st.userAgents.set(sid, userAgent);
    const access = `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({
      sub: uid,
      session_id: sid,
      role: "authenticated",
      aud: "authenticated",
      exp: Math.floor(Date.now() / 1000) + 3600,
    })}.assinatura-sintetica`;
    const refresh = `refresh-${sid}`;
    st.tokens.set(access, { sid, user: uid });
    return { access, refresh, sid };
  };
  const expirar = () => {
    let n = 0;
    for (const l of st.linhas)
      if (
        ["pending", "active"].includes(l.status) &&
        l.expires_at &&
        Date.parse(l.expires_at) <= Date.now()
      ) {
        l.status = "expired";
        l.ended_at = new Date().toISOString();
        if (l.auth_session_id) st.authSessions.delete(l.auth_session_id);
        n++;
      }
    return n;
  };
  const rpc: Record<string, (b: Record<string, string>, auth: string | null) => unknown> = {
    impersonation_expirar: () => expirar(),
    impersonation_pode_entrar: (b) => st.pode.has(`${b._ator}>${b._alvo}`),
    user_org: (b) => st.userOrg.get(b._user) ?? null,
    current_org_id: (_b, auth) => {
      const u = userDoBearer(auth);
      return u ? (st.sessaoOrg.get(u) ?? st.userOrg.get(u) ?? null) : null;
    },
    platform_current_org: (_b, auth) =>
      st.platformContext && st.plataforma.has(userDoBearer(auth) ?? "")
        ? { organization_id: ORG_A }
        : null,
    impersonation_reservar: (b) => {
      if (st.plataforma.has(b._ator)) return { ok: false, motivo: "so_lider" };
      if (!st.pode.has(`${b._ator}>${b._alvo}`)) return { ok: false, motivo: "sem_permissao" };
      if (
        st.linhas.some(
          (l) => aberta(l) && (l.target_user_id === b._alvo || l.actor_user_id === b._alvo),
        )
      )
        return { ok: false, motivo: "alvo_ocupado" };
      if (
        st.linhas.some(
          (l) =>
            aberta(l) &&
            (l.actor_user_id === b._ator ||
              l.target_user_id === b._ator ||
              l.actor_user_id === b._alvo),
        )
      )
        return { ok: false, motivo: "em_cadeia" };
      const agora = new Date();
      const l: Linha = {
        id: novoId(),
        organization_id: st.userOrg.get(b._ator)!,
        actor_user_id: b._ator,
        target_user_id: b._alvo,
        auth_session_id: null,
        status: "pending",
        requested_at: agora.toISOString(),
        started_at: null,
        ended_at: null,
        expires_at: new Date(agora.getTime() + 30 * 60_000).toISOString(),
        legado: false,
      };
      st.linhas.push(l);
      return { ok: true, motivo: "ok", sessao_id: l.id };
    },
    impersonation_vincular: (b) => {
      const l = st.linhas.find((x) => x.id === b._sessao);
      if (!l) return { ok: false, motivo: "sessao_inexistente" };
      if (l.target_user_id !== b._alvo) return { ok: false, motivo: "alvo_divergente" };
      if (l.status !== "pending" || l.auth_session_id)
        return { ok: false, motivo: "status_invalido" };
      if (Date.parse(l.expires_at!) <= Date.now()) return { ok: false, motivo: "prazo_vencido" };
      if (st.authSessions.get(b._sid) !== l.target_user_id)
        return { ok: false, motivo: "sid_invalido" };
      if (st.revogarEntreEtapas) st.pode.delete(st.revogarEntreEtapas);
      if (!st.pode.has(`${l.actor_user_id}>${l.target_user_id}`))
        return { ok: false, motivo: "sem_permissao" };
      if (!/^\\x[0-9a-f]{64}$/.test(b._prova)) return { ok: false, motivo: "prova_invalida" };
      const ini = Date.now();
      Object.assign(l, {
        auth_session_id: b._sid,
        status: "active",
        started_at: new Date(ini).toISOString(),
      });
      st.retorno.set(l.id, {
        prova: b._prova,
        sid: b._sid,
        ator: l.actor_user_id,
        alvo: l.target_user_id,
        ini,
        consumido: false,
      });
      return { ok: true, motivo: "ok" };
    },
    // 20270414120000: intenção durável ANTES da sessão Auth; marca aleatória gerada pelo "banco".
    impersonation_revogar_registrar: (b) => {
      const l = st.linhas.find((x) => x.id === b._sessao);
      if (!l) return { ok: false, motivo: "sessao_inexistente" };
      if (l.actor_user_id !== b._ator) return { ok: false, motivo: "nao_e_sua" };
      if (l.status !== "pending" || l.auth_session_id || !l.expires_at)
        return { ok: false, motivo: "status_invalido" };
      if (st.revogacao.has(l.id)) return { ok: false, motivo: "ja_registrada" };
      const marca = id(5000 + ++seq);
      st.revogacao.set(l.id, { alvo: l.target_user_id, marca, tentativas: 0, concluido: false });
      return { ok: true, motivo: "ok", marca };
    },
    // Reconciliador (decisão #3433): VARREDURA PERMANENTE. (a) intenções já concluídas: apaga qualquer
    // sessão do alvo com a marca (commit atrasado do Auth); (b) abertas: apaga as marcadas (exceto a
    // vinculada a linha ativa no prazo), RELÊ auth.sessions e põe o marcador com linha terminal e nada
    // marcado vivo. Sem prazo. Pending < 2 min: espera. sem_confirmacao = não confirmada nesta leitura.
    impersonation_revogar_reconciliar: (b) => {
      let revogadas = 0;
      let abertas = 0;
      let sem = 0;
      for (const [sid, v] of st.revogacao) {
        if (!v.concluido || (b._sessao && b._sessao !== sid)) continue;
        let n = 0;
        for (const [s, u] of [...st.authSessions])
          if (u === v.alvo && st.userAgents.get(s) === `entrar-como/${v.marca}`) {
            st.authSessions.delete(s);
            n++;
          }
        if (n) v.tentativas++;
        revogadas += n;
      }
      for (const [sid, v] of st.revogacao) {
        if (v.concluido || (b._sessao && b._sessao !== sid)) continue;
        const l = st.linhas.find((x) => x.id === sid)!;
        if (l.status === "pending" && Date.parse(l.requested_at) > Date.now() - 2 * 60_000) {
          abertas++;
          sem++;
          continue;
        }
        const ua = `entrar-como/${v.marca}`;
        const terminal = ["failed", "ended", "expired"].includes(l.status);
        const protegida =
          l.status === "active" && Date.parse(l.expires_at!) > Date.now()
            ? l.auth_session_id
            : null;
        for (const [s, u] of [...st.authSessions])
          if (
            u === v.alvo &&
            s !== protegida &&
            (st.userAgents.get(s) === ua || (terminal && s === l.auth_session_id))
          ) {
            st.authSessions.delete(s);
            revogadas++;
          }
        const resta = [...st.authSessions].some(
          ([s, u]) => u === v.alvo && (st.userAgents.get(s) === ua || s === l.auth_session_id),
        );
        if (
          [...st.authSessions].some(
            ([s, u]) =>
              u === v.alvo &&
              s !== protegida &&
              (st.userAgents.get(s) === ua || s === l.auth_session_id),
          )
        )
          sem++;
        v.tentativas++;
        if (terminal && !resta) v.concluido = true;
        else abertas++;
      }
      return { ok: abertas === 0, revogadas, abertas, sem_confirmacao: sem };
    },
    impersonation_cancelar_reserva: (b) => {
      const l = st.linhas.find((x) => x.id === b._sessao);
      if (!l) return { ok: false, motivo: "sessao_inexistente" };
      if (l.actor_user_id !== b._ator) return { ok: false, motivo: "nao_e_sua" };
      if (l.status !== "pending" || l.auth_session_id)
        return { ok: false, motivo: "status_invalido" };
      Object.assign(l, { status: "failed", ended_at: new Date().toISOString() });
      return { ok: true, motivo: "ok" };
    },
    impersonation_retorno_consumir: (b) => {
      const t = st.retorno.get(b._sessao);
      if (!t) return { ok: false, motivo: "sem_prova" };
      if (t.prova !== b._prova) return { ok: false, motivo: "prova_invalida" };
      if (t.consumido) return { ok: false, motivo: "ja_usada" };
      if (t.ini + 24 * 3600_000 <= Date.now()) return { ok: false, motivo: "fora_da_janela" };
      t.consumido = true;
      const l = st.linhas.find((x) => x.id === b._sessao)!;
      if (["pending", "active"].includes(l.status))
        Object.assign(l, { status: "ended", ended_at: new Date().toISOString() });
      st.authSessions.delete(t.sid);
      return { ok: true, motivo: "ok", ator: t.ator };
    },
    home_banners_ativos: () => [],
    is_active_user: (b) => st.perfis.get(b._user)?.ativo !== false,
    has_any_role: () => false,
    is_lead_of: () => false,
  };

  async function fetchFalso(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const full = String(input instanceof Request ? input.url : input);
    const url = full.slice(BASE.length);
    const [path, qs = ""] = url.split("?");
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    const h = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    const auth = h.get("authorization");
    st.calls.push({ url, path, method, body, auth, apikey: h.get("apikey") });
    const q = new URLSearchParams(qs);
    if (st.antesDe && st.antesDe.path === path) {
      const g = st.antesDe;
      st.antesDe = null;
      g.f();
    }
    const objeto = (h.get("accept") ?? "").includes("vnd.pgrst.object");
    if (path.startsWith("/rest/v1/rpc/")) {
      const fn = path.slice("/rest/v1/rpc/".length);
      if (fn === "impersonation_cancelar_reserva" && st.falhas.cancelar)
        return json({ code: "XX000", message: "falha sintética interna" }, 500);
      if (fn === "impersonation_vincular" && st.falhas.vincular_resposta_perdida) {
        rpc[fn](body ?? {}, auth); // o banco gravou; a confirmação se perdeu no caminho
        return json({ code: "XX000", message: "falha sintética interna" }, 500);
      }
      if (fn === "impersonation_revogar_registrar" && st.falhas.registrar_intencao)
        return json({ code: "XX000", message: "falha sintética interna" }, 500);
      if (fn === "impersonation_revogar_reconciliar" && st.falhas.reconciliar)
        return json({ code: "XX000", message: "falha sintética interna" }, 500);
      if (fn === "impersonation_pode_entrar" && st.falhas.pode_entrar)
        return json({ code: "XX000", message: "falha sintética interna" }, 500);
      const f = rpc[fn];
      return f ? json(f(body ?? {}, auth)) : json({ code: "PGRST202", message: "sem função" }, 404);
    }
    if (path === "/rest/v1/operational_impersonation_sessions") {
      if (method === "GET") {
        const r = filtra(st.linhas, q);
        return json(objeto ? (r[0] ?? null) : r);
      }
      if (method === "POST") {
        const agora = new Date().toISOString();
        const l: Linha = {
          id: novoId(),
          auth_session_id: null,
          started_at: null,
          ended_at: null,
          expires_at: null,
          requested_at: agora,
          legado: false,
          ...body,
        };
        st.linhas.push(l);
        return json(objeto ? l : [l], 201);
      }
      if (method === "PATCH") {
        const r = filtra(st.linhas, q);
        r.forEach((l) => Object.assign(l, body));
        return objeto
          ? r[0]
            ? json(r[0])
            : json({ code: "PGRST116", details: "The result contains 0 rows", message: "x" }, 406)
          : json(r);
      }
    }
    const one = (v: unknown) => json(objeto ? v : v === null ? [] : [v]);
    if (path === "/rest/v1/platform_admins") {
      const u = q.get("user_id")?.slice(3) ?? "";
      return one(st.plataforma.has(u) ? { user_id: u } : null);
    }
    if (path === "/rest/v1/organization_members") {
      const u = q.get("user_id")?.slice(3) ?? "";
      return json(
        (st.membros.get(u) ?? (st.userOrg.has(u) ? [st.userOrg.get(u)!] : [])).map((o) => ({
          organization_id: o,
        })),
      );
    }
    if (path === "/rest/v1/organizations") {
      const ids = (q.get("id") ?? "").slice(4, -1).split(",");
      return json(ids.filter((x) => x === ORG_A || x === ORG_B).map((x) => ({ id: x })));
    }
    if (path === "/rest/v1/profiles") {
      const org = q.get("organization_id")?.slice(3);
      const uid = q.get("id")?.slice(3) ?? "";
      const p = st.perfis.get(uid);
      return one(
        p && p.org === org ? { id: uid, nome: p.nome, email: emailDe(uid), ativo: p.ativo } : null,
      );
    }
    if (path === "/rest/v1/user_roles") return json([{ role: "corretor" }]);
    if (path.startsWith("/auth/v1/admin/users/")) {
      const uid = path.slice("/auth/v1/admin/users/".length);
      return json({ id: uid, aud: "authenticated", email: emailDe(uid) });
    }
    if (path === "/auth/v1/admin/generate_link") {
      if (st.falhas.generate_link)
        return json({ code: 500, msg: "detalhe interno sintético" }, 500);
      const uid = Object.values(U).find((u) => emailDe(u) === body.email)!;
      return json({
        id: uid,
        aud: "authenticated",
        email: body.email,
        hashed_token: `hash-${uid}-${++seq}`,
        action_link: "https://example.invalid",
        email_otp: "000000",
        verification_type: "magiclink",
        redirect_to: "https://example.invalid",
      });
    }
    if (path === "/auth/v1/verify") {
      if (st.falhas.verify) return json({ code: 403, msg: "detalhe interno sintético" }, 403);
      const uid = String(body.token_hash).split("-").slice(1, 6).join("-");
      if (st.usados.has(String(body.token_hash))) return json({ code: 403, msg: "x" }, 403);
      st.usados.add(String(body.token_hash));
      // GoTrue grava o User-Agent do pedido em auth.sessions.user_agent, na criação da sessão.
      const { access, refresh, sid } = emitir(uid, h.get("user-agent") ?? "");
      st.emitidos.push({ access, refresh, sid, user: uid });
      return json({
        access_token: access,
        refresh_token: refresh,
        token_type: "bearer",
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: uid, aud: "authenticated", email: emailDe(uid) },
      });
    }
    if (path === "/auth/v1/logout" && st.falhas.logout)
      return json({ code: 500, msg: "detalhe interno sintético" }, 500);
    if (path === "/auth/v1/logout") {
      const t = st.tokens.get((auth ?? "").replace(/^Bearer /, ""));
      if (t && q.get("scope") === "local") st.authSessions.delete(t.sid);
      return json(undefined);
    }
    if (path === "/auth/v1/user") {
      // GoTrue: token só vale enquanto a sessão Auth (sid) existir.
      const t = st.tokens.get((auth ?? "").replace(/^Bearer /, ""));
      if (!t || st.authSessions.get(t.sid) !== t.user)
        return json({ code: 403, error_code: "session_not_found", msg: "x" }, 403);
      return json({ id: t.user, aud: "authenticated", email: emailDe(t.user) });
    }
    // ── Venda (RLS simplificada: o dono vê a própria) e Storage, para a regressão de excluirVenda.
    if (path === "/rest/v1/sales") {
      const sid = q.get("id")?.slice(3) ?? "";
      const v = st.vendas.get(sid);
      const dono = userDoBearer(auth);
      if (method === "GET") return one(v && v.corretor_id === dono ? v : null);
      if (method === "DELETE") {
        // Gatilho F2 (impersonation_sessao_vigente): escrita com sessão de "entrar como" que não está
        // ativa, no prazo e — para líder — com direito (impersonation_pode_entrar) é recusada (42501).
        const t = st.tokens.get((auth ?? "").replace(/^Bearer /, ""));
        const l = st.linhas.find((x) => x.auth_session_id === t?.sid);
        if (
          l &&
          !(
            l.status === "active" &&
            (!l.expires_at || Date.parse(l.expires_at) > Date.now()) &&
            (st.plataforma.has(l.actor_user_id) ||
              st.pode.has(`${l.actor_user_id}>${l.target_user_id}`))
          )
        )
          return json({ code: "42501", message: "impersonacao_encerrada" }, 403);
        if (!v || v.corretor_id !== dono) return json([]);
        st.vendas.delete(sid);
        return json([{ id: sid }]);
      }
    }
    if (path === "/rest/v1/sale_documents") {
      const sid = q.get("sale_id")?.slice(3) ?? "";
      return json((st.docs.get(sid) ?? []).map((p) => ({ storage_path: p })));
    }
    if (
      path === "/storage/v1/object/sale-documents" &&
      method === "DELETE" &&
      st.falhas.storage_remove
    )
      return json({ statusCode: "500", error: "x", message: "falha sintética interna" }, 500);
    if (path === "/storage/v1/object/sale-documents" && method === "DELETE") {
      const removidos = (body?.prefixes ?? []).filter((x: string) => st.arquivos.delete(x));
      return json(removidos.map((n: string) => ({ name: n })));
    }
    if (path === "/storage/v1/object/list/sale-documents" && method === "POST") {
      const pasta = String(body?.prefix ?? "");
      const off = Number(body?.offset ?? 0);
      const itens = [...st.arquivos]
        .filter((x) => x.startsWith(`${pasta}/`) && !x.slice(pasta.length + 1).includes("/"))
        .map((x) => ({ name: x.slice(pasta.length + 1), id: `obj-${x.length}` }))
        .slice(off);
      return json(itens);
    }
    return json({ message: "rota sintética desconhecida" }, 404);
  }

  const prova = (segredoB64: string) =>
    `\\x${createHash("sha256").update(Buffer.from(segredoB64, "base64url")).digest("hex")}`;
  return { st, fetchFalso, prova, emitir };
}
