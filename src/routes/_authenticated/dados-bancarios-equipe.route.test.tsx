// @vitest-environment jsdom
/**
 * Dados bancários da equipe — F2 (t_c5e5da08; spec t_e86e5e32 §8.3). Adaptado de
 * kit-testes/modelo-rota-real.test.ts: guarda REAL (beforeLoad com requireRoles e context.auth), componente
 * REAL e supabase-js REAL; só o fetch é fictício e registra cada chamada. O "banco" fictício reproduz a RLS da
 * F1 (#597): corretor_dados_pagamento — admin, super_admin, financeiro e jurídico leem a imobiliária da sessão
 * inteira; demais papéis só a própria linha; profiles_self_select — gestor/jurídico/financeiro/admin leem a
 * imobiliária, demais só o próprio perfil. PostgREST com offset/limit, teto de 1000 linhas e Content-Range.
 * A jornada a 390 px e a tabela a 1280 px rodam no Google Chrome real, na rota viva servida pelo `vite dev`
 * (AppShell real), com o mesmo banco fictício (e2e/dados-bancarios-equipe-390/jornada.mjs).
 * Dados 100% sintéticos. TOTAL = 32 = 9 (rota) + 9 (menu) + 11 (tela) + 2 (Chrome) + 1 (total).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import path from "node:path";

type Pessoa = { id: string; nome: string | null; org: string; ativo: boolean };
type Cadastro = Record<string, unknown> & { user_id: string; organization_id: string };
type Sessao = { userId: string; org: string; papeis: string[] };
type Chamada = { metodo: string; caminho: string; uid: string | null };

const state = vi.hoisted(() => ({
  sessao: null as null | { userId: string; org: string; papeis: string[] },
  pessoas: [] as unknown[],
  cadastros: [] as unknown[],
  chamadas: [] as { metodo: string; caminho: string; uid: string | null }[],
  /** Falha forçada: (caminho) => resposta de erro, ou null para seguir normal. */
  falha: null as null | ((caminho: string) => { status: number; body: unknown } | null),
  /** Segura as respostas até liberar (testa o estado "Tentando…"). */
  segurar: null as null | Promise<void>,
  /** Roda depois de cada resposta do "banco" (simula outra pessoa gravando entre páginas). */
  aposResposta: null as null | ((caminho: string) => void),
}));

const URL_SB = "https://exemplo-teste.supabase.co";
const A = "0a000000-0000-4000-8000-00000000000a";
const B = "0b000000-0000-4000-8000-00000000000b";
const VEEM_CADASTRO = ["admin", "super_admin", "financeiro", "juridico"];
const VEEM_PERFIS = ["gestor", "juridico", "financeiro", "admin", "super_admin"];

/**
 * PostgREST + RLS fictícios (mesma função no jsdom e no servidor HTTP da jornada no Chrome).
 * Tabelas: profiles e corretor_dados_pagamento. Filtros eq./gt., order (ordem de bytes, como uuid), offset/limit (teto 1000), count=exact.
 */
function bancoFicticio(
  metodo: string,
  caminhoComQuery: string,
  prefer: string,
  s: Sessao | null,
): { status: number; body: unknown; headers?: Record<string, string> } {
  const u = new URL(caminhoComQuery, URL_SB);
  const tabela = u.pathname.replace(/^\/rest\/v1\//, "");
  if (!s) return { status: 401, body: { code: "42501", message: "permission denied" } };
  if (metodo !== "GET" && metodo !== "HEAD")
    return { status: 403, body: { code: "42501", message: "permission denied" } };
  let linhas: Record<string, unknown>[];
  if (tabela === "profiles") {
    const ps = state.pessoas as Pessoa[];
    linhas = ps
      .filter((p) => p.org === s.org)
      .filter((p) => p.id === s.userId || s.papeis.some((r) => VEEM_PERFIS.includes(r)))
      .map((p) => ({ id: p.id, nome: p.nome, ativo: p.ativo, organization_id: p.org }));
  } else if (tabela === "corretor_dados_pagamento") {
    const cs = state.cadastros as Cadastro[];
    linhas = cs
      .filter((c) => c.organization_id === s.org)
      .filter((c) => c.user_id === s.userId || s.papeis.some((r) => VEEM_CADASTRO.includes(r)));
  } else return { status: 404, body: { code: "PGRST205", message: "tabela desconhecida" } };
  for (const [k, v] of u.searchParams) {
    if (["select", "order", "offset", "limit"].includes(k)) continue;
    if (v.startsWith("eq.")) linhas = linhas.filter((r) => String(r[k]) === v.slice(3));
    if (v.startsWith("gt.")) linhas = linhas.filter((r) => String(r[k]) > v.slice(3));
  }
  // uuid no Postgres ordena por bytes = ordem de código do texto hexadecimal minúsculo.
  const ordem = u.searchParams.get("order")?.split(".")[0];
  if (ordem)
    linhas = [...linhas].sort((a, b) =>
      String(a[ordem]) < String(b[ordem]) ? -1 : String(a[ordem]) > String(b[ordem]) ? 1 : 0,
    );
  const total = linhas.length;
  const offset = Number(u.searchParams.get("offset") ?? 0);
  const limite = Math.min(Number(u.searchParams.get("limit") ?? 1000), 1000);
  const pagina = linhas.slice(offset, offset + limite);
  const colunas = (u.searchParams.get("select") ?? "*").split(",").map((c) => c.trim());
  const projetadas = pagina.map((r) =>
    colunas.includes("*") ? r : Object.fromEntries(colunas.map((c) => [c, r[c] ?? null])),
  );
  const fim = pagina.length ? offset + pagina.length - 1 : offset;
  return {
    status: 200,
    body: projetadas,
    headers: {
      "content-range": `${pagina.length ? offset : "*"}${pagina.length ? `-${fim}` : ""}/${prefer.includes("count=exact") ? total : "*"}`,
    },
  };
}

vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const fetchDaRede = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const caminho = url.slice(URL_SB.length);
    const headers = new Headers(init?.headers);
    const metodo = init?.method ?? "GET";
    const s = state.sessao;
    // O JWT fictício leva o id de quem age; o "banco" lê a sessão por ele.
    const uid = (headers.get("authorization") ?? "").split(".")[1] ?? null;
    state.chamadas.push({ metodo, caminho, uid: s ? uid : null });
    if (state.segurar) await state.segurar;
    const forcada = state.falha?.(caminho) ?? null;
    const r = forcada ?? bancoFicticio(metodo, caminho, headers.get("prefer") ?? "", s);
    state.aposResposta?.(caminho);
    return new Response(JSON.stringify(r.body), {
      status: r.status,
      headers: { "content-type": "application/json", ...(r as { headers?: object }).headers },
    });
  };
  return {
    supabase: createClient("https://exemplo-teste.supabase.co", "sb_publishable_teste_ficticio", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: ((input: RequestInfo | URL, init?: RequestInit) => {
          const h = new Headers(init?.headers);
          h.set("authorization", `Bearer cabecalho.${state.sessao?.userId ?? "anon"}.assinatura`);
          return fetchDaRede(input, { ...init, headers: h });
        }) as typeof fetch,
      },
    }),
  };
});
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
  redirect: (opts: unknown) => opts,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const { Route } = await import("./dados-bancarios-equipe");
const { montarMenuLateral } = await import("@/lib/menu-lateral");
const options = (
  Route as unknown as {
    options: { beforeLoad: (args: unknown) => Promise<unknown>; component: () => ReactNode };
  }
).options;

// ---------------------------------------------------------------- fixtures sintéticas
// Ids escolhidos para que a ordem por id (a do banco) seja diferente da ordem alfabética.
const ID = (n: number, org = "a") =>
  `${org}${String(n).padStart(7, "0")}-0000-4000-8000-000000000000`;
const P = {
  elisa: ID(1),
  diego: ID(2),
  carla: ID(3),
  bruno: ID(4),
  alvaro: ID(5),
  inativo: ID(6),
  semNome: ID(7),
  daB: ID(1, "b"),
};
const PIX_LONGO = "alvaro.teste.com.um.email.bem.comprido.para.quebrar.linha@exemplo-ficticio.test";
function fixturePessoas(): Pessoa[] {
  return [
    { id: P.elisa, nome: "Elisa Fictícia", org: A, ativo: true },
    { id: P.diego, nome: "Diego Amostra", org: A, ativo: true },
    { id: P.carla, nome: "Carla Modelo", org: A, ativo: true },
    { id: P.bruno, nome: "bruno exemplo", org: A, ativo: true },
    { id: P.alvaro, nome: "Álvaro Teste", org: A, ativo: true },
    { id: P.inativo, nome: "Ivo Inativo", org: A, ativo: false },
    { id: P.daB, nome: "Pessoa Somente da B", org: B, ativo: true },
  ];
}
const cad = (user_id: string, org: string, extra: Record<string, unknown>): Cadastro => ({
  organization_id: org,
  user_id,
  recebe_pela_imobiliaria: false,
  titular: null,
  documento: "11144477735",
  tipo_conta: null,
  banco: null,
  agencia: null,
  conta: null,
  pix_tipo: null,
  pix_chave: null,
  ...extra,
});
function fixtureCadastros(): Cadastro[] {
  return [
    cad(P.alvaro, A, {
      titular: "Álvaro Teste Silva",
      tipo_conta: "corrente",
      banco: "Banco Fictício S.A.",
      agencia: "0001",
      conta: "12345-6",
      pix_tipo: "email",
      pix_chave: PIX_LONGO,
    }),
    cad(P.bruno, A, { recebe_pela_imobiliaria: true, banco: "Banco Que Não Aparece" }),
    cad(P.carla, A, { titular: "Carla Modelo", pix_tipo: "celular", pix_chave: "(11) 90000-0000" }),
    cad(P.elisa, A, {
      tipo_conta: "poupanca",
      banco: "Banco Exemplo",
      agencia: "0123",
      conta: "98765-4",
    }),
    cad(P.inativo, A, { titular: "Ivo", banco: "Banco do Inativo", agencia: "9", conta: "9" }),
    cad(P.daB, B, { titular: "Titular B", banco: "Banco da B", agencia: "7777", conta: "77777-7" }),
  ];
}

const sess = (papel: string, org = A): Sessao => ({
  userId: `u-${papel}-${org.slice(0, 2)}`,
  org,
  papeis: [papel],
});
const ctx = (erro = false) => ({
  context: {
    auth: {
      getAccess: async () => {
        const s = state.sessao;
        if (!s) return null;
        return { roles: s.papeis, userId: s.userId, inPlatformContext: false, error: erro };
      },
    },
  },
});
async function abrir(s: Sessao) {
  state.sessao = s;
  await options.beforeLoad(ctx());
  return render(createElement(options.component));
}
const cartoes = () => document.querySelector("[data-dbe-cartoes]") as HTMLElement;
const nomesNosCartoes = () =>
  Array.from(document.querySelectorAll("[data-dbe-cartoes] article strong")).map(
    (n) => n.textContent,
  );
const cartaoDe = (id: string) =>
  document.querySelector(`[data-dbe-cartoes] article[data-pessoa="${id}"]`) as HTMLElement;
const linhaDe = (id: string) =>
  document.querySelector(`[data-dbe-tabela] tr[data-pessoa="${id}"]`) as HTMLElement;
const chamadasTabela = (t: string) =>
  state.chamadas.filter((c) => c.caminho.startsWith(`/rest/v1/${t}`));
const esperarLista = () =>
  screen.findByText("Álvaro Teste", { selector: "[data-dbe-cartoes] strong" });

beforeEach(() => {
  state.sessao = null;
  state.pessoas = fixturePessoas();
  state.cadastros = fixtureCadastros();
  state.chamadas = [];
  state.falha = null;
  state.segurar = null;
  state.aposResposta = null;
});
afterEach(() => {
  cleanup();
});

const TOTAL_ESPERADO = 32; // 9 rota + 9 menu + 11 tela + 2 Chrome + 1 total. Mudou? explique no PR.
let executados = 0;

// ---------------------------------------------------------------- Rota (9)
describe("rota real: guarda requireRoles + leitura pela RLS", () => {
  const positivos = ["juridico", "admin", "super_admin", "financeiro"];
  for (const papel of positivos)
    it(`rota vê: ${papel} abre e lê corretor_dados_pagamento e profiles`, async () => {
      executados++;
      const s = sess(papel);
      await abrir(s);
      await esperarLista();
      expect(nomesNosCartoes()).toEqual([
        "Álvaro Teste",
        "bruno exemplo",
        "Carla Modelo",
        "Diego Amostra",
        "Elisa Fictícia",
      ]);
      // Valores completos de OUTRA pessoa (RLS da F1), sem máscara.
      expect(within(cartaoDe(P.alvaro)).getByText("12345-6")).toBeTruthy();
      // Só a própria imobiliária.
      expect(document.body.textContent).not.toContain("Pessoa Somente da B");
      expect(document.body.textContent).not.toContain("Banco da B");
      const cdp = chamadasTabela("corretor_dados_pagamento");
      const prof = chamadasTabela("profiles");
      expect(cdp.length).toBeGreaterThan(0);
      expect(prof.length).toBeGreaterThan(0);
      // Com o login de QUEM AGE, e sem RPC nova.
      for (const c of [...cdp, ...prof]) expect(c.uid).toBe(s.userId);
      expect(state.chamadas.filter((c) => c.caminho.includes("/rpc/"))).toEqual([]);
    });

  const negativos: { nome: string; s: Sessao | null; erro?: boolean; destino: string }[] = [
    { nome: "gestor", s: sess("gestor"), destino: "/dashboard" },
    { nome: "team_leader", s: sess("team_leader"), destino: "/dashboard" },
    { nome: "corretor", s: sess("corretor"), destino: "/dashboard" },
    { nome: "sem login", s: null, destino: "/auth" },
    {
      nome: "erro ao ler papéis (denyOnError)",
      s: sess("juridico"),
      erro: true,
      destino: "/dashboard",
    },
  ];
  for (const n of negativos)
    it(`rota não vê: ${n.nome} → ${n.destino}, zero chamada de rede`, async () => {
      executados++;
      state.sessao = n.s;
      await expect(options.beforeLoad(ctx(n.erro))).rejects.toMatchObject({ to: n.destino });
      expect(state.chamadas).toEqual([]);
      expect(document.body.textContent).not.toContain("Álvaro");
    });
});

// ---------------------------------------------------------------- Menu (9)
function itemMenu(roles: string[], platformAdmin = false, inPlatformContext = false) {
  return montarMenuLateral({
    roles,
    platformAdmin,
    inPlatformContext,
    exclusiveVisible: false,
    roomVisible: false,
    feedbackVisible: false,
  })
    .flatMap((g) => g.items.map((i) => ({ ...i, grupo: g.label })))
    .find((i) => i.to === "/dados-bancarios-equipe");
}
describe("menu lateral", () => {
  for (const papel of ["juridico", "admin", "super_admin", "financeiro"])
    it(`menu mostra: ${papel}`, () => {
      executados++;
      const i = itemMenu([papel]);
      expect(i?.show).toBe(true);
      expect(i?.label).toBe("Dados bancários da equipe");
      expect(i?.grupo).toBe("Financeiro");
    });
  for (const papel of ["gestor", "team_leader", "corretor"])
    it(`menu esconde: ${papel}`, () => {
      executados++;
      expect(itemMenu([papel])?.show).toBe(false);
    });
  it("menu esconde: admin da plataforma FORA do contexto de imobiliária", () => {
    executados++;
    expect(itemMenu(["super_admin"], true, false)?.show).toBe(false);
  });
  it("menu mostra: admin da plataforma DENTRO do contexto de imobiliária", () => {
    executados++;
    expect(itemMenu(["super_admin"], true, true)?.show).toBe(true);
  });
});

// ---------------------------------------------------------------- Tela (11)
describe("tela (jurídico)", () => {
  const jur = () => sess("juridico");

  it("(1) lista nome, banco, agência, conta e PIX completos, sem máscara (cartões e tabela)", async () => {
    executados++;
    await abrir(jur());
    await esperarLista();
    const c = within(cartaoDe(P.alvaro));
    for (const v of [
      "Álvaro Teste Silva",
      "Banco Fictício S.A. · corrente",
      "0001",
      "12345-6",
      PIX_LONGO,
    ])
      expect(c.getByText(v)).toBeTruthy();
    expect(c.getByText("PIX (e-mail)")).toBeTruthy();
    const t = linhaDe(P.alvaro).textContent ?? "";
    for (const v of [
      "Álvaro Teste Silva",
      "Banco Fictício S.A.",
      "corrente",
      "0001",
      "12345-6",
      `e-mail · ${PIX_LONGO}`,
    ])
      expect(t).toContain(v);
    expect(document.body.textContent).not.toContain("***");
    // Documento (CPF/CNPJ) não vai para a lista (§13.4) e nem é pedido ao banco.
    expect(document.body.textContent).not.toContain("11144477735");
    expect(chamadasTabela("corretor_dados_pagamento")[0].caminho).not.toContain("documento");
    // Cadastro parcial mostra o que existe.
    expect(within(cartaoDe(P.carla)).getByText("(11) 90000-0000")).toBeTruthy();
    expect(within(cartaoDe(P.elisa)).getByText("98765-4")).toBeTruthy();
    expect(within(cartaoDe(P.elisa)).getByText("Banco Exemplo · poupança")).toBeTruthy();
    expect(screen.getByTestId("status").textContent).toBe("5 pessoas");
  });

  it('(2) pessoa sem linha no cadastro → "Sem cadastro"', async () => {
    executados++;
    await abrir(jur());
    await esperarLista();
    expect(within(cartaoDe(P.diego)).getByText("Sem cadastro")).toBeTruthy();
    expect(within(linhaDe(P.diego)).getByText("Sem cadastro")).toBeTruthy();
    expect(cartaoDe(P.diego).querySelector("dl")).toBeNull();
  });

  it('(3) recebe_pela_imobiliaria → "Recebe pela imobiliária", sem conta', async () => {
    executados++;
    await abrir(jur());
    await esperarLista();
    const c = cartaoDe(P.bruno);
    expect(within(c).getByText("Recebe pela imobiliária")).toBeTruthy();
    expect(within(c).getByText("Paga pela imobiliária")).toBeTruthy();
    expect(c.textContent).not.toContain("Banco Que Não Aparece");
    expect(linhaDe(P.bruno).textContent).toBe("bruno exemploRecebe pela imobiliária");
  });

  it("(4) busca por nome sem acento e sem caixa", async () => {
    executados++;
    await abrir(jur());
    await esperarLista();
    const chamadasAntes = state.chamadas.length;
    // Leitura por chave: 1 página com dados + 1 vazia que encerra.
    expect(chamadasTabela("corretor_dados_pagamento")).toHaveLength(2);
    const campo = screen.getByLabelText("Buscar pessoa pelo nome");
    fireEvent.change(campo, { target: { value: "  ALVARO  " } });
    expect(nomesNosCartoes()).toEqual(["Álvaro Teste"]);
    fireEvent.change(campo, { target: { value: "BRUNO" } });
    expect(nomesNosCartoes()).toEqual(["bruno exemplo"]);
    fireEvent.change(campo, { target: { value: "fictícia" } });
    expect(nomesNosCartoes()).toEqual(["Elisa Fictícia"]);
    expect(screen.getByTestId("status").textContent).toBe("1 de 5 pessoas");
    fireEvent.change(campo, { target: { value: "" } });
    expect(nomesNosCartoes()).toHaveLength(5);
    // Busca é só na tela: não consulta o banco de novo.
    expect(state.chamadas.length).toBe(chamadasAntes);
  });

  it('(5) busca sem resultado → mensagem própria, não "lista vazia"', async () => {
    executados++;
    await abrir(jur());
    await esperarLista();
    fireEvent.change(screen.getByLabelText("Buscar pessoa pelo nome"), {
      target: { value: "zzz" },
    });
    expect(screen.getByTestId("busca-vazia").textContent).toBe(
      "Nenhuma pessoa com esse nome. Tente outro nome.",
    );
    expect(screen.queryByTestId("lista-vazia")).toBeNull();
    expect(screen.queryByText("Ninguém cadastrou dados bancários ainda.")).toBeNull();
    expect(nomesNosCartoes()).toEqual([]);
    // E a lista realmente vazia tem a outra mensagem.
    cleanup();
    state.cadastros = [];
    await abrir(jur());
    await screen.findByTestId("lista-vazia");
    expect(screen.getByTestId("lista-vazia").textContent).toBe(
      "Ninguém cadastrou dados bancários ainda.",
    );
    expect(screen.queryByTestId("busca-vazia")).toBeNull();
    expect(screen.queryByTestId("erro-leitura")).toBeNull();
  });

  it("(6) ordem alfabética (pt-BR, sem diferenciar acento/caixa), não a do banco", async () => {
    executados++;
    await abrir(jur());
    await esperarLista();
    // O banco devolve por id: Elisa, Diego, Carla, bruno, Álvaro.
    expect(nomesNosCartoes()).toEqual([
      "Álvaro Teste",
      "bruno exemplo",
      "Carla Modelo",
      "Diego Amostra",
      "Elisa Fictícia",
    ]);
    const tabela = Array.from(
      document.querySelectorAll("[data-dbe-tabela] tbody tr td:first-child"),
    ).map((t) => t.textContent);
    expect(tabela).toEqual(nomesNosCartoes());
  });

  it("(7) só leitura: sem botão de editar, copiar ou exportar; só GET na rede", async () => {
    executados++;
    await abrir(jur());
    await esperarLista();
    expect(document.querySelectorAll("[data-dados-bancarios-page] button")).toHaveLength(0);
    expect(document.querySelectorAll("[data-dados-bancarios-page] a")).toHaveLength(0);
    const inputs = Array.from(document.querySelectorAll("[data-dados-bancarios-page] input"));
    expect(inputs.map((i) => i.getAttribute("data-testid"))).toEqual(["busca-nome"]);
    expect(document.body.textContent).not.toMatch(/Editar|Exportar|Copiar|Baixar|Salvar|Imprimir/);
    expect(state.chamadas.length).toBeGreaterThan(0);
    expect(new Set(state.chamadas.map((c) => c.metodo))).toEqual(new Set(["GET"]));
  });

  it("(8) inativos não aparecem (nem com cadastro bancário)", async () => {
    executados++;
    await abrir(jur());
    await esperarLista();
    expect(document.body.textContent).not.toContain("Ivo Inativo");
    expect(document.body.textContent).not.toContain("Banco do Inativo");
    expect(chamadasTabela("profiles")[0].caminho).toContain("ativo=eq.true");
  });

  it('(9) erro de leitura → mensagem + "Tentar de novo", nunca lista vazia', async () => {
    executados++;
    state.falha = (c) =>
      c.startsWith("/rest/v1/corretor_dados_pagamento")
        ? { status: 500, body: { code: "XX000", message: "falha simulada" } }
        : null;
    await abrir(jur());
    const erro = await screen.findByTestId("erro-leitura");
    expect(erro.textContent).toContain("Não foi possível carregar os dados.");
    expect(within(erro).getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
    expect(screen.queryByTestId("lista-vazia")).toBeNull();
    expect(nomesNosCartoes()).toEqual([]);
    expect(document.body.textContent).not.toContain("falha simulada");
    expect(screen.getByTestId("status").textContent).toBe("");
    // Recusa de permissão (42501) também é erro, nunca lista vazia.
    cleanup();
    state.falha = (c) =>
      c.startsWith("/rest/v1/profiles")
        ? { status: 403, body: { code: "42501", message: "x" } }
        : null;
    await abrir(jur());
    await screen.findByTestId("erro-leitura");
    expect(screen.queryByTestId("lista-vazia")).toBeNull();
  });

  it('(10) "Tentar de novo" recupera e limpa o erro (aviso fica visível enquanto tenta)', async () => {
    executados++;
    state.falha = () => ({ status: 500, body: { code: "XX000", message: "falha" } });
    await abrir(jur());
    await screen.findByTestId("erro-leitura");
    state.falha = null;
    let liberar!: () => void;
    state.segurar = new Promise<void>((ok) => (liberar = ok));
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    // Enquanto a resposta não volta: aviso continua, botão em espera e anúncio "Carregando…".
    await screen.findByRole("button", { name: "Tentando…" });
    expect(screen.getByTestId("erro-leitura")).toBeTruthy();
    expect(screen.getByTestId("status").textContent).toBe("Carregando…");
    expect(screen.getByTestId("status").closest("[aria-busy=true]")).toBeNull();
    await act(async () => {
      state.segurar = null;
      liberar();
    });
    await esperarLista();
    expect(screen.queryByTestId("erro-leitura")).toBeNull();
    expect(nomesNosCartoes()).toHaveLength(5);
    expect(screen.getByTestId("status").textContent).toBe("5 pessoas");
  });

  it("(11) 1.050+ linhas: leitura completa mesmo com troca entre páginas; falha em qualquer página = erro", async () => {
    executados++;
    // 1.051 pessoas, ids em ordem; cadastros de 0..1049 (a 1050 ainda sem conta). O alvo é a 500,
    // logo depois do 1º corte (páginas de 500): é quem um paginador por offset perde quando um
    // registro ANTES do corte sai e outro DEPOIS entra entre uma página e outra (total igual).
    const idDe = (i: number) => `c${String(i).padStart(7, "0")}-0000-4000-8000-000000000000`;
    const nomeDe = (i: number) => `Pessoa ${String(i).padStart(4, "0")}`;
    const ALVO = 500;
    const pessoasBase = (): Pessoa[] =>
      Array.from({ length: 1051 }, (_, i) => ({
        id: idDe(i),
        nome: nomeDe(i),
        org: A,
        ativo: true,
      }));
    const contaDe = (i: number) => `CT-${String(i).padStart(4, "0")}`;
    const cadDe = (i: number) =>
      cad(idDe(i), A, { titular: nomeDe(i), banco: "Banco", agencia: "1", conta: contaDe(i) });
    const cadastrosAntes = () => Array.from({ length: 1050 }, (_, i) => cadDe(i));
    // Estado final da troca: a 0 apagou a conta, a 1050 cadastrou (continua 1.050 cadastros).
    const cadastrosDepois = () => Array.from({ length: 1050 }, (_, i) => cadDe(i + 1));
    const alvoComConta = () => {
      const card = cartaoDe(idDe(ALVO));
      expect(card).toBeTruthy();
      expect(within(card).getByText(contaDe(ALVO))).toBeTruthy();
      expect(within(card).queryByText("Sem cadastro")).toBeNull();
    };
    const ler = async () => {
      cleanup();
      state.chamadas = [];
      await abrir(jur());
      await screen.findByText(/^\d+ pessoas$/);
    };

    // Controle estável inicial: 1.051 pessoas, só a 1050 sem cadastro; o alvo com a conta.
    state.pessoas = pessoasBase();
    state.cadastros = cadastrosAntes();
    await ler();
    expect(screen.getByTestId("status").textContent).toBe("1051 pessoas");
    expect(document.querySelectorAll("[data-dbe-cartoes] article")).toHaveLength(1051);
    expect(
      screen.getAllByText("Sem cadastro", { selector: "[data-dbe-cartoes] span" }),
    ).toHaveLength(1);
    alvoComConta();
    // Leitura por chave: 3 páginas com dados + 1 vazia que encerra; cada página continua depois da
    // última chave lida (gt.), nunca por offset.
    const params = (t: string) =>
      chamadasTabela(t).map((c) => new URL(c.caminho, URL_SB).searchParams);
    for (const [t, campo] of [
      ["corretor_dados_pagamento", "user_id"],
      ["profiles", "id"],
    ]) {
      const ps = params(t);
      expect(ps).toHaveLength(4);
      expect(ps.map((q) => q.get("offset"))).toEqual([null, null, null, null]);
      expect(ps.map((q) => q.get("limit"))).toEqual(["500", "500", "500", "500"]);
      expect(ps.map((q) => q.get("order"))).toEqual(Array(4).fill(`${campo}.asc`));
      expect(ps.map((q) => q.get(campo))).toEqual([
        null,
        `gt.${idDe(499)}`,
        `gt.${idDe(999)}`,
        `gt.${idDe(t === "profiles" ? 1050 : 1049)}`,
      ]);
    }

    // Controle estável final: o alvo continua com a conta.
    state.cadastros = cadastrosDepois();
    await ler();
    alvoComConta();

    // Troca ENTRE as páginas, nos cadastros: depois da 1ª página, a 0 apaga a conta e a 1050 cadastra.
    state.pessoas = pessoasBase();
    state.cadastros = cadastrosAntes();
    let paginasCdp = 0;
    state.aposResposta = (c) => {
      if (c.startsWith("/rest/v1/corretor_dados_pagamento") && ++paginasCdp === 1)
        state.cadastros = cadastrosDepois();
    };
    await ler();
    alvoComConta();
    expect(paginasCdp).toBeGreaterThan(1);

    // Troca ENTRE as páginas, nas pessoas: depois da 1ª página, a 0 fica inativa e uma nova
    // (id depois do corte) fica ativa — o total de pessoas ativas não muda.
    const comNova = (): Pessoa[] => [
      ...pessoasBase(),
      { id: idDe(1051), nome: nomeDe(1051), org: A, ativo: false },
    ];
    state.pessoas = comNova();
    state.cadastros = cadastrosAntes();
    let paginasPerfis = 0;
    state.aposResposta = (c) => {
      if (c.startsWith("/rest/v1/profiles") && ++paginasPerfis === 1)
        state.pessoas = comNova().map((p) =>
          p.id === idDe(0)
            ? { ...p, ativo: false }
            : p.id === idDe(1051)
              ? { ...p, ativo: true }
              : p,
        );
    };
    await ler();
    alvoComConta();
    expect(paginasPerfis).toBeGreaterThan(1);
    state.aposResposta = null;

    // Falha só na última página do cadastro (ou das pessoas): erro na tela, nenhuma pessoa listada.
    state.pessoas = pessoasBase();
    state.cadastros = cadastrosAntes();
    for (const t of ["corretor_dados_pagamento", "profiles"]) {
      cleanup();
      state.chamadas = [];
      let n = 0;
      state.falha = (c) =>
        c.startsWith(`/rest/v1/${t}`) && ++n === 3
          ? { status: 500, body: { code: "XX000", message: "falha" } }
          : null;
      await abrir(jur());
      await screen.findByTestId("erro-leitura");
      expect(nomesNosCartoes()).toEqual([]);
      expect(document.body.textContent).not.toContain("Pessoa 0000");
      expect(screen.getByTestId("status").textContent).not.toMatch(/pessoas/);
      expect(n).toBe(3);
    }
  });
});

// ---------------------------------------------------------------- Chrome real (2)
type MedidaPagina = {
  viewport: number;
  rolagemHorizontal: boolean;
  dentroDoAppShell: boolean;
  cartoesVisiveis: number;
  empilhados: boolean;
  transborda: boolean;
  tabelaVisivel: boolean;
  linhasTabela: number;
  botoes: string[];
  alvos: number;
  menores?: { texto: string; altura: number; largura: number }[];
};
type Jornada = {
  erro?: string;
  itemMenu: { altura: number; largura: number; rotuloOk: boolean };
  toquesAteLista: number;
  toquesBusca: number;
  lista390: MedidaPagina;
  busca390: MedidaPagina;
  tabela1280: MedidaPagina;
  metodosCadastro: string[];
  errosPagina: string[];
  externas: string[];
};
let jornada: Promise<Jornada> | null = null;
const rodarJornada = () => (jornada ??= jornadaNoChrome());

describe("jornada no Chrome real (rota viva, AppShell)", { timeout: 300_000 }, () => {
  it("Chrome 390 px: menu → lista em cartões empilhados, sem rolagem lateral, alvos ≥ 44 px, busca", async () => {
    executados++;
    const r = await rodarJornada();
    console.log(
      "medida Chrome (dados fictícios):",
      JSON.stringify({ ...r, lista390: { ...r.lista390, botoes: undefined } }),
    );
    expect(r.erro ?? null).toBeNull();
    expect(r.errosPagina).toEqual([]);
    expect(r.externas).toEqual([]);
    expect(r.itemMenu.rotuloOk).toBe(true);
    expect(r.itemMenu.altura).toBeGreaterThanOrEqual(44);
    // 1 toque no menu + 1 toque no item → lista.
    expect(r.toquesAteLista).toBe(2);
    const l = r.lista390;
    expect(l.viewport).toBe(390);
    expect(l.dentroDoAppShell).toBe(true);
    expect(l.rolagemHorizontal).toBe(false);
    expect(l.cartoesVisiveis).toBe(5);
    expect(l.empilhados).toBe(true);
    expect(l.transborda).toBe(false);
    expect(l.tabelaVisivel).toBe(false);
    expect(l.botoes).toEqual([]);
    expect(l.alvos).toBeGreaterThanOrEqual(1);
    expect(l.menores).toEqual([]);
    // Busca: 1 toque no campo + digitação → 1 cartão.
    expect(r.toquesBusca).toBe(1);
    expect(r.busca390.cartoesVisiveis).toBe(1);
    expect(r.busca390.rolagemHorizontal).toBe(false);
    expect(r.busca390.menores).toEqual([]);
    expect(r.metodosCadastro).toEqual(["GET"]);
  });

  it("Chrome 1280 px: a mesma rota mostra a tabela (sem cartões)", async () => {
    executados++;
    const r = await rodarJornada();
    expect(r.erro ?? null).toBeNull();
    const t = r.tabela1280;
    expect(t.viewport).toBe(1280);
    expect(t.dentroDoAppShell).toBe(true);
    expect(t.tabelaVisivel).toBe(true);
    expect(t.linhasTabela).toBe(5);
    expect(t.cartoesVisiveis).toBe(0);
    expect(t.rolagemHorizontal).toBe(false);
    expect(t.botoes).toEqual([]);
  });
});

describe("reconciliação", () => {
  it("total = 32", () => {
    executados++;
    expect(executados).toBe(TOTAL_ESPERADO);
  });
});

// =====================================================================================================
// Jornada no Chrome real: banco fictício local (o mesmo `bancoFicticio`, sessão do jurídico pelo JWT) +
// `vite dev` do repositório + e2e/dados-bancarios-equipe-390/jornada.mjs (DevTools Protocol).
// =====================================================================================================
const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function uidDoAuth(auth: string | undefined): string | null {
  const partes = (auth ?? "").replace(/^Bearer\s+/i, "").split(".");
  if (partes.length !== 3) return null;
  try {
    const sub = JSON.parse(Buffer.from(partes[1], "base64url").toString()).sub;
    return typeof sub === "string" ? sub : null;
  } catch {
    return null;
  }
}
async function jornadaNoChrome(): Promise<Jornada> {
  const http = await import("node:http");
  const { spawn } = await import("node:child_process");
  const raiz = process.cwd();
  const juridico: Sessao = {
    userId: "a0000000-0000-4000-8000-0000000000j1",
    org: A,
    papeis: ["juridico"],
  };
  // Estado próprio da jornada (não depende da ordem dos outros testes).
  const pessoas = fixturePessoas();
  const cadastros = fixtureCadastros();
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS,HEAD",
    "access-control-expose-headers": "content-range",
  };
  const servidor = http.createServer(async (req, res) => {
    for await (const _ of req) void _;
    const envia = (status: number, body: unknown, extra: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...cors, ...extra });
      res.end(body === undefined || status === 204 ? "" : JSON.stringify(body));
    };
    if (req.method === "OPTIONS") return envia(204, undefined);
    const url = req.url ?? "/";
    const s = uidDoAuth(req.headers.authorization) === juridico.userId ? juridico : null;
    const objeto = (req.headers.accept ?? "").includes("vnd.pgrst.object");
    if (url.startsWith("/auth/v1/user")) {
      if (!s) return envia(401, { msg: "invalid jwt" });
      return envia(200, {
        id: s.userId,
        aud: "authenticated",
        role: "authenticated",
        email: "juridico@example.test",
        app_metadata: {},
        user_metadata: { full_name: "Jurídico Fictício" },
      });
    }
    if (url.startsWith("/auth/v1/")) return envia(200, {});
    if (url.startsWith("/rest/v1/user_roles"))
      return envia(
        200,
        (s ? s.papeis : []).map((role) => ({ role, organization_id: A })),
      );
    if (url.startsWith("/rest/v1/rpc/")) {
      if (!s) return envia(401, { code: "42501", message: "permission denied" });
      const rpc = url.slice("/rest/v1/rpc/".length).split("?")[0];
      if (rpc === "is_platform_super_admin") return envia(200, false);
      if (rpc === "current_org_id") return envia(200, A);
      if (rpc === "ficha_minha_situacao") return envia(200, { aplica: false });
      return envia(200, null);
    }
    // O próprio perfil (AppShell/Meu acesso) por id; a lista passa pela RLS fictícia.
    if (url.startsWith("/rest/v1/profiles") && /[?&]id=eq\./.test(url)) {
      const p = s
        ? {
            id: s.userId,
            ativo: true,
            nome: "Jurídico Fictício",
            telefone: null,
            avatar_url: null,
            organization_id: A,
          }
        : null;
      return objeto
        ? p
          ? envia(200, p)
          : envia(406, { code: "PGRST116" })
        : envia(200, p ? [p] : []);
    }
    if (
      url.startsWith("/rest/v1/profiles") ||
      url.startsWith("/rest/v1/corretor_dados_pagamento")
    ) {
      const antes = { p: state.pessoas, c: state.cadastros };
      state.pessoas = pessoas;
      state.cadastros = cadastros;
      try {
        const r = bancoFicticio(req.method ?? "GET", url, String(req.headers.prefer ?? ""), s);
        if (objeto) return envia(406, { code: "PGRST116" });
        return envia(r.status, r.body, r.headers);
      } finally {
        state.pessoas = antes.p;
        state.cadastros = antes.c;
      }
    }
    return objeto ? envia(406, { code: "PGRST116" }) : envia(200, []);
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
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const sessao = {
    access_token: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: juridico.userId, exp, role: "authenticated" })}.assinatura-ficticia`,
    refresh_token: "refresh-ficticio",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: exp,
    user: {
      id: juridico.userId,
      aud: "authenticated",
      role: "authenticated",
      email: "juridico@example.test",
      app_metadata: {},
      user_metadata: { full_name: "Jurídico Fictício" },
      created_at: "2026-12-01T00:00:00Z",
    },
  };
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
      const ok = await new Promise<boolean>((pronto) => {
        const q = http.get(`${app}/dados-bancarios-equipe`, (r) => {
          r.resume();
          pronto((r.statusCode ?? 500) < 500);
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
      const p = spawn(
        process.execPath,
        [path.join(raiz, "e2e/dados-bancarios-equipe-390/jornada.mjs")],
        {
          cwd: raiz,
          env: { ...process.env, APP: app, SESSAO: JSON.stringify(sessao) },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      let o = "";
      let e = "";
      p.stdout.on("data", (b) => (o += String(b)));
      p.stderr.on("data", (b) => (e += String(b)));
      p.on("exit", () =>
        o.includes("MEDIDA_DBE ") ? ok(o) : falha(new Error((o + e).slice(-1500))),
      );
    });
    return JSON.parse(saida.slice(saida.indexOf("MEDIDA_DBE ") + 11).split("\n")[0]) as Jornada;
  } finally {
    try {
      if (vite.pid) process.kill(-vite.pid, "SIGKILL");
    } catch {
      /* já saiu */
    }
    await new Promise<void>((ok) => servidor.close(() => ok()));
  }
}
