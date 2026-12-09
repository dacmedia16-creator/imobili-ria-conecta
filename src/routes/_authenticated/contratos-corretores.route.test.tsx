// @vitest-environment jsdom
/**
 * Adaptado de kit-testes/modelo-rota-real.test.ts: rota real (guarda + tela) e supabase-js real; só o fetch
 * é fictício. O "servidor" fictício reproduz o contrato da F1 (contratos_corretores_listar): a organização
 * vem SEMPRE da sessão (nunca do corpo), papel conferido na organização da sessão (42501 fora dela),
 * filtro _equipe por id e próxima renovação calculada para o dia de São Paulo do momento da chamada.
 * Dados 100% sintéticos.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";

type Linha = {
  user_id: string;
  nome: string;
  equipes: string[]; // ids das equipes (o servidor devolve os nomes)
  data_contrato: string | null;
  prazo_meses: number | null;
  // Contrato v2 (F1 publicada, 20270328160000): percentual e prazo final; ausente = vazio.
  percentual?: number | null;
  prazo_final?: string | null;
};
type Equipe = { id: string; nome: string; lider_nome: string | null };
type Org = { nome: string; equipes: Equipe[]; pessoas: Linha[] };
type Sessao = { userId: string; org: string | null; papeis: Record<string, string[]> };

const state = vi.hoisted(() => ({
  sessao: null as null | { userId: string; org: string | null; papeis: Record<string, string[]> },
  orgs: {} as Record<string, unknown>,
  calls: [] as { path: string; body: Record<string, unknown>; org: string | null }[],
  falha: null as null | { status: number; body: unknown },
  pending: false,
}));

function hojeSpTeste() {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const v = (x: string) => p.find((i) => i.type === x)?.value ?? "";
  return `${v("year")}-${v("month")}-${v("day")}`;
}
/** Igual à SQL contrato_proxima_renovacao: série a partir da data original, fim de mês ajustado. */
function somaMeses(iso: string, n: number) {
  const [y, m, d] = iso.split("-").map(Number);
  const base = new Date(Date.UTC(y, m - 1 + n, 1));
  const ultimo = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0)).getUTCDate();
  base.setUTCDate(Math.min(d, ultimo));
  return base.toISOString().slice(0, 10);
}
function proxima(data: string | null, prazo: number | null, hoje: string) {
  if (!data || !prazo) return null;
  let k = 1;
  while (somaMeses(data, k * prazo) < hoje) k++;
  return somaMeses(data, k * prazo);
}
function mesesEntre(data: string, hoje: string) {
  const [y1, m1, d1] = data.split("-").map(Number);
  const [y2, m2, d2] = hoje.split("-").map(Number);
  return (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
}
function servidor(body: Record<string, unknown>) {
  const s = state.sessao;
  const org = s?.org ?? null;
  const papeis = org && s ? (s.papeis[org] ?? []) : [];
  if (!s || !org || !papeis.some((r) => ["staff", "admin", "super_admin"].includes(r)))
    return { status: 403, body: { code: "42501", message: "Sem permissao" } };
  const o = state.orgs[org] as Org;
  const hoje = hojeSpTeste();
  const nomeEq = (id: string) => o.equipes.find((e) => e.id === id)?.nome ?? "?";
  const filtradas = o.pessoas.filter(
    (p) =>
      (!body._so_pendentes || !p.data_contrato) &&
      (!body._de || (!!p.data_contrato && p.data_contrato >= String(body._de))) &&
      (!body._ate || (!!p.data_contrato && p.data_contrato <= String(body._ate))) &&
      (!body._equipe || p.equipes.includes(String(body._equipe))),
  );
  return {
    status: 200,
    body: {
      hoje,
      imobiliaria: o.nome,
      equipes_opcoes: o.equipes,
      total_pendentes: o.pessoas.filter((p) => !p.data_contrato).length,
      pendencias: {
        sem_percentual: o.pessoas.filter((p) => !p.percentual).length,
        sem_prazo_final: o.pessoas.filter(
          (p) => (p.percentual === 60 || p.percentual === 70) && !p.prazo_final,
        ).length,
        sem_data_inicio: o.pessoas.filter((p) => !p.data_contrato).length,
      },
      avisos: { aviso_60: 0, aviso_30: 0, vencido: 0 },
      corretores: filtradas.map((p) => ({
        user_id: p.user_id,
        nome: p.nome,
        equipes: [...new Set(p.equipes.map(nomeEq))].sort(),
        data_contrato: p.data_contrato,
        prazo_meses: p.prazo_meses,
        tempo_de_casa_meses:
          !p.data_contrato || p.data_contrato > hoje ? null : mesesEntre(p.data_contrato, hoje),
        proxima_renovacao: proxima(p.data_contrato, p.prazo_meses, hoje),
        pendente: !p.data_contrato,
        percentual: p.percentual ?? null,
        prazo_final: p.prazo_final ?? null,
        aviso_prazo: null,
        sem_percentual: !p.percentual,
        sem_prazo_final: (p.percentual === 60 || p.percentual === 70) && !p.prazo_final,
        sem_data_inicio: !p.data_contrato,
      })),
    },
  };
}

vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const fetchDaRede = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input instanceof Request ? input.url : input).slice(
      "https://exemplo-teste.supabase.co".length,
    );
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    state.calls.push({ path, body, org: state.sessao?.org ?? null });
    if (state.pending) await new Promise<void>(() => {});
    const r = state.falha ?? servidor(body);
    return new Response(JSON.stringify(r.body), {
      status: r.status,
      headers: { "content-type": "application/json" },
    });
  };
  return {
    supabase: createClient("https://exemplo-teste.supabase.co", "sb_publishable_teste_ficticio", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        headers: { Authorization: "Bearer cabecalho.usuario-ficticio.assinatura" },
        fetch: fetchDaRede as typeof fetch,
      },
    }),
  };
});
vi.mock("@/lib/auth", () => ({
  ROLE_LABEL: { super_admin: "Administrador principal", admin: "Administrador", staff: "Staff" },
  useAuth: () => {
    const s = state.sessao;
    return {
      roles: s && s.org ? (s.papeis[s.org] ?? []) : [],
      session: s ? { user: { id: s.userId } } : null,
      user: s ? { user_metadata: { full_name: "Emissor Fictício" } } : null,
      loading: false,
    };
  },
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
  redirect: (opts: unknown) => opts,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
import { Route } from "./contratos-corretores";
import { mascararData } from "@/lib/data-mascara";
import { montarMenuLateral } from "@/lib/menu-lateral";

const options = (
  Route as unknown as {
    options: { beforeLoad: (args: unknown) => Promise<unknown>; component: () => ReactNode };
  }
).options;
const A = "0a000000-0000-4000-8000-00000000000a";
const B = "0b000000-0000-4000-8000-00000000000b";
const T_ALFA_1 = "e1000000-0000-4000-8000-000000000001";
const T_ALFA_2 = "e1000000-0000-4000-8000-000000000002";
const T_BETA = "e1000000-0000-4000-8000-000000000003";
const T_B = "eb000000-0000-4000-8000-000000000001";
function fixtures(): Record<string, Org> {
  return {
    [A]: {
      nome: "Imobiliária Fictícia A",
      equipes: [
        { id: T_ALFA_1, nome: "Equipe Alfa", lider_nome: "Líder Um" },
        { id: T_ALFA_2, nome: "Equipe Alfa", lider_nome: "Líder Dois" },
        { id: T_BETA, nome: "Equipe Beta", lider_nome: null },
      ],
      pessoas: [
        {
          user_id: "a1",
          nome: "Pessoa Fictícia",
          equipes: [T_ALFA_1, T_BETA],
          data_contrato: "2026-03-01",
          prazo_meses: 12,
        },
        {
          user_id: "a2",
          nome: "Outra Pessoa Fictícia",
          equipes: [T_ALFA_1],
          data_contrato: null,
          prazo_meses: null,
        },
        {
          user_id: "a3",
          nome: "Pessoa da Alfa Dois",
          equipes: [T_ALFA_2],
          data_contrato: "2025-12-09",
          prazo_meses: 12,
        },
      ],
    },
    [B]: {
      nome: "Imobiliária Fictícia B",
      equipes: [{ id: T_B, nome: "Equipe B", lider_nome: null }],
      pessoas: [
        {
          user_id: "b1",
          nome: "Pessoa somente da B",
          equipes: [T_B],
          data_contrato: "2026-02-01",
          prazo_meses: 12,
        },
      ],
    },
  };
}
const orgA = () => state.orgs[A] as Org;
const rpcCalls = () =>
  state.calls.filter((c) => c.path.startsWith("/rest/v1/rpc/contratos_corretores_listar"));
const ultima = () => rpcCalls().at(-1)?.body ?? {};
/** Contexto do roteador igual ao real: papéis efetivos da organização da sessão. */
const ctx = (erro = false) => ({
  context: {
    auth: {
      getAccess: async () => {
        const s = state.sessao;
        if (!s) return null;
        return {
          roles: s.org ? (s.papeis[s.org] ?? []) : [],
          userId: s.userId,
          organizationId: s.org,
          error: erro,
        };
      },
    },
  },
});
function entrar(s: Sessao | null) {
  state.sessao = s;
}
async function abrir(s?: Sessao) {
  if (s) entrar(s);
  await options.beforeLoad(ctx());
  return render(createElement(options.component));
}
// Simula a edição como o navegador faz: altera o texto na posição do cursor (respeitando maxLength),
// posiciona o cursor e dispara "input". Depois o componente decide o valor e o cursor finais.
const setValor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
function teclar(el: HTMLInputElement, tecla: string) {
  if (document.activeElement !== el) el.focus();
  const v = el.value;
  const ini = el.selectionStart ?? v.length;
  const fim = el.selectionEnd ?? ini;
  let novo: string, cur: number;
  if (tecla === "Limpar") [novo, cur] = ["", 0];
  else if (tecla === "Backspace") {
    if (ini === fim && ini === 0) return;
    const a = ini === fim ? ini - 1 : ini;
    [novo, cur] = [v.slice(0, a) + v.slice(fim), a];
  } else if (tecla === "Delete") {
    if (ini === fim && ini === v.length) return;
    [novo, cur] = [v.slice(0, ini) + v.slice(ini === fim ? ini + 1 : fim), ini];
  } else {
    if (ini === fim && el.maxLength > 0 && v.length >= el.maxLength) return;
    [novo, cur] = [v.slice(0, ini) + tecla + v.slice(fim), ini + tecla.length];
  }
  act(() => {
    setValor.call(el, novo);
    el.setSelectionRange(cur, cur);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function digitar(el: HTMLInputElement, texto: string) {
  teclar(el, "Limpar");
  for (const c of texto) teclar(el, c);
}
const staffA: Sessao = { userId: "u-staff-a", org: A, papeis: { [A]: ["staff"] } };
function menu(roles: string[], platformAdmin = false, inPlatformContext = false) {
  return montarMenuLateral({
    roles,
    platformAdmin,
    inPlatformContext,
    exclusiveVisible: false,
    roomVisible: false,
    feedbackVisible: false,
  })
    .flatMap((g) => g.items)
    .find((i) => i.to === "/contratos-corretores")?.show;
}
const folha = () => screen.getByTestId("folha-impressao");
const nomesNaLista = () =>
  Array.from(document.querySelectorAll("[data-contratos-cards] article strong")).map(
    (n) => n.textContent,
  );
const nomesNaFolha = () =>
  Array.from(folha().querySelectorAll("tbody tr td:first-child")).map((n) =>
    (n.textContent ?? "").replace(" — Contrato pendente", ""),
  );

beforeEach(() => {
  state.sessao = null;
  state.orgs = fixtures();
  state.calls = [];
  state.falha = null;
  state.pending = false;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-09T15:00:00Z")); // 09/12/2026 12:00 em São Paulo
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// Matriz da spec: papel × organização da sessão. "vê" = rota abre e traz só dados da própria organização.
const matriz: {
  papel: string;
  s: Sessao | null;
  ve: boolean;
  nomeVisto?: string;
  destino?: string;
}[] = [
  {
    papel: "super_admin A",
    s: { userId: "u1", org: A, papeis: { [A]: ["super_admin"] } },
    ve: true,
  },
  { papel: "admin A", s: { userId: "u2", org: A, papeis: { [A]: ["admin"] } }, ve: true },
  { papel: "staff A", s: staffA, ve: true },
  { papel: "gestor A", s: { userId: "u4", org: A, papeis: { [A]: ["gestor"] } }, ve: false },
  {
    papel: "team_leader A",
    s: { userId: "u5", org: A, papeis: { [A]: ["team_leader"] } },
    ve: false,
  },
  {
    papel: "coordenador A",
    s: { userId: "u6", org: A, papeis: { [A]: ["coordenador"] } },
    ve: false,
  },
  { papel: "corretor A", s: { userId: "u7", org: A, papeis: { [A]: ["corretor"] } }, ve: false },
  // Outra imobiliária: admin B vê só B; corretor B não vê nada.
  {
    papel: "admin B (vê só B)",
    s: { userId: "u8", org: B, papeis: { [B]: ["admin"] } },
    ve: true,
    nomeVisto: "Pessoa somente da B",
  },
  { papel: "corretor B", s: { userId: "u9", org: B, papeis: { [B]: ["corretor"] } }, ve: false },
  // Admin em B, mas sessão em A sem papel em A: papel de outra unidade não vale.
  {
    papel: "admin só em B com sessão em A",
    s: { userId: "u10", org: A, papeis: { [B]: ["admin"] } },
    ve: false,
  },
  { papel: "sem login", s: null, ve: false, destino: "/auth" },
];
// 11 rotas + 11 menus + 1 plataforma + 1 servidor recusa + 24 comportamentos + 1 total = 49
const TOTAL_ESPERADO = matriz.length * 2 + 1 + 1 + 24 + 1;
let executados = 0;

describe("F4/F5 relatório real: matriz de acesso, filtros, datas e impressão", () => {
  for (const c of matriz) {
    it(`rota ${c.ve ? "vê" : "não vê"}: ${c.papel}`, async () => {
      executados++;
      entrar(c.s);
      if (c.ve) {
        await abrir();
        const esperado = c.nomeVisto ?? "Pessoa Fictícia";
        expect(await screen.findAllByText(esperado)).not.toHaveLength(0);
        // Só a própria organização: nenhum nome da outra aparece, na tela ou na folha.
        const outro = c.s!.org === B ? "Pessoa Fictícia" : "Pessoa somente da B";
        expect(screen.queryByText(outro)).toBeNull();
        expect(rpcCalls()).toHaveLength(1);
        expect(rpcCalls()[0].org).toBe(c.s!.org);
        expect(rpcCalls()[0].body).not.toHaveProperty("_org");
        expect(folha().textContent).toContain(
          c.s!.org === B ? "Imobiliária Fictícia B" : "Imobiliária Fictícia A",
        );
      } else {
        await expect(options.beforeLoad(ctx())).rejects.toMatchObject({
          to: c.destino ?? "/dashboard",
        });
        expect(rpcCalls()).toHaveLength(0);
        expect(document.body.textContent).not.toContain("Pessoa");
      }
    });
    it(`menu ${c.ve ? "mostra" : "esconde"}: ${c.papel}`, () => {
      executados++;
      const roles = c.s && c.s.org ? (c.s.papeis[c.s.org] ?? []) : [];
      expect(menu(roles)).toBe(c.ve);
    });
  }
  it("plataforma só vê menu no contexto de imobiliária", () => {
    executados++;
    expect(menu(["super_admin"], true, false)).toBe(false);
    expect(menu(["super_admin"], true, true)).toBe(true);
  });
  it("tela sem papel não consulta; recusa 42501 do banco vira erro, nunca lista vazia", async () => {
    executados++;
    entrar({ userId: "u7", org: A, papeis: { [A]: ["corretor"] } });
    render(createElement(options.component));
    expect(rpcCalls()).toHaveLength(0);
    cleanup();
    entrar({ userId: "u2", org: A, papeis: { [A]: ["admin"] } });
    state.falha = { status: 403, body: { code: "42501", message: "Sem permissao" } };
    render(createElement(options.component));
    await screen.findByText("Não consegui carregar os contratos.");
    expect(screen.queryByText("Nenhum contrato neste período")).toBeNull();
    expect(document.body.textContent).not.toContain("Pessoa");
  });

  // ---- 1. Datas no celular (teclado numérico sem "/") ----
  it("data digitada só com números vira dd/mm/aaaa e chega à RPC", async () => {
    executados++;
    await abrir(staffA);
    await screen.findAllByText("Pessoa Fictícia");
    const de = screen.getByLabelText("Entrada — de") as HTMLInputElement;
    const antes = rpcCalls().length;
    fireEvent.change(de, { target: { value: "0101" } });
    expect(de.value).toBe("01/01");
    expect(screen.queryByRole("alert")).toBeNull(); // incompleta: sem erro e sem consulta
    expect(rpcCalls()).toHaveLength(antes);
    fireEvent.change(de, { target: { value: "01012026" } });
    expect(de.value).toBe("01/01/2026");
    fireEvent.change(screen.getByLabelText("Entrada — até"), { target: { value: "31122026" } });
    expect((screen.getByLabelText("Entrada — até") as HTMLInputElement).value).toBe("31/12/2026");
    await waitFor(() => expect(ultima()).toMatchObject({ _de: "2026-01-01", _ate: "2026-12-31" }));
    expect(ultima()).not.toHaveProperty("_org");
  });
  it("máscara ignora letras e barras e limita a 8 dígitos", () => {
    executados++;
    expect(mascararData("09122026")).toBe("09/12/2026");
    expect(mascararData("09/12/2026")).toBe("09/12/2026");
    expect(mascararData("0a9-12x2026999")).toBe("09/12/2026");
    expect(mascararData("091")).toBe("09/1");
    expect(mascararData("")).toBe("");
  });
  it("apagar e editar a data relê sem o filtro; data inexistente avisa e não consulta", async () => {
    executados++;
    await abrir(staffA);
    await screen.findAllByText("Pessoa Fictícia");
    const de = screen.getByLabelText("Entrada — de");
    fireEvent.change(de, { target: { value: "01032026" } });
    await waitFor(() => expect(ultima()._de).toBe("2026-03-01"));
    await screen.findAllByText("Pessoa Fictícia");
    const n = rpcCalls().length;
    fireEvent.change(de, { target: { value: "31022026" } }); // 31/02 não existe
    expect(screen.getByRole("alert").textContent).toMatch(/Confira as datas/);
    expect(rpcCalls()).toHaveLength(n);
    expect(screen.getByRole("button", { name: /IMPRIMIR/i }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(de, { target: { value: "" } });
    await waitFor(() => expect(rpcCalls()).toHaveLength(n + 1));
    expect(ultima()._de).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("edição parcial junto às barras preserva o cursor e não altera o ano (de e até)", async () => {
    executados++;
    await abrir(staffA);
    await screen.findAllByText("Pessoa Fictícia");
    for (const [rotulo, chave] of [
      ["Entrada — de", "_de"],
      ["Entrada — até", "_ate"],
    ] as const) {
      const el = screen.getByLabelText(rotulo) as HTMLInputElement;
      digitar(el, "09122026");
      expect(el.value).toBe("09/12/2026");
      el.setSelectionRange(3, 3); // logo depois da primeira barra
      teclar(el, "Backspace"); // apaga só a barra: texto igual, cursor junto da barra
      expect(el.value).toBe("09/12/2026");
      expect(el.selectionStart).toBe(2);
      teclar(el, "Backspace"); // apaga o "9" do dia
      expect(el.selectionStart).toBe(1);
      teclar(el, "8"); // dia vira 08
      expect(el.value).toBe("08/12/2026");
      expect(el.selectionStart).toBe(3); // pula a barra para seguir digitando
      await waitFor(() => expect(ultima()[chave]).toBe("2026-12-08"));
      // corrigir o mês: cursor depois do "2" do mês, apaga e digita 1
      el.setSelectionRange(5, 5);
      teclar(el, "Backspace");
      expect(el.selectionStart).toBe(4);
      teclar(el, "1");
      expect(el.value).toBe("08/11/2026");
      expect(el.selectionStart).toBe(6); // pula a barra que a máscara recolocou
      await waitFor(() => expect(ultima()[chave]).toBe("2026-11-08"));
      expect(ultima()[chave]).not.toMatch(/^2028/);
      // Delete encostado na segunda barra também não mexe nos números
      el.setSelectionRange(5, 5);
      teclar(el, "Delete");
      expect(el.value).toBe("08/11/2026");
      teclar(el, "Limpar");
      expect(el.value).toBe("");
    }
    expect(screen.queryByRole("alert")).toBeNull();
    // ainda só números e data inexistente continua recusada
    const de = screen.getByLabelText("Entrada — de") as HTMLInputElement;
    digitar(de, "3102a2026");
    expect(de.value).toBe("31/02/2026");
    expect(screen.getByRole("alert").textContent).toMatch(/Confira as datas/);
  });
  it("de depois de até avisa e não consulta", async () => {
    executados++;
    await abrir(staffA);
    await screen.findAllByText("Pessoa Fictícia");
    const n = rpcCalls().length;
    fireEvent.change(screen.getByLabelText("Entrada — de"), { target: { value: "31122026" } });
    await waitFor(() => expect(rpcCalls()).toHaveLength(n + 1));
    fireEvent.change(screen.getByLabelText("Entrada — até"), { target: { value: "01012026" } });
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(rpcCalls()).toHaveLength(n + 1);
  });

  // ---- 2. Virada do dia em São Paulo sem remontar ----
  it("atalho acionado depois da meia-noite relê e usa o dia novo (renovação recalculada)", async () => {
    executados++;
    vi.setSystemTime(new Date("2026-12-10T02:59:00Z")); // 09/12 23:59 em SP
    await abrir(staffA);
    await screen.findAllByText("Pessoa da Alfa Dois");
    expect(rpcCalls()).toHaveLength(1);
    vi.setSystemTime(new Date("2026-12-10T03:01:00Z")); // 10/12 00:01 em SP
    fireEvent.click(screen.getByRole("button", { name: "Renovações dos próximos 3 meses" }));
    await waitFor(() => expect(rpcCalls()).toHaveLength(2));
    await screen.findByText(/renovações de 10\/12\/2026 a 10\/03\/2027/);
    // Contrato 09/12/2025 + 12: no dia 09/12 renova hoje; no dia 10/12 a próxima é 09/12/2027 → sai.
    expect(nomesNaLista()).not.toContain("Pessoa da Alfa Dois");
    expect(nomesNaLista()).toContain("Pessoa Fictícia"); // renova 01/03/2027, dentro
    expect(screen.getByText(/Virou o dia/)).toBeTruthy();
    expect(folha().textContent).toContain("Emitido em 10/12/2026");
    expect(folha().textContent).not.toContain("09/12/2026 a");
  });
  it("controle: atalho no mesmo dia mantém a renovação de hoje (borda inicial inclusiva)", async () => {
    executados++;
    vi.setSystemTime(new Date("2026-12-10T02:59:00Z")); // 09/12 23:59 em SP
    await abrir(staffA);
    await screen.findAllByText("Pessoa da Alfa Dois");
    fireEvent.click(screen.getByRole("button", { name: "Renovações dos próximos 3 meses" }));
    expect(rpcCalls()).toHaveLength(1);
    expect(new Set(nomesNaLista())).toEqual(new Set(["Pessoa da Alfa Dois", "Pessoa Fictícia"]));
    expect(screen.getByText(/renovações de 09\/12\/2026 a 09\/03\/2027/)).toBeTruthy();
  });
  it("IMPRIMIR depois da meia-noite relê antes e não imprime a folha do dia anterior", async () => {
    executados++;
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    vi.setSystemTime(new Date("2026-12-10T02:59:00Z"));
    await abrir(staffA);
    await screen.findAllByText("Pessoa Fictícia");
    vi.setSystemTime(new Date("2026-12-10T03:01:00Z"));
    fireEvent.click(screen.getByRole("button", { name: /IMPRIMIR/i }));
    expect(print).not.toHaveBeenCalled();
    await waitFor(() => expect(rpcCalls()).toHaveLength(2));
    await screen.findAllByText("Pessoa Fictícia");
    fireEvent.click(screen.getByRole("button", { name: /IMPRIMIR/i }));
    expect(print).toHaveBeenCalledTimes(1);
    expect(folha().textContent).toContain("Emitido em 10/12/2026");
  });
  it("virada percebida ao voltar para a aba (sem clicar) relê sozinha", async () => {
    executados++;
    vi.setSystemTime(new Date("2026-12-10T02:59:00Z"));
    await abrir(staffA);
    await screen.findAllByText("Pessoa Fictícia");
    vi.setSystemTime(new Date("2026-12-10T03:01:00Z"));
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(rpcCalls()).toHaveLength(2));
    await waitFor(() => expect(folha().textContent).toContain("Emitido em 10/12/2026"));
  });
  it("fim de mês: 30/11 vai até 28/02 (inclui 28/02 e hoje, exclui 01/03 e ontem)", async () => {
    executados++;
    vi.setSystemTime(new Date("2026-11-30T15:00:00Z"));
    orgA().pessoas = [
      {
        user_id: "f1",
        nome: "Renova 28/02",
        equipes: [],
        data_contrato: "2026-02-28",
        prazo_meses: 12,
      },
      {
        user_id: "f2",
        nome: "Renova 01/03",
        equipes: [],
        data_contrato: "2026-03-01",
        prazo_meses: 12,
      },
      {
        user_id: "f3",
        nome: "Renova hoje",
        equipes: [],
        data_contrato: "2025-11-30",
        prazo_meses: 12,
      },
      {
        user_id: "f4",
        nome: "Renovou ontem",
        equipes: [],
        data_contrato: "2025-11-29",
        prazo_meses: 12,
      },
    ];
    await abrir(staffA);
    await screen.findAllByText("Renova 28/02");
    fireEvent.click(screen.getByRole("button", { name: "Renovações dos próximos 3 meses" }));
    expect(screen.getByText(/renovações de 30\/11\/2026 a 28\/02\/2027/)).toBeTruthy();
    expect(nomesNaLista().sort()).toEqual(["Renova 28/02", "Renova hoje"]);
    expect(nomesNaFolha().sort()).toEqual(["Renova 28/02", "Renova hoje"]);
  });

  // ---- 3. Equipe pela identidade (homônimas) ----
  it("equipes homônimas aparecem separadas e o filtro envia o id", async () => {
    executados++;
    await abrir(staffA);
    await screen.findAllByText("Pessoa Fictícia");
    const select = screen.getByLabelText("Equipe") as HTMLSelectElement;
    const ops = Array.from(select.options).map((o) => [o.value, o.textContent]);
    expect(ops).toContainEqual([T_ALFA_1, "Equipe Alfa — líder Líder Um"]);
    expect(ops).toContainEqual([T_ALFA_2, "Equipe Alfa — líder Líder Dois"]);
    fireEvent.change(select, { target: { value: T_ALFA_2 } });
    await waitFor(() => expect(ultima()._equipe).toBe(T_ALFA_2));
    await waitFor(() => expect(nomesNaLista()).toEqual(["Pessoa da Alfa Dois"]));
    expect(nomesNaFolha()).toEqual(["Pessoa da Alfa Dois"]);
    expect(folha().textContent).toContain("Equipe: Equipe Alfa — líder Líder Dois");
  });
  it("homônima 1 inclui seus membros e exclui os da homônima 2", async () => {
    executados++;
    await abrir(staffA);
    await screen.findAllByText("Pessoa Fictícia");
    fireEvent.change(screen.getByLabelText("Equipe"), { target: { value: T_ALFA_1 } });
    await waitFor(() => expect(ultima()._equipe).toBe(T_ALFA_1));
    await waitFor(() =>
      expect(nomesNaLista().sort()).toEqual(["Outra Pessoa Fictícia", "Pessoa Fictícia"]),
    );
    expect(nomesNaFolha().sort()).toEqual(["Outra Pessoa Fictícia", "Pessoa Fictícia"]);
    expect(nomesNaFolha()).not.toContain("Pessoa da Alfa Dois");
  });
  it("pessoa em duas equipes aparece uma vez e casa com qualquer uma", async () => {
    executados++;
    await abrir(staffA);
    await screen.findAllByText("Pessoa Fictícia");
    expect(nomesNaLista().filter((n) => n === "Pessoa Fictícia")).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("Equipe"), { target: { value: T_BETA } });
    await waitFor(() => expect(ultima()._equipe).toBe(T_BETA));
    await waitFor(() => expect(nomesNaLista()).toEqual(["Pessoa Fictícia"]));
    expect(nomesNaFolha()).toEqual(["Pessoa Fictícia"]);
    expect(folha().textContent).toContain("Equipe: Equipe Beta");
    fireEvent.change(screen.getByLabelText("Equipe"), { target: { value: "" } });
    await waitFor(() => expect(ultima()._equipe).toBeNull());
    await waitFor(() => expect(nomesNaLista()).toHaveLength(3));
  });

  // ---- 4. Folha: imobiliária, emissor/papel e filtros efetivos ----
  it("folha com só 'de' mostra intervalo aberto e inclui contrato futuro", async () => {
    executados++;
    orgA().pessoas.push({
      user_id: "a9",
      nome: "Começa no futuro",
      equipes: [],
      data_contrato: "2027-01-15",
      prazo_meses: 12,
    });
    await abrir(staffA);
    await screen.findAllByText("Pessoa Fictícia");
    fireEvent.change(screen.getByLabelText("Entrada — de"), { target: { value: "01012026" } });
    await waitFor(() => expect(nomesNaFolha()).toContain("Começa no futuro"));
    const meta = screen.getByTestId("folha-meta").textContent ?? "";
    expect(meta).toContain("Imobiliária Fictícia A");
    expect(meta).toContain("Entrada: a partir de 01/01/2026 (sem data final)");
    expect(meta).not.toMatch(/a 09\/12\/2026|hoje/);
    expect(meta).toContain("Emitido em 09/12/2026 por Emissor Fictício (Staff)");
    expect(screen.getAllByText("Começa em 15/01").length).toBeGreaterThan(0);
  });
  it("folha com só 'até' declara o limite sem inventar início", async () => {
    executados++;
    await abrir({ userId: "u2", org: A, papeis: { [A]: ["admin"] } });
    await screen.findAllByText("Pessoa Fictícia");
    fireEvent.change(screen.getByLabelText("Entrada — até"), { target: { value: "31122025" } });
    await waitFor(() => expect(ultima()).toMatchObject({ _de: null, _ate: "2025-12-31" }));
    await waitFor(() => expect(nomesNaFolha()).toEqual(["Pessoa da Alfa Dois"]));
    const meta = screen.getByTestId("folha-meta").textContent ?? "";
    expect(meta).toContain("Entrada: até 31/12/2025 (sem data inicial)");
    expect(meta).toContain("(Administrador)");
  });
  it("folha com Sem data de início declara o filtro, sem controles nem contato", async () => {
    executados++;
    await abrir({ userId: "u1", org: A, papeis: { [A]: ["super_admin"] } });
    await screen.findAllByText("Pessoa Fictícia");
    fireEvent.click(screen.getByRole("button", { name: /^Sem data de início \(\d+\)$/ }));
    await waitFor(() => expect(ultima()._so_pendentes).toBe(true));
    await waitFor(() => expect(nomesNaFolha()).toEqual(["Outra Pessoa Fictícia"]));
    const meta = screen.getByTestId("folha-meta").textContent ?? "";
    expect(meta).toContain("Sem data de início");
    expect(meta).toContain("(Administrador principal)");
    expect(within(folha()).queryByRole("button")).toBeNull();
    expect(folha().querySelectorAll("input,select").length).toBe(0);
    expect(folha().textContent).toMatch(/— Contrato pendente/);
    expect(folha().textContent).not.toMatch(/CPF|telefone|e-mail|@/i);
    expect(document.querySelector("[data-contratos-cards]")?.textContent).not.toMatch(
      /CPF|telefone|e-mail|@/i,
    );
  });

  // ---- Estados e impressão ----
  it("vazio oferece Limpar filtros e IMPRIMIR não chama window.print", async () => {
    executados++;
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    orgA().pessoas = [];
    await abrir(staffA);
    await screen.findByText("Nenhum contrato neste período");
    fireEvent.click(screen.getByRole("button", { name: /IMPRIMIR/i }));
    expect(print).not.toHaveBeenCalled();
    expect(screen.getByText("Não há nada para imprimir com este filtro.")).toBeTruthy();
    expect(folha().textContent).toBe("");
    expect(screen.getByRole("button", { name: "Limpar filtros" })).toBeTruthy();
  });
  it("atalho sem renovações no período: aviso e sem impressão", async () => {
    executados++;
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    orgA().pessoas = [{ ...orgA().pessoas[0], data_contrato: "2026-06-01" }]; // renova 01/06/2027
    await abrir(staffA);
    await screen.findAllByText("Pessoa Fictícia");
    fireEvent.click(screen.getByRole("button", { name: "Renovações dos próximos 3 meses" }));
    await screen.findByText("Nenhum contrato neste período");
    fireEvent.click(screen.getByRole("button", { name: /IMPRIMIR/i }));
    expect(print).not.toHaveBeenCalled();
    expect(screen.getByText("Não há nada para imprimir com este filtro.")).toBeTruthy();
  });
  it("erro de leitura não vira vazio e Tentar de novo consulta novamente", async () => {
    executados++;
    state.falha = { status: 500, body: { code: "XX000", message: "erro fictício" } };
    await abrir(staffA);
    await screen.findByText("Não consegui carregar os contratos.");
    expect(screen.queryByText("Nenhum contrato neste período")).toBeNull();
    expect(screen.getByRole("button", { name: /IMPRIMIR/i }).hasAttribute("disabled")).toBe(true);
    state.falha = null;
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findAllByText("Pessoa Fictícia")).not.toHaveLength(0);
  });
  it("resposta incompleta (sem imobiliária/equipes) é erro, nunca lista", async () => {
    executados++;
    state.falha = { status: 200, body: { hoje: "2026-12-09", corretores: [], total_pendentes: 0 } };
    await abrir(staffA);
    await screen.findByText("Não consegui carregar os contratos.");
    expect(screen.queryByText("Nenhum contrato neste período")).toBeNull();
  });
  it("carregando não mostra dados nem permite imprimir", async () => {
    executados++;
    state.pending = true;
    await abrir(staffA);
    expect(screen.getByText("Carregando contratos…")).toBeTruthy();
    expect(screen.queryByText("Pessoa Fictícia")).toBeNull();
    expect(screen.getByRole("button", { name: /IMPRIMIR/i }).hasAttribute("disabled")).toBe(true);
  });
  it("erro ao ler os papéis falha fechado antes de consultar", async () => {
    executados++;
    entrar(staffA);
    await expect(options.beforeLoad(ctx(true))).rejects.toMatchObject({ to: "/dashboard" });
    expect(rpcCalls()).toHaveLength(0);
  });
  it("IMPRIMIR com linhas chama window.print uma vez; oito colunas na folha", async () => {
    executados++;
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    await abrir(staffA);
    await screen.findAllByText("Pessoa Fictícia");
    for (const r of [
      "Nome",
      "Equipe",
      "Data do contrato",
      "Percentual",
      "Prazo final",
      "Prazo",
      "Tempo de casa",
      "Próxima renovação",
    ])
      expect(within(folha()).getAllByText(r).length).toBeGreaterThan(0);
    expect(folha().querySelectorAll("thead th")).toHaveLength(8);
    fireEvent.click(screen.getByRole("button", { name: /IMPRIMIR/i }));
    expect(print).toHaveBeenCalledTimes(1);
    expect(folha().textContent).toContain("01/03/2026");
  });
  it("CSS A4 retrato esconde controles e repete cabeçalho", async () => {
    executados++;
    await abrir(staffA);
    const css = document.querySelector("style[data-contratos-print]")?.textContent;
    expect(css).toMatch(/@page\s*\{[^}]*A4\s+portrait/s);
    expect(css).toMatch(/thead\s*\{\s*display:\s*table-header-group/);
    expect(css).toMatch(/\[data-contratos-page\] > :not\(\[data-contratos-print-sheet\]\)/);
  });
  it("TOTAL reconcilia matriz e comportamentos", () => {
    executados++;
    expect(executados).toBe(TOTAL_ESPERADO);
  });
});
