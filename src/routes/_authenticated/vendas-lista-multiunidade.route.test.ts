// @vitest-environment jsdom
/**
 * Lista de Vendas multiunidade (E2b, tópico 6238; SPEC t_84eebb81 §7 e §8).
 * Molde do kit da fábrica (kit-testes/modelo-rota-real.test.ts): a ROTA REAL /vendas (componente real) dentro do
 * AuthProvider REAL, com o supabase-js REAL; só o `fetch` é falso e registra cada chamada com o token de quem age.
 *
 * O "banco" falso responde por JWT: mu_lista_unificada_estado devolve o que o banco real devolveria para cada pessoa
 * (chave + só as imobiliárias onde ela tem papel; sem login = 401). A prova de que o banco REAL faz o recorte
 * está na suíte SQL da E2a (TOTAL=38). Aqui se prova o que a TELA faz com a resposta.
 *
 * TOTAL = 22 = 4 matriz §7 na tela (M1 A+B, M2 só A, M3 outra imobiliária C, M4 sem login)
 *           + 3 equivalência (E1 chave desligada, E2 estado com falha, E3 1 imobiliária)
 *           + 5 tela (T1 contador, T2 paginação por cursor, T3 nomes da RPC, T4 erro da lista, T5 texto "imobiliária")
 *           + 1 trava do clique (K1: minhas_unidades com erro → venda de B não abre)
 *           + 8 clique na venda (E3, 6238): X1 troca+abre (a), X2 falha na troca (d), X3 venda da atual (h),
 *             X4 sem vínculo em B (b), X5 rascunho do Meu Plano (e), X6 linha de outra imobiliária C,
 *             X7 chave desligada (g), X8 1 imobiliária (g)
 *           + 1 total conferido (último `it`) + afterAll.
 * Dados 100% fictícios.
 */
import { createElement, type ComponentType, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------- pessoas e imobiliárias fictícias
const ORG_A = "0a000000-0000-4000-8000-00000000000a";
const ORG_B = "0b000000-0000-4000-8000-00000000000b";
const ORG_C = "0c000000-0000-4000-8000-00000000000c";
type Imob = { organization_id: string; sigla: string; nome: string };
const A: Imob = { organization_id: ORG_A, sigla: "UE1", nome: "Imobiliária Exemplo Centro" };
const B: Imob = { organization_id: ORG_B, sigla: "UE2", nome: "Imobiliária Exemplo Norte" };
const C: Imob = { organization_id: ORG_C, sigla: "UE9", nome: "Imobiliária Exemplo Alheia" };
type Pessoa = { id: string; org: string; roles: string[]; imobs: Imob[]; ligada: boolean };
const P = {
  // papel em A e em B, chave ligada
  ab: {
    id: "a0000000-0000-4000-8000-000000000001",
    org: ORG_A,
    roles: ["admin"],
    imobs: [A, B],
    ligada: true,
  },
  // papel só em A (o banco devolve só A)
  soA: {
    id: "a0000000-0000-4000-8000-000000000002",
    org: ORG_A,
    roles: ["admin"],
    imobs: [A],
    ligada: true,
  },
  // pessoa de outra imobiliária (C)
  c: {
    id: "c0000000-0000-4000-8000-000000000001",
    org: ORG_C,
    roles: ["admin"],
    imobs: [C],
    ligada: true,
  },
  // chave desligada (tem A e B, mas a chave está desligada)
  desligada: {
    id: "a0000000-0000-4000-8000-000000000003",
    org: ORG_A,
    roles: ["admin"],
    imobs: [A, B],
    ligada: false,
  },
} satisfies Record<string, Pessoa>;
const porId = new Map<string, Pessoa>(Object.values(P).map((p) => [p.id, p]));

const hoje = new Date();
const dataNoMes = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-01`;
const venda = (i: number, org: Imob) => ({
  id: `s-${org.sigla}-${i}`,
  organization_id: org.organization_id,
  org_sigla: org.sigla,
  org_nome: org.nome,
  status: "rascunho",
  valor_negociado: 500000,
  imovel_id: null,
  codigo_interno: `COD-${org.sigla}-${i}`,
  updated_at: `${dataNoMes}T10:${String(10 + i).padStart(2, "0")}:00Z`,
  created_at: dataNoMes,
  corretor_id: "c1",
  modalidade: "venda",
  data_assinatura: null,
  data_venda: dataNoMes,
  corretores_ids: ["c1"],
  corretores: [{ id: "c1", nome: `Corretor de ${org.sigla}` }],
  lideres: [{ id: "l1", nome: `Líder de ${org.sigla}` }],
  desde_etapa: dataNoMes,
  assinada_historico: false,
});
// 12 vendas na A (atual) e 3 na B; ordem fixa A..., B...
const TODAS = [
  ...Array.from({ length: 12 }, (_, i) => venda(i, A)),
  ...Array.from({ length: 3 }, (_, i) => venda(i, B)),
];
const VENDAS_C = Array.from({ length: 2 }, (_, i) => venda(i, C));

// ---------------------------------------------------------------- rede falsa (única parte simulada)
const URL_SB = "https://exemplo-teste.supabase.co";
type Chamada = {
  url: string;
  rpc: string | null;
  corpo: Record<string, unknown> | null;
  uid: string | null;
};
const estado = {
  chamadas: [] as Chamada[],
  externas: 0,
  estadoFalha: false,
  listaFalha: false,
  unidadesFalha: false,
  /** minhas_unidades devolve só a imobiliária atual (sem vínculo ativo em B), mesmo com B na lista. */
  unidadesSemB: false,
  /** trocar_unidade responde 500 (falha do banco). */
  trocaFalha: false,
  /** Linhas que o banco "vazaria" na lista unificada (prova que a tela só mostra o que veio e C não entra no filtro). */
  extrasNaLista: [] as ReturnType<typeof venda>[],
};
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

function banco(
  caminho: string,
  uid: string | null,
  objeto: boolean,
  corpo: Record<string, unknown> | null,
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
    if (rpc === "mu_lista_unificada_estado") {
      if (estado.estadoFalha) return erro(500, "XX000", "falha simulada");
      return { status: 200, body: { ligada: pessoa.ligada, imobiliarias: pessoa.imobs } };
    }
    if (rpc === "minhas_unidades") {
      if (estado.unidadesFalha) return erro(500, "XX000", "falha simulada");
      return {
        status: 200,
        body: pessoa.imobs
          .filter((o) => !estado.unidadesSemB || o.organization_id === pessoa.org)
          .map((o) => ({
            organization_id: o.organization_id,
            nome: o.nome,
            atual: o.organization_id === pessoa.org,
            origem: o.organization_id === pessoa.org,
          })),
      };
    }
    if (rpc === "trocar_unidade") {
      // Banco real (m6): sem vínculo ativo na imobiliária pedida = 42501; com vínculo, confirma a pedida.
      if (estado.trocaFalha) return erro(500, "XX000", "falha simulada");
      const pedida = String(corpo?._org ?? "");
      if (!pessoa.imobs.some((o) => o.organization_id === pedida))
        return erro(403, "42501", "sem vinculo");
      return { status: 200, body: { organization_id: pedida } };
    }
    if (rpc === "vendas_lista_unificada") {
      if (estado.listaFalha) return erro(500, "XX000", "falha simulada");
      const f = (corpo?._filtros ?? {}) as { limite?: number };
      const org = (corpo?._org ?? null) as string | null;
      // O banco real só devolve o que a pessoa pode ver (suíte SQL da E2a): as imobiliárias dela.
      const minhas = new Set(pessoa.imobs.map((o) => o.organization_id));
      const base = [
        ...TODAS.filter((v) => minhas.has(v.organization_id)),
        ...estado.extrasNaLista,
      ].filter((v) => !org || v.organization_id === org);
      const cursor = corpo?._cursor as { id: string } | null;
      const ini = cursor ? base.findIndex((v) => v.id === cursor.id) + 1 : 0;
      const lim = f.limite ?? 50;
      const rows = base.slice(ini, ini + lim);
      const mais = ini + lim < base.length;
      const ultimo = rows.at(-1);
      return {
        status: 200,
        body: {
          rows,
          tem_mais: mais,
          proximo_cursor: mais && ultimo ? { updated_at: ultimo.updated_at, id: ultimo.id } : null,
          total_count: base.length,
          total_valor: base.length * 500000,
          total_limitado: false,
        },
      };
    }
    if (rpc.startsWith("list_vendas_comerciais_paginadas")) {
      // Caminho de hoje: só a imobiliária da sessão (RLS).
      const minha =
        pessoa.org === ORG_C ? VENDAS_C : TODAS.filter((v) => v.organization_id === pessoa.org);
      const rows = minha.slice(0, 50).map((v) => ({
        id: v.id,
        status: v.status,
        valor_negociado: v.valor_negociado,
        imovel_id: null,
        codigo_interno: v.codigo_interno,
        updated_at: v.updated_at,
        created_at: v.created_at,
        corretor_id: "c1",
        modalidade: "venda",
        data_assinatura: null,
        data_venda: v.data_venda,
        corretores_ids: ["c1"],
      }));
      return {
        status: 200,
        body: { rows, total_count: rows.length, total_valor: rows.length * 500000 },
      };
    }
    // Resumo financeiro e demais RPCs: sem acesso, como para quem não é do financeiro.
    if (/financeiro|resumo|summary/i.test(rpc)) return erro(403, "42501", "sem acesso");
    return { status: 200, body: null };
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
  const rpc = caminho.startsWith("/rest/v1/rpc/")
    ? caminho.slice("/rest/v1/rpc/".length).split("?")[0]
    : null;
  estado.chamadas.push({ url: caminho, rpc, corpo, uid });
  const r = banco(caminho, uid, (headers.get("accept") ?? "").includes("vnd.pgrst.object"), corpo);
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
  const { limparCacheUnidades } = await import("@/lib/unidade-ativa");
  clearPlatformStateCache();
  clearRouteAccessCache();
  limparCacheUnidades(); // minhas_unidades fica em cache por módulo: cada cenário começa limpo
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

// O aviso (toast) é a única coisa da tela que não dá para ler do DOM sem o Toaster: captura só as mensagens.
const toastMock = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", async (orig) => ({
  ...(await orig<typeof import("sonner")>()),
  toast: toastMock,
}));

// A recarga da página inteira (window.location.assign) passa por irParaUrl: espiona só ela; o resto da rota é o real.
const assignEspiao = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ir-para-url", () => ({ irParaUrl: assignEspiao }));

vi.mock("@tanstack/react-router", async () => {
  const React = await import("react");
  return {
    createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
    Link: ({ children, to, ...resto }: { children?: ReactNode; to?: string }) =>
      React.createElement("a", { href: to ?? "", ...resto }, children),
    useRouter: () => ({ invalidate: vi.fn(), navigate: vi.fn() }),
    useNavigate: () => vi.fn(),
  };
});

// ---------------------------------------------------------------- ajudantes
const esperar = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const texto = () => document.body.textContent ?? "";
const rpcs = () => estado.chamadas.map((c) => c.rpc).filter(Boolean) as string[];

async function abrirTela(pessoa: Pessoa | null) {
  await entrarComo(pessoa);
  const [{ Route }, { AuthProvider }] = await Promise.all([
    import("./vendas.index"),
    import("@/lib/auth"),
  ]);
  const Tela = (Route as unknown as { options: { component: ComponentType } }).options.component;
  render(createElement(AuthProvider, null, createElement(Tela)));
  for (let i = 0; i < 80; i++) {
    await esperar(100);
    if (
      !document.querySelector('[aria-label="Carregando vendas"]') &&
      (texto().includes("encontrad") || screen.queryByRole("alert"))
    )
      break;
  }
  await esperar(300);
}
async function escolher(sigla: string) {
  fireEvent.click(screen.getByTestId("filtro-imobiliaria"));
  await esperar(100);
  fireEvent.click(screen.getByRole("option", { name: new RegExp(sigla) }));
  for (let i = 0; i < 40; i++) {
    await esperar(100);
    if (texto().includes(`só ${sigla}`)) break;
  }
  await esperar(300);
}
const siglasNaTela = () =>
  screen.queryAllByTestId("etiqueta-imobiliaria").map((e) => e.textContent);
const PALAVRAS_PROIBIDAS = /unidade|tenant|contexto/i;

const TOTAL_ESPERADO = 22;
let executados = 0;
beforeEach(() => {
  Object.assign(estado, {
    chamadas: [],
    externas: 0,
    estadoFalha: false,
    listaFalha: false,
    unidadesFalha: false,
    unidadesSemB: false,
    trocaFalha: false,
    extrasNaLista: [],
  });
  assignEspiao.mockReset();
  toastMock.error.mockReset();
  toastMock.success.mockReset();
  window.history.replaceState(null, "", "/vendas");
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(cleanup);
afterAll(() => {
  // Teste desligado, filtro ou caso a menos: a suíte falha.
  expect(executados).toBe(TOTAL_ESPERADO);
});

describe("Vendas multiunidade: rota real /vendas, supabase-js real", { timeout: 120_000 }, () => {
  // ================================================================ MATRIZ §7 NA TELA (4)
  it("M1 papel em A e em B, chave ligada: lê pela RPC unificada com o token dele; vê UE1 e UE2; o filtro lista as duas", async () => {
    executados++;
    await abrirTela(P.ab);
    expect(rpcs()).toContain("vendas_lista_unificada");
    expect(rpcs()).not.toContain("list_vendas_comerciais_paginadas");
    for (const c of estado.chamadas.filter((x) => x.rpc === "vendas_lista_unificada"))
      expect(c.uid).toBe(P.ab.id);
    expect(siglasNaTela()).toContain("UE1");
    fireEvent.click(screen.getByTestId("filtro-imobiliaria"));
    await esperar(100);
    const opcoes = screen.getAllByRole("option").map((o) => o.textContent ?? "");
    expect(opcoes.some((o) => o.includes("UE1"))).toBe(true);
    expect(opcoes.some((o) => o.includes("UE2"))).toBe(true);
    expect(opcoes.some((o) => o.includes("UE9"))).toBe(false);
    fireEvent.click(screen.getByRole("option", { name: /UE2/ }));
    for (let i = 0; i < 40; i++) {
      await esperar(100);
      if (texto().includes("só UE2")) break;
    }
    await esperar(300);
    expect(siglasNaTela().length).toBeGreaterThan(0);
    expect(siglasNaTela().every((s) => s === "UE2")).toBe(true);
  });

  it("M2 papel só em A: o estado devolve só A → tela de hoje, sem filtro nem etiqueta, nenhuma linha de B no DOM", async () => {
    executados++;
    await abrirTela(P.soA);
    expect(rpcs()).toContain("mu_lista_unificada_estado");
    expect(rpcs()).toContain("list_vendas_comerciais_paginadas");
    expect(rpcs()).not.toContain("vendas_lista_unificada");
    expect(screen.queryByTestId("etiqueta-imobiliaria")).toBeNull();
    expect(screen.queryByTestId("filtro-imobiliaria")).toBeNull();
    expect(texto()).toContain("COD-UE1-0");
    expect(texto()).not.toContain("UE2");
    expect(texto()).not.toContain("somando as");
  });

  it("M3 outra imobiliária C: nunca vê UE1/UE2; e, mesmo que a resposta traga linha de C para quem tem A e B, C não entra no filtro", async () => {
    executados++;
    await abrirTela(P.c);
    expect(rpcs()).not.toContain("vendas_lista_unificada");
    expect(texto()).not.toContain("UE1");
    expect(texto()).not.toContain("UE2");
    expect(screen.queryByTestId("filtro-imobiliaria")).toBeNull();
    cleanup();
    estado.chamadas = [];
    // Resposta "vazada" com uma linha de C: o filtro vem do estado (A e B), nunca das linhas.
    estado.extrasNaLista = [VENDAS_C[0]];
    await abrirTela(P.ab);
    fireEvent.click(screen.getByTestId("filtro-imobiliaria"));
    await esperar(100);
    const opcoes = screen.getAllByRole("option").map((o) => o.textContent ?? "");
    expect(opcoes.some((o) => o.includes("UE9"))).toBe(false);
    expect(opcoes.some((o) => o.includes("UE1"))).toBe(true);
    expect(opcoes.some((o) => o.includes("UE2"))).toBe(true);
  });

  it("M4 sem login: a 401 da RPC de estado leva à tela de hoje e vendas_lista_unificada não é chamada", async () => {
    executados++;
    await abrirTela(null);
    for (const c of estado.chamadas.filter((x) => x.rpc === "mu_lista_unificada_estado"))
      expect(c.uid).toBeNull();
    expect(rpcs()).not.toContain("vendas_lista_unificada");
    expect(screen.queryByTestId("filtro-imobiliaria")).toBeNull();
    expect(screen.queryByTestId("etiqueta-imobiliaria")).toBeNull();
    expect(texto()).not.toContain("COD-UE");
  });

  // ================================================================ EQUIVALÊNCIA (3)
  it("E1 chave desligada: mesma RPC de hoje, sem etiqueta, sem filtro e sem texto novo", async () => {
    executados++;
    await abrirTela(P.desligada);
    expect(rpcs()).toContain("list_vendas_comerciais_paginadas");
    expect(rpcs()).not.toContain("vendas_lista_unificada");
    expect(screen.queryByTestId("etiqueta-imobiliaria")).toBeNull();
    expect(screen.queryByTestId("filtro-imobiliaria")).toBeNull();
    expect(texto()).not.toContain("somando as");
    expect(screen.getByTestId("vendas-encontradas").textContent).toBe("12 vendas encontradas");
    expect(texto()).toContain("COD-UE1-0");
  });

  it("E2 falha ao ler o estado: falha fechada, tela de hoje", async () => {
    executados++;
    estado.estadoFalha = true;
    await abrirTela(P.ab);
    expect(rpcs()).not.toContain("vendas_lista_unificada");
    expect(screen.queryByTestId("filtro-imobiliaria")).toBeNull();
    expect(texto()).toContain("COD-UE1-0");
  });

  it("E3 1 imobiliária com a chave ligada: tela idêntica à de hoje (mesmo contador)", async () => {
    executados++;
    await abrirTela(P.soA);
    expect(screen.getByTestId("vendas-encontradas").textContent).toBe("12 vendas encontradas");
    expect(screen.queryByTestId("filtro-imobiliaria")).toBeNull();
  });

  // ================================================================ TELA (5)
  it("T1 contador: 'N vendas encontradas · somando as N imobiliárias' e '· só UE2' ao filtrar", async () => {
    executados++;
    await abrirTela(P.ab);
    expect(screen.getByTestId("vendas-encontradas").textContent).toBe(
      "15 vendas encontradas · somando as 2 imobiliárias",
    );
    await escolher("UE2");
    expect(screen.getByTestId("vendas-encontradas").textContent).toBe(
      "3 vendas encontradas · só UE2",
    );
    expect(
      estado.chamadas.some((c) => c.rpc === "vendas_lista_unificada" && c.corpo?._org === ORG_B),
    ).toBe(true);
  });

  it("T2 paginação por cursor: 'Próxima' manda o cursor da página anterior", async () => {
    executados++;
    await abrirTela(P.ab);
    expect(texto()).toContain("Página 1 de 2");
    fireEvent.click(screen.getByText("Próxima →"));
    for (let i = 0; i < 40; i++) {
      await esperar(100);
      if (texto().includes("Página 2 de 2")) break;
    }
    const comCursor = estado.chamadas.filter(
      (c) => c.rpc === "vendas_lista_unificada" && c.corpo?._cursor != null,
    );
    expect(comCursor.length).toBeGreaterThan(0);
    expect(texto()).toContain("Página 2 de 2");
  });

  it("T3 nomes de corretor e líder vêm resolvidos da RPC (imobiliária da venda)", async () => {
    executados++;
    await abrirTela(P.ab);
    expect(texto()).toContain("Corretor de UE1");
  });

  it("T4 erro da RPC unificada: mostra o erro e nenhuma venda", async () => {
    executados++;
    estado.listaFalha = true;
    await abrirTela(P.ab);
    expect(screen.getByRole("alert").textContent).toContain("Não foi possível carregar as vendas");
    expect(screen.queryByTestId("etiqueta-imobiliaria")).toBeNull();
  });

  it("T5 texto na tela: sempre 'imobiliária', nunca unidade/tenant/contexto", async () => {
    executados++;
    await abrirTela(P.ab);
    expect(screen.getByTestId("filtro-imobiliaria").textContent).toContain("Imobiliária: Todas");
    expect(texto()).not.toMatch(PALAVRAS_PROIBIDAS);
  });

  // ================================================================ TRAVA DO CLIQUE (1)
  it("K1 minhas_unidades com erro: sem a imobiliária atual confirmada, venda de B não abre (venda-sem-abrir, sem link) e sem excluir", async () => {
    executados++;
    estado.unidadesFalha = true;
    await abrirTela(P.ab);
    await escolher("UE2");
    // 3 vendas de B, cada uma no quadro do computador e no cartão do celular
    expect(screen.getAllByTestId("venda-sem-abrir").length).toBe(6);
    expect(screen.queryAllByRole("link", { name: /Abrir venda/ })).toHaveLength(0);
    expect(screen.queryAllByLabelText("Excluir venda")).toHaveLength(0);
    expect(texto()).toContain("troque para esta imobiliária");
  });

  // ================================================================ CLIQUE NA VENDA (8) — E3, 6238
  const trocas = () => estado.chamadas.filter((c) => c.rpc === "trocar_unidade");
  const linksDe = (sigla: string) =>
    screen.queryAllByRole("link", { name: new RegExp(`Abrir venda COD-${sigla}-`) });

  it("X1 (a) P.ab clica numa venda de B: 1 POST trocar_unidade {_org: B} com o token dele e recarrega em /vendas/<id>; aviso guardado", async () => {
    executados++;
    await abrirTela(P.ab);
    await escolher("UE2");
    const link = linksDe("UE2")[0];
    expect(link).toBeTruthy();
    const navegouSozinho = fireEvent.click(link); // false = o clique foi tomado pela troca (preventDefault)
    for (let i = 0; i < 40 && assignEspiao.mock.calls.length === 0; i++) await esperar(100);
    expect(navegouSozinho).toBe(false);
    expect(trocas()).toHaveLength(1);
    expect(trocas()[0].corpo).toEqual({ _org: ORG_B });
    expect(trocas()[0].uid).toBe(P.ab.id);
    expect(assignEspiao).toHaveBeenCalledTimes(1);
    expect(assignEspiao.mock.calls[0][0]).toMatch(/^\/vendas\/s-UE2-\d$/);
    expect(window.sessionStorage.getItem("adm-max:venda-troca-aviso:v1")).toBe(
      "Você está na Imobiliária Exemplo Norte",
    );
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it("X2 (d) trocar_unidade com erro 500: toast de falha, sem recarregar, linhas intactas; o 2º clique tenta de novo", async () => {
    executados++;
    estado.trocaFalha = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    await abrirTela(P.ab);
    await escolher("UE2");
    const antes = linksDe("UE2").length;
    fireEvent.click(linksDe("UE2")[0]);
    for (let i = 0; i < 40 && toastMock.error.mock.calls.length === 0; i++) await esperar(100);
    expect(toastMock.error).toHaveBeenCalledWith(
      "Não foi possível abrir a venda da Imobiliária Exemplo Norte. Tente de novo.",
    );
    expect(assignEspiao).not.toHaveBeenCalled();
    expect(trocas()).toHaveLength(1);
    expect(linksDe("UE2")).toHaveLength(antes);
    expect(window.sessionStorage.getItem("adm-max:venda-troca-tentativa:v1")).toBeNull();
    fireEvent.click(linksDe("UE2")[0]);
    for (let i = 0; i < 40 && trocas().length < 2; i++) await esperar(100);
    expect(trocas()).toHaveLength(2);
    expect(texto()).not.toMatch(PALAVRAS_PROIBIDAS);
  });

  it("X3 (h) venda da imobiliária atual (A): o link navega como hoje, sem trocar_unidade", async () => {
    executados++;
    await abrirTela(P.ab);
    const navegouSozinho = fireEvent.click(linksDe("UE1")[0]);
    await esperar(300);
    expect(navegouSozinho).toBe(true);
    expect(trocas()).toHaveLength(0);
    expect(assignEspiao).not.toHaveBeenCalled();
  });

  it("X4 (b) minhas_unidades sem B (a lista traz B): continua venda-sem-abrir, sem link e sem trocar_unidade", async () => {
    executados++;
    estado.unidadesSemB = true;
    await abrirTela(P.ab);
    await escolher("UE2");
    expect(screen.getAllByTestId("venda-sem-abrir").length).toBe(6);
    expect(linksDe("UE2")).toHaveLength(0);
    expect(texto()).toContain("troque para esta imobiliária");
    expect(trocas()).toHaveLength(0);
    expect(assignEspiao).not.toHaveBeenCalled();
  });

  it("X5 (e) fila do Meu Plano com alteração pendente protege: não sai trocar_unidade, avisa e não recarrega", async () => {
    executados++;
    await abrirTela(P.ab);
    await escolher("UE2");
    window.localStorage.setItem(`meu-plano-2026:fila:${P.ab.id}`, JSON.stringify({ meta: 3 }));
    fireEvent.click(linksDe("UE2")[0]);
    for (let i = 0; i < 40 && toastMock.error.mock.calls.length === 0; i++) await esperar(100);
    expect(trocas()).toHaveLength(0);
    expect(assignEspiao).not.toHaveBeenCalled();
    expect(String(toastMock.error.mock.calls[0]?.[0])).toContain("ainda não salvas");
  });

  it("X6 linha de outra imobiliária C (fora do vínculo): sem link e sem trocar_unidade", async () => {
    executados++;
    estado.extrasNaLista = [VENDAS_C[0]];
    await abrirTela(P.ab);
    fireEvent.click(screen.getByText("Próxima →"));
    for (let i = 0; i < 40; i++) {
      await esperar(100);
      if (texto().includes("COD-UE9-0")) break;
    }
    expect(texto()).toContain("COD-UE9-0");
    expect(linksDe("UE9")).toHaveLength(0);
    expect(trocas()).toHaveLength(0);
    expect(assignEspiao).not.toHaveBeenCalled();
  });

  it("X7 (g) chave desligada: o link navega como hoje; nenhum trocar_unidade nem minhas_unidades de troca", async () => {
    executados++;
    await abrirTela(P.desligada);
    const navegouSozinho = fireEvent.click(linksDe("UE1")[0]);
    await esperar(300);
    expect(navegouSozinho).toBe(true);
    expect(trocas()).toHaveLength(0);
    expect(assignEspiao).not.toHaveBeenCalled();
    expect(screen.queryAllByTestId("venda-sem-abrir")).toHaveLength(0);
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it("X8 (g) 1 imobiliária com a chave ligada: o link navega como hoje, sem trocar_unidade", async () => {
    executados++;
    await abrirTela(P.soA);
    const navegouSozinho = fireEvent.click(linksDe("UE1")[0]);
    await esperar(300);
    expect(navegouSozinho).toBe(true);
    expect(trocas()).toHaveLength(0);
    expect(assignEspiao).not.toHaveBeenCalled();
    expect(screen.queryAllByTestId("venda-sem-abrir")).toHaveLength(0);
  });

  it("total de casos conferido", () => {
    executados++;
    expect(executados).toBe(TOTAL_ESPERADO);
  });
});
