// @vitest-environment jsdom
// F4 — "Entrar como" para líderes: BOTÃO na lista da equipe + CONFIRMAÇÃO (SPEC t_00bd5f3c §5, §7, §9; cartão
// t_49e02a31). Modelo: fabrica/kit-testes/modelo-rota-real.test.ts. REAIS: a página admin.usuarios.tsx, as server
// functions (validador, middleware requireSupabaseAuth e handler: `alvosEntrarComoLider`, `iniciarEntradaLider`,
// `listAgencyRoles`), o supabase-js do navegador e o do servidor. Só a REDE é falsa: o oráculo com estado da F3
// (user-impersonation.oraculo.ts) faz o papel de PostgREST + GoTrue; a regra (quem pode entrar em quem) é a tabela
// fixa `st.pode`, como se fosse a resposta de `impersonation_pode_entrar` para estas fixtures. A tela não decide:
// só mostra o botão onde o SERVIDOR devolveu o id.
// O caso 14 abre a ROTA VIVA /admin/usuarios no Google Chrome a 390 px (vite dev + AppShell real, rede externa
// bloqueada) e mede o toque com getBoundingClientRect; também grava o print do PR.
// IDs, nomes e e-mails sintéticos; nada pessoal é impresso.
//
// TOTAL = 15 = 2 visível (gestor, TL, no corretor da equipe)
//            + 9 ausente (outra equipe [+ outra imobiliária], TL alvo, admin alvo, inativo, a si mesmo,
//                         ator corretor [+ sem login], ator admin, ator financeiro, chave desligada [+ plataforma igual])
//            + 1 clique chama o handler real + 1 erro em texto simples + 1 toque ≥ 44 px no Chrome 390 px + 1 total.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import {
  BASE,
  ORIGEM,
  ORG_A,
  ORG_B,
  U,
  criarOraculo,
  emailDe,
} from "@/lib/user-impersonation.oraculo";

process.env.SUPABASE_URL = BASE;
process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_sintetica";
process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_sintetica";

// ── Fixtures (sintéticas) ───────────────────────────────────────────────────────────────────────────────────
// Equipe T1: líder G1 (gestor); membros C1 (corretor), CI (corretor inativo), TL1 (team leader) e ADM (admin).
// Equipe T2: líder TL1; membro C2.   Equipe T3 (outra equipe): líder TL2; membro C3.   CB: outra imobiliária.
const T1 = "b0000000-0000-4000-8000-000000000001";
const T2 = "b0000000-0000-4000-8000-000000000002";
const T3 = "b0000000-0000-4000-8000-000000000003";
const NOME: Record<string, string> = {
  [U.G1]: "Gestor sintético",
  [U.TL1]: "Líder sintético",
  [U.TL2]: "Líder sintético 2",
  [U.C1]: "Pessoa sintética 1",
  [U.C2]: "Pessoa sintética 2",
  [U.C3]: "Pessoa sintética 3",
  [U.CI]: "Pessoa sintética 5",
  [U.ADM]: "Admin sintético",
  [U.FIN]: "Financeiro sintético",
};
const PAPEIS: Record<string, string[]> = {
  [U.G1]: ["gestor"],
  [U.TL1]: ["team_leader"],
  [U.TL2]: ["team_leader"],
  [U.C1]: ["corretor"],
  [U.C2]: ["corretor"],
  [U.C3]: ["corretor"],
  [U.CI]: ["corretor"],
  [U.ADM]: ["admin"],
  [U.FIN]: ["financeiro"],
};
const ORG_DE = (uid: string) => (uid === U.CB ? ORG_B : ORG_A);
/** Estado mutável das fixtures da página (zerado a cada caso): quem está inativo, membros, linhas extras. */
const fx = {
  inativos: new Set<string>([U.CI]),
  membros: [] as { membro_id: string; team_id: string }[],
  /** Corretores sintéticos extras, listados ANTES dos demais (prova de alvo além do 1º pedido). */
  extras: [] as string[],
  /** Alvos cuja pergunta `impersonation_pode_entrar` falha (erro de leitura isolado). */
  falharPode: new Set<string>(),
  /** Enquanto definido, as respostas de `impersonation_pode_entrar` (calculadas na hora) ficam retidas. */
  reter: null as null | { soltos: Promise<void> },
};
const perfil = (uid: string) => ({
  id: uid,
  nome: NOME[uid] ?? "Pessoa sintética",
  email: emailDe(uid),
  telefone: "(15) 90000-0000",
  ativo: !fx.inativos.has(uid),
  avatar_url: null,
  remax_id: null,
  organization_id: ORG_DE(uid),
});
const TIMES = [
  { id: T1, nome: "Equipe sintética A", lider_id: U.G1, parent_team_id: null },
  { id: T2, nome: "Equipe sintética B", lider_id: U.TL1, parent_team_id: null },
  { id: T3, nome: "Equipe sintética C", lider_id: U.TL2, parent_team_id: null },
];
const MEMBROS_INICIAIS = [
  { membro_id: U.C1, team_id: T1 },
  { membro_id: U.CI, team_id: T1 },
  { membro_id: U.TL1, team_id: T1 },
  { membro_id: U.ADM, team_id: T1 },
  { membro_id: U.C2, team_id: T2 },
  { membro_id: U.C3, team_id: T3 },
];
const PERFIS_ORG_A = Object.keys(NOME);
const extraId = (n: number) => `e0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const lideraEquipeDe = (lider: string, membro: string) =>
  fx.membros.some(
    (m) => m.membro_id === membro && TIMES.find((t) => t.id === m.team_id)?.lider_id === lider,
  );

/**
 * Rotas da CARGA DA PÁGINA e do layout (o resto é o oráculo da F3, sem mudança). `user_roles` com papel por
 * usuário (o oráculo da F3 devolve sempre "corretor"). Usada pelo `fetch` do jsdom e pelo servidor HTTP do caso 14.
 */
function rotasDaPagina(
  method: string,
  full: string,
  pendenteCorpo: unknown = null,
): Response | null {
  const url = new URL(full);
  const path = url.pathname;
  const q = url.searchParams;
  // Ativar/desativar (setUserActive real) — o que recarrega a lista na MESMA tela, sem remontar.
  if (method === "PATCH" && path === "/rest/v1/profiles") {
    const uid = q.get("id")?.slice(3) ?? "";
    const corpo = pendenteCorpo as { ativo?: boolean } | null;
    if (corpo && typeof corpo.ativo === "boolean") {
      if (corpo.ativo) fx.inativos.delete(uid);
      else fx.inativos.add(uid);
    }
    return new Response(null, { status: 204 });
  }
  if (method === "POST" && path === "/rest/v1/activity_logs")
    return new Response(null, { status: 201 });
  if (method !== "GET") return null;
  if (path === "/rest/v1/profiles" && !q.get("id") && !q.get("organization_id"))
    return Response.json([
      ...fx.extras.map((id) => ({ ...perfil(id), nome: `Extra sintético ${id.slice(-3)}` })),
      ...PERFIS_ORG_A.map(perfil),
    ]);
  if (path === "/rest/v1/profiles" && q.get("id")?.startsWith("eq.") && !q.get("organization_id")) {
    const uid = q.get("id")!.slice(3);
    return Response.json(PERFIS_ORG_A.includes(uid) ? [perfil(uid)] : []);
  }
  // Leitura de organização do alvo pela política (assertUserActionAllowed).
  if (path === "/rest/v1/profiles" && q.get("select") === "id,organization_id") {
    const uid = q.get("id")?.slice(3) ?? "";
    const org = q.get("organization_id")?.slice(3);
    return Response.json(
      PERFIS_ORG_A.includes(uid) && ORG_DE(uid) === org ? [{ id: uid, organization_id: org }] : [],
    );
  }
  if (path === "/rest/v1/teams") return Response.json(TIMES);
  if (path === "/rest/v1/team_members") return Response.json(fx.membros);
  if (path === "/rest/v1/team_co_leaders") return Response.json([]);
  if (path === "/rest/v1/user_roles") {
    const uid = q.get("user_id")?.slice(3);
    const org = q.get("organization_id")?.slice(3) ?? ORG_A;
    const linhas = Object.entries(PAPEIS)
      .filter(([u]) => !uid || u === uid)
      .filter(([u]) => ORG_DE(u) === org)
      .flatMap(([u, rs]) => rs.map((role) => ({ user_id: u, role, organization_id: org })));
    return Response.json(linhas);
  }
  return null;
}
const RPC_LAYOUT: Record<string, unknown> = {
  exclusive_profile_registration: [],
  mt_2b_org_auth_users: [],
  is_platform_super_admin: false,
  exclusive_capture_enabled: true,
  ficha_minha_situacao: { aplica: false },
};

let o = criarOraculo();
type Passo = { lado: "navegador" | "servidor"; method: string; path: string; body: unknown };
let trilha: Passo[] = [];
let noServidor = 0;
vi.stubGlobal("fetch", async (i: RequestInfo | URL, init?: RequestInit) => {
  const full = String(i instanceof Request ? i.url : i);
  const path = full.slice(BASE.length).split("?")[0];
  const method = init?.method ?? (i instanceof Request ? i.method : "GET");
  const lado = noServidor > 0 ? "servidor" : "navegador";
  let body: unknown = null;
  try {
    body = init?.body ? JSON.parse(String(init.body)) : null;
  } catch {
    body = null;
  }
  trilha.push({ lado, method, path, body });
  if (path.startsWith("/rest/v1/rpc/") && path.slice(13) in RPC_LAYOUT)
    return Response.json(RPC_LAYOUT[path.slice(13)]);
  return (
    (await rotasExtras(path, body, i, init)) ??
    rotasDaPagina(method, full, body) ??
    o.fetchFalso(i, init)
  );
});

/**
 * Rede da regra única com os ganchos desta suíte: falha de leitura isolada por alvo (500 sem detalhe útil) e
 * resposta RETIDA (calculada na hora da pergunta, entregue só quando o teste soltar). `is_lead_of` segue as
 * equipes atuais das fixtures (usado pela política real de ativar/desativar).
 */
async function rotasExtras(
  path: string,
  body: unknown,
  i: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response | null> {
  const b = (body ?? {}) as Record<string, string>;
  if (path === "/rest/v1/rpc/is_lead_of") return Response.json(lideraEquipeDe(b._lider, b._membro));
  if (path !== "/rest/v1/rpc/impersonation_pode_entrar") return null;
  if (fx.falharPode.has(b._alvo))
    return Response.json({ code: "XX000", message: "falha sintética interna" }, { status: 500 });
  const retida = fx.reter;
  if (!retida) return null;
  const resposta = await o.fetchFalso(i, init);
  retidas++;
  await retida.soltos;
  return resposta;
}
let retidas = 0;
/** Passa a reter as próximas respostas da regra; devolve a função que solta todas as retidas. */
function reterRespostas() {
  let soltar = () => undefined as void;
  fx.reter = { soltos: new Promise<void>((r) => (soltar = r)) };
  retidas = 0;
  return soltar;
}

// Transporte do TanStack: encadeia os middlewares REAIS e chama validador e handler REAIS. Como o attacher do
// app (auth-attacher.ts), cada chamada leva o Bearer da sessão ATUAL do navegador (sem sessão: sem Bearer).
let req: Request | undefined;
let cookies = new Map<string, string>();
const pedido = (headers: Record<string, string>) =>
  new Request(`${ORIGEM}/_serverFn/x`, { method: "POST", headers: { origin: ORIGEM, ...headers } });
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  createMiddleware: () => ({
    server: (f: unknown) => ({ __server: f }),
    client: (f: unknown) => ({ __client: f }),
  }),
  createServerFn: () => {
    let validate: (x: unknown) => unknown = (x) => x;
    let mws: { __server: (a: unknown) => Promise<unknown> }[] = [];
    const b = {
      middleware: (m: typeof mws) => ((mws = m), b),
      validator: (f: (x: unknown) => unknown) => ((validate = f), b),
      inputValidator: (f: (x: unknown) => unknown) => ((validate = f), b),
      handler:
        (h: (a: { data: unknown; context: unknown }) => unknown) =>
        async ({ data }: { data?: unknown } = {}) => {
          const { supabase: nav } = await import("@/integrations/supabase/client");
          const { data: s } = await nav.auth.getSession();
          req = pedido(s.session ? { authorization: `Bearer ${s.session.access_token}` } : {});
          noServidor++;
          try {
            const v = validate(data);
            const run = async (i: number, ctx: object): Promise<unknown> =>
              i < mws.length
                ? mws[i].__server({
                    context: ctx,
                    next: (opts?: { context?: object }) => run(i + 1, { ...ctx, ...opts?.context }),
                  })
                : h({ data: v, context: ctx });
            return await run(0, {});
          } finally {
            noServidor--;
          }
        },
    };
    return b;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => req,
  getCookie: (n: string) => cookies.get(n),
  getCookies: () => Object.fromEntries(cookies),
  setCookie: (name: string, value: string, opts: Record<string, unknown>) => {
    if (opts.maxAge === 0) cookies.delete(name);
    else cookies.set(name, value);
  },
}));
const navegou: string[] = [];
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => ({ options: opts }),
  Link: ({ children }: { children: ReactNode }) => createElement("a", null, children),
  useNavigate: () => (x: { to: string }) => (navegou.push(x.to), Promise.resolve()),
  redirect: (x: unknown) => x,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

// Web Locks do navegador (o jsdom não tem): só o estado das travas, nada da lógica do app (igual à F3c).
const travas = new Map<string, number>();
Object.defineProperty(window.navigator, "locks", {
  value: {
    request: (nome: string, cb: () => Promise<void>) => {
      travas.set(nome, 1);
      return Promise.resolve(cb()).finally(() => travas.delete(nome));
    },
    query: async () => ({ held: [...travas.keys()].map((name) => ({ name })), pending: [] }),
  },
  configurable: true,
});

const { supabase: navegador } = await import("@/integrations/supabase/client");
const route = await import("@/lib/user-impersonation.functions");
const memoria = await import("@/lib/sessao-lider-memoria");
const { AuthContextParaTeste } = await import("@/lib/auth");
const { Route: RotaUsuarios } = await import("@/routes/_authenticated/admin.usuarios");
const { toast } = await import("sonner");

type Fn = (a: { data: unknown }) => Promise<unknown>;
const alvosFn = route.alvosEntrarComoLider as unknown as Fn;
const MSG_FALHA = "Não foi possível entrar agora. Tente de novo.";
/** Resposta do servidor com a chave ligada e nenhum alvo confirmado (recusa legítima, sem falha). */
const NAO = { ligado: true, alvos: [] as string[], falha: false };
const TEXTO_CONFIRMAR = (nome: string) =>
  `Você vai usar o sistema como ${nome} por até 30 minutos. O que você fizer fica registrado.`;

async function login(uid: string) {
  const t = o.emitir(uid);
  const { error } = await navegador.auth.setSession({
    access_token: t.access,
    refresh_token: t.refresh,
  });
  if (error) throw new Error("login sintético falhou");
  trilha = [];
  return t;
}
const usuarioNoNavegador = async () =>
  (await navegador.auth.getSession()).data.session?.user.id ?? null;

/** Contexto de autenticação da página, como o AuthProvider entregaria (papéis do ator). */
function ctxDe(uid: string, opts: { plataforma?: boolean } = {}) {
  const roles = opts.plataforma ? ["admin", "super_admin"] : (PAPEIS[uid] ?? []);
  return {
    session: null,
    user: { id: uid, email: emailDe(uid) },
    roles,
    loading: false,
    hasRole: (r: string) => roles.includes(r),
    hasAny: (rs: string[]) => rs.some((r) => roles.includes(r)),
    signOut: async () => undefined,
    refreshRoles: async () => undefined,
    impersonation: null,
    restoreSuperAdmin: async () => undefined,
    platformAdmin: opts.plataforma === true,
    platformContext: opts.plataforma
      ? { organizationId: ORG_A, organizationName: "Imobiliária sintética" }
      : null,
    platformReady: true,
    refreshPlatform: async () => undefined,
  };
}
/** Abre a página REAL como `uid` e espera a lista carregar e a pergunta ao servidor terminar. */
async function abrirPagina(uid: string, opts: { plataforma?: boolean } = {}) {
  if (opts.plataforma) o.st.plataforma.add(uid);
  await login(uid);
  const Pagina = (RotaUsuarios as unknown as { options: { component: () => ReactNode } }).options
    .component;
  render(
    createElement(
      AuthContextParaTeste.Provider,
      { value: ctxDe(uid, opts) as never },
      createElement(Pagina),
    ),
  );
  const gere = (ctxDe(uid, opts).roles as string[]).some((r) =>
    ["admin", "super_admin", "gestor", "team_leader"].includes(r),
  );
  // Lista carregada: a linha de quem vê (todo gestor/TL/admin vê a si; a plataforma vê o corretor C1).
  // (com muitas linhas a página 1 pode não ter o próprio ator: basta a lista ter aparecido).
  if (gere)
    await waitFor(() => expect(document.querySelector("[data-usuario-card]")).not.toBeNull());
  // A pergunta ao servidor sai depois da carga; espera ela (se houver) responder e a tela assentar.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 60));
  });
  await waitFor(() => expect(noServidor).toBe(0));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
}

/** Cartão (linha) do usuário na página. */
const cartao = (uid: string) =>
  document.querySelector(`[data-usuario-card="${uid}"]`) as HTMLElement | null;
const botoesLider = () =>
  [...document.querySelectorAll('[data-testid="entrar-como-lider"]')].map(
    (b) => (b.closest("[data-usuario-card]") as HTMLElement).dataset.usuarioCard,
  );
/** Ids que a tela PERGUNTOU ao servidor e o que o servidor respondeu à função única do banco. */
const perguntasPodeEntrar = () =>
  trilha
    .filter((p) => p.lado === "servidor" && p.path === "/rest/v1/rpc/impersonation_pode_entrar")
    .map((p) => p.body as { _ator: string; _alvo: string });
/** Quantas vezes a lista (profiles completa) foi lida desde o último `trilha = []`. */
const cargaDaLista = () =>
  trilha.filter(
    (p) => p.lado === "navegador" && p.method === "GET" && p.path === "/rest/v1/profiles",
  ).length;
const chamouRotaLider = () =>
  trilha.some(
    (p) =>
      p.path === "/rest/v1/rpc/impersonation_pode_entrar" ||
      p.path === "/rest/v1/rpc/impersonation_reservar" ||
      p.path === "/auth/v1/admin/generate_link",
  );

let executados = 0;
const caso = (fn: () => Promise<void>) => async () => {
  await fn();
  executados++;
};

beforeEach(() => {
  o = criarOraculo();
  // A "função do banco" para estas fixtures: só líder → corretor puro da própria equipe.
  o.st.pode = new Set([`${U.G1}>${U.C1}`, `${U.TL1}>${U.C2}`, `${U.TL2}>${U.C3}`]);
  o.st.userOrg.set(U.TL2, ORG_A);
  fx.inativos = new Set([U.CI]);
  fx.membros = MEMBROS_INICIAIS.map((m) => ({ ...m }));
  fx.extras = [];
  fx.falharPode = new Set();
  fx.reter = null;
  trilha = [];
  cookies = new Map();
  navegou.length = 0;
  window.localStorage.clear();
  window.sessionStorage.clear();
  travas.clear();
  vi.mocked(toast.error).mockClear();
  process.env.ENTRAR_COMO_LIDERES = "on";
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  memoria.desligarSessaoEmMemoria();
});

describe('F4 — botão "Entrar como" + confirmação na lista (página real + rota real), TOTAL=15', () => {
  // ── 2 visível ───────────────────────────────────────────────────────────────────────────────────────────
  it(
    '1. VISÍVEL: gestor vê "Entrar como" no corretor da própria equipe (e só nele)',
    caso(async () => {
      await abrirPagina(U.G1);
      expect(botoesLider()).toEqual([U.C1]);
      const b = within(cartao(U.C1)!).getByRole("button", { name: /^Entrar como$/ });
      expect((b as HTMLButtonElement).disabled).toBe(false);
      // A decisão veio do servidor: a função única do banco foi perguntada para o par.
      expect(perguntasPodeEntrar()).toContainEqual({ _ator: U.G1, _alvo: U.C1 });
      // O botão da plataforma (caminho anterior) não aparece para o líder.
      expect(screen.queryByRole("button", { name: /Entrar como usuário/ })).toBeNull();
    }),
  );

  it(
    '2. VISÍVEL: team leader vê "Entrar como" no corretor da própria equipe — também além dos primeiros 500',
    caso(async () => {
      // 520 corretores sintéticos extras na equipe do TL, listados ANTES dos demais; só o 515º pode (banco).
      fx.extras = Array.from({ length: 520 }, (_, k) => extraId(k + 1));
      fx.extras.forEach((id) => fx.membros.push({ membro_id: id, team_id: T2 }));
      o.st.pode.add(`${U.TL1}>${extraId(515)}`);
      await abrirPagina(U.TL1);
      await waitFor(() => expect(perguntasPodeEntrar().length).toBeGreaterThanOrEqual(520 + 7));
      await waitFor(() => expect(noServidor).toBe(0));
      const busca = screen.getByPlaceholderText("Buscar por nome ou e-mail…");
      const buscar = async (texto: string) => {
        fireEvent.change(busca, { target: { value: texto } });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 20));
        });
      };
      await buscar(NOME[U.C2]);
      expect(botoesLider()).toEqual([U.C2]);
      // Alvo depois do 500º (fora do 1º pedido): a tela perguntou e o servidor disse sim → botão.
      await buscar("Extra sintético 515");
      await waitFor(() => expect(botoesLider()).toEqual([extraId(515)]));
      expect(perguntasPodeEntrar()).toContainEqual({ _ator: U.TL1, _alvo: extraId(515) });
      // Controle vizinho: perguntado, o servidor disse não → sem botão.
      await buscar("Extra sintético 514");
      expect(cartao(extraId(514))).not.toBeNull();
      expect(botoesLider()).toEqual([]);
      expect(perguntasPodeEntrar()).toContainEqual({ _ator: U.TL1, _alvo: extraId(514) });
      // Todos os ativos carregados foram perguntados (cada um uma vez nesta carga).
      const perguntados = new Set(perguntasPodeEntrar().map((p) => p._alvo));
      expect(fx.extras.every((id) => perguntados.has(id))).toBe(true);
      expect(screen.queryByTestId("entrar-como-lider-falha")).toBeNull();
    }),
  );

  // ── 9 ausente ───────────────────────────────────────────────────────────────────────────────────────────
  it(
    "3. AUSENTE: corretor de outra equipe — inclusive quem SAI da equipe com a tela aberta (mesmo id perde e ganha o botão pela resposta atual; resposta antiga descartada); outra imobiliária negada",
    caso(async () => {
      await abrirPagina(U.G1);
      expect(cartao(U.C3)).not.toBeNull(); // o gestor vê a linha (corretor da imobiliária)…
      expect(within(cartao(U.C3)!).queryByRole("button", { name: /^Entrar como$/ })).toBeNull();
      expect(cartao(U.C2)).not.toBeNull();
      expect(within(cartao(U.C2)!).queryByRole("button", { name: /^Entrar como$/ })).toBeNull();
      expect(perguntasPodeEntrar()).toContainEqual({ _ator: U.G1, _alvo: U.C3 }); // …e o servidor negou
      // Outra imobiliária: a página nem lista; perguntado direto, o servidor nega igual (nada revelado).
      expect(cartao(U.CB)).toBeNull();
      expect(await alvosFn({ data: { ids: [U.C3, U.CB] } })).toEqual(NAO);
      expect(botoesLider()).toEqual([U.C1]);

      // Recargas da lista NA MESMA TELA (sem remontar), disparadas pelas ações reais da linha do CI.
      const sairDaEquipe = () => {
        fx.membros = fx.membros.filter((m) => m.membro_id !== U.C1);
        fx.membros.push({ membro_id: U.C1, team_id: T3 });
        o.st.pode.delete(`${U.G1}>${U.C1}`); // a "função do banco" acompanha a equipe
      };
      const voltarParaEquipe = () => {
        fx.membros = fx.membros.filter((m) => m.membro_id !== U.C1);
        fx.membros.push({ membro_id: U.C1, team_id: T1 });
        o.st.pode.add(`${U.G1}>${U.C1}`);
      };
      fireEvent.click(screen.getByRole("button", { name: /Mostrar 1 inativo/ }));
      const ativarCI = () =>
        fireEvent.click(within(cartao(U.CI)!).getByRole("button", { name: "Ativar" }));
      const desativarCI = async () => {
        fireEvent.click(within(cartao(U.CI)!).getByRole("button", { name: "Desativar" }));
        const d = await screen.findByRole("alertdialog");
        fireEvent.click(within(d).getByRole("button", { name: "Desativar" }));
      };

      // (A) C1 sai da equipe e continua listado (o gestor vê corretores da imobiliária): PERDE o botão.
      // A 1ª resposta de revogação fica RETIDA: com a nova lista já na tela (mesma linha de C1) e a
      // conferência pendente, nenhum botão aparece — a autorização da lista anterior não vale mais.
      sairDaEquipe();
      const soltarRevogacao = reterRespostas();
      ativarCI();
      await waitFor(() => expect(cartao(U.CI)?.textContent).not.toContain("Inativo"));
      await waitFor(() => expect(retidas).toBe(8)); // 8 ativos além do gestor (CI agora ativo), retidos
      fx.reter = null;
      expect(cartao(U.C1)).not.toBeNull();
      expect(botoesLider()).toEqual([]); // ANTES de soltar a negativa
      soltarRevogacao();
      await waitFor(() => expect(noServidor).toBe(0));
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });
      expect(botoesLider()).toEqual([]); // DEPOIS de soltar a negativa
      expect(cartao(U.C1)).not.toBeNull();

      // (B) Pergunta RETIDA com o estado "fora da equipe" (resposta não) …
      const soltar = reterRespostas();
      await desativarCI();
      await waitFor(() => expect(retidas).toBe(7)); // 7 ativos além do gestor, todos retidos
      fx.reter = null;
      // (C) … C1 volta para a equipe e outra recarga pergunta de novo: GANHA o botão (mesmo id).
      voltarParaEquipe();
      await waitFor(() =>
        expect(within(cartao(U.CI)!).getByRole("button", { name: "Ativar" })).toBeTruthy(),
      );
      ativarCI();
      await waitFor(() => expect(botoesLider()).toEqual([U.C1]));
      // A resposta antiga (B, "não") chega por último e é descartada: o botão continua.
      soltar();
      await waitFor(() => expect(noServidor).toBe(0));
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });
      expect(botoesLider()).toEqual([U.C1]);
      expect(screen.queryByTestId("entrar-como-lider-falha")).toBeNull();
    }),
  );

  it(
    "4. AUSENTE: alvo team leader (gestor não entra em TL)",
    caso(async () => {
      await abrirPagina(U.G1);
      expect(cartao(U.TL1)).not.toBeNull();
      expect(within(cartao(U.TL1)!).queryByRole("button", { name: /^Entrar como$/ })).toBeNull();
      expect(perguntasPodeEntrar()).toContainEqual({ _ator: U.G1, _alvo: U.TL1 });
    }),
  );

  it(
    "5. AUSENTE: alvo admin (mesmo na equipe do gestor)",
    caso(async () => {
      await abrirPagina(U.G1);
      expect(cartao(U.ADM)).not.toBeNull();
      expect(within(cartao(U.ADM)!).queryByRole("button", { name: /^Entrar como$/ })).toBeNull();
      expect(perguntasPodeEntrar()).toContainEqual({ _ator: U.G1, _alvo: U.ADM });
    }),
  );

  it(
    '6. AUSENTE: corretor inativo da equipe (linha aberta em "Mostrar inativo", sem botão)',
    caso(async () => {
      await abrirPagina(U.G1);
      fireEvent.click(screen.getByRole("button", { name: /Mostrar 1 inativo/ }));
      expect(cartao(U.CI)).not.toBeNull();
      expect(within(cartao(U.CI)!).queryByRole("button", { name: /^Entrar como$/ })).toBeNull();
      // O servidor também nega se perguntado.
      expect(await alvosFn({ data: { ids: [U.CI] } })).toEqual(NAO);
    }),
  );

  it(
    '7. AUSENTE: a si mesmo (linha "(você)" sem botão; o servidor descarta o próprio id)',
    caso(async () => {
      await abrirPagina(U.G1);
      expect(cartao(U.G1)).not.toBeNull();
      expect(within(cartao(U.G1)!).queryByRole("button", { name: /^Entrar como$/ })).toBeNull();
      o.st.pode.add(`${U.G1}>${U.G1}`); // mesmo que o "banco" dissesse sim, o servidor não devolve
      expect(await alvosFn({ data: { ids: [U.G1] } })).toEqual(NAO);
    }),
  );

  it(
    "8. AUSENTE: ator corretor (sem a página e sem alvos); sem login a rota recusa sem tocar no banco",
    caso(async () => {
      await abrirPagina(U.C2);
      expect(screen.getByText(/Você não tem permissão para acessar esta página/)).toBeTruthy();
      expect(botoesLider()).toEqual([]);
      expect(chamouRotaLider()).toBe(false); // a tela nem perguntou
      expect(await alvosFn({ data: { ids: [U.C1] } })).toEqual(NAO);
      // Sem login: o middleware real recusa antes de qualquer leitura.
      await navegador.auth.signOut({ scope: "local" });
      trilha = [];
      await expect(alvosFn({ data: { ids: [U.C1] } })).rejects.toThrow(/Unauthorized/);
      expect(chamouRotaLider()).toBe(false);
    }),
  );

  it(
    "9. AUSENTE: ator admin (vê a imobiliária toda, nenhum botão de líder)",
    caso(async () => {
      await abrirPagina(U.ADM);
      expect(cartao(U.C1)).not.toBeNull();
      expect(botoesLider()).toEqual([]);
      expect(perguntasPodeEntrar()).toContainEqual({ _ator: U.ADM, _alvo: U.C1 });
    }),
  );

  it(
    "10. AUSENTE: ator financeiro (sem a página e sem alvos)",
    caso(async () => {
      await abrirPagina(U.FIN);
      expect(screen.getByText(/Você não tem permissão para acessar esta página/)).toBeTruthy();
      expect(botoesLider()).toEqual([]);
      o.st.pode.add(`${U.FIN}>${U.C1}`); // controle: com o "banco" dizendo sim, a rota devolve
      expect(await alvosFn({ data: { ids: [U.C1] } })).toEqual({ ...NAO, alvos: [U.C1] });
      o.st.pode.delete(`${U.FIN}>${U.C1}`);
      expect(await alvosFn({ data: { ids: [U.C1] } })).toEqual(NAO);
    }),
  );

  it(
    "11. AUSENTE: chave ENTRAR_COMO_LIDERES desligada (nenhum acesso ao banco); a plataforma segue igual",
    caso(async () => {
      process.env.ENTRAR_COMO_LIDERES = "off";
      await abrirPagina(U.G1);
      expect(cartao(U.C1)).not.toBeNull();
      expect(botoesLider()).toEqual([]);
      expect(perguntasPodeEntrar()).toEqual([]);
      expect(await alvosFn({ data: { ids: [U.C1] } })).toEqual({
        ligado: false,
        alvos: [],
        falha: false,
      });
      expect(chamouRotaLider()).toBe(false);
      expect(screen.queryByTestId("entrar-como-lider-falha")).toBeNull(); // OFF não é falha
      cleanup();
      // Plataforma no contexto da imobiliária: o botão anterior, como hoje; nenhum botão de líder nem pergunta.
      await abrirPagina(U.PLAT, { plataforma: true });
      expect(
        within(cartao(U.C1)!).getByRole("button", { name: /Entrar como usuário/ }),
      ).toBeTruthy();
      expect(botoesLider()).toEqual([]);
      expect(trilha.some((p) => p.path === "/rest/v1/rpc/impersonation_pode_entrar")).toBe(false);
    }),
  );

  // ── 1 clique no handler real ────────────────────────────────────────────────────────────────────────────
  it(
    '12. CLIQUE: "Entrar como" → confirmação com o texto da SPEC → "Entrar" chama a rota real e entra (3 toques)',
    caso(async () => {
      const confirmNativo = vi.spyOn(window, "confirm");
      await abrirPagina(U.G1); // toque 1: abrir a lista
      trilha = [];
      fireEvent.click(within(cartao(U.C1)!).getByRole("button", { name: /^Entrar como$/ })); // toque 2
      const dlg = await screen.findByTestId("confirmar-entrar-como");
      expect(within(dlg).getByText(`Entrar como ${NOME[U.C1]}?`)).toBeTruthy();
      expect(within(dlg).getByText(TEXTO_CONFIRMAR(NOME[U.C1]))).toBeTruthy();
      expect(chamouRotaLider()).toBe(false); // abrir a confirmação não faz nada no servidor
      fireEvent.click(within(dlg).getByRole("button", { name: "Entrar" })); // toque 3
      await waitFor(() => expect(navegou).toEqual(["/dashboard"]));
      expect(confirmNativo).not.toHaveBeenCalled();
      // Efeito real: a rota do líder reservou, vinculou e o navegador agora é o corretor.
      expect(
        trilha.some(
          (p) => p.lado === "servidor" && p.path === "/rest/v1/rpc/impersonation_reservar",
        ),
      ).toBe(true);
      const l = o.st.linhas.filter((x) => x.actor_user_id === U.G1);
      expect(l.map((x) => [x.target_user_id, x.status])).toEqual([[U.C1, "active"]]);
      expect(await usuarioNoNavegador()).toBe(U.C1);
      // Nenhum aviso de erro.
      expect(toast.error).not.toHaveBeenCalled();
    }),
  );

  // ── 1 erro em texto simples ─────────────────────────────────────────────────────────────────────────────
  it(
    '13. ERRO: leitura falha → aviso + "Tentar de novo" na mesma tela; entrada recusada/falha → só "Não foi possível entrar agora. Tente de novo.", sem revelar nada',
    caso(async () => {
      // (0) Falha de LEITURA isolada da regra justamente no alvo elegível: sem botão (não confirmado), aviso
      // simples com saída; os demais alvos foram respondidos normalmente.
      fx.falharPode.add(U.C1);
      await abrirPagina(U.G1);
      const aviso = await screen.findByTestId("entrar-como-lider-falha");
      expect(aviso.textContent).toContain(
        "Não foi possível conferir em quem você pode entrar agora. Tente de novo.",
      );
      for (const proibido of ["sintética interna", "XX000", "500", "equipe"])
        expect(aviso.textContent).not.toContain(proibido);
      expect(botoesLider()).toEqual([]);
      expect(perguntasPodeEntrar()).toContainEqual({ _ator: U.G1, _alvo: U.C3 });
      // "Tentar de novo" com a resposta RETIDA: o aviso fica, o botão vira "Carregando…" desabilitado.
      fx.falharPode.clear();
      const soltar = reterRespostas();
      trilha = [];
      fireEvent.click(within(aviso).getByRole("button", { name: /Tentar de novo/ }));
      await waitFor(() => expect(retidas).toBe(7));
      const tentando = within(screen.getByTestId("entrar-como-lider-falha")).getByRole("button");
      expect(tentando.textContent).toContain("Carregando…");
      expect((tentando as HTMLButtonElement).disabled).toBe(true);
      expect(botoesLider()).toEqual([]);
      fx.reter = null;
      soltar();
      await waitFor(() => expect(botoesLider()).toEqual([U.C1]));
      expect(screen.queryByTestId("entrar-como-lider-falha")).toBeNull();
      expect(cargaDaLista()).toBe(0); // recuperou só a pergunta, sem recarregar a lista

      // (a) o direito some entre a lista e o clique (ex.: corretor trocou de equipe): o servidor recusa.
      o.st.pode.delete(`${U.G1}>${U.C1}`);
      fireEvent.click(within(cartao(U.C1)!).getByRole("button", { name: /^Entrar como$/ }));
      let dlg = await screen.findByTestId("confirmar-entrar-como");
      fireEvent.click(within(dlg).getByRole("button", { name: "Entrar" }));
      const alerta = await within(dlg).findByRole("alert");
      expect(alerta.textContent).toBe(MSG_FALHA);
      expect(
        (within(dlg).getByRole("button", { name: "Tentar de novo" }) as HTMLButtonElement).disabled,
      ).toBe(false);
      expect(o.st.linhas.filter((x) => x.status === "active")).toEqual([]);
      expect(trilha.some((p) => p.path === "/auth/v1/admin/generate_link")).toBe(false);
      expect(await usuarioNoNavegador()).toBe(U.G1);
      // (b) falha técnica depois da reserva (link do Auth): MESMA frase, nada de detalhe técnico.
      o.st.pode.add(`${U.G1}>${U.C1}`);
      o.st.falhas.generate_link = true;
      fireEvent.click(within(dlg).getByRole("button", { name: "Tentar de novo" }));
      await waitFor(() =>
        expect(
          (within(dlg).getByRole("button", { name: "Tentar de novo" }) as HTMLButtonElement)
            .disabled,
        ).toBe(false),
      );
      dlg = screen.getByTestId("confirmar-entrar-como");
      expect(within(dlg).getByRole("alert").textContent).toBe(MSG_FALHA);
      const textoTodo = document.body.textContent ?? "";
      for (const proibido of ["sintético interno", "equipe", "500", "Unauthorized", emailDe(U.C1)])
        expect(within(dlg).getByRole("alert").textContent).not.toContain(proibido);
      expect(textoTodo).not.toContain("detalhe interno");
      expect(o.st.linhas.filter((x) => x.status === "active")).toEqual([]);
      expect(await usuarioNoNavegador()).toBe(U.G1);
      expect(navegou).toEqual([]);
    }),
  );

  // ── 1 toque ≥ 44 px no Chrome real a 390 px ─────────────────────────────────────────────────────────────
  it(
    "14. CELULAR: Chrome 390 px, jornada real do Início ao efeito — 4 toques desde o Início, 3 a partir de Usuários no menu (Usuários → Entrar como → Entrar), todos ≥ 44 px",
    caso(async () => {
      const m = await medirRotaVivaNoChrome390();
      console.log("F4 medida Chrome 390px (rota viva, dados fictícios):", JSON.stringify(m.resumo));
      // Jornada: ponto inicial = Início logado. TODOS os toques são registrados; nenhuma navegação por URL.
      expect(m.inicio).toBe("/dashboard");
      expect(m.toques.map((t) => t.nome)).toEqual([
        "Abrir menu",
        "Usuários (menu)",
        "Entrar como (linha)",
        "Entrar (confirmação)",
      ]);
      // Contagem honesta: 4 toques desde o Início (abrir o menu é navegação geral do celular)…
      expect(m.toques).toHaveLength(4);
      // …e o critério oficial (decisão MAX Principal): até 3 toques a partir de "Usuários" no menu aberto.
      const daLista = m.toques.length - m.toques.findIndex((t) => t.nome === "Usuários (menu)");
      expect(daLista).toBe(3);
      expect(daLista).toBeLessThanOrEqual(3);
      for (const t of m.toques) {
        expect(t.altura).toBeGreaterThanOrEqual(44);
        expect(t.largura).toBeGreaterThanOrEqual(44);
        expect(t.livreParaToque).toBe(true);
      }
      // Efeito do 3º toque pelo handler real: reservou e vinculou G1 → C1 e o app foi ao Início, sem erro.
      expect(m.efeito).toEqual({ caminho: "/dashboard", erroNaTela: false });
      expect(m.entradas).toBe(1);
      expect(m.linhasAtivas).toEqual([[U.G1, U.C1]]);
      expect(m.lista.caminho).toBe("/admin/usuarios");
      expect(m.lista.viewport).toBe(390);
      expect(m.lista.dentroDoAppShell).toBe(true);
      expect(m.lista.rolagemHorizontal).toBe(false);
      expect(m.lista.botoesEntrarComo).toBe(1); // só no corretor da equipe
      expect(m.botao.texto).toBe("Entrar como");
      expect(m.botao.altura).toBeGreaterThanOrEqual(44);
      expect(m.botao.largura).toBeGreaterThanOrEqual(44);
      expect(m.botao.livreParaToque).toBe(true);
      expect(m.botao.direita).toBeLessThanOrEqual(390);
      expect(m.confirmacao.texto).toContain(TEXTO_CONFIRMAR(NOME[U.C1]));
      expect(m.confirmacao.dentroDaTela).toBe(true);
      for (const b of [m.confirmacao.entrar, m.confirmacao.cancelar]) {
        expect(b.altura).toBeGreaterThanOrEqual(44);
        expect(b.livreParaToque).toBe(true);
        expect(b.direita).toBeLessThanOrEqual(390);
      }
      expect(m.errosPagina).toEqual([]);
    }),
    300_000,
  );

  it("15. rodou exatamente o total esperado", () => {
    executados++;
    expect(executados).toBe(15);
  });
});

type Medida = {
  inicio: string;
  toques: { nome: string; altura: number; largura: number; livreParaToque: boolean }[];
  efeito: { caminho: string; erroNaTela: boolean };
  lista: {
    caminho: string;
    viewport: number;
    rolagemHorizontal: boolean;
    dentroDoAppShell: boolean;
    botoesEntrarComo: number;
  };
  botao: {
    altura: number;
    largura: number;
    direita: number;
    livreParaToque: boolean;
    texto: string;
  };
  confirmacao: {
    texto: string;
    dentroDaTela: boolean;
    entrar: { altura: number; direita: number; livreParaToque: boolean };
    cancelar: { altura: number; direita: number; livreParaToque: boolean };
  };
  errosPagina: string[];
};

/**
 * Caso 14: mede a ROTA VIVA /admin/usuarios no Google Chrome a 390 px (molde do V16, t_ea1d49ed).
 * 1. Servidor HTTP em 127.0.0.1 que responde com o MESMO oráculo e as mesmas fixtures dos outros casos (rede).
 * 2. `vite dev` do repositório (rota _authenticated → AppShell → admin.usuarios, CSS real, server functions reais
 *    com ENTRAR_COMO_LIDERES=on) apontando para esse servidor.
 * 3. e2e/entrar-como-390/medir.mjs: abre a URL logado como o gestor, espera o botão (resposta do servidor), mede,
 *    TOCA no botão, espera a confirmação parar de animar e mede "Entrar"/"Cancelar". Grava o print em
 *    docs/prints/entrar-como-lider/ quando F4_PRINT=1. Sem Chrome = o teste FALHA.
 */
async function medirRotaVivaNoChrome390(): Promise<
  Medida & { entradas: number; linhasAtivas: string[][]; resumo: Record<string, unknown> }
> {
  const http = await import("node:http");
  const path = await import("node:path");
  const { mkdirSync } = await import("node:fs");
  const { spawn } = await import("node:child_process");
  const raiz = process.cwd();
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS,HEAD",
    "access-control-expose-headers": "content-range",
  };
  let entradas = 0;
  const banco = http.createServer(async (rq, rs) => {
    const partes: Buffer[] = [];
    for await (const p of rq) partes.push(p as Buffer);
    const corpo = partes.length ? Buffer.concat(partes).toString("utf8") : undefined;
    if (rq.method === "OPTIONS") {
      rs.writeHead(204, cors);
      return rs.end();
    }
    const full = `${BASE}${rq.url ?? "/"}`;
    const caminho = (rq.url ?? "/").split("?")[0];
    if (caminho === "/rest/v1/rpc/impersonation_reservar") entradas++;
    const headers = new Headers();
    for (const [k, v] of Object.entries(rq.headers)) if (typeof v === "string") headers.set(k, v);
    let resp: Response;
    if (caminho.startsWith("/rest/v1/rpc/") && caminho.slice(13) in RPC_LAYOUT)
      resp = Response.json(RPC_LAYOUT[caminho.slice(13)]);
    else
      resp =
        rotasDaPagina(rq.method ?? "GET", full) ??
        (await o.fetchFalso(full, { method: rq.method, headers, body: corpo }));
    const texto = await resp.text();
    rs.writeHead(resp.status, {
      "content-type": resp.headers.get("content-type") ?? "application/json",
      ...cors,
    });
    rs.end(texto);
  });
  await new Promise<void>((ok) => banco.listen(0, "127.0.0.1", () => ok()));
  const portaBanco = (banco.address() as { port: number }).port;
  const livre = await new Promise<number>((ok) => {
    const s = http.createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => ok(p));
    });
  });
  const urlBanco = `http://127.0.0.1:${portaBanco}`;
  const app = `http://127.0.0.1:${livre}`;
  const env = {
    ...process.env,
    VITE_SUPABASE_URL: urlBanco,
    SUPABASE_URL: urlBanco,
    VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste_ficticio",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste_ficticio",
    SUPABASE_SERVICE_ROLE_KEY: "sb_secret_teste_ficticio",
    ENTRAR_COMO_LIDERES: "on",
    NODE_ENV: "development",
  };
  const vite = spawn(
    process.execPath,
    [
      path.join(raiz, "node_modules/vite/bin/vite.js"),
      "dev",
      "--port",
      String(livre),
      "--strictPort",
      "--host",
      "127.0.0.1",
    ],
    { cwd: raiz, env, stdio: ["ignore", "pipe", "pipe"], detached: true },
  );
  let logVite = "";
  vite.stdout?.on("data", (b) => (logVite += String(b)));
  vite.stderr?.on("data", (b) => (logVite += String(b)));
  try {
    const fim = Date.now() + 180000;
    for (;;) {
      // `fetch` global está trocado pelo falso nesta suíte: a espera usa node:http direto.
      const ok = await new Promise<boolean>((pronto) => {
        const q = http.get(`${app}/admin/usuarios`, (s) => {
          s.resume();
          pronto((s.statusCode ?? 500) < 500);
        });
        q.on("error", () => pronto(false));
        q.setTimeout(60000, () => q.destroy());
      });
      if (ok) break;
      if (Date.now() > fim || vite.exitCode !== null)
        throw new Error("vite dev não subiu: " + logVite.slice(-800));
      await new Promise((r) => setTimeout(r, 500));
    }
    // Sessão do gestor emitida pelo oráculo (o GoTrue falso só aceita token que ele emitiu).
    const t = o.emitir(U.G1);
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const sessao = {
      access_token: t.access,
      refresh_token: t.refresh,
      token_type: "bearer",
      expires_in: 3600,
      expires_at: exp,
      user: {
        id: U.G1,
        email: emailDe(U.G1),
        aud: "authenticated",
        role: "authenticated",
        app_metadata: {},
        user_metadata: {},
      },
    };
    const pastaPrint = path.join(raiz, "docs/prints/entrar-como-lider");
    const print = process.env.F4_PRINT === "1" ? path.join(pastaPrint, "confirmacao-390.png") : "";
    if (print) mkdirSync(pastaPrint, { recursive: true });
    const saida = await new Promise<string>((ok, falha) => {
      const p = spawn(process.execPath, [path.join(raiz, "e2e/entrar-como-390/medir.mjs")], {
        cwd: raiz,
        env: { ...process.env, APP: app, SESSAO: JSON.stringify(sessao), ALVO: U.C1, PRINT: print },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      let err = "";
      p.stdout.on("data", (b) => (out += String(b)));
      p.stderr.on("data", (b) => (err += String(b)));
      p.on("exit", () => (out.includes("MEDIDA_F4 ") ? ok(out) : falha(new Error(out + err))));
    });
    const json = JSON.parse(saida.slice(saida.indexOf("MEDIDA_F4 ") + 10).split("\n")[0]);
    if (json.erro) throw new Error(`medição no Chrome falhou: ${json.erro}`);
    const m = json as Medida;
    const resumo = {
      lista: m.lista,
      botao: { altura: m.botao.altura, largura: m.botao.largura, livre: m.botao.livreParaToque },
      entrar: m.confirmacao.entrar.altura,
      cancelar: m.confirmacao.cancelar.altura,
      toques: m.toques.map((t) => `${t.nome}:${t.altura}x${Math.round(t.largura)}`),
    };
    const linhasAtivas = o.st.linhas
      .filter((x) => x.status === "active")
      .map((x) => [x.actor_user_id, x.target_user_id]);
    return { ...m, entradas, linhasAtivas, resumo };
  } finally {
    try {
      if (vite.pid) process.kill(-vite.pid, "SIGKILL");
    } catch {
      /* já saiu */
    }
    await new Promise<void>((ok) => banco.close(() => ok()));
  }
}
