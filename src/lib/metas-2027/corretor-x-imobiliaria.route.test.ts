// @vitest-environment jsdom
/**
 * Metas 2027 — Corretor × Imobiliária, fatia F2 (cartão t_7818adca; SPEC t_5dadbee1 §11 "F2 — vitest rota real").
 * Molde do kit da fábrica (kit-testes/modelo-rota-real.test.ts): a ROTA REAL /painel-metas (guarda `beforeLoad` e
 * componente reais, com a guarda REAL do layout `_authenticated` antes), dentro do AuthProvider REAL, com o supabase-js
 * REAL; só o `fetch` é falso e registra cada chamada (com o token de quem age).
 *
 * O "banco" falso devolve o que as RPCs da F1/painel devolvem por papel (metas_equipe_planos e
 * metas_quadro_ajustes_ler: diretoria = imobiliária inteira; gestor/TL = só a equipe dele; corretor, só-Locação e sem
 * login = 42501). A prova de que o banco REAL faz esse recorte está na suíte SQL da F1 (supabase/tests/metas_quadro.sql,
 * 54/54: ler_gestor_nao_ve_outra_equipe, ler_tl_nao_ve_outra_equipe, ler_admin_outra_nao_ve_org_a, ler:corretor…).
 * Aqui se prova a TELA: o que cada papel vê com o que o banco devolve, e que quem não pode nem chega a chamar.
 *
 * TOTAL = 22 = guarda 7 + aba visível 3 + nome único 1 + sem item de menu novo 1 + Meu Plano do corretor intocado 1
 *   + gestor sem total da empresa 1 + 390px 1 + totais 3 + não preencheu 1 + sem download 1 + erro≠zero 1
 *   + último ajuste 1. Conferido no afterAll (it.skip, filtro ou teste a menos derrubam a suíte).
 * Dados 100% fictícios. Nada é gravado (a F2 é só leitura; conferido em todos os casos).
 */
import { createElement, type ComponentType, type ReactNode } from "react";
import { act, cleanup, render, screen, within, fireEvent } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

// ---------------------------------------------------------------- pessoas fictícias (matriz §6)
const ORG_A = "0a000000-0000-4000-8000-00000000000a";
const ORG_B = "0b000000-0000-4000-8000-00000000000b";
type Pessoa = { id: string; org: string; roles: string[] };
const P = {
  admin: { id: "a0000000-0000-4000-8000-000000000001", org: ORG_A, roles: ["admin"] },
  superAdmin: { id: "a0000000-0000-4000-8000-000000000002", org: ORG_A, roles: ["super_admin"] },
  gestor: { id: "a0000000-0000-4000-8000-000000000003", org: ORG_A, roles: ["gestor"] }, // lidera t1
  tl: { id: "a0000000-0000-4000-8000-000000000004", org: ORG_A, roles: ["team_leader"] }, // lidera t2
  corretor: { id: "a0000000-0000-4000-8000-000000000005", org: ORG_A, roles: ["corretor"] }, // = Corretor Ana
  locacao: { id: "a0000000-0000-4000-8000-000000000006", org: ORG_A, roles: ["locacao"] },
  adminOutra: { id: "b0000000-0000-4000-8000-000000000001", org: ORG_B, roles: ["admin"] },
} satisfies Record<string, Pessoa>;
const porId = new Map<string, Pessoa>(Object.values(P).map((p) => [p.id, p]));

// ---------------------------------------------------------------- dados do "banco" (fictícios)
const T1 = "11111111-0000-4000-8000-000000000001";
const T2 = "11111111-0000-4000-8000-000000000002";
const TB = "11111111-0000-4000-8000-0000000000b1";
const U = {
  ana: P.corretor.id,
  bruno: "c0000000-0000-4000-8000-000000000002",
  caio: "c0000000-0000-4000-8000-000000000003",
  dora: "c0000000-0000-4000-8000-000000000004",
  edu: "c0000000-0000-4000-8000-000000000005",
  sol: "c0000000-0000-4000-8000-000000000006",
  xis: "c0000000-0000-4000-8000-0000000000b1",
};
const gravada = (capt: number, vendas: number, vgv: number, vgc: number, ticket: number) => ({
  tem_plano: true,
  respostas: { "m.ticket": String(ticket) },
  assinado_em: "2026-12-01T13:00:00Z",
  meta_oficial: { meta_captacoes: capt, meta_vendas: vendas, meta_vgv: vgv, meta_comissao: vgc },
  meta_oficial_em: "2026-12-01T13:00:00Z",
});
const PESSOAS_A = [
  {
    user_id: U.ana,
    nome: "Corretor Ana (fict.)",
    team_id: T1,
    papeis: ["corretor"],
    ...gravada(24, 18, 4680000, 234000, 520000),
  },
  {
    user_id: U.bruno,
    nome: "Corretor Bruno (fict.)",
    team_id: T1,
    papeis: ["corretor"],
    ...gravada(30, 20, 4500000, 225000, 450000),
  },
  {
    user_id: U.caio,
    nome: "Corretor Caio (fict.)",
    team_id: T1,
    papeis: ["corretor"],
    tem_plano: false,
    respostas: null,
    assinado_em: null,
  },
  // Plano começado, sem meta oficial gravada.
  {
    user_id: U.dora,
    nome: "Corretora Dora (fict.)",
    team_id: T2,
    papeis: ["corretor"],
    tem_plano: true,
    respostas: { "m.ticket": "300000" },
    assinado_em: null,
    meta_oficial: null,
    meta_oficial_em: null,
  },
  {
    user_id: U.edu,
    nome: "Corretor Edu (fict.)",
    team_id: T2,
    papeis: ["corretor"],
    ...gravada(10, 10, 2000000, 100000, 400000),
  },
  {
    user_id: U.sol,
    nome: "Corretora Sol (fict.)",
    team_id: null,
    papeis: ["corretor"],
    ...gravada(5, 4, 600000, 30000, 300000),
  },
];
const EQUIPES_A = [
  { id: T1, nome: "Equipe Alfa", lider_id: P.gestor.id, lider_nome: "Gestor Alfa (fict.)" },
  { id: T2, nome: "Equipe Beta", lider_id: P.tl.id, lider_nome: "TL Beta (fict.)" },
];
const AJUSTES_A = [
  {
    user_id: U.ana,
    captacoes: null,
    transacoes: 14,
    ticket: null,
    vgv: 3640000,
    vgc: 182000,
    updated_by: P.admin.id,
    updated_by_nome: "Diretora Fictícia",
    updated_por_papel: "diretoria",
    updated_at: "2026-12-09T13:14:00Z",
  },
  {
    user_id: U.bruno,
    captacoes: 36,
    transacoes: null,
    ticket: null,
    vgv: null,
    vgc: null,
    updated_by: P.gestor.id,
    updated_by_nome: "Gestor Alfa (fict.)",
    updated_por_papel: "gestor",
    updated_at: "2026-12-09T12:40:00Z",
  },
  {
    user_id: U.caio,
    captacoes: 12,
    transacoes: 8,
    ticket: 400000,
    vgv: 1600000,
    vgc: 80000,
    updated_by: P.admin.id,
    updated_by_nome: "Diretora Fictícia",
    updated_por_papel: "diretoria",
    updated_at: "2026-12-09T13:20:00Z",
  },
  {
    user_id: U.edu,
    captacoes: null,
    transacoes: 14,
    ticket: null,
    vgv: 2600000,
    vgc: 130000,
    updated_by: P.tl.id,
    updated_by_nome: "TL Beta (fict.)",
    updated_por_papel: "tl",
    updated_at: "2026-12-10T02:30:00Z",
  },
];
const PLANOS_B = {
  todas: true,
  modulo_plano: true,
  equipes: [{ id: TB, nome: "Equipe Outra Org", lider_id: null, lider_nome: null }],
  pessoas: [
    {
      user_id: U.xis,
      nome: "Corretor Xis (fict.)",
      team_id: TB,
      papeis: ["corretor"],
      ...gravada(7, 6, 900000, 45000, 300000),
    },
  ],
};

/** Resposta de planos da diretoria (org A) com UMA pessoa alterada — o resto continua válido. */
const PLANOS_ADMIN_PESSOA = (uid: string, mudar: Record<string, unknown>) => ({
  todas: true,
  modulo_plano: true,
  equipes: EQUIPES_A,
  pessoas: PESSOAS_A.map((x) => (x.user_id === uid ? { ...x, ...mudar } : x)),
});
/** Idem, mudando só campos da meta oficial gravada da Ana. */
const PLANOS_ADMIN_ANA = (meta: Record<string, unknown>) => {
  const ana = PESSOAS_A.find((x) => x.user_id === U.ana)!;
  return PLANOS_ADMIN_PESSOA(U.ana, {
    meta_oficial: { ...(ana as { meta_oficial: object }).meta_oficial, ...meta },
  });
};

/** Escopo que o banco devolve a cada papel (espelho de metas_equipe_escopo; provado na suíte SQL da F1). */
function escopo(
  uid: string | null,
): { todas: boolean; equipes: typeof EQUIPES_A; pessoas: typeof PESSOAS_A } | "42501" | "B" {
  const p = uid ? porId.get(uid) : undefined;
  if (!p) return "42501";
  if (p.org === ORG_B) return p.roles.includes("admin") ? "B" : "42501";
  if (p.roles.some((r) => r === "admin" || r === "super_admin"))
    return { todas: true, equipes: EQUIPES_A, pessoas: PESSOAS_A };
  if (p.roles.includes("gestor"))
    return {
      todas: false,
      equipes: [EQUIPES_A[0]],
      pessoas: PESSOAS_A.filter((x) => x.team_id === T1),
    };
  if (p.roles.includes("team_leader"))
    return {
      todas: false,
      equipes: [EQUIPES_A[1]],
      pessoas: PESSOAS_A.filter((x) => x.team_id === T2),
    };
  return "42501";
}

// ---------------------------------------------------------------- rede falsa (única parte simulada)
const URL_SB = "https://exemplo-teste.supabase.co";
type Chamada = {
  url: string;
  metodo: string;
  corpo: Record<string, unknown> | null;
  uid: string | null;
};
const estado = {
  chamadas: [] as Chamada[],
  externas: 0,
  falhaPlanos: false,
  falhaAjustes: false,
  ajustesMalformados: false,
  /** Corpo devolvido no lugar do normal (casos de contrato quebrado ou vazio válido). undefined = normal. */
  planosCorpo: undefined as unknown,
  ajustesCorpo: undefined as unknown,
};
const LEITURAS_RPC = ["metas_equipe_planos", "metas_quadro_ajustes_ler"];
const ESCRITA = /metas_quadro_ajustar|carreira_plano_|insert|upsert/i;

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const tokenDe = (uid: string, exp: number) =>
  `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: uid, exp, role: "authenticated" })}.assinatura-ficticia`;
function uidDoAuth(auth: string | null | undefined): string | null {
  const partes = (auth ?? "").replace(/^Bearer\s+/i, "").split(".");
  if (partes.length !== 3) return null;
  try {
    const sub = JSON.parse(Buffer.from(partes[1], "base64url").toString()).sub;
    return typeof sub === "string" ? sub : null;
  } catch {
    return null;
  }
}

/** O "banco": mesma resposta para o fetch falso (jsdom) e para o servidor local do Chrome (jornada 390 px). */
function banco(
  caminho: string,
  metodo: string,
  uid: string | null,
  objeto: boolean,
): { status: number; body: unknown } {
  const pessoa = uid ? porId.get(uid) : undefined;
  const erro = (status: number, code: string, message: string) => ({
    status,
    body: { code, message, details: null, hint: null },
  });
  if (caminho.startsWith("/auth/v1/user")) {
    if (!pessoa) return { status: 401, body: { msg: "invalid jwt" } };
    return {
      status: 200,
      body: {
        id: pessoa.id,
        aud: "authenticated",
        role: "authenticated",
        email: "pessoa@example.test",
        app_metadata: {},
        user_metadata: {},
      },
    };
  }
  if (caminho.startsWith("/auth/v1/")) return { status: 200, body: {} };
  if (caminho.startsWith("/rest/v1/user_roles"))
    return { status: 200, body: (pessoa?.roles ?? []).map((role) => ({ role })) };
  if (caminho.startsWith("/rest/v1/profiles")) {
    const p = pessoa
      ? {
          id: pessoa.id,
          ativo: true,
          nome: "Pessoa Fictícia",
          telefone: "(15) 90000-0000",
          avatar_url: null,
          organization_id: pessoa.org,
        }
      : null;
    return objeto
      ? p
        ? { status: 200, body: p }
        : erro(406, "PGRST116", "sem linha")
      : { status: 200, body: p ? [p] : [] };
  }
  if (caminho.startsWith("/rest/v1/rpc/")) {
    const rpc = caminho.slice("/rest/v1/rpc/".length).split("?")[0];
    if (!pessoa) return erro(401, "42501", "permission denied");
    if (rpc === "is_platform_super_admin") return { status: 200, body: false };
    if (rpc === "current_org_id") return { status: 200, body: pessoa.org };
    if (rpc === "ficha_minha_situacao") return { status: 200, body: { aplica: false } };
    if (rpc === "meu_plano_2027_enabled") return { status: 200, body: true };
    if (rpc === "metas_equipe_planos") {
      if (estado.falhaPlanos) return erro(500, "XX000", "falha simulada");
      const e = escopo(uid);
      if (e === "42501") return erro(403, "42501", "Sem acesso");
      if (estado.planosCorpo !== undefined) return { status: 200, body: estado.planosCorpo };
      if (e === "B") return { status: 200, body: PLANOS_B };
      return {
        status: 200,
        body: { todas: e.todas, modulo_plano: true, equipes: e.equipes, pessoas: e.pessoas },
      };
    }
    if (rpc === "metas_quadro_ajustes_ler") {
      if (estado.falhaAjustes) return erro(500, "XX000", "falha simulada");
      const e = escopo(uid);
      if (e === "42501") return erro(403, "42501", "Sem acesso");
      if (estado.ajustesMalformados) return { status: 200, body: { ano: 2027 } };
      if (estado.ajustesCorpo !== undefined) return { status: 200, body: estado.ajustesCorpo };
      if (e === "B") return { status: 200, body: { ano: 2027, ajustes: [] } };
      const ids = new Set(e.pessoas.map((x) => x.user_id));
      return {
        status: 200,
        body: { ano: 2027, ajustes: AJUSTES_A.filter((a) => ids.has(a.user_id)) },
      };
    }
    return { status: 200, body: null };
  }
  if (caminho.startsWith("/rest/v1/carreira_plano?")) {
    // RLS do banco: cada um lê só o próprio plano. Aqui só a Ana tem linha (a meta ORIGINAL dela).
    const dono = PESSOAS_A.find((x) => x.user_id === uid && "meta_oficial" in x && x.meta_oficial);
    const linhaPlano = dono
      ? {
          respostas: dono.respostas,
          ativacao_inicio: null,
          assinado_corretor_em: dono.assinado_em,
          assinado_broker_em: null,
          meta_oficial: dono.meta_oficial,
          meta_oficial_em: dono.meta_oficial_em,
        }
      : null;
    return objeto
      ? linhaPlano
        ? { status: 200, body: linhaPlano }
        : erro(406, "PGRST116", "sem linha")
      : { status: 200, body: linhaPlano ? [linhaPlano] : [] };
  }
  return objeto ? erro(406, "PGRST116", "sem linha") : { status: 200, body: [] };
}

const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith(URL_SB)) {
    estado.externas++;
    return new Response("{}", { status: 404 });
  }
  const caminho = url.slice(URL_SB.length);
  const headers = new Headers(init?.headers);
  const corpo = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
  const uid = uidDoAuth(headers.get("authorization"));
  estado.chamadas.push({ url: caminho, metodo: init?.method ?? "GET", corpo, uid });
  const r = banco(
    caminho,
    init?.method ?? "GET",
    uid,
    (headers.get("accept") ?? "").includes("vnd.pgrst.object"),
  );
  return new Response(JSON.stringify(r.body), {
    status: r.status,
    headers: { "content-type": "application/json" },
  });
});
vi.stubGlobal("fetch", fetchFalso);
afterAll(() => vi.unstubAllGlobals());

// Sessão do supabase-js (o papel do localStorage do navegador).
const CHAVE_SESSAO = "sb-teste-auth-token";
const guardado = new Map<string, string>();
const armazenamentoSessao = {
  getItem: (k: string) => guardado.get(k) ?? null,
  setItem: (k: string, v: string) => void guardado.set(k, v),
  removeItem: (k: string) => void guardado.delete(k),
};
function sessaoDe(pessoa: Pessoa) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return {
    access_token: tokenDe(pessoa.id, exp),
    refresh_token: `refresh-ficticio-${pessoa.id.slice(-2)}`,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: exp,
    user: {
      id: pessoa.id,
      aud: "authenticated",
      role: "authenticated",
      email: "pessoa@example.test",
      app_metadata: {},
      user_metadata: {},
      created_at: "2026-12-01T00:00:00Z",
    },
  };
}
async function entrarComo(pessoa: Pessoa | null) {
  guardado.clear();
  const { clearRouteAccessCache } = await import("@/lib/route-access");
  const { clearPlatformStateCache } = await import("@/lib/platform-context");
  clearPlatformStateCache();
  clearRouteAccessCache();
  if (pessoa) guardado.set(CHAVE_SESSAO, JSON.stringify(sessaoDe(pessoa)));
}

vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return {
    supabase: createClient(URL_SB, "sb_publishable_teste_ficticio", {
      auth: {
        persistSession: true,
        storage: armazenamentoSessao,
        storageKey: CHAVE_SESSAO,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: { fetch: fetchFalso as unknown as typeof fetch },
    }),
  };
});

// Roteador: createFileRoute devolve as opções REAIS (beforeLoad, validateSearch, componente) e um useSearch que lê a
// busca atual passada pelo validateSearch REAL. redirect vira objeto lançado. Link vira <a> (com o search no href).
let buscaCrua: Record<string, unknown> = {};
vi.mock("@tanstack/react-router", async () => {
  const React = await import("react");
  return {
    createFileRoute: () => (options: Record<string, unknown>) => ({
      options,
      useSearch: () =>
        (options.validateSearch as ((r: Record<string, unknown>) => unknown) | undefined)?.(
          buscaCrua,
        ) ?? {},
    }),
    Link: ({
      children,
      to,
      search,
      ...resto
    }: {
      children?: ReactNode;
      to?: string;
      search?: Record<string, string>;
    }) =>
      React.createElement(
        "a",
        {
          href: `${to ?? ""}${search && Object.keys(search).length ? `?${new URLSearchParams(search)}` : ""}`,
          ...resto,
        },
        children,
      ),
    Outlet: () => null,
    useRouter: () => ({ invalidate: vi.fn(), navigate: vi.fn() }),
    useNavigate: () => vi.fn(),
    redirect: (destino: { to: string }) => ({ redirecionaPara: destino.to }),
  };
});
vi.mock("@/components/AppShell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/CompletarPerfil", () => ({
  CompletarPerfilGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/ficha/FichaColaboradorGate", () => ({
  FichaColaboradorGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/ComemoraAniversarioPergunta", () => ({
  ComemoraAniversarioPergunta: () => null,
}));
vi.mock("@/lib/user-impersonation.functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/user-impersonation.functions")>()),
  restoreOperationalImpersonation: vi.fn(),
}));

// ---------------------------------------------------------------- ajudantes
// NOME_ABA renomeado na F5 do menu único (t_dee500c4; SPEC t_b487d1eb D5).
const NOME = "Ajustar metas";
const ABA = "corretor-x-imobiliaria";
const esperar = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const rpcsMetas = () =>
  estado.chamadas.filter((c) => LEITURAS_RPC.some((n) => c.url.startsWith(`/rest/v1/rpc/${n}`)));
const escritas = () =>
  estado.chamadas.filter(
    (c) =>
      c.metodo !== "GET" &&
      ESCRITA.test(c.url) &&
      !c.url.includes("rpc/metas_equipe") &&
      !c.url.includes("ajustes_ler"),
  );
const so = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ");

/** Guarda REAL do layout _authenticated e depois a da rota /painel-metas. null = entra; senão, para onde manda. */
async function guarda(): Promise<string | null> {
  const [{ Route: Layout }, { Route: Rota }, { routerAuth }] = await Promise.all([
    import("@/routes/_authenticated/route"),
    import("@/routes/_authenticated/painel-metas"),
    import("@/lib/route-access"),
  ]);
  const bl = (r: unknown) =>
    (r as { options: { beforeLoad: (a: unknown) => Promise<unknown> } }).options.beforeLoad;
  try {
    await bl(Layout)({ location: { pathname: "/painel-metas" } });
    await bl(Rota)({ context: { auth: routerAuth }, location: { pathname: "/painel-metas" } });
    return null;
  } catch (e) {
    const destino = (e as { redirecionaPara?: string }).redirecionaPara;
    if (!destino) throw e;
    return destino;
  }
}

/** Entra, passa pelas guardas reais e, se deixarem, monta /painel-metas (na aba pedida) no AuthProvider real. */
async function abrir(
  pessoa: Pessoa | null,
  busca: Record<string, unknown> = { v: ABA },
  pularGuarda = false,
) {
  await entrarComo(pessoa);
  buscaCrua = busca;
  if (!pularGuarda) {
    const destino = await guarda();
    if (destino) return destino;
  }
  const [{ Route }, { AuthProvider }] = await Promise.all([
    import("@/routes/_authenticated/painel-metas"),
    import("@/lib/auth"),
  ]);
  const Tela = (Route as unknown as { options: { component: ComponentType } }).options.component;
  render(createElement(AuthProvider, null, createElement(Tela)));
  for (let i = 0; i < 80; i++) {
    await esperar(50);
    const c = document.querySelector('[data-testid="cxi"]');
    if (c && !c.querySelector('[aria-busy="true"]')) break;
  }
  await esperar(50);
  return null;
}
const cartao = (uid: string) => screen.getByTestId(`cxi-corretor-${uid}`);
const linha = (el: HTMLElement, k: string) => within(el).getByTestId(`cxi-${k}`);
const total = (el: HTMLElement, k: string) => {
  const l = within(el).getByTestId(`total-${k}`);
  return {
    orig: so(within(l).getByTestId("orig").textContent),
    imob: so(within(l).getByTestId("imob").textContent),
  };
};

const TOTAL_ESPERADO = 22;
let executados = 0;
beforeEach(() => {
  Object.assign(estado, {
    chamadas: [],
    externas: 0,
    falhaPlanos: false,
    falhaAjustes: false,
    ajustesMalformados: false,
    planosCorpo: undefined,
    ajustesCorpo: undefined,
  });
  buscaCrua = { v: ABA };
});
afterEach(() => cleanup());
afterAll(() => {
  // it.skip, .only, filtro ou caso a menos: a suíte falha.
  expect(executados).toBe(TOTAL_ESPERADO);
});

describe(
  "Metas 2027 — Corretor × Imobiliária (F2): rota real /painel-metas, supabase-js real",
  { timeout: 120_000 },
  () => {
    // ---------------------------------------------------------------- guarda (7)
    const ENTRAM: [string, Pessoa][] = [
      ["rota_admin", P.admin],
      ["rota_super_admin", P.superAdmin],
      ["rota_gestor", P.gestor],
      ["rota_tl", P.tl],
    ];
    for (const [rotulo, pessoa] of ENTRAM) {
      it(`${rotulo}: a guarda real deixa entrar e a aba lê com o login de quem age`, async () => {
        executados++;
        expect(await abrir(pessoa)).toBeNull();
        expect(screen.getByTestId("cxi-titulo").textContent).toBe(NOME);
        const lidas = rpcsMetas();
        expect(lidas.map((c) => c.url.split("?")[0]).sort()).toEqual([
          "/rest/v1/rpc/metas_equipe_planos",
          "/rest/v1/rpc/metas_quadro_ajustes_ler",
        ]);
        for (const c of lidas) {
          expect(c.uid).toBe(pessoa.id); // token de QUEM AGE, nunca service_role
          expect(c.corpo).toEqual({ _ano: 2027 }); // a tela não escolhe org nem equipe: o banco recorta
        }
        expect(escritas()).toEqual([]);
        expect(estado.externas).toBe(0);
      });
    }

    it("rota_corretor: guarda redireciona, nenhuma RPC de metas chamada; montada à força, o banco recusa e nada aparece", async () => {
      executados++;
      expect(await abrir(P.corretor)).toBe("/dashboard");
      expect(screen.queryByTestId("cxi")).toBeNull();
      expect(rpcsMetas()).toEqual([]);
      // Efeito ausente na 2ª camada: mesmo montando a tela sem a guarda, o banco devolve 42501 e nenhum número/nome sai.
      estado.chamadas = [];
      await abrir(P.corretor, { v: ABA }, true);
      const erro = await screen.findByTestId("cxi-erro");
      expect(erro.textContent).toContain("Esta aba é para a diretoria, o gestor e o Team Leader.");
      const caixa = screen.getByTestId("cxi").textContent ?? "";
      expect(caixa).not.toMatch(/R\$|Corretor Ana|Bruno|Imobiliária \d/);
      expect(screen.queryAllByTestId(/^cxi-corretor-/)).toHaveLength(0);
      expect(escritas()).toEqual([]);
    });

    it("rota_locacao: só-Locação volta ao Início pela guarda do layout; nenhuma RPC de metas", async () => {
      executados++;
      expect(await abrir(P.locacao)).toBe("/dashboard");
      expect(screen.queryByTestId("cxi")).toBeNull();
      expect(rpcsMetas()).toEqual([]);
    });

    it("rota_sem_login: guarda manda para /auth; nenhuma RPC de metas; o banco recusa chamada sem token", async () => {
      executados++;
      expect(await abrir(null)).toBe("/auth");
      expect(screen.queryByTestId("cxi")).toBeNull();
      expect(rpcsMetas()).toEqual([]);
      // Prova do "banco" falso usado aqui: sem token = 42501 (o real: suíte SQL da F1, ler:anon).
      expect(banco("/rest/v1/rpc/metas_quadro_ajustes_ler", "POST", null, false).status).toBe(401);
    });

    // ---------------------------------------------------------------- aba visível (3)
    it("aba_admin_ve: diretoria vê todas as equipes, Sem equipe e o total da empresa; admin de outra imobiliária só a dele", async () => {
      executados++;
      await abrir(P.admin);
      expect(screen.getByTestId("aba-cxi").getAttribute("aria-current")).toBe("page");
      expect(screen.getByTestId("cxi-escopo").textContent).toContain("Você vê todas as equipes");
      for (const g of [T1, T2, "sem-equipe"])
        expect(screen.getByTestId(`cxi-grupo-${g}`)).toBeTruthy();
      for (const u of [U.ana, U.bruno, U.caio, U.dora, U.edu, U.sol])
        expect(cartao(u)).toBeTruthy();
      expect(screen.getByTestId("cxi-total-empresa")).toBeTruthy();
      cleanup();
      // Admin da imobiliária B: só a org dele (nenhuma pessoa/equipe da A).
      estado.chamadas = [];
      await abrir(P.adminOutra);
      expect(screen.getByTestId(`cxi-corretor-${U.xis}`)).toBeTruthy();
      const txt = screen.getByTestId("cxi").textContent ?? "";
      expect(txt).not.toMatch(/Equipe Alfa|Equipe Beta|Ana|Bruno|Caio|Dora|Edu|Sol/);
      expect(rpcsMetas().every((c) => c.uid === P.adminOutra.id)).toBe(true);
    });

    it("aba_gestor_ve: gestor vê só a Equipe Alfa (a dele), com os 3 corretores", async () => {
      executados++;
      await abrir(P.gestor);
      expect(screen.getByTestId("cxi-escopo").textContent).toContain(
        "Você vê só a(s) equipe(s) que lidera.",
      );
      expect(screen.getByTestId(`cxi-grupo-${T1}`)).toBeTruthy();
      expect(
        screen
          .queryAllByTestId(/^cxi-corretor-/)
          .map((e) => e.dataset.testid)
          .sort(),
      ).toEqual([U.ana, U.bruno, U.caio].map((u) => `cxi-corretor-${u}`).sort());
    });

    it("aba_tl_ve: TL vê só a Equipe Beta (a dele), sem a Alfa nem Sem equipe", async () => {
      executados++;
      await abrir(P.tl);
      expect(screen.getByTestId(`cxi-grupo-${T2}`)).toBeTruthy();
      expect(screen.queryByTestId(`cxi-grupo-${T1}`)).toBeNull();
      expect(screen.queryByTestId("cxi-grupo-sem-equipe")).toBeNull();
      expect(
        screen
          .queryAllByTestId(/^cxi-corretor-/)
          .map((e) => e.dataset.testid)
          .sort(),
      ).toEqual([U.dora, U.edu].map((u) => `cxi-corretor-${u}`).sort());
      expect(screen.queryByTestId("cxi-total-empresa")).toBeNull();
    });

    // ---------------------------------------------------------------- nome único (1)
    it("nome_unico_Metas_2027_Corretor_x_Imobiliaria: aba e título com o nome exato; validateSearch só aceita a aba", async () => {
      executados++;
      await abrir(P.admin);
      expect(screen.getByTestId("aba-cxi").textContent).toBe(NOME);
      expect(screen.getByTestId("cxi-titulo").textContent).toBe(NOME);
      expect(screen.getByTestId("aba-cxi").getAttribute("href")).toBe(`/painel-metas?v=${ABA}`);
      const txt = document.body.textContent ?? "";
      for (const proibido of [/quadro de metas/i, /Metas 2027 · Imobiliária/])
        expect(txt).not.toMatch(proibido);
      const { Route } = await import("@/routes/_authenticated/painel-metas");
      const vs = (Route as unknown as { options: { validateSearch: (r: unknown) => unknown } })
        .options.validateSearch;
      expect(vs({ v: ABA })).toEqual({ v: ABA });
      expect(vs({ v: "outra" })).toEqual({});
      expect(vs({})).toEqual({});
      // Sem ?v= abre a aba padrão Acompanhar (menu único, F5 t_dee500c4), não Ajustar metas.
      cleanup();
      await abrir(P.admin, {});
      expect(screen.queryByTestId("cxi")).toBeNull();
      expect(screen.getByTestId("aba-acompanhar").getAttribute("aria-current")).toBe("page");
    });

    // ---------------------------------------------------------------- sem item de menu novo (1)
    it("menu_sem_item_novo: nenhum item/rota nova; o menu de cada papel continua com o mesmo item de metas", async () => {
      executados++;
      const { montarMenuLateral, itensVisiveis } = await import("@/lib/menu-lateral");
      const ver = (roles: string[]) =>
        montarMenuLateral({
          roles,
          platformAdmin: false,
          exclusiveVisible: true,
          roomVisible: false,
          feedbackVisible: false,
          carreiraVisible: true,
          meuPlanoVisible: true,
        });
      const metas = (roles: string[]) => itensVisiveis(ver(roles)).filter((i) => /metas/.test(i));
      // Menu único "Metas 2027" (F5 t_dee500c4): o painel da imobiliária saiu do menu (decisão de Denis P2).
      expect(metas(["admin"])).toEqual(["/painel-metas"]);
      expect(metas(["super_admin"])).toEqual(["/painel-metas"]);
      expect(metas(["gestor"])).toEqual(["/painel-metas"]);
      expect(metas(["team_leader"])).toEqual(["/painel-metas"]);
      expect(metas(["corretor"])).toEqual([]);
      expect(metas(["locacao"])).toEqual([]);
      const labels = ver(["admin"]).flatMap((g) => g.items.map((i) => i.label));
      expect(labels.filter((l) => /Corretor × Imobiliária/.test(l))).toEqual([]);
      const raiz = process.cwd();
      for (const arq of ["src/lib/menu-lateral.ts", "src/routeTree.gen.ts"]) {
        const s = readFileSync(path.join(raiz, arq), "utf8");
        expect(s).not.toMatch(/corretor-x-imobiliaria|Corretor × Imobiliária|quadro-metas/);
      }
      expect(existsSync(path.join(raiz, "src/routes/_authenticated/quadro-metas.tsx"))).toBe(false);
    });

    // ---------------------------------------------------------------- Meu Plano do corretor intocado (1)
    it("meu_plano_corretor_nao_chama_nem_mostra_ajuste: a Ana (meta ajustada pela diretoria) abre o Meu Plano real e vê só o original", async () => {
      executados++;
      // A diretoria ajustou a Ana na fixture (transações 18 → 14, VGV 4,68 mi → 3,64 mi, VGC 234 mil → 182 mil).
      expect(AJUSTES_A.find((a) => a.user_id === U.ana)).toMatchObject({
        transacoes: 14,
        vgc: 182000,
      });
      await entrarComo(P.corretor);
      buscaCrua = { v: "tela", id: "p32" }; // tela "Isso vira a sua meta 2027" (mostra a meta oficial gravada)
      const [{ Route: Layout }, { Route: Plano }, { AuthProvider }] = await Promise.all([
        import("@/routes/_authenticated/route"),
        import("@/routes/_authenticated/minha-carreira_.plano"),
        import("@/lib/auth"),
      ]);
      const opc = (r: unknown) =>
        (
          r as {
            options: { beforeLoad: (a: unknown) => Promise<unknown>; component: ComponentType };
          }
        ).options;
      // Guardas REAIS do layout e do Meu Plano deixam a corretora entrar (é a tela dela).
      await opc(Layout).beforeLoad({ location: { pathname: "/minha-carreira/plano" } });
      await opc(Plano).beforeLoad({});
      render(createElement(AuthProvider, null, createElement(opc(Plano).component)));
      let tela: HTMLElement | null = null;
      for (let i = 0; i < 100 && !(tela = screen.queryByTestId("tela-p32")); i++) await esperar(50);
      expect(tela, "o Meu Plano real da Ana não renderizou").not.toBeNull();
      await esperar(200);
      const txt = so(document.body.textContent);
      // O ORIGINAL dela aparece (meta oficial gravada no Meu Plano).
      expect(txt).toMatch(
        /Meta oficial gravada em .*VGC R\$ 234\.000 · 18 transações · 24 captações/,
      );
      // Nada do valor da imobiliária nem do quadro.
      expect(txt).not.toMatch(
        /182\.000|3\.640\.000|14 transações|Imobiliária|Corretor × Imobiliária/,
      );
      // Leu o próprio plano com o token dela e NÃO chamou nenhuma leitura do quadro nem dos planos da equipe.
      expect(
        estado.chamadas.some(
          (c) => c.url.startsWith("/rest/v1/carreira_plano?") && c.uid === P.corretor.id,
        ),
      ).toBe(true);
      expect(estado.chamadas.filter((c) => /metas_quadro|metas_equipe_planos/.test(c.url))).toEqual(
        [],
      );
      expect(escritas()).toEqual([]);
      cleanup();
      // E a aba do quadro continua fechada para ela (guarda real), sem nenhuma RPC de metas.
      estado.chamadas = [];
      expect(await abrir(P.corretor)).toBe("/dashboard");
      expect(rpcsMetas()).toEqual([]);
    });

    // ---------------------------------------------------------------- gestor sem total da empresa (1)
    it("gestor_sem_total_empresa_nem_outra_equipe: só o total da equipe dele; nada da Beta nem de Sem equipe", async () => {
      executados++;
      await abrir(P.gestor);
      expect(screen.queryByTestId("cxi-total-empresa")).toBeNull();
      expect(screen.getByTestId(`cxi-total-${T1}`)).toBeTruthy();
      expect(screen.queryByTestId(`cxi-total-${T2}`)).toBeNull();
      const txt = screen.getByTestId("cxi").textContent ?? "";
      expect(txt).not.toMatch(/Total da empresa|Equipe Beta|Dora|Edu|Sol|Sem equipe/);
      // Nem o número da outra equipe aparece (VGV ajustado do Edu = R$ 2.600.000).
      expect(so(txt)).not.toContain("2.600.000");
    });

    // ---------------------------------------------------------------- 390 px no Chrome real (1)
    it("jornada_390px_sem_rolagem_horizontal_alvo_44px: Chrome real na rota viva, toque na aba, sem rolagem lateral", async () => {
      executados++;
      const r = await jornadaNoChrome390(P.gestor);
      console.log(
        "medida Chrome 390px (rota viva, dados fictícios):",
        JSON.stringify({
          s: { ...r.sobreposta, toques: r.sobreposta.toques.length },
          c: { ...r.classica, toques: r.classica.toques.length },
          d: r.computador,
        }),
      );
      expect(r.errosPagina).toEqual([]);
      for (const m of [r.sobreposta, r.classica]) {
        expect(m.caminho).toBe(`/painel-metas?v=${ABA}`); // chegou tocando na aba (o roteador real trocou a busca)
        expect(m.dentroDoAppShell).toBe(true);
        expect(m.viewport).toBe(390);
        expect(m.titulo).toBe(NOME);
        expect(m.rolagemHorizontal).toBe(false);
        expect(m.vazando).toBe(0);
        expect(m.cartoes).toHaveLength(3); // só a equipe do gestor
        for (const c of m.cartoes) {
          expect(c.esquerda).toBeGreaterThanOrEqual(0);
          expect(c.direita).toBeLessThanOrEqual(m.larguraUtil);
        }
        expect(m.toques.length).toBeGreaterThanOrEqual(2);
        for (const t of m.toques) {
          expect(t.altura, t.texto).toBeGreaterThanOrEqual(44);
          expect(t.esquerda).toBeGreaterThanOrEqual(0);
          expect(t.direita).toBeLessThanOrEqual(m.larguraUtil);
          expect(t.livreParaToque, t.texto).toBe(true);
        }
      }
      expect(r.sobreposta.larguraUtil).toBe(390);
      expect(r.classica.larguraUtil).toBeLessThan(390);
      // Celular: só cartões (a tabela do computador fica escondida).
      expect(r.sobreposta.tabelasVisiveis).toBe(0);
      expect(r.classica.tabelasVisiveis).toBe(0);
      // Computador (1280 px, mesma rota viva): tabela por equipe com as mesmas métricas, total e autoria; sem cartões.
      const d = r.computador;
      expect(d.viewport).toBe(1280);
      expect(d.cartoesVisiveis).toBe(0);
      expect(d.tabelasVisiveis).toBe(1); // só a equipe do gestor, sem total da empresa
      expect(d.rolagemHorizontal).toBe(false);
      expect(d.tabelaCabe).toBe(true);
      expect(d.cabecalho).toEqual([
        "Corretor",
        "Captações",
        "Transações",
        "Ticket médio",
        "VGV",
        "VGC",
        "Último ajuste",
      ]);
      expect(d.linhas).toBe(3);
      expect(d.total).toMatch(/Total Equipe Alfa/);
      expect(d.total).toMatch(/orig\. R\$ 241\.579.*R\$ 231\.905/);
      expect(d.autoria).toContain("Último ajuste: Diretora Fictícia (Diretoria) · 09/12 10:14");
      expect(r.escritas).toEqual([]);
    }, 400_000);

    // ---------------------------------------------------------------- totais (3)
    it("total_equipe: soma dos valores finais por coluna; original só de quem tem meta oficial", async () => {
      executados++;
      await abrir(P.admin);
      const t = screen.getByTestId(`cxi-total-${T1}`);
      // Original = Ana + Bruno (Caio não preencheu). Imobiliária = Ana(ajustada) + Bruno(capt ajustada) + Caio(ajustado).
      expect(total(t, "captacoes")).toEqual({ orig: "orig. 54", imob: "72" });
      expect(total(t, "transacoes")).toEqual({ orig: "orig. 38", imob: "42" });
      expect(total(t, "vgv").orig).toMatch(/orig\. R\$ 9\.180\.000/);
      expect(total(t, "vgv").imob).toMatch(/R\$ 9\.740\.000/);
      expect(total(t, "vgc").orig).toMatch(/orig\. R\$ 459\.000/);
      expect(total(t, "vgc").imob).toMatch(/R\$ 487\.000/);
      // Cada corretor mostra original ao lado do valor da imobiliária e a diferença em R$ (sem %).
      const ana = cartao(U.ana);
      expect(so(linha(ana, "vgc").textContent)).toMatch(
        /orig\. R\$ 234\.000.*Imobiliária R\$ 182\.000.*▼ −R\$ 52\.000/,
      );
      expect(so(linha(ana, "captacoes").textContent)).toMatch(
        /orig\. 24.*Imobiliária 24.*\(sem ajuste\)/,
      );
      expect(within(linha(ana, "captacoes")).getByTestId("imob").dataset.ajustado).toBe("nao");
      expect(within(linha(ana, "transacoes")).getByTestId("imob").dataset.ajustado).toBe("sim");
      expect(screen.getByTestId("cxi").textContent).not.toMatch(/%/);
      // Computador: a tabela da equipe tem os mesmos corretores, as 5 colunas, o total e o último ajuste.
      const tab = screen.getByTestId(`cxi-tabela-${T1}`);
      expect(tab.closest("[data-layout]")?.getAttribute("data-layout")).toBe("tabela");
      expect(
        [...tab.querySelectorAll("thead th")].map((th) => th.getAttribute("data-rotulo")),
      ).toEqual([
        "Corretor",
        "Captações",
        "Transações",
        "Ticket médio",
        "VGV",
        "VGC",
        "Último ajuste",
      ]);
      const ta = within(tab).getByTestId(`cxi-tlinha-${U.ana}`);
      expect(so(within(ta).getByTestId("t-vgc").textContent)).toMatch(
        /orig\. R\$ 234\.000.*R\$ 182\.000.*▼ −R\$ 52\.000/,
      );
      expect(within(ta).getByTestId("t-ultimo-ajuste").textContent).toBe(
        "Último ajuste: Diretora Fictícia (Diretoria) · 09/12 10:14",
      );
      const tt = within(tab).getByTestId("t-total");
      expect(so(within(within(tt).getByTestId("t-vgv")).getByTestId("t-imob").textContent)).toBe(
        "R$ 9.740.000",
      );
      expect(within(tab).getByTestId(`cxi-tlinha-${U.caio}`).dataset.status).toBe("nao_preencheu");
      // R4 nos dois layouts: a célula que herda o original diz "sem ajuste"; a ajustada não.
      const celTab = (uid: string, k: string) =>
        within(within(tab).getByTestId(`cxi-tlinha-${uid}`)).getByTestId(`t-${k}`);
      expect(within(celTab(U.ana, "captacoes")).getByTestId("t-imob").textContent).toBe("24");
      expect(so(celTab(U.ana, "captacoes").textContent)).toBe("orig. 2424(sem ajuste)");
      expect(within(celTab(U.ana, "captacoes")).getByTestId("t-sem-ajuste")).toBeTruthy();
      expect(within(celTab(U.ana, "transacoes")).queryByTestId("t-sem-ajuste")).toBeNull();
      expect(within(linha(ana, "captacoes")).getByTestId("sem-ajuste")).toBeTruthy();
      expect(within(linha(ana, "transacoes")).queryByTestId("sem-ajuste")).toBeNull();
      // Ajuste EXPLÍCITO igual ao original (Bruno VGV 4.500.000) ≠ herança: marcado, sem "sem ajuste", nos dois.
      cleanup();
      Object.assign(estado, {
        ajustesCorpo: { ano: 2027, ajustes: [{ ...AJUSTES_A[1], vgv: 4500000 }] },
      });
      await abrir(P.admin);
      const tab2 = screen.getByTestId(`cxi-tabela-${T1}`);
      const cel = within(within(tab2).getByTestId(`cxi-tlinha-${U.bruno}`)).getByTestId("t-vgv");
      expect(within(cel).getByTestId("t-imob").dataset.ajustado).toBe("sim");
      expect(so(cel.textContent)).toBe("orig. R$ 4.500.000● R$ 4.500.000");
      expect(within(cel).queryByTestId("t-sem-ajuste")).toBeNull();
      const card = linha(cartao(U.bruno), "vgv");
      expect(within(card).getByTestId("imob").dataset.ajustado).toBe("sim");
      expect(within(card).queryByTestId("sem-ajuste")).toBeNull();
      const herdada = within(within(tab2).getByTestId(`cxi-tlinha-${U.bruno}`)).getByTestId(
        "t-vgc",
      );
      expect(within(herdada).getByTestId("t-sem-ajuste")).toBeTruthy();
      expect(within(linha(cartao(U.bruno), "vgc")).getByTestId("sem-ajuste")).toBeTruthy();
    });

    it("total_empresa_so_diretoria: diretoria vê o total da empresa (todas as equipes + Sem equipe); gestor e TL não", async () => {
      executados++;
      await abrir(P.superAdmin);
      const t = screen.getByTestId("cxi-total-empresa");
      expect(total(t, "captacoes")).toEqual({ orig: "orig. 69", imob: "87" });
      expect(total(t, "transacoes")).toEqual({ orig: "orig. 52", imob: "60" });
      // Original: Ana 4,68 + Bruno 4,5 + Edu 2 + Sol 0,6 mi (Caio e Dora sem meta oficial ficam fora).
      expect(total(t, "vgv").orig).toMatch(/orig\. R\$ 11\.780\.000/);
      expect(total(t, "vgv").imob).toMatch(/R\$ 12\.940\.000/);
      expect(total(t, "vgc").orig).toMatch(/orig\. R\$ 589\.000/);
      expect(total(t, "vgc").imob).toMatch(/R\$ 647\.000/);
      for (const p of [P.gestor, P.tl]) {
        cleanup();
        await abrir(p);
        expect(screen.queryByTestId("cxi-total-empresa")).toBeNull();
        expect(screen.getByTestId("cxi").textContent).not.toMatch(/Total da empresa/);
      }
    });

    it("ticket_total_ponderado: ticket do total = VGV total ÷ transações totais (R6), nunca a média dos tickets", async () => {
      executados++;
      await abrir(P.admin);
      const t = screen.getByTestId(`cxi-total-${T1}`);
      // Equipe Alfa, original: 9.180.000 ÷ 38 = 241.578,95 → R$ 241.579. Média simples (520 + 450)/2 = 485.000 (errado);
      // fórmula antiga VGV ÷ (transações ÷ 2) = 483.158 (errado).
      expect(total(t, "ticket").orig).toMatch(/orig\. R\$ 241\.579$/);
      // Imobiliária: 9.740.000 ÷ 42 = 231.904,76 → R$ 231.905. Média simples 456.667 e antiga 463.810 (errados).
      expect(total(t, "ticket").imob).toMatch(/^R\$ 231\.905$/);
      expect(so(t.textContent)).not.toMatch(/485\.000|456\.667|483\.158|463\.810/);
      // Empresa: 11.780.000 ÷ 52 = 226.538,46 → R$ 226.538; imobiliária 12.940.000 ÷ 60 = 215.666,67 → R$ 215.667.
      const emp = screen.getByTestId("cxi-total-empresa");
      expect(total(emp, "ticket")).toEqual({ orig: "orig. R$ 226.538", imob: "R$ 215.667" });
      // A tabela do computador mostra os mesmos totais.
      const tf = within(screen.getByTestId(`cxi-tabela-${T1}`)).getByTestId("t-total");
      expect(so(within(within(tf).getByTestId("t-ticket")).getByTestId("t-orig").textContent)).toBe(
        "orig. R$ 241.579",
      );
      expect(so(within(within(tf).getByTestId("t-ticket")).getByTestId("t-imob").textContent)).toBe(
        "R$ 231.905",
      );
      // O ticket de cada corretor não muda (Ana: R$ 520.000 das respostas do Meu Plano).
      expect(so(within(linha(cartao(U.ana), "ticket")).getByTestId("orig").textContent)).toBe(
        "orig. R$ 520.000",
      );
      expect(screen.getByTestId("cxi-ajuda-ticket").textContent).toBe(
        "Ticket médio do total = VGV total ÷ transações totais. Não é a média dos tickets.",
      );
      const { ticketPonderado } = await import("@/components/metas-2027/CorretorXImobiliariaCalc");
      expect(ticketPonderado(9180000, 38)).toBe(241578.95);
      expect(ticketPonderado(1000000, 0)).toBeNull(); // sem transações = sem ticket (nunca divide por zero)
      expect(ticketPonderado(null, 4)).toBeNull();
    });

    // ---------------------------------------------------------------- não preencheu (1)
    it("destaca_nao_preencheu: faixa vermelha 'Não preencheu' e amarela 'Em preenchimento', original '—', contagem N de M", async () => {
      executados++;
      await abrir(P.admin);
      const caio = cartao(U.caio);
      expect(caio.dataset.status).toBe("nao_preencheu");
      expect(caio.className).toMatch(/border-red-400/); // destaque vermelho no cartão (sem faixa lateral: t_55ee647c item 17)
      expect(within(caio).getByTestId("cxi-status").textContent).toBe("Não preencheu");
      for (const k of ["captacoes", "transacoes", "ticket", "vgv", "vgc"])
        expect(so(within(linha(caio, k)).getByTestId("orig").textContent)).toBe("orig. —");
      // A imobiliária pode ter digitado o valor dela para quem não preencheu (entra na soma).
      expect(so(within(linha(caio, "vgv")).getByTestId("imob").textContent)).toMatch(
        /R\$ 1\.600\.000/,
      );
      const dora = cartao(U.dora);
      expect(dora.dataset.status).toBe("em_preenchimento");
      expect(dora.className).toMatch(/border-amber-400/);
      expect(within(dora).getByTestId("cxi-status").textContent).toMatch(/^Em preenchimento/);
      expect(so(within(linha(dora, "vgc")).getByTestId("imob").textContent)).toBe("Imobiliária —"); // sem ajuste, sem original
      // Quem preencheu não tem faixa.
      expect(within(cartao(U.ana)).queryByTestId("cxi-status")).toBeNull();
      expect(screen.getByTestId("cxi-preencheram").textContent).toBe(
        "4 de 6 preencheram a meta no Meu Plano.",
      );
      expect(screen.getByTestId(`cxi-grupo-${T1}`).textContent).toContain("2 de 3 preencheram");
    });

    // ---------------------------------------------------------------- sem download (1)
    it("sem_botao_exportar_baixar_imprimir: nenhum botão/link de Excel, CSV, PDF, baixar ou imprimir", async () => {
      executados++;
      await abrir(P.admin);
      const alvos = [...document.querySelectorAll("button, a")].map(
        (e) =>
          `${e.textContent} ${e.getAttribute("aria-label") ?? ""} ${e.getAttribute("href") ?? ""} ${e.getAttribute("download") ?? ""}`,
      );
      expect(alvos.length).toBeGreaterThan(0);
      for (const t of alvos)
        expect(t).not.toMatch(/excel|csv|xlsx|pdf|baixar|download|exportar|imprimir|print/i);
      expect(document.querySelector("a[download]")).toBeNull();
      const fonte = [
        "src/components/metas-2027/CorretorXImobiliaria.tsx",
        "src/components/metas-2027/CorretorXImobiliariaCalc.ts",
      ]
        .map((f) => readFileSync(path.join(process.cwd(), f), "utf8"))
        .join("\n");
      expect(fonte).not.toMatch(/window\.print|xlsx|jspdf|\.csv|download=/i);
    });

    // ---------------------------------------------------------------- erro ≠ zero (1)
    it("erro_de_leitura_nao_vira_zero: cada falha/contrato quebrado mostra erro + Tentar de novo, sem cartão nem total; retry recupera; vazio e zero válidos não são erro", async () => {
      executados++;
      const AJ = (extra: Record<string, unknown>) => ({
        ano: 2027,
        ajustes: [{ ...AJUSTES_A[1], ...extra }],
      });
      const CASOS: [string, Partial<typeof estado>][] = [
        ["planos: erro 500", { falhaPlanos: true }],
        ["ajustes: erro 500", { falhaAjustes: true }],
        ["ajustes: sem a lista", { ajustesMalformados: true }],
        ["planos: null", { planosCorpo: null }],
        ["planos: {}", { planosCorpo: {} }],
        [
          "planos: pessoa sem user_id",
          { planosCorpo: { todas: true, modulo_plano: true, equipes: [], pessoas: [{}] } },
        ],
        ["ajustes: linha vazia [{}]", { ajustesCorpo: { ano: 2027, ajustes: [{}] } }],
        ["ajustes: valor não numérico", { ajustesCorpo: AJ({ vgv: "abc" }) }],
        ["ajustes: valor negativo", { ajustesCorpo: AJ({ captacoes: -3 }) }],
        [
          "ajustes: coluna ausente",
          { ajustesCorpo: { ano: 2027, ajustes: [{ user_id: U.bruno, captacoes: 36 }] } },
        ],
        // Revisão 2: campos do plano consumidos pelo quadro (com a outra resposta válida).
        ["planos: meta_vgv da Ana 'abc'", { planosCorpo: PLANOS_ADMIN_ANA({ meta_vgv: "abc" }) }],
        ["planos: meta_vgv da Ana false", { planosCorpo: PLANOS_ADMIN_ANA({ meta_vgv: false }) }],
        [
          "planos: meta_comissao da Ana negativa",
          { planosCorpo: PLANOS_ADMIN_ANA({ meta_comissao: -1 }) },
        ],
        [
          "planos: meta_oficial da Ana não é objeto",
          { planosCorpo: PLANOS_ADMIN_PESSOA(U.ana, { meta_oficial: "4680000" }) },
        ],
        [
          "planos: tem_plano da Ana ausente",
          { planosCorpo: PLANOS_ADMIN_PESSOA(U.ana, { tem_plano: undefined }) },
        ],
        [
          "planos: meta_oficial_em da Ana inválida",
          { planosCorpo: PLANOS_ADMIN_PESSOA(U.ana, { meta_oficial_em: "ontem" }) },
        ],
        // Revisão 2: autoria do ajuste (F1: papel e data NOT NULL).
        ["ajustes: papel ausente", { ajustesCorpo: AJ({ updated_por_papel: undefined }) }],
        ["ajustes: papel nulo", { ajustesCorpo: AJ({ updated_por_papel: null }) }],
        ["ajustes: data inválida", { ajustesCorpo: AJ({ updated_at: "não é data" }) }],
        ["ajustes: data ausente", { ajustesCorpo: AJ({ updated_at: undefined }) }],
      ];
      const limpo = {
        falhaPlanos: false,
        falhaAjustes: false,
        ajustesMalformados: false,
        planosCorpo: undefined,
        ajustesCorpo: undefined,
      };
      for (const [nome, caso] of CASOS) {
        cleanup();
        Object.assign(estado, limpo, { chamadas: [] }, caso);
        await abrir(P.admin);
        const erro = screen.getByTestId("cxi-erro");
        expect(erro.getAttribute("role"), nome).toBe("alert");
        expect(erro.textContent, nome).toContain("Não consegui carregar as metas agora.");
        const txt = screen.getByTestId("cxi").textContent ?? "";
        // Nada de número: nem zero, nem o original fingindo de valor da imobiliária, nem "ninguém na equipe".
        expect(txt, nome).not.toMatch(/R\$|\b0\b|Imobiliária \d|Total|Ninguém/);
        expect(
          screen.queryAllByTestId(
            /^cxi-corretor-|^cxi-total-|^cxi-tabela-|^cxi-tlinha-|^cxi-sem-equipe/,
          ),
          nome,
        ).toHaveLength(0);
        // "Tentar de novo" chama as leituras de novo e, com o banco de volta, mostra os números.
        Object.assign(estado, limpo);
        const antes = rpcsMetas().length;
        fireEvent.click(within(erro).getByRole("button", { name: /Tentar de novo/ }));
        for (let i = 0; i < 60 && !screen.queryByTestId(`cxi-total-${T1}`); i++) await esperar(50);
        expect(rpcsMetas().length, nome).toBe(antes + 2);
        expect(screen.queryByTestId("cxi-erro"), nome).toBeNull();
        expect(total(screen.getByTestId(`cxi-total-${T1}`), "captacoes").imob, nome).toBe("72");
      }
      // Controle 1: listas vazias VÁLIDAS = estado vazio, não erro.
      cleanup();
      Object.assign(estado, limpo, {
        planosCorpo: { todas: true, modulo_plano: true, equipes: [], pessoas: [] },
        ajustesCorpo: { ano: 2027, ajustes: [] },
      });
      await abrir(P.admin);
      expect(screen.queryByTestId("cxi-erro")).toBeNull();
      expect(screen.getByTestId("cxi-sem-equipe").textContent).toContain(
        "Ninguém com meta para mostrar ainda.",
      );
      // Controle 2: zero legítimo e null de coluna passam (Bruno: VGV ajustado para 0; demais colunas sem ajuste).
      cleanup();
      Object.assign(estado, limpo, {
        ajustesCorpo: { ano: 2027, ajustes: [{ ...AJUSTES_A[1], captacoes: null, vgv: 0 }] },
      });
      await abrir(P.admin);
      expect(screen.queryByTestId("cxi-erro")).toBeNull();
      const vgvBruno = within(linha(cartao(U.bruno), "vgv")).getByTestId("imob");
      expect(vgvBruno.dataset.ajustado).toBe("sim");
      expect(so(vgvBruno.textContent)).toBe("● Imobiliária R$ 0");
      expect(within(linha(cartao(U.bruno), "captacoes")).getByTestId("imob").dataset.ajustado).toBe(
        "nao",
      );
      // Alfa imobiliária: Ana 4.680.000 (sem ajuste) + Bruno 0 = 4.680.000.
      expect(total(screen.getByTestId(`cxi-total-${T1}`), "vgv").imob).toBe("R$ 4.680.000");
      // Controle 3: nome nulo do LEFT JOIN (perfil apagado) é legítimo; papel e data válidos, fuso de São Paulo.
      cleanup();
      Object.assign(estado, limpo, { ajustesCorpo: AJ({ updated_by_nome: null }) });
      await abrir(P.admin);
      expect(screen.queryByTestId("cxi-erro")).toBeNull();
      expect(within(cartao(U.bruno)).getByTestId("cxi-ultimo-ajuste").textContent).toBe(
        "Último ajuste: Alguém da imobiliária (Gestor) · 09/12 09:40",
      );
      // Controle 4: meta gravada com zero e meta acima do limite ("a conferir") não são erro de leitura.
      cleanup();
      Object.assign(estado, limpo, {
        planosCorpo: PLANOS_ADMIN_ANA({ meta_captacoes: 0, meta_comissao: 6000000 }),
      });
      await abrir(P.admin);
      expect(screen.queryByTestId("cxi-erro")).toBeNull();
      expect(cartao(U.ana).dataset.status).toBe("a_conferir");
      expect(escritas()).toEqual([]);
    });

    // ---------------------------------------------------------------- último ajuste (1)
    it("mostra_ultimo_ajuste_por: nome + papel (Diretoria/Gestor/TL) + data/hora de São Paulo; sem ajuste diz que não há", async () => {
      executados++;
      await abrir(P.admin);
      const txt = (u: string) => within(cartao(u)).getByTestId("cxi-ultimo-ajuste").textContent;
      expect(txt(U.ana)).toBe("Último ajuste: Diretora Fictícia (Diretoria) · 09/12 10:14");
      expect(txt(U.bruno)).toBe("Último ajuste: Gestor Alfa (fict.) (Gestor) · 09/12 09:40");
      // Virada de dia: 10/12 02:30 UTC = 09/12 23:30 em São Paulo.
      expect(txt(U.edu)).toBe("Último ajuste: TL Beta (fict.) (TL) · 09/12 23:30");
      expect(txt(U.dora)).toBe("Sem ajuste da imobiliária");
      expect(txt(U.sol)).toBe("Sem ajuste da imobiliária");
    });
  },
);

// =====================================================================================================
// Jornada no Chrome real a 390 px (rota viva com AppShell, vite dev do repositório, banco falso local).
// Molde: medirRotaVivaNoChrome390 de src/components/exclusividades/EnvioAutoManual.test.tsx.
// =====================================================================================================
type Medida = {
  caminho: string;
  viewport: number;
  larguraUtil: number;
  rolagemHorizontal: boolean;
  dentroDoAppShell: boolean;
  titulo: string | null;
  vazando: number;
  tabelasVisiveis: number;
  cartoes: { esquerda: number; direita: number; largura: number }[];
  toques: {
    texto: string;
    altura: number;
    largura: number;
    esquerda: number;
    direita: number;
    livreParaToque: boolean;
  }[];
};

async function jornadaNoChrome390(pessoa: Pessoa): Promise<{
  sobreposta: Medida;
  classica: Medida;
  computador: {
    viewport: number;
    cartoesVisiveis: number;
    tabelasVisiveis: number;
    rolagemHorizontal: boolean;
    tabelaCabe: boolean;
    cabecalho: string[];
    linhas: number;
    total: string;
    autoria: string[];
  };
  errosPagina: string[];
  escritas: string[];
}> {
  const http = await import("node:http");
  const { spawn } = await import("node:child_process");
  const raiz = process.cwd();
  const escritasVivas: string[] = [];
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS,HEAD",
    "access-control-expose-headers": "content-range",
  };
  const servidor = http.createServer(async (req, res) => {
    for await (const _ of req) void _;
    const envia = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json", ...cors });
      res.end(body === undefined ? "" : JSON.stringify(body));
    };
    if (req.method === "OPTIONS") return envia(204, undefined);
    const url = req.url ?? "/";
    if (req.method !== "GET" && ESCRITA.test(url) && !/metas_equipe|ajustes_ler/.test(url))
      escritasVivas.push(url.split("?")[0]);
    const uid = uidDoAuth(req.headers.authorization);
    const r = banco(
      url,
      req.method ?? "GET",
      uid,
      (req.headers.accept ?? "").includes("vnd.pgrst.object"),
    );
    return envia(r.status, r.body);
  });
  await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", () => ok()));
  const urlBanco = `http://127.0.0.1:${(servidor.address() as { port: number }).port}`;
  const livre = await new Promise<number>((ok) => {
    const s = http.createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => ok(p));
    });
  });
  const app = `http://127.0.0.1:${livre}`;
  const env = {
    ...process.env,
    VITE_SUPABASE_URL: urlBanco,
    SUPABASE_URL: urlBanco,
    VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste_ficticio",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste_ficticio",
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
      // O `fetch` global está trocado pelo falso nesta suíte: a espera usa node:http direto.
      const ok = await new Promise<boolean>((pronto) => {
        const q = http.get(`${app}/painel-metas`, (s) => {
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
    const saida = await new Promise<string>((ok, falha) => {
      const p = spawn(process.execPath, [path.join(raiz, "e2e/metas-cxi-390/medir.mjs")], {
        cwd: raiz,
        env: { ...process.env, APP: app, SESSAO: JSON.stringify(sessaoDe(pessoa)) },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let o = "";
      let e = "";
      p.stdout.on("data", (b) => (o += String(b)));
      p.stderr.on("data", (b) => (e += String(b)));
      p.on("exit", () => (o.includes("MEDIDA_CXI ") ? ok(o) : falha(new Error(o + e))));
    });
    const json = JSON.parse(saida.slice(saida.indexOf("MEDIDA_CXI ") + 11).split("\n")[0]);
    if (json.erro) throw new Error(`medição no Chrome falhou: ${json.erro}`);
    return { ...json, escritas: escritasVivas };
  } finally {
    try {
      if (vite.pid) process.kill(-vite.pid, "SIGKILL");
    } catch {
      /* já saiu */
    }
    await new Promise<void>((ok) => servidor.close(() => ok()));
  }
}
