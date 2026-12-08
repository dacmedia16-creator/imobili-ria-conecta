// @vitest-environment jsdom
/**
 * Gestão Diária (t_3fb22707, spec t_b020837b): payload real das chamadas ao Supabase (cliente mockado).
 * +1 = INSERT {tipo, quantidade: 1, dia: hoje} sem user_id/organization_id; desfazer apaga só o último registro
 * próprio de hoje; mês atual vem de meu_diario_contagens; mês anterior lê as próprias linhas paginando de 1000.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";

type Call = { table: string; op: string; chain: [string, unknown[]][] };
const calls: Call[] = [];
let rpcCalls: string[] = [];
let resolver: (
  c: Call,
) => { data: unknown; error: unknown } | Promise<{ data: unknown; error: unknown }>;
let contagensRows: Record<string, unknown>[] = [];

function builder(table: string) {
  const call: Call = { table, op: "select", chain: [] };
  calls.push(call);
  const b: Record<string, unknown> = {};
  for (const m of [
    "select",
    "insert",
    "delete",
    "eq",
    "gte",
    "lte",
    "order",
    "limit",
    "range",
    "in",
  ]) {
    b[m] = (...args: unknown[]) => {
      if (m === "insert" || m === "delete") call.op = m;
      call.chain.push([m, args]);
      return b;
    };
  }
  b.then = (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) =>
    Promise.resolve(resolver(call)).then(ok, ko);
  return b;
}

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (t: string) => builder(t),
    rpc: (n: string) => {
      rpcCalls.push(n);
      return Promise.resolve({
        data: n === "meu_diario_contagens" ? contagensRows : true,
        error: null,
      });
    },
  },
}));
vi.mock("@/lib/meu-plano-2027/modulo", () => ({
  meuPlanoEnabled: () => Promise.resolve(planoLigado),
}));
// periodoAtual REAL (America/Sao_Paulo) sobre um relógio controlado (só Date é falso; timers reais).
vi.mock("@/lib/minha-carreira", async (orig) => ({
  periodoAtual: ((await orig()) as { periodoAtual: () => unknown }).periodoAtual,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...p }: { children: unknown }) =>
    createElement(
      "a",
      { "data-testid": (p as Record<string, string>)["data-testid"] },
      children as never,
    ),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

let planoLigado = true;
import { GestaoDiaria } from "./GestaoDiaria";
import { EXPLICA_GESTAO_DIARIA } from "@/lib/explicacoes-quadros";

const HOJE = "2026-12-07";
const arg = (c: Call, m: string) => c.chain.filter(([k]) => k === m).map(([, a]) => a);
const writes = () => calls.filter((c) => c.op !== "select");
let ultimoHoje: Record<string, unknown>[] = [];

/** Meio-dia de 07/12/2026 em São Paulo. */
const AGORA = new Date("2026-12-07T15:00:00Z");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  calls.length = 0;
  rpcCalls = [];
  planoLigado = true;
  ultimoHoje = [];
  contagensRows = [
    { tipo: "ligacao", hoje: 2, semana: 5, mes: 9 },
    { tipo: "v1", hoje: 0, semana: 1, mes: 3 },
  ];
  toast.success.mockReset();
  toast.error.mockReset();
  resolver = (c) => {
    if (c.op === "insert" || c.op === "delete") return { data: null, error: null };
    if (arg(c, "limit").length) return { data: ultimoHoje, error: null };
    return { data: [], error: null };
  };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function montar() {
  render(createElement(GestaoDiaria, { userId: "u-eu" }));
  await screen.findByTestId("gd-botoes");
}

describe("botões +1", () => {
  it("com Meu Plano: 5 botões (Ligação, V1, V2, ACM, Visita com comprador)", async () => {
    await montar();
    const ids = [
      ...screen.getByTestId("gd-botoes").querySelectorAll('button[data-testid^="gd-mais1-"]'),
    ].map((b) => b.getAttribute("data-testid"));
    expect(ids).toEqual([
      "gd-mais1-ligacao",
      "gd-mais1-v1",
      "gd-mais1-v2",
      "gd-mais1-acm",
      "gd-mais1-visita_comprador",
    ]);
  });

  it("sem Meu Plano: Ligação, Visita, ACM (botoesDiario(false))", async () => {
    planoLigado = false;
    await montar();
    const ids = [
      ...screen.getByTestId("gd-botoes").querySelectorAll('button[data-testid^="gd-mais1-"]'),
    ].map((b) => b.getAttribute("data-testid"));
    expect(ids).toEqual(["gd-mais1-ligacao", "gd-mais1-visita", "gd-mais1-acm"]);
  });

  it("+1 insere exatamente {tipo, quantidade:1, dia: hoje} (sem user_id/organization_id)", async () => {
    await montar();
    fireEvent.click(screen.getByTestId("gd-mais1-v2"));
    await waitFor(() => expect(writes()).toHaveLength(1));
    const w = writes()[0];
    expect(w.table).toBe("carreira_diario");
    expect(w.op).toBe("insert");
    expect(arg(w, "insert")[0][0]).toStrictEqual({ tipo: "v2", quantidade: 1, dia: HOJE });
    expect(Object.keys(arg(w, "insert")[0][0] as object)).not.toContain("user_id");
    expect(Object.keys(arg(w, "insert")[0][0] as object)).not.toContain("organization_id");
  });

  it("dois toques rápidos geram um insert por vez", async () => {
    let solta: (v: { data: null; error: null }) => void = () => {};
    let soltou = false;
    resolver = (c) => {
      if (c.op === "insert")
        return new Promise((r) => {
          solta = r;
          soltou = true;
        });
      if (arg(c, "limit").length) return { data: [], error: null };
      return { data: [], error: null };
    };
    await montar();
    fireEvent.click(screen.getByTestId("gd-mais1-ligacao"));
    fireEvent.click(screen.getByTestId("gd-mais1-ligacao"));
    fireEvent.click(screen.getByTestId("gd-mais1-acm"));
    expect(writes()).toHaveLength(1);
    // o await do componente pede o resultado num microtask: espera o insert ficar pendente antes de soltar
    await waitFor(() => expect(soltou).toBe(true));
    solta({ data: null, error: null });
    await waitFor(() =>
      expect((screen.getByTestId("gd-mais1-ligacao") as HTMLButtonElement).disabled).toBe(false),
    );
    expect(writes()).toHaveLength(1);
  });

  it("erro do banco mostra mensagem e não altera o total", async () => {
    resolver = (c) => {
      if (c.op === "insert") return { data: null, error: { message: "Sem permissão" } };
      return { data: [], error: null };
    };
    await montar();
    expect(screen.getByTestId("gd-mes-ligacao").textContent).toBe("9");
    fireEvent.click(screen.getByTestId("gd-mais1-ligacao"));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.getByTestId("gd-mes-ligacao").textContent).toBe("9");
    expect(rpcCalls.filter((n) => n === "meu_diario_contagens")).toHaveLength(1);
  });
});

describe('ícones "i" (t_66cc6ab7)', () => {
  const TIPOS = ["ligacao", "v1", "v2", "acm", "visita_comprador"] as const;

  it('card tem o "i" geral e o do Mês, com os textos de EXPLICA_GESTAO_DIARIA', async () => {
    await montar();
    const card = screen.getByTestId("gestao-diaria");
    const geral = screen.getByRole("button", { name: "Como usar a Gestão Diária" });
    expect(card.contains(geral)).toBe(true);
    expect(screen.getByText(EXPLICA_GESTAO_DIARIA.geral)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sobre o filtro de mês" })).toBeTruthy();
    expect(screen.getByText(EXPLICA_GESTAO_DIARIA.mes)).toBeTruthy();
  });

  it('cada um dos 5 botões tem seu "i", fora do botão +1 (nunca botão dentro de botão)', async () => {
    await montar();
    for (const t of TIPOS) {
      const celula = screen.getByTestId(`gd-celula-${t}`);
      const mais1 = screen.getByTestId(`gd-mais1-${t}`);
      const info = celula.querySelector('button[aria-label^="O que é"]') as HTMLElement;
      expect(info).toBeTruthy();
      expect(mais1.contains(info)).toBe(false);
      expect(mais1.querySelector("button")).toBeNull();
      const tip = document.getElementById(info.getAttribute("aria-describedby")!);
      expect(tip?.textContent).toBe(EXPLICA_GESTAO_DIARIA.botoes[t]);
    }
  });

  it('tocar no "i" abre a explicação e NÃO lança +1 (nenhum insert)', async () => {
    await montar();
    for (const t of TIPOS) {
      const info = screen
        .getByTestId(`gd-celula-${t}`)
        .querySelector('button[aria-label^="O que é"]') as HTMLElement;
      fireEvent.pointerDown(info);
      fireEvent.touchStart(info);
      fireEvent.click(info);
      expect(info.getAttribute("aria-expanded")).toBe("true");
    }
    fireEvent.click(screen.getByRole("button", { name: "Como usar a Gestão Diária" }));
    await new Promise((r) => setTimeout(r, 50));
    expect(writes()).toHaveLength(0);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('sem Meu Plano: Ligação, Visita (texto da visita antiga) e ACM têm "i"', async () => {
    planoLigado = false;
    await montar();
    for (const t of ["ligacao", "visita", "acm"] as const) {
      const info = screen
        .getByTestId(`gd-celula-${t}`)
        .querySelector('button[aria-label^="O que é"]') as HTMLElement;
      const tip = document.getElementById(info.getAttribute("aria-describedby")!);
      expect(tip?.textContent).toBe(EXPLICA_GESTAO_DIARIA.botoes[t]);
    }
    expect(EXPLICA_GESTAO_DIARIA.botoes.visita).toBe(
      "Cada visita feita (com proprietário ou comprador). Toque +1 depois de cada visita.",
    );
  });

  it("os textos ficam centralizados em explicacoes-quadros (não escritos na tela)", () => {
    const src = readFileSync("src/components/minha-carreira/GestaoDiaria.tsx", "utf8");
    expect(src).toContain('from "@/lib/explicacoes-quadros"');
    expect(src).not.toContain("Análise Comparativa de Mercado: o estudo");
  });
});

describe("desfazer último toque", () => {
  it("sem registro hoje: desabilitado", async () => {
    await montar();
    expect((screen.getByTestId("gd-desfazer") as HTMLButtonElement).disabled).toBe(true);
    expect(writes()).toHaveLength(0);
  });

  it("busca só o próprio de hoje (mais recente) e apaga só essa linha", async () => {
    ultimoHoje = [{ id: "r-9", tipo: "acm", quantidade: 1, created_at: "2026-12-07T17:32:00Z" }];
    await montar();
    const busca = calls.find((c) => c.table === "carreira_diario" && arg(c, "limit").length)!;
    expect(arg(busca, "eq")).toEqual([
      ["user_id", "u-eu"],
      ["dia", HOJE],
    ]);
    expect(arg(busca, "order")).toEqual([["created_at", { ascending: false }]]);
    expect(arg(busca, "limit")).toEqual([[1]]);
    const btn = screen.getByTestId("gd-desfazer") as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    expect(btn.textContent).toContain("ACM");
    expect(btn.textContent).toContain("14:32");
    fireEvent.click(btn);
    await waitFor(() => expect(writes()).toHaveLength(1));
    const d = writes()[0];
    expect(d.op).toBe("delete");
    expect(d.table).toBe("carreira_diario");
    expect(arg(d, "eq")).toEqual([
      ["id", "r-9"],
      ["user_id", "u-eu"],
      ["dia", HOJE],
    ]);
    expect(arg(d, "in")).toEqual([]);
  });

  it("quantidade > 1 (veio do Diário completo) pede confirmação; cancelar não apaga", async () => {
    ultimoHoje = [
      { id: "r-5", tipo: "ligacao", quantidade: 4, created_at: "2026-12-07T12:00:00Z" },
    ];
    const conf = vi.spyOn(window, "confirm").mockReturnValue(false);
    await montar();
    fireEvent.click(screen.getByTestId("gd-desfazer"));
    // A confirmação vem depois de revalidar o último registro de hoje no banco.
    await waitFor(() => expect(conf).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect((screen.getByTestId("gd-desfazer") as HTMLButtonElement).disabled).toBe(false),
    );
    expect(writes()).toHaveLength(0);
    conf.mockReturnValue(true);
    fireEvent.click(screen.getByTestId("gd-desfazer"));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(arg(writes()[0], "eq")[0]).toEqual(["id", "r-5"]);
    conf.mockRestore();
  });
});

describe("filtro por mês", () => {
  it("mês atual (padrão) usa o 'mes' de meu_diario_contagens, sem ler a tabela por mês", async () => {
    await montar();
    expect((screen.getByTestId("gd-mes") as HTMLSelectElement).value).toBe("2026-12");
    expect(screen.getByTestId("gd-mes").querySelectorAll("option")).toHaveLength(13);
    expect(screen.getByTestId("gd-mes-ligacao").textContent).toBe("9");
    expect(calls.some((c) => arg(c, "range").length)).toBe(false);
    expect(screen.queryByTestId("gd-so-leitura")).toBeNull();
  });

  it("mês anterior: gte/lte do mês, pagina além de 1000 linhas (2300) e soma certo", async () => {
    const TOTAL = 2300;
    resolver = (c) => {
      const r = arg(c, "range")[0] as [number, number] | undefined;
      if (r) {
        const n = Math.max(0, Math.min(TOTAL, r[1] + 1) - r[0]);
        return {
          data: Array.from({ length: n }, (_, i) => ({
            tipo: (r[0] + i) % 2 ? "v1" : "ligacao",
            quantidade: 1,
          })),
          error: null,
        };
      }
      return { data: [], error: null };
    };
    await montar();
    fireEvent.change(screen.getByTestId("gd-mes"), { target: { value: "2026-11" } });
    await waitFor(() => expect(screen.getByTestId("gd-mes-ligacao").textContent).toBe("1150"));
    expect(screen.getByTestId("gd-mes-v1").textContent).toBe("1150");
    const pags = calls.filter((c) => arg(c, "range").length);
    expect(pags.map((c) => arg(c, "range")[0])).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
    for (const p of pags) {
      expect(arg(p, "eq")).toEqual([["user_id", "u-eu"]]);
      expect(arg(p, "gte")).toEqual([["dia", "2026-11-01"]]);
      expect(arg(p, "lte")).toEqual([["dia", "2026-11-30"]]);
      expect(arg(p, "select")).toEqual([["tipo,quantidade"]]);
    }
    expect(screen.getByTestId("gd-so-leitura")).toBeTruthy();
    // Hoje e semana continuam os de hoje.
    const linha = screen.getByTestId("gd-contagens").querySelector('tr[data-tipo="ligacao"]')!;
    expect(linha.textContent).toContain("2");
    // Em mês anterior, o +1 continua lançando HOJE.
    fireEvent.click(screen.getByTestId("gd-mais1-ligacao"));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(arg(writes()[0], "insert")[0][0]).toStrictEqual({
      tipo: "ligacao",
      quantidade: 1,
      dia: HOJE,
    });
  });
});

describe("rota Minha carreira", () => {
  const rota = readFileSync("src/routes/_authenticated/minha-carreira.tsx", "utf8");
  it("Gestão Diária é a 1ª subaba e o ?aba= passa por abaCarreira (padrão gestao)", () => {
    expect(rota).toMatch(/validateSearch:[\s\S]*aba: abaCarreira\(s\.aba\)/);
    const gestao = rota.indexOf('<TabsContent value="gestao"');
    const semana = rota.indexOf('<TabsContent value="semana"');
    expect(gestao).toBeGreaterThan(0);
    expect(semana).toBeGreaterThan(gestao);
  });
  it("nada some: as subabas mantêm Meu Plano, Metas, Diário completo, captações e oportunidades", () => {
    // PR B (t_15372fcf): o conteúdo da antiga aba "Mais" foi repartido nas subabas, depois da Gestão Diária.
    const mais = rota.slice(rota.indexOf('<TabsContent value="semana"'));
    for (const bloco of [
      "<MeuPlanoCartao",
      "<PainelMetasCorretor",
      "<MeuDinheiro",
      "<Conquistas",
      "<Diario",
      "Minhas captações",
      "Oportunidades para mim",
      "O que fazer hoje",
    ])
      expect(mais).toContain(bloco);
  });
});

describe("virada do dia/mês de São Paulo com a aba aberta (devolução 1, item 2)", () => {
  const selecionar = () =>
    calls.filter((c) => c.table === "carreira_diario" && arg(c, "limit").length);

  it("aberta às 23:59 de 07/12, +1 às 00:00:30 de 08/12 grava 08/12 e as contagens recarregam", async () => {
    vi.setSystemTime(new Date("2026-12-08T02:59:00Z")); // 23:59 de 07/12 em SP
    await montar();
    expect(arg(selecionar()[0], "eq")).toContainEqual(["dia", "2026-12-07"]);
    vi.setSystemTime(new Date("2026-12-08T03:00:30Z")); // 00:00:30 de 08/12 em SP
    fireEvent.click(screen.getByTestId("gd-mais1-ligacao"));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(arg(writes()[0], "insert")[0][0]).toStrictEqual({
      tipo: "ligacao",
      quantidade: 1,
      dia: "2026-12-08",
    });
    // Recarregou o último próprio do dia NOVO.
    await waitFor(() =>
      expect(selecionar().some((c) => arg(c, "eq").some((e) => e[1] === "2026-12-08"))).toBe(true),
    );
  });

  it("registro mostrado é de ontem: o desfazer não apaga nada depois da meia-noite", async () => {
    vi.setSystemTime(new Date("2026-12-08T02:50:00Z")); // 23:50 de 07/12 em SP
    ultimoHoje = [{ id: "r-ontem", tipo: "v1", quantidade: 1, created_at: "2026-12-08T02:49:00Z" }];
    await montar();
    expect((screen.getByTestId("gd-desfazer") as HTMLButtonElement).disabled).toBe(false);
    vi.setSystemTime(new Date("2026-12-08T03:01:00Z")); // 00:01 de 08/12 em SP
    fireEvent.click(screen.getByTestId("gd-desfazer"));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(writes()).toHaveLength(0);
    expect(calls.some((c) => c.op === "delete")).toBe(false);
  });

  it("último registro mudou entre a tela e o toque: não apaga outra linha", async () => {
    ultimoHoje = [{ id: "r-1", tipo: "acm", quantidade: 1, created_at: "2026-12-07T14:00:00Z" }];
    await montar();
    // Outro aparelho lançou depois: o último de hoje agora é r-2.
    ultimoHoje = [{ id: "r-2", tipo: "v2", quantidade: 1, created_at: "2026-12-07T14:59:00Z" }];
    fireEvent.click(screen.getByTestId("gd-desfazer"));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(writes()).toHaveLength(0);
    await waitFor(() => expect(screen.getByTestId("gd-desfazer").textContent).toContain("V2"));
  });

  it("virada de mês sem remontar (30/11 → 01/12): seletor ganha o mês novo, +1 grava 01/12", async () => {
    vi.setSystemTime(new Date("2026-12-01T02:58:00Z")); // 23:58 de 30/11 em SP
    await montar();
    const sel = () => screen.getByTestId("gd-mes") as HTMLSelectElement;
    expect(sel().value).toBe("2026-11");
    expect(sel().querySelectorAll("option")[0].value).toBe("2026-11");
    vi.setSystemTime(new Date("2026-12-01T03:00:10Z")); // 00:00:10 de 01/12 em SP
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(sel().value).toBe("2026-12"));
    expect(sel().querySelectorAll("option")).toHaveLength(13);
    expect(sel().querySelectorAll("option")[0].value).toBe("2026-12");
    expect(sel().querySelectorAll("option")[12].value).toBe("2025-12");
    expect(screen.queryByTestId("gd-so-leitura")).toBeNull();
    fireEvent.click(screen.getByTestId("gd-mais1-acm"));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(arg(writes()[0], "insert")[0][0]).toStrictEqual({
      tipo: "acm",
      quantidade: 1,
      dia: "2026-12-01",
    });
  });

  it("virada de ano (31/12 → 01/01): +1 grava 2027-01-01", async () => {
    vi.setSystemTime(new Date("2027-01-01T02:59:30Z")); // 23:59:30 de 31/12/2026 em SP
    await montar();
    vi.setSystemTime(new Date("2027-01-01T03:00:05Z"));
    fireEvent.click(screen.getByTestId("gd-mais1-v1"));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect((arg(writes()[0], "insert")[0][0] as { dia: string }).dia).toBe("2027-01-01");
  });
});

describe("desfazer atravessando a meia-noite (devolução 2, item 2)", () => {
  const deletes = () => calls.filter((c) => c.op === "delete");

  it("confirmação aberta às 23:59 e aceita depois de 00:00: nenhum DELETE", async () => {
    vi.setSystemTime(new Date("2026-12-08T02:59:00Z")); // 23:59 de 07/12 em SP
    ultimoHoje = [
      { id: "r-3", tipo: "ligacao", quantidade: 3, created_at: "2026-12-08T02:58:00Z" },
    ];
    await montar();
    const confirmar = vi.spyOn(window, "confirm").mockImplementation(() => {
      vi.setSystemTime(new Date("2026-12-08T03:00:20Z")); // aceitou às 00:00:20 de 08/12
      return true;
    });
    fireEvent.click(screen.getByTestId("gd-desfazer"));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(confirmar).toHaveBeenCalledTimes(1);
    expect(deletes()).toHaveLength(0);
    confirmar.mockRestore();
  });

  it("consulta do último pendente que atravessa 00:00: nenhum DELETE", async () => {
    vi.setSystemTime(new Date("2026-12-08T02:59:30Z")); // 23:59:30 de 07/12 em SP
    ultimoHoje = [{ id: "r-1", tipo: "v1", quantidade: 1, created_at: "2026-12-08T02:59:00Z" }];
    await montar();
    const base = resolver;
    resolver = (c) => {
      // A releitura do último volta só depois da meia-noite.
      if (arg(c, "limit").length) vi.setSystemTime(new Date("2026-12-08T03:00:40Z"));
      return base(c);
    };
    fireEvent.click(screen.getByTestId("gd-desfazer"));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(deletes()).toHaveLength(0);
  });

  it("controle no mesmo dia: confirma e apaga só a linha própria apresentada (id + user_id + dia)", async () => {
    ultimoHoje = [{ id: "r-9", tipo: "acm", quantidade: 2, created_at: "2026-12-07T14:00:00Z" }];
    await montar();
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByTestId("gd-desfazer"));
    await waitFor(() => expect(deletes()).toHaveLength(1));
    expect(arg(deletes()[0], "eq")).toStrictEqual([
      ["id", "r-9"],
      ["user_id", "u-eu"],
      ["dia", HOJE],
    ]);
    confirmar.mockRestore();
  });
});

describe("mês que sai da janela de 12 meses (devolução 2, item 3)", () => {
  const sel = () => screen.getByTestId("gd-mes") as HTMLSelectElement;
  const leiturasMes = () => calls.filter((c) => arg(c, "range").length);

  it("dez/2025 escolhido em dez/2026; virou para jan/2027: seletor, título, consulta e total no mês atual", async () => {
    vi.setSystemTime(new Date("2027-01-01T02:59:00Z")); // 23:59 de 31/12/2026 em SP
    await montar();
    fireEvent.change(sel(), { target: { value: "2025-12" } });
    await waitFor(() => expect(sel().value).toBe("2025-12"));
    await waitFor(() => expect(leiturasMes().length).toBeGreaterThan(0));
    vi.setSystemTime(new Date("2027-01-01T03:00:30Z")); // 00:00:30 de 01/01/2027
    const antes = leiturasMes().length;
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(sel().querySelectorAll("option")[0].value).toBe("2027-01"));
    expect([...sel().querySelectorAll("option")].map((o) => o.value)).not.toContain("2025-12");
    expect(sel().value).toBe("2027-01");
    expect(screen.getByTestId("gd-contagens").textContent).toContain("janeiro de 2027");
    expect(screen.queryByTestId("gd-so-leitura")).toBeNull();
    // Mês atual vem de meu_diario_contagens: nenhuma leitura nova do mês expirado.
    expect(leiturasMes().length).toBe(antes);
    expect(screen.getByTestId("gd-mes-ligacao").textContent).toBe("9");
  });

  it("mês anterior ainda válido (jun/2026) é preservado na virada do ano", async () => {
    vi.setSystemTime(new Date("2027-01-01T02:59:00Z"));
    await montar();
    fireEvent.change(sel(), { target: { value: "2026-06" } });
    await waitFor(() => expect(sel().value).toBe("2026-06"));
    vi.setSystemTime(new Date("2027-01-01T03:00:30Z"));
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(sel().querySelectorAll("option")[0].value).toBe("2027-01"));
    expect(sel().value).toBe("2026-06");
    expect(screen.getByTestId("gd-contagens").textContent).toContain("junho de 2026");
    expect(screen.getByTestId("gd-so-leitura")).toBeTruthy();
    const ult = leiturasMes().at(-1)!;
    expect(arg(ult, "gte")[0]).toStrictEqual(["dia", "2026-06-01"]);
    expect(arg(ult, "lte")[0]).toStrictEqual(["dia", "2026-06-30"]);
  });
});

describe("mês anterior: falha de leitura não vira zero (devolução 1, item 3)", () => {
  it("falha na 2ª página: células 'indisponível', nunca 0; Tentar de novo recupera", async () => {
    let falhar = true;
    resolver = (c) => {
      const r = arg(c, "range")[0] as [number, number] | undefined;
      if (r) {
        if (r[0] === 1000 && falhar) return { data: null, error: { message: "timeout" } };
        const n = r[0] === 0 ? 1000 : 5;
        return {
          data: Array.from({ length: n }, () => ({ tipo: "ligacao", quantidade: 1 })),
          error: null,
        };
      }
      return { data: [], error: null };
    };
    await montar();
    fireEvent.change(screen.getByTestId("gd-mes"), { target: { value: "2026-11" } });
    await screen.findByTestId("gd-erro-mes");
    for (const t of ["ligacao", "v1", "v2"])
      expect(screen.getByTestId(`gd-mes-${t}`).textContent).toBe("indisponível");
    falhar = false;
    fireEvent.click(screen.getByTestId("gd-mes-tentar"));
    await waitFor(() => expect(screen.getByTestId("gd-mes-ligacao").textContent).toBe("1005"));
    expect(screen.getByTestId("gd-mes-v1").textContent).toBe("0");
    expect(screen.queryByTestId("gd-erro-mes")).toBeNull();
  });

  it("mês realmente vazio: zero de verdade, sem alerta", async () => {
    await montar();
    fireEvent.change(screen.getByTestId("gd-mes"), { target: { value: "2026-10" } });
    await waitFor(() => expect(screen.getByTestId("gd-mes-ligacao").textContent).toBe("0"));
    expect(screen.queryByTestId("gd-erro-mes")).toBeNull();
    expect(screen.getByTestId("gd-mes-v1").textContent).toBe("0");
  });
});
