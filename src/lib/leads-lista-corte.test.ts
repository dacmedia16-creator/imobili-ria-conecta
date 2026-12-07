import { beforeEach, describe, expect, it, vi } from "vitest";

// t_e203fd2f (Denis 07/12, tópico 6238): "por que os leads que eu mandei para a Tereza não aparecem aqui?"
// O Painel pegava só os 500 leads mais novos por data de criação e só depois filtrava Venda e responsável no
// navegador. Os 22 leads antigos (criados set/out) distribuídos agora para a Tereza ficavam fora do corte.
// Dublê do banco no formato do PostgREST: respeita eq/is/or/order/range/limit e, como o Supabase, devolve no
// máximo 1000 linhas por pedido (max-rows).
const MAX_ROWS = 1000;
const st = vi.hoisted(() => ({ linhas: [] as Record<string, unknown>[], pedidos: 0 }));

vi.mock("@/integrations/supabase/client", () => {
  const consulta = () => {
    const filtros: ((l: Record<string, unknown>) => boolean)[] = [];
    const ordens: { col: string; asc: boolean; nullsFirst: boolean }[] = [];
    let ini = 0;
    let fim = Number.POSITIVE_INFINITY;
    const executar = () => {
      st.pedidos++;
      const lin = st.linhas.filter((l) => filtros.every((f) => f(l)));
      lin.sort((a, b) => {
        for (const o of ordens) {
          const va = a[o.col] as string | null;
          const vb = b[o.col] as string | null;
          if (va === vb) continue;
          if (va === null || va === undefined) return o.nullsFirst ? -1 : 1;
          if (vb === null || vb === undefined) return o.nullsFirst ? 1 : -1;
          return (va < vb ? -1 : 1) * (o.asc ? 1 : -1);
        }
        return 0;
      });
      const qtd = Math.min(fim - ini + 1, MAX_ROWS);
      return { data: lin.slice(ini, ini + qtd), error: null };
    };
    const q: Record<string, unknown> = {
      select: () => q,
      eq: (c: string, v: unknown) => (filtros.push((l) => l[c] === v), q),
      is: (c: string, v: unknown) => (filtros.push((l) => (l[c] ?? null) === v), q),
      not: (c: string, _op: string, v: unknown) => (filtros.push((l) => (l[c] ?? null) !== v), q),
      order: (col: string, o?: { ascending?: boolean; nullsFirst?: boolean }) => {
        const asc = o?.ascending ?? true;
        ordens.push({ col, asc, nullsFirst: o?.nullsFirst ?? !asc });
        return q;
      },
      limit: (n: number) => ((fim = ini + n - 1), q),
      range: (a: number, b: number) => ((ini = a), (fim = b), q),
      then: (ok: (r: unknown) => unknown, erro?: (e: unknown) => unknown) =>
        Promise.resolve(executar()).then(ok, erro),
    };
    return q;
  };
  return {
    supabase: {
      from: () => consulta(),
      rpc: async () => ({ data: [], error: null }),
      auth: { getSession: async () => ({ data: { session: null } }) },
    },
  };
});

import { listarLeads } from "./leads-db";
import { filtrarLeads, FILTRO_VAZIO, LIMITE_LISTA_LEADS } from "./leads";
import { filtrarPorTransacao } from "./leads-transacao";

const TEREZA = "u-tereza";
const iso = (d: Date) => d.toISOString();
const base = new Date("2026-12-07T03:00:00Z").getTime();
const HORA = 3_600_000;

function lead(i: number, o: Partial<Record<string, unknown>> = {}) {
  return {
    id: `l${String(i).padStart(5, "0")}`,
    nome: `Lead ficticio ${i}`,
    origem: "manual",
    etapa: "novo",
    responsavel_id: `u-${i % 51}`,
    // i = 0 é o mais novo; cada lead 1 hora mais antigo que o anterior
    created_at: iso(new Date(base - i * HORA)),
    updated_at: iso(new Date(base - i * HORA)),
    atribuido_em: iso(new Date(base - i * HORA)),
    no_banco_desde: null,
    arquivado_em: null,
    portal_transacao: i % 7 < 3 ? "venda" : "aluguel",
    ...o,
  };
}

/** Caso real da Única (07/12): 981 leads; os 22 da Tereza entre os MAIS ANTIGOS (melhor = 837), distribuídos hoje. */
function casoTereza(total = 981) {
  const linhas = Array.from({ length: total }, (_, i) => lead(i));
  for (let k = 0; k < 22; k++) {
    const pos = total - 144 + k * 6;
    linhas[pos] = lead(pos, {
      responsavel_id: TEREZA,
      portal_transacao: "venda",
      atribuido_em: iso(new Date(base - k * 60_000)), // distribuído agora pela Reativação
    });
  }
  return linhas;
}

beforeEach(() => {
  st.pedidos = 0;
});

describe("Painel de leads: lead antigo atribuído agora aparece (t_e203fd2f)", () => {
  it("filtro Venda + responsável Tereza mostra os 22 leads distribuídos hoje", async () => {
    st.linhas = casoTereza();
    const lista = await listarLeads();
    const tela = filtrarLeads(filtrarPorTransacao(lista, "venda"), {
      ...FILTRO_VAZIO,
      responsavel: TEREZA,
    });
    expect(tela).toHaveLength(22);
  });

  it('aba "Leads da equipe" em Venda bate com o total de venda no banco', async () => {
    st.linhas = casoTereza();
    const lista = await listarLeads();
    const vendaNoBanco = st.linhas.filter((l) => l.portal_transacao !== "aluguel").length;
    expect(filtrarPorTransacao(lista, "venda")).toHaveLength(vendaNoBanco);
    expect(lista).toHaveLength(st.linhas.length);
    expect(new Set(lista.map((l) => l.id)).size).toBe(lista.length);
  });

  it("acima do teto, entram primeiro os de movimento mais recente (atribuição conta, não só a criação)", async () => {
    st.linhas = casoTereza(LIMITE_LISTA_LEADS + 900);
    const lista = await listarLeads();
    expect(lista).toHaveLength(LIMITE_LISTA_LEADS);
    expect(lista.filter((l) => l.responsavel_id === TEREZA)).toHaveLength(22);
    // e o mais novo por criação continua na lista
    expect(lista.some((l) => l.id === "l00000")).toBe(true);
  });

  it("até 1000 leads continua sendo um pedido só", async () => {
    st.linhas = Array.from({ length: 300 }, (_, i) => lead(i));
    await listarLeads();
    expect(st.pedidos).toBe(1);
  });
});
