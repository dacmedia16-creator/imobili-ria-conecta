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
vi.mock("@/lib/minha-carreira", () => ({ periodoAtual: () => ({ hoje: "2026-12-07" }) }));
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

const HOJE = "2026-12-07";
const arg = (c: Call, m: string) => c.chain.filter(([k]) => k === m).map(([, a]) => a);
const writes = () => calls.filter((c) => c.op !== "select");
let ultimoHoje: Record<string, unknown>[] = [];

beforeEach(() => {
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
afterEach(cleanup);

async function montar() {
  render(createElement(GestaoDiaria, { userId: "u-eu" }));
  await screen.findByTestId("gd-botoes");
}

describe("botões +1", () => {
  it("com Meu Plano: 5 botões (Ligação, V1, V2, ACM, Visita com comprador)", async () => {
    await montar();
    const ids = [...screen.getByTestId("gd-botoes").querySelectorAll("button")].map((b) =>
      b.getAttribute("data-testid"),
    );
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
    const ids = [...screen.getByTestId("gd-botoes").querySelectorAll("button")].map((b) =>
      b.getAttribute("data-testid"),
    );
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
    expect(conf).toHaveBeenCalledTimes(1);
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
    const gestao = rota.indexOf('value="gestao"');
    const mais = rota.indexOf('value="mais"');
    expect(gestao).toBeGreaterThan(0);
    expect(mais).toBeGreaterThan(gestao);
  });
  it("nada some: a aba Mais mantém Meu Plano, Metas, Diário completo, captações e oportunidades", () => {
    const mais = rota.slice(rota.indexOf('<TabsContent value="mais"'));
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
