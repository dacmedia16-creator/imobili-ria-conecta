// @vitest-environment jsdom
// Kit da fábrica · modelo-rota-real: contexto de entrada sintético, Supabase real, só fetch falso.
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, fireEvent, screen, within, waitFor, act } from "@testing-library/react";
import {
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  createMemoryHistory,
} from "@tanstack/react-router";
import { AuthContextParaTeste } from "@/lib/auth";
import { Route } from "@/routes/_authenticated/painel-leads";
import { Route as Meus } from "@/routes/_authenticated/meus-leads";
import { chaveTransacao } from "@/lib/leads-transacao";
import { AVISO_TROCA_KEY } from "@/lib/unidade-ativa";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

import { hojeSP, somarDias } from "@/lib/crm";

const URL_SB = "https://gestao.invalid";
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return {
    supabase: createClient("https://gestao.invalid", "sb_publishable_teste_ficticio", {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: (...args) => fetch(...args) },
    }),
  };
});
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const A = id(701),
  B = id(702),
  G = "crm_venda_quentes_por_corretor";
const titulo = "Quentes por corretor · Funil de Venda";
const rotulos = ["Quentes", "Destes, atrasados", "Destes, sem próximo contato"];
const grupo = (n: number, quentes = 3, atrasados_quentes = 1, sem_proximo_quentes = 1) => ({
  responsavel_id: id(n),
  quentes,
  atrasados_quentes,
  sem_proximo_quentes,
});
const massa = () => [grupo(1), grupo(2, 1, 0, 0)];
const pessoa = (n: number, nome = `C${n}`) => ({ id: id(n), nome });
const envelope = (grupos = massa()) => ({ hoje_sp: hojeSP(), total_grupos: grupos.length, grupos });
const erro = (code = "XX000") =>
  Response.json(
    { code, message: "Não expor o diagnóstico" },
    { status: code === "42501" ? 403 : 400 },
  );
let uid: string,
  org: string,
  roles: string[],
  session: Session | null,
  plataforma: boolean,
  crm: boolean,
  leads: boolean,
  vinculo: boolean,
  efetivo: boolean;
let grupos: ReturnType<typeof massa>, pessoas: ReturnType<typeof pessoa>[];
type Chamada = { fn: string; corpo: Record<string, unknown>; sub: string; metodo: string };
let chamadas: Chamada[] = [],
  externas = 0;
const de = (fn: string) => chamadas.filter((c) => c.fn === fn);
let interceptar: (c: Chamada) => Response | undefined | Promise<Response | undefined>;
const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.origin !== URL_SB) {
    externas++;
    return erro();
  }
  const fn = url.pathname.split("/").pop()!;
  if (fn === "user") return Response.json({ id: uid });
  const jwt = new Headers(init?.headers).get("authorization")?.split(".")[1];
  const c = {
    fn,
    metodo: init?.method ?? "GET",
    corpo: init?.body ? JSON.parse(String(init.body)) : {},
    sub: jwt ? JSON.parse(atob(jwt)).sub : "",
  };
  chamadas.push(c);
  const r = await interceptar(c);
  if (r) return r;
  switch (fn) {
    case "leads_enabled":
      return Response.json(leads);
    case "crm_enabled":
      return Response.json(crm && leads);
    case "minhas_unidades":
      return Response.json(vinculo ? [{ organization_id: org, atual: true }] : []);
    case "has_any_role":
      return Response.json(
        efetivo && c.corpo._user_id === uid && roles.some((p) => c.corpo._roles.includes(p)),
      );
    case "current_org_id":
      return Response.json(org);
    case "lead_reativo_sou_dono":
      return Response.json(false);
    case "leads_painel_contagem":
      return Response.json({
        abertos: 91,
        ganhos: 10,
        por_transacao: { venda: { abertos: 65, ganhos: 8 }, locacao: { abertos: 26, ganhos: 2 } },
      });
    case "lead_opcoes":
      return Response.json({ responsaveis: pessoas, capturas: [] });
    case G:
      return Response.json(envelope(grupos));
    default:
      return Response.json([]);
  }
});
async function login() {
  const payload = btoa(
    JSON.stringify({
      sub: uid,
      exp: Math.floor(Date.now() / 1000) + 3600,
      role: "authenticated",
      session_id: id(9999),
    }),
  );
  const { data, error } = await supabase.auth.setSession({
    access_token: `eyJhbGciOiJIUzI1NiJ9.${payload.replace(/=+$/, "")}.ZmFrZQ`,
    refresh_token: "ficticio",
  });
  expect(error).toBeNull();
  session = data.session;
}
beforeEach(async () => {
  vi.stubGlobal("fetch", fetchFalso);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("scrollTo", () => undefined);
  localStorage.clear();
  uid = id(30);
  org = A;
  roles = ["gestor"];
  plataforma = false;
  crm = leads = vinculo = efetivo = true;
  grupos = massa();
  pessoas = [pessoa(1), pessoa(2), pessoa(3), pessoa(4), pessoa(5)];
  chamadas = [];
  externas = 0;
  interceptar = () => undefined;
  await login();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  expect(externas).toBe(0);
});
const catalogo: string[] = [];
function caso(rotulo: string, fn: () => Promise<void>) {
  it(
    rotulo,
    async () => {
      catalogo.push(rotulo);
      await fn();
    },
    30000,
  );
}
const contexto = () =>
  ({
    user: uid ? { id: uid, app_metadata: { organization_id: org } } : null,
    roles,
    hasAny: (rs: string[]) => rs.some((r) => roles.includes(r)),
    hasRole: (r: string) => roles.includes(r),
    platformContext: plataforma ? { organizationId: org } : null,
    session,
    platformReady: true,
    loading: false,
  }) as unknown as React.ContextType<typeof AuthContextParaTeste>;
async function abrir(meus = false) {
  const rota = meus ? Meus : Route;
  const caminho = meus ? "/meus-leads" : "/painel-leads";
  const raiz = createRootRoute();
  const pagina = createRoute({
    getParentRoute: () => raiz,
    path: caminho,
    component: rota.options.component,
    beforeLoad: () => rota.options.beforeLoad?.({} as never),
  });
  const router = createRouter({
    routeTree: raiz.addChildren([
      pagina,
      createRoute({
        getParentRoute: () => raiz,
        path: "/dashboard",
        component: () => <p>Fora do painel</p>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: [caminho] }),
  });
  const app = () => (
    <AuthContextParaTeste.Provider value={contexto()}>
      <RouterProvider router={router} />
    </AuthContextParaTeste.Provider>
  );
  await router.load();
  const view = render(app());
  return () => view.rerender(app());
}
const bloco = () => screen.queryByRole("region", { name: titulo });
const linhas = () =>
  Array.from(bloco()?.querySelectorAll("tbody tr") ?? [], (tr) => [
    tr.querySelector("th")?.textContent,
    ...Array.from(tr.querySelectorAll("td strong"), (n) => Number(n.textContent)),
  ]);
const inicial = [
  ["C1", 3, 1, 1],
  ["C2", 1, 0, 0],
];
const conferir = async (esperado = inicial) => waitFor(() => expect(linhas()).toEqual(esperado));
const focar = () => fireEvent(window, new Event("focus"));
const clicar = (id: string) => fireEvent.click(screen.getByTestId(id));
const pausar = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
caso("G01", async () => {
  await abrir();
  await conferir();
  const b = within(bloco()!);
  expect(
    b.getByText("Todos os responsáveis visíveis · conforme a transação selecionada"),
  ).toBeTruthy();
  expect(b.getAllByRole("columnheader").map((n) => n.textContent)).toEqual([
    "Corretor",
    ...rotulos,
  ]);
  expect(de(G).map((c) => c.corpo)).toEqual([{ _transacao: "todos" }]);
});
// O servidor é o oráculo do recorte (SQL F1). A rota deve preservar EXATAMENTE
// as linhas retornadas, mesmo com opções de nome e indicadores mais abrangentes.
const equipe = [1, 2],
  propria = [1],
  empresa = [1, 2, 3],
  outra = [4, 5];
type Acesso = { papeis: string[]; ids?: number[]; emB?: boolean; condicao?: string };
const ator = (p: string, ids?: number[], emB = false, condicao?: string): Acesso => ({
  papeis: p ? p.split("+") : [],
  ids,
  emB,
  condicao,
});
const matriz: Acesso[][] = [
  [ator("corretor")],
  [ator("corretor")],
  [ator("gestor", equipe)],
  [ator("gestor", propria)],
  [ator("team_leader", equipe)],
  [ator("team_leader", propria)],
  [ator("admin", empresa)],
  [ator("super_admin", empresa)],
  [ator("corretor+gestor", equipe)],
  [ator("corretor+team_leader", equipe)],
  [ator("corretor+admin", empresa), ator("corretor+super_admin", empresa)],
  [ator("financeiro")],
  ["juridico", "staff", "lancamento", "coordenador", ""].map((p) => ator(p)),
  [ator("fotografo")],
  ["corretor da locação", "gestora", "contratos", "vistoria", "financeiro"].map((c) =>
    ator("locacao", undefined, false, c),
  ),
  [ator("corretor", undefined, true)],
  ["gestor", "team_leader", "admin", "super_admin"].map((p) => ator(p, outra, true)),
  [
    ator("admin", undefined, true, "só em A"),
    ator("corretor", undefined, true),
    ator("super_admin", undefined, false, "plataforma"),
  ],
  ["inativo", "revogado", "sem identidade", "vencida", "papel revogado"].map((c) =>
    ator("admin", undefined, false, c),
  ),
  [ator("gestor", undefined, false, "sem Leads")],
  [ator("gestor", undefined, false, "sem CRM")],
  [ator("admin", undefined, false, "anon")],
];
const codigo = (n: number) => String(n + 1).padStart(2, "0");
const semEdicao = () =>
  expect(bloco()!.querySelector("a,button,input,select,textarea,[contenteditable]")).toBeNull();
matriz.forEach((celula, n) =>
  caso("GG" + codigo(n), async () => {
    for (const { papeis, ids, emB, condicao } of celula) {
      cleanup();
      chamadas = [];
      roles = papeis;
      uid = id(100 + n * 10 + celula.findIndex((c) => c.papeis === papeis));
      org = emB ? B : A;
      crm = condicao !== "sem CRM";
      leads = condicao !== "sem Leads";
      vinculo = condicao !== "revogado";
      efetivo = !["inativo", "papel revogado", "só em A"].includes(condicao ?? "");
      plataforma = condicao === "plataforma";
      if (condicao === "anon") {
        await supabase.auth.signOut({ scope: "local" });
        session = null;
        uid = "";
        expect((await supabase.auth.getSession()).data.session).toBeNull();
      } else {
        await login();
        if (condicao === "sem identidade") uid = "";
        if (condicao === "vencida") session = { ...session!, expires_at: 1 };
      }
      grupos = (ids ?? empresa).map((i) => grupo(i, i + 2, i, 1));
      await abrir();
      if (!leads || !session) expect(await screen.findByText("Fora do painel")).toBeTruthy();
      else expect(await screen.findByTestId("cartoes-legenda")).toBeTruthy();
      expect(de("leads_enabled")).toHaveLength(session ? 1 : 0);
      if (ids) {
        await conferir(ids.map((i) => [`C${i}`, i + 2, i, 1]));
        expect(de(G).map((c) => [c.sub, c.corpo, c.metodo])).toEqual([
          [uid, { _transacao: "todos" }, "POST"],
        ]);
        expect(de("has_any_role")[0].corpo).toEqual({
          _user_id: uid,
          _roles: ["team_leader", "gestor", "admin", "super_admin"],
        });
        expect(bloco()!.textContent).not.toMatch(/00000000|diagnóstico|Sem responsável/);
        semEdicao();
      } else {
        await pausar();
        expect(bloco(), condicao).toBeNull();
        expect(de(G), condicao).toHaveLength(0);
        if (!crm || !efetivo || !vinculo) expect(de("crm_enabled")).toHaveLength(1);
      }
      expect(chamadas.filter((c) => c.fn.startsWith("crm_venda_") && c.fn !== G)).toEqual([]);
      expect(externas).toBe(0);
    }
  }),
);
caso("G02", async () => {
  // Venda recebe somente a interseção da F1. Não remontar pelo filtro local.
  interceptar = (c) =>
    c.fn === G && c.corpo._transacao === "venda"
      ? Response.json(envelope([grupo(1, 2, 1, 0)]))
      : undefined;
  await abrir();
  await conferir();
  expect(screen.getByText("101")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Buscar lead"), { target: { value: "sem resultado" } });
  fireEvent.change(screen.getByLabelText("Responsável"), { target: { value: id(2) } });
  fireEvent.click(screen.getByRole("button", { name: /^Novo \(/ }));
  expect(linhas()).toEqual(inicial);
  expect(de(G)).toHaveLength(1);
  clicar("transacao-venda");
  await conferir([["C1", 2, 1, 0]]);
  expect(screen.getByText("73")).toBeTruthy();
  clicar("transacao-locacao");
  focar();
  await pausar();
  expect(screen.getByText("28")).toBeTruthy();
  expect(bloco()).toBeNull();
  expect(de(G).map((c) => c.corpo)).toEqual([{ _transacao: "todos" }, { _transacao: "venda" }]);
  cleanup();
  chamadas = [];
  expect(localStorage.getItem(chaveTransacao(uid))).toBe("locacao");
  await abrir();
  await screen.findByText("28");
  await pausar();
  expect(bloco()).toBeNull();
  expect(de(G)).toHaveLength(0);
  clicar("transacao-todos");
  await conferir();
  for (const aba of ["arquivados", "banco"]) {
    const antes = de(G).length;
    fireEvent.mouseDown(screen.getByTestId("aba-" + aba), { button: 0 });
    focar();
    await pausar();
    expect(screen.getByTestId("aba-" + aba).getAttribute("aria-selected")).toBe("true");
    expect(bloco()).toBeNull();
    expect(de(G)).toHaveLength(antes);
    fireEvent.mouseDown(screen.getByTestId("aba-equipe"), { button: 0 });
    await conferir();
  }
  cleanup();
  chamadas = [];
  await abrir(true);
  await screen.findByTestId("aba-equipe");
  focar();
  await pausar();
  expect(de("leads_painel_contagem")[0].corpo).toEqual({ _responsavel: uid });
  expect(bloco()).toBeNull();
  expect(de(G)).toHaveLength(0);
});
caso("G03", async () => {
  pessoas = [pessoa(1, "Mesmo nome"), pessoa(2, "Mesmo nome"), pessoa(3), pessoa(4)];
  grupos = [...massa(), grupo(3, 0, 0, 0)];
  roles = ["admin"];
  const renderizar = await abrir();
  const esperado = [
    ["Mesmo nome", 3, 1, 1],
    ["Mesmo nome", 1, 0, 0],
    ["C3", 0, 0, 0],
  ];
  await conferir(esperado);
  // Líder auxiliar/ancestral com sobreposição: 1 grupo por ID, não por equipe.
  roles = ["team_leader", "corretor"];
  grupos = massa();
  renderizar();
  expect(linhas()).toEqual([]);
  await conferir(esperado.slice(0, 2));
  grupos = [grupo(1)];
  focar();
  expect(linhas()).toEqual([]);
  await conferir(esperado.slice(0, 1));
  efetivo = false;
  focar();
  await pausar();
  expect(bloco()).toBeNull();
  expect(de(G)).toHaveLength(3);
  roles = ["corretor"];
  renderizar();
  focar();
  await pausar();
  expect(de(G)).toHaveLength(3);
});
caso("G04", async () => {
  await abrir();
  await conferir();
  const transferido = [
    ["C1", 2, 0, 1],
    ["C2", 2, 1, 0],
  ];
  // L1 pendente, aceito, arquivado: leituras independentes em vez de somar ao anterior.
  grupos = [grupo(1, 2, 0, 1), grupo(2, 2, 1, 0)];
  for (const etapa of ["pendente", "aceito", "arquivado"]) {
    if (etapa === "arquivado") grupos[1] = grupo(2, 1, 0, 0);
    focar();
    expect(linhas()).toEqual([]);
    await conferir(etapa === "arquivado" ? [transferido[0], inicial[1]] : transferido);
  }
  expect(de(G)).toHaveLength(4);
});
caso("G05", async () => {
  await abrir();
  await conferir();
  // Snapshots da F1 após desmarcar L4, Feito em L1, ganho de L3, arquivo de L1 e retorno.
  for (const [q, a, s] of [
    [2, 1, 1],
    [2, 0, 1],
    [2, 0, 0],
    [1, 0, 0],
    [2, 0, 0],
  ]) {
    grupos = [grupo(1, q, a, s), grupo(2, 1, 0, 0)];
    fireEvent(document, new Event("visibilitychange"));
    await conferir([["C1", q, a, s], inicial[1]]);
  }
  expect(de(G)).toHaveLength(6);
});
caso("G06", async () => {
  // Nem espera pela lista antiga nem a usa para inferir os totais.
  const lenta = reter();
  interceptar = (c) => (c.fn === "leads_painel_contagem" ? lenta.pendente : undefined);
  grupos = Array.from({ length: 1003 }, (_, i) => grupo(i + 1, i + 1, 0, 0));
  pessoas = grupos.map((_, i) => pessoa(i + 1));
  const t = performance.now();
  await abrir();
  await waitFor(() => expect(bloco()?.querySelectorAll("tbody tr").length).toBe(1003), {
    timeout: 15000,
  });
  const todas = linhas();
  expect(todas).toEqual(grupos.map((_, i) => [`C${i + 1}`, i + 1, 0, 0]));
  expect(todas.at(-1)).toEqual(["C1003", 1003, 0, 0]);
  expect(performance.now() - t).toBeLessThan(30000);
  expect(de(G)).toHaveLength(1);
  expect(de("lead_opcoes").length).toBeLessThanOrEqual(2);
  lenta.soltar(Response.json({ abertos: 10, ganhos: 0 }));
  await screen.findByTestId("cartoes-legenda");
  expect(de(G)).toHaveLength(1);
});
const reter = () => {
  let soltar!: (r: Response) => void;
  const pendente = new Promise<Response>((r) => {
    soltar = r;
  });
  return { pendente, soltar };
};
caso("G07", async () => {
  grupos = [];
  const renderizar = await abrir();
  await screen.findByText("Nenhum responsável com leads neste recorte.");
  const g = grupo(1),
    base = envelope();
  const invalidos = [
    null,
    [],
    {},
    { ...base, total_grupos: 3 },
    { ...base, total_grupos: "2" },
    { ...base, hoje_sp: somarDias(hojeSP(), -1) },
    { ...base, hoje_sp: "2026-02-31" },
    { ...base, extra: true },
    envelope([g, g]),
    ...[
      { responsavel_id: null },
      { responsavel_id: "id" },
      { quentes: "3" },
      { quentes: null },
      { quentes: -1 },
      { quentes: 1.5 },
      { quentes: 2 ** 53 },
      { quentes: 1 },
      { atrasados_quentes: 4 },
      { atrasados_quentes: -1 },
      { sem_proximo_quentes: undefined },
      { sem_proximo_quentes: 4 },
      { telefone: "extra" },
    ].map((d) => ({ ...base, grupos: [grupo(2), { ...g, ...d }] })),
  ];
  const repetir = () =>
    fireEvent.click(within(bloco()!).getByRole("button", { name: "Tentar de novo" }));
  for (const r of [erro(), erro("42501"), ...invalidos.map((x) => Response.json(x))]) {
    interceptar = (c) => (c.fn === G ? r : undefined);
    focar();
    await screen.findByText("Não foi possível carregar as contagens.");
    expect(linhas()).toEqual([]);
    expect(bloco()!.textContent).not.toMatch(/diagnóstico|Nenhum/);
  }
  const antiga = reter();
  interceptar = (c) => (c.fn === G ? antiga.pendente : undefined);
  repetir();
  await screen.findByText("Carregando contagens…");
  expect(linhas()).toEqual([]);
  expect(bloco()!.querySelector("button")).toBeNull();
  grupos = massa();
  interceptar = (c) => (c.fn === "lead_opcoes" ? erro() : undefined);
  focar();
  await conferir([
    ["Nome indisponível", 3, 1, 1],
    ["Nome indisponível", 1, 0, 0],
  ]);
  pessoas = [pessoa(1)];
  interceptar = () => undefined;
  repetir();
  await conferir([inicial[0], ["Nome indisponível", 1, 0, 0]]);
  pessoas.push(pessoa(2));
  repetir();
  await conferir();
  antiga.soltar(Response.json(envelope([])));
  await pausar();
  expect(linhas()).toEqual(inicial);
  const atrasada = reter();
  interceptar = (c) => (c.fn === G ? atrasada.pendente : undefined);
  focar();
  await screen.findByText("Carregando contagens…");
  org = B;
  pessoas = [pessoa(4), pessoa(5)];
  grupos = [grupo(4)];
  interceptar = () => undefined;
  renderizar();
  expect(linhas()).toEqual([]);
  await conferir([["C4", 3, 1, 1]]);
  atrasada.soltar(Response.json(base));
  await pausar();
  expect(linhas()).toEqual([["C4", 3, 1, 1]]);
  grupos = [grupo(5)];
  fireEvent(window, new StorageEvent("storage", { key: AVISO_TROCA_KEY, newValue: B }));
  expect(linhas()).toEqual([]);
  await conferir([["C5", 3, 1, 1]]);
  interceptar = (c) => (c.fn === "current_org_id" ? Response.json(A) : undefined);
  focar();
  await screen.findByText("Não foi possível carregar as contagens.");
  expect(linhas()).toEqual([]);
  interceptar = () => undefined;
  repetir();
  await conferir([["C5", 3, 1, 1]]);
  uid = id(50);
  localStorage.setItem(chaveTransacao(uid), "locacao");
  await login();
  const antes = de(G).length;
  renderizar();
  expect(bloco()).toBeNull();
  await pausar();
  expect(de(G)).toHaveLength(antes);
});
caso("G08", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(new Date("2027-01-01T02:59:59.900Z"));
  await login();
  await abrir();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(linhas()).toEqual(inicial);
  semEdicao();
  for (const tr of bloco()!.querySelectorAll("tbody tr"))
    expect(Array.from(tr.querySelectorAll("td span"), (s) => s.textContent)).toEqual(rotulos);
  grupos = [grupo(1), grupo(2, 1, 1, 0)];
  await act(async () => {
    await vi.advanceTimersByTimeAsync(100);
  });
  expect(hojeSP()).toBe("2027-01-01");
  expect(linhas()).toEqual([inicial[0], ["C2", 1, 1, 0]]);
  expect(de(G)).toHaveLength(2);
  semEdicao();
  const opcoes = reter();
  interceptar = (c) => (c.fn === "lead_opcoes" ? opcoes.pendente : undefined);
  focar();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(21000);
  });
  expect(linhas()).toEqual([
    ["Nome indisponível", 3, 1, 1],
    ["Nome indisponível", 1, 1, 0],
  ]);
  expect(within(bloco()!).getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
  const travada = reter();
  interceptar = (c) => (c.fn === G ? travada.pendente : undefined);
  focar();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(21000);
  });
  expect(linhas()).toEqual([]);
  expect(screen.getByText("Não foi possível carregar as contagens.")).toBeTruthy();
  interceptar = () => undefined;
  focar();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50);
  });
  opcoes.soltar(erro());
  travada.soltar(Response.json(envelope([])));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(linhas()).toEqual([inicial[0], ["C2", 1, 1, 0]]);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3600000);
  });
  expect(bloco()).toBeNull();
});
afterAll(() => {
  expect(catalogo).toHaveLength(30);
  expect(catalogo.sort()).toEqual(
    [
      ...matriz.map((_, i) => "GG" + codigo(i)),
      ...Array.from({ length: 8 }, (_, i) => "G" + codigo(i)),
    ].sort(),
  );
});
