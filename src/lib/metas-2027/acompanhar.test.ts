/**
 * Metas 2027 · Acompanhar — F2 (SPEC t_b487d1eb §5 e §10 F2). TOTAL ESPERADO = 20 (C1–C20, um `it` por caso).
 * Função pura: as células "não vê" da matriz (§8) não se aplicam aqui; ficam nas fatias F1 (banco) e F3/F4 (rota).
 * Dados fictícios.
 */
import { describe, expect, it } from "vitest";
import {
  acompanharGrupo,
  acompanharPessoa,
  buscarPorNome,
  farolAcompanhar,
  fracaoEsperada,
  ordenarTodos,
  ORDEM_CARTOES,
  type AndamentoPessoa,
  type PessoaAcompanhar,
} from "./acompanhar";
import type { RealizadoRpc } from "./painel-gestor";
import { planoComSelo } from "./consolidado";
import {
  avaliarIndicador,
  INDICADORES,
  posicaoNoAno,
  somaMeses,
  type MetaPlano,
  type Valores,
} from "./regra";
import { planoVigente } from "@/lib/meu-plano-2027/vigencia";

// Curva NÃO linear: jan–jun 1/12 da metade fraca, jul–dez forte. Comissão 120 mil = 6×5 mil + 6×15 mil.
const curva = (fraco: number, forte: number): number[] => [
  ...Array(6).fill(fraco),
  ...Array(6).fill(forte),
];
function meta(ano: Valores, meses?: Partial<Record<keyof Valores, number[]>>): MetaPlano {
  const m: Valores[] = Array.from({ length: 12 }, (_, i) => {
    const v = {} as Valores;
    for (const k of INDICADORES) {
      const a = ano[k];
      v[k] = a == null ? null : (meses?.[k]?.[i] ?? a / 12);
    }
    return v;
  });
  const diverge = Object.fromEntries(INDICADORES.map((k) => [k, false])) as MetaPlano["diverge"];
  return { ano, meses: m, diverge };
}
const ORIG = meta(
  { comissao: 120000, captacoes: 24, vendas: 24, vgv: 4800000 },
  { comissao: curva(5000, 15000) },
);

const pessoa = (p: Partial<PessoaAcompanhar> & { userId: string }): PessoaAcompanhar => ({
  nome: p.userId.toUpperCase(),
  teamId: "t1",
  original: null,
  ajuste: null,
  ...p,
});
const SEM_REAL: RealizadoRpc = { captacoes_ligadas: true, vendas: [], captacoes: [] };
const venda = (
  sale: string,
  user: string,
  em: string,
  comissao: number,
  vgv: number,
  lados = 1,
) => ({
  sale_id: sale,
  user_id: user,
  venda_em: em,
  comissao,
  vgv,
  lados,
});
const andamento = (...xs: AndamentoPessoa[]) => new Map(xs.map((x) => [x.user_id, x]));
const NADA = andamento();
const JUN30 = "2027-06-30";
// Corte pelo dia civil de São Paulo (UTC−3): em 15/06, 16/06 02:59:59Z (= 15/06 23:59:59 em SP) entra;
// 16/06 03:00:00Z (= 16/06 00:00 em SP) fica fora. Rodar também com TZ=UTC (o host não muda o corte).
const JUN15 = "2027-06-15";
const ULTIMO_SEG_15 = "2027-06-16T02:59:59Z";
const PRIMEIRO_SEG_16 = "2027-06-16T03:00:00Z";

describe("Acompanhar — meta usada (ajuste × original)", () => {
  it("C1 meta = ajuste da imobiliária", () => {
    const r = acompanharPessoa(
      pessoa({ userId: "a", original: ORIG, ajuste: { comissao: 200000 } }),
      SEM_REAL,
      NADA,
      JUN30,
    );
    expect(r.cartoes.comissao.meta).toBe(200000);
    expect(r.cartoes.comissao.ajustado).toBe(true);
    expect(r.ajustado).toBe(true);
  });

  it("C2 sem ajuste (NULL) herda a meta original", () => {
    const r = acompanharPessoa(
      pessoa({ userId: "a", original: ORIG, ajuste: { comissao: null } }),
      SEM_REAL,
      NADA,
      JUN30,
    );
    expect(r.cartoes.comissao.meta).toBe(120000);
    expect(r.cartoes.comissao.ajustado).toBe(false);
    expect(r.cartoes.vgv.meta).toBe(4800000);
    expect(r.ajustado).toBe(false);
  });

  it("C3 a meta original aparece junto, mesmo com ajuste", () => {
    const r = acompanharPessoa(
      pessoa({ userId: "a", original: ORIG, ajuste: { comissao: 200000, vendas: 30 } }),
      SEM_REAL,
      NADA,
      JUN30,
    );
    expect(r.cartoes.comissao).toMatchObject({ meta: 200000, original: 120000 });
    expect(r.cartoes.vendas).toMatchObject({ meta: 30, original: 24 });
    expect(r.cartoes.captacoes).toMatchObject({ meta: 24, original: 24, ajustado: false });
  });

  it("C4 sem meta nenhuma (sem original e sem ajuste) = sem_meta, farol ⚪", () => {
    const r = acompanharPessoa(
      pessoa({ userId: "a" }),
      { ...SEM_REAL, vendas: [venda("s1", "a", "2027-03-10", 9000, 300000)] },
      NADA,
      JUN30,
    );
    expect(r.semMeta).toBe(true);
    for (const k of ORDEM_CARTOES) {
      expect(r.cartoes[k].situacao).toBe("sem_meta");
      expect(r.cartoes[k].pctConcluido).toBeNull();
      expect(r.cartoes[k].farol).toBe("sem_meta");
    }
    expect(r.cartoes.comissao.concluido).toBe(9000);
    expect(r.farol).toBe("sem_meta");
  });
});

describe("Acompanhar — ritmo (P3)", () => {
  it("C5 ritmo da ajustada segue a curva do plano original", () => {
    // 30/06: original esperava 30 mil de 120 mil (25%, não 50% linear). Ajuste 200 mil → esperado 50 mil.
    expect(fracaoEsperada(ORIG, "comissao", JUN30)).toBe(0.25);
    const r = acompanharPessoa(
      pessoa({ userId: "a", original: ORIG, ajuste: { comissao: 200000 } }),
      { ...SEM_REAL, vendas: [venda("s1", "a", "2027-05-02", 50000, 1)] },
      NADA,
      JUN30,
    );
    expect(r.cartoes.comissao.esperado).toBe(50000);
    expect(r.cartoes.comissao.ritmo).toBe(0.25);
    expect(r.cartoes.comissao.pctEsperado).toBe(1);

    // Plano OFICIAL real (planoComSelo): 1 CRE no ano → meses arredondados (0,08 × 12 = 0,96 ≠ 1). Denominador =
    // meta anual oficial (1), não a soma dos meses: em 30/06 a original esperava 0,48 → ajuste 100 espera 48.
    const oficial = planoComSelo({
      metaOficial: { meta_comissao: 120000, meta_captacoes: 1, meta_vendas: 12, meta_vgv: 1200000 },
      metaOficialEm: "2026-12-10",
    });
    expect(oficial.selo).toBe("conta_falta_assinar");
    const orig = oficial.meta!;
    expect(orig.ano.captacoes).toBe(1);
    expect(somaMeses(orig.meses, "captacoes", 12)).not.toBe(1);
    const canon = avaliarIndicador(orig, "captacoes", [], posicaoNoAno(JUN30)).esperado!;
    expect(canon).toBeCloseTo(0.48, 9);
    const p = pessoa({ userId: "a", original: orig, ajuste: { captacoes: 100 } });
    const ver = (hoje: string) => [
      acompanharPessoa(p, SEM_REAL, NADA, hoje).cartoes.captacoes,
      acompanharGrupo([p], SEM_REAL, NADA, hoje).cartoes.captacoes,
    ];
    for (const c of ver(JUN30)) expect(c).toMatchObject({ esperado: 48, ritmo: 0.48 });
    // Fechamento: último dia do ano e depois = 100% da meta ajustada (pessoa e grupo).
    for (const hoje of ["2027-12-31", "2028-01-01"])
      for (const c of ver(hoje)) expect(c).toMatchObject({ esperado: 100, ritmo: 1 });
  });

  it("C6 sem plano (só ajuste): ritmo linear pelos dias do ano", () => {
    const r = acompanharPessoa(
      pessoa({ userId: "a", ajuste: { comissao: 365000 } }),
      SEM_REAL,
      NADA,
      JUN30,
    );
    // 30/06/2027 = dia 181 de 365.
    expect(r.cartoes.comissao.esperado).toBe(181000);
    expect(r.cartoes.comissao.ritmo).toBe(Math.round((181 / 365) * 1e9) / 1e9);
    expect(r.cartoes.comissao.original).toBeNull();
  });
});

describe("Acompanhar — farol", () => {
  // Só ajuste, 365 mil no ano: em 30/06 o esperado é 181 mil.
  const comConcluido = (c: number) =>
    acompanharPessoa(
      pessoa({ userId: "a", ajuste: { comissao: 365000 } }),
      { ...SEM_REAL, vendas: [venda("s1", "a", "2027-04-01", c, 1)] },
      NADA,
      JUN30,
    ).cartoes.comissao;

  it("C7 🟢 em exatamente 100% do esperado (sem exigir plano assinado)", () => {
    const c = comConcluido(181000);
    expect(c.pctEsperado).toBe(1);
    expect(c.farol).toBe("verde");
    expect(farolAcompanhar(0.1 + 0.2 + 0.7, { vigente: true })).toBe("verde");
  });

  it("C8 🟡 em exatamente 80%", () => {
    const c = comConcluido(144800);
    expect(c.pctEsperado).toBe(0.8);
    expect(c.farol).toBe("amarelo");
    expect(farolAcompanhar(0.99995, { vigente: true })).toBe("amarelo");
  });

  it("C9 🔴 abaixo de 80%", () => {
    const c = comConcluido(144799);
    expect(c.pctEsperado!).toBeLessThan(0.8);
    expect(c.farol).toBe("vermelho");
    expect(farolAcompanhar(0.7999999, { vigente: true })).toBe("vermelho");
  });
});

describe("Acompanhar — antes de 01/01/2027", () => {
  it("C10 antes de jan: ⚪ aguardando, só meta e original; sem %, sem barra, sem 'se fechar'", () => {
    const r = acompanharPessoa(
      pessoa({ userId: "a", original: ORIG, ajuste: { comissao: 200000 } }),
      { ...SEM_REAL, vendas: [venda("s1", "a", "2026-12-05", 40000, 1)] },
      andamento({ user_id: "a", comissao: 10000, vendas: 1, vgv: 1, captacoes: 1 }),
      "2026-12-10",
    );
    for (const k of ORDEM_CARTOES) {
      const c = r.cartoes[k];
      expect(c.vigente).toBe(false);
      expect(c.farol).toBe("aguardando");
      expect([c.pctConcluido, c.seFechar, c.ritmo, c.esperado, c.pctEsperado]).toEqual([
        null,
        null,
        null,
        null,
        null,
      ]);
      expect([c.concluido, c.andamento, c.falta]).toEqual([null, null, null]);
    }
    expect(r.cartoes.comissao).toMatchObject({ meta: 200000, original: 120000 });
  });
});

describe("Acompanhar — concluído, em andamento e falta", () => {
  it("C11 'se fechar' = (concluído + em andamento) ÷ meta; concluído até hoje pelo dia de SP", () => {
    const r = acompanharPessoa(
      pessoa({ userId: "a", original: ORIG, ajuste: { comissao: 200000 } }),
      {
        ...SEM_REAL,
        vendas: [
          venda("s1", "a", "2027-02-01", 50000, 1),
          venda("s2", "a", ULTIMO_SEG_15, 10000, 1), // 15/06 23:59:59 em SP: entra
          venda("s3", "a", PRIMEIRO_SEG_16, 40000, 1), // 16/06 00:00 em SP: amanhã, fica fora
        ],
      },
      andamento({ user_id: "a", comissao: 90000, vendas: 2, vgv: 800000, captacoes: 3 }),
      JUN15,
    );
    expect(r.cartoes.comissao).toMatchObject({ concluido: 60000, andamento: 90000 });
    expect(r.cartoes.comissao.pctConcluido).toBe(0.3);
    expect(r.cartoes.comissao.seFechar).toBe(0.75);
    expect(r.cartoes.comissao.falta).toBe(140000);
  });

  it("C12 falta = max(meta − concluído, 0), sem descontar o em andamento", () => {
    const and = andamento({ user_id: "a", comissao: 90000, vendas: 0, vgv: 0, captacoes: 0 });
    const r = acompanharPessoa(
      pessoa({ userId: "a", ajuste: { comissao: 200000 } }),
      { ...SEM_REAL, vendas: [venda("s1", "a", "2027-02-01", 60000, 1)] },
      and,
      JUN30,
    );
    expect(r.cartoes.comissao.falta).toBe(140000);
    const passou = acompanharPessoa(
      pessoa({ userId: "a", ajuste: { comissao: 50000 } }),
      { ...SEM_REAL, vendas: [venda("s1", "a", "2027-02-01", 60000, 1)] },
      and,
      JUN30,
    );
    expect(passou.cartoes.comissao.falta).toBe(0);
  });
});

describe("Acompanhar — grupo", () => {
  it("C13 soma do grupo: metas, concluído sem dobro, esperados somados; 'N sem meta' fora do %", () => {
    const real: RealizadoRpc = {
      captacoes_ligadas: true,
      vendas: [
        // Mesma venda com captador a e vendedor b: VGV 1 vez, comissões somadas, lados 2.
        venda("s1", "a", "2027-03-01", 10000, 500000),
        venda("s1", "b", "2027-03-01", 20000, 500000),
        // Venda de quem não tem meta: fica fora do concluído do grupo.
        venda("s2", "c", "2027-03-02", 99000, 900000),
        // Fronteira do dia de SP: s3 (15/06 23:59:59 em SP, a e b) entra com VGV 1 vez; s4 (16/06 00:00) fica fora.
        venda("s3", "a", ULTIMO_SEG_15, 300, 5000),
        venda("s3", "b", ULTIMO_SEG_15, 200, 5000),
        venda("s4", "a", PRIMEIRO_SEG_16, 900, 4000),
      ],
      captacoes: [
        { capture_id: "k1", user_id: "b", aprovada_em: JUN15 }, // hoje: entra
        { capture_id: "k2", user_id: "b", aprovada_em: "2027-06-16" }, // amanhã, mesmo mês: fora
      ],
    };
    const g = acompanharGrupo(
      [
        pessoa({ userId: "a", ajuste: { comissao: 365000, vendas: 10, vgv: 3650000 } }),
        pessoa({ userId: "b", original: ORIG }),
        pessoa({ userId: "c" }),
      ],
      real,
      andamento(
        { user_id: "a", comissao: 1000, vendas: 1, vgv: 100000, captacoes: 0 },
        { user_id: "c", comissao: 7777, vendas: 1, vgv: 777777, captacoes: 0 },
      ),
      JUN15,
    );
    expect(g.qtdSemMeta).toBe(1);
    expect(g.cartoes.comissao.meta).toBe(485000);
    expect(g.cartoes.comissao.concluido).toBe(30500);
    expect(g.cartoes.comissao.andamento).toBe(1000);
    // Esperado = 166.000 (a, linear: dia 166 de 365) + 27.500 (b, curva: 5×5.000 + 5.000×15/30).
    expect(g.cartoes.comissao.esperado).toBe(193500);
    expect(g.cartoes.vendas.concluido).toBe(4);
    expect(g.cartoes.vgv).toMatchObject({ meta: 8450000, concluido: 505000, andamento: 100000 });
    expect(g.cartoes.captacoes).toMatchObject({ meta: 24, concluido: 1 });
    // A pessoa usa o mesmo recorte do grupo.
    const a = g.pessoas.find((x) => x.userId === "a")!;
    expect(a.cartoes.comissao.concluido).toBe(10300);
    expect(a.cartoes.vgv.concluido).toBe(505000);
  });

  it("C14 'Todos os corretores': mais atrasado primeiro, sem meta no fim, empate por nome", () => {
    const real: RealizadoRpc = {
      ...SEM_REAL,
      vendas: [
        venda("s1", "z", "2027-02-01", 181000, 1),
        venda("s2", "b", "2027-02-01", 90500, 1),
        venda("s3", "a", "2027-02-01", 90500, 1),
        venda("s4", "m", "2027-02-01", 10000, 1),
      ],
    };
    const so = (id: string, nome: string, temMeta = true) =>
      acompanharPessoa(
        pessoa({ userId: id, nome, ajuste: temMeta ? { comissao: 365000 } : null }),
        real,
        NADA,
        JUN30,
      );
    const ordem = ordenarTodos([
      so("x", "Xavier", false),
      so("z", "Zé"),
      so("b", "Bruna"),
      so("a", "Ágata"),
      so("m", "Marta"),
      so("c", "Carla", false),
    ]).map((p) => p.nome);
    expect(ordem).toEqual(["Marta", "Ágata", "Bruna", "Zé", "Carla", "Xavier"]);
  });

  it("C15 busca por nome ignora acento e caixa", () => {
    const lista = [{ nome: "José Antônio" }, { nome: "Joana" }, { nome: "ÉRICA" }];
    expect(buscarPorNome(lista, "jose antonio").map((x) => x.nome)).toEqual(["José Antônio"]);
    expect(buscarPorNome(lista, "erica").map((x) => x.nome)).toEqual(["ÉRICA"]);
    expect(buscarPorNome(lista, "JO").map((x) => x.nome)).toEqual(["José Antônio", "Joana"]);
    expect(buscarPorNome(lista, "  ")).toHaveLength(3);
    expect(buscarPorNome(lista, "zzz")).toEqual([]);
  });
});

describe("Acompanhar — formato do resultado", () => {
  it("C16 CRE = exclusivas aprovadas, competência = assinatura (SP); sem V1/V2; módulo desligado = sem número", () => {
    // A chave LEGADA `aprovada_em` da RPC metas_equipe_realizado carrega a data de COMPETÊNCIA canônica
    // (exclusive_aprovada_em = coalesce(signed_on, dia do 'aprovar'), migration 20270222120000). k0 foi assinada em
    // 31/01 e aprovada em 01/02: a RPC entrega 2027-01-31 (prova da origem: ensaio SQL descartável no PR #588).
    const real: RealizadoRpc = {
      captacoes_ligadas: true,
      vendas: [],
      captacoes: [
        { capture_id: "k0", user_id: "a", aprovada_em: "2027-01-31" },
        { capture_id: "k1", user_id: "a", aprovada_em: "2027-02-01" },
        { capture_id: "k2", user_id: "a", aprovada_em: JUN15 }, // hoje: entra
        { capture_id: "k3", user_id: "a", aprovada_em: "2027-06-16" }, // amanhã, mesmo mês: fora
        { capture_id: "k4", user_id: "a", aprovada_em: "2027-08-01" }, // depois de hoje: ainda não conta
      ],
    };
    const and = andamento({ user_id: "a", comissao: 0, vendas: 0, vgv: 0, captacoes: 4 });
    const p = pessoa({ userId: "a", original: ORIG });
    // Em 31/01 (antes da aprovação de 01/02) k0 já conta: entra em JANEIRO, não em fevereiro.
    expect(acompanharPessoa(p, real, and, "2027-01-31").cartoes.captacoes.concluido).toBe(1);
    expect(acompanharGrupo([p], real, and, "2027-01-31").cartoes.captacoes.concluido).toBe(1);
    const r = acompanharPessoa(p, real, and, JUN15);
    expect(r.cartoes.captacoes).toMatchObject({ concluido: 3, andamento: 4, meta: 24 });
    expect(acompanharGrupo([p], real, and, JUN15).cartoes.captacoes.concluido).toBe(3);
    expect(Object.keys(r.cartoes)).toEqual(["comissao", "captacoes", "vendas", "vgv"]);
    expect(JSON.stringify(r)).not.toMatch(/v1|v2|visita/i);
    const desligado = acompanharPessoa(
      pessoa({ userId: "a", original: ORIG }),
      { ...real, captacoes_ligadas: false },
      andamento({ user_id: "a", comissao: 0, vendas: 0, vgv: 0, captacoes: null }),
      JUN15,
    );
    expect(desligado.cartoes.captacoes).toMatchObject({ concluido: null, andamento: null });
  });

  it("C17 sem ticket médio no resultado (pessoa e grupo)", () => {
    const p = pessoa({ userId: "a", original: ORIG });
    const r = acompanharPessoa(p, SEM_REAL, NADA, JUN30);
    const g = acompanharGrupo([p], SEM_REAL, NADA, JUN30);
    expect(JSON.stringify(r)).not.toMatch(/ticket/i);
    expect(JSON.stringify(g)).not.toMatch(/ticket/i);
  });

  it("C18 meta 0: sem % e sem divisão por zero", () => {
    const r = acompanharPessoa(
      pessoa({ userId: "a", ajuste: { comissao: 0 } }),
      { ...SEM_REAL, vendas: [venda("s1", "a", "2027-02-01", 5000, 1)] },
      andamento({ user_id: "a", comissao: 3000, vendas: 0, vgv: 0, captacoes: 0 }),
      JUN30,
    );
    const c = r.cartoes.comissao;
    expect(c.situacao).toBe("meta_zero");
    expect([c.pctConcluido, c.seFechar, c.ritmo, c.pctEsperado, c.esperado]).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(c.falta).toBe(0);
    expect(c.farol).toBe("sem_meta");
    for (const v of Object.values(c))
      if (typeof v === "number") expect(Number.isFinite(v)).toBe(true);
  });

  it("C19 ajuste 0 ≠ sem ajuste: 0 vale 0, NULL herda a original", () => {
    const zero = acompanharPessoa(
      pessoa({ userId: "a", original: ORIG, ajuste: { comissao: 0 } }),
      SEM_REAL,
      NADA,
      JUN30,
    );
    const nulo = acompanharPessoa(
      pessoa({ userId: "a", original: ORIG, ajuste: { comissao: null } }),
      SEM_REAL,
      NADA,
      JUN30,
    );
    expect(zero.cartoes.comissao).toMatchObject({ meta: 0, ajustado: true, original: 120000 });
    expect(nulo.cartoes.comissao).toMatchObject({ meta: 120000, ajustado: false });
    expect(zero.semMeta).toBe(false);
  });

  it("C20 virada de ano: 01/01/2027 vigente; 31/12/2027 ritmo 100%; 2028 fase depois = 100%", () => {
    expect(planoVigente("2026-12-31")).toBe(false);
    expect(planoVigente("2027-01-01")).toBe(true);
    const so = (hoje: string) =>
      acompanharPessoa(pessoa({ userId: "a", ajuste: { comissao: 365000 } }), SEM_REAL, NADA, hoje)
        .cartoes.comissao;
    expect(so("2027-01-01")).toMatchObject({ vigente: true, esperado: 1000 });
    expect(so("2027-12-31").ritmo).toBe(1);
    expect(posicaoNoAno("2028-01-01").fase).toBe("depois");
    expect(so("2028-01-01").ritmo).toBe(1);
    expect(fracaoEsperada(ORIG, "comissao", "2027-12-31")).toBe(1);
    expect(fracaoEsperada(ORIG, "comissao", "2028-01-01")).toBe(1);
  });
});
