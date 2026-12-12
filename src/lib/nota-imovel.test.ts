// Nota do imóvel F1 — SPEC t_cdf9952f §13-F1. N = 79 exatos:
// 8 T1 + 12 T2 + 16 T3 + 14 T4 + 6 T5 + 9 faixas + 4 provisória + 9 próximos passos + 1 isolamento.
// Dados sintéticos: só contagens e datas, nenhum nome, telefone ou e-mail.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  calcularNota,
  faixaDoTotal,
  OPCOES_T3,
  OPCOES_T5,
  pesoAcao,
  percentualPlano,
  T1_LIMITACAO,
  T1_ORIGEM_LEADS,
  T1_ORIGEM_PORTAL_CONFIRMADO,
  T1_ORIGEM_PORTAL_NAO_CONFIRMADO,
  type EstudoMercado,
  type NotaImovelDados,
} from "./nota-imovel";

function dados(p: Partial<NotaImovelDados> = {}): NotaImovelDados {
  return {
    capture_id: "00000000-0000-4000-8000-000000000001",
    status: "aprovada",
    imovel: "Casa — Bairro Teste",
    signed_on: "2026-11-12",
    dias_gestao: 30,
    prazo_contrato_dias: 180,
    leads30: 0,
    contatos_portal30: 0,
    contatos_portal_confirmado: false,
    visitas30: 0,
    propostas30: 0,
    plano_pontos_feitos_vencidos: 0,
    plano_pontos_vencidos: 0,
    plano_acoes_vencidas: 0,
    plano_acoes_feitas_vencidas: 0,
    plano_essenciais_atrasadas: 0,
    t3_posicao_preco: null,
    t3_em: null,
    t5_posicionamento: null,
    t5_em: null,
    ...p,
  };
}

describe("T1 — procura no último mês (8)", () => {
  it("sem consulta = 1 (portais com período confirmado, sem frase de limitação)", () => {
    const t1 = calcularNota(dados({ contatos_portal_confirmado: true })).t1;
    expect(t1.n).toBe(1);
    expect(t1.origem).toBe(T1_ORIGEM_PORTAL_CONFIRMADO);
    expect(t1.limitacao).toBeUndefined();
  });

  it("só consultas (contatos dos portais) = 2; período não confirmado traz a frase de limitação", () => {
    const t1 = calcularNota(dados({ contatos_portal30: 2, contatos_portal_confirmado: false })).t1;
    expect(t1.n).toBe(2);
    expect(t1.origem).toBe(T1_ORIGEM_PORTAL_NAO_CONFIRMADO);
    expect(t1.limitacao).toBe(T1_LIMITACAO);
  });

  it("visita sem proposta (1 visita) = 3; leads ligados vencem os portais na origem", () => {
    const t1 = calcularNota(dados({ leads30: 3, contatos_portal30: 9, visitas30: 1 })).t1;
    expect(t1.n).toBe(3);
    expect(t1.origem).toBe(T1_ORIGEM_LEADS);
    expect(t1.limitacao).toBeUndefined();
  });

  it("visita sem proposta (3 visitas) = 3", () => {
    expect(calcularNota(dados({ visitas30: 3 })).t1.n).toBe(3);
  });

  it("proposta com 0 visita = 4", () => {
    expect(calcularNota(dados({ propostas30: 1, visitas30: 0 })).t1.n).toBe(4);
  });

  it("proposta com 1 visita = 4", () => {
    expect(calcularNota(dados({ propostas30: 1, visitas30: 1 })).t1.n).toBe(4);
  });

  it("proposta com 3 visitas = 4", () => {
    expect(calcularNota(dados({ propostas30: 2, visitas30: 3 })).t1.n).toBe(4);
  });

  it("proposta com 4 visitas = 5", () => {
    const t1 = calcularNota(dados({ propostas30: 1, visitas30: 4 })).t1;
    expect(t1.n).toBe(5);
    expect(t1.texto).toBe("4 ou mais visitas com proposta — preço adequado");
  });
});

describe("T2 — dias de gestão (12)", () => {
  const casos: [number, number][] = [
    [0, 5],
    [60, 5],
    [61, 4],
    [90, 4],
    [91, 3],
    [120, 3],
    [121, 2],
    [180, 2],
    [181, 1],
  ];
  it.each(casos)("%i dias = %i", (dias, n) => {
    expect(calcularNota(dados({ dias_gestao: dias })).t2.n).toBe(n);
  });

  it("assinatura no futuro (dias negativos) conta como 0 dias = 5", () => {
    expect(calcularNota(dados({ signed_on: "2027-01-10", dias_gestao: -29 })).t2.n).toBe(5);
  });

  it("sem data de assinatura = sem nota (não é faixa provisória), mesmo com T3/T5 respondidos", () => {
    const r = calcularNota(
      dados({ signed_on: null, dias_gestao: null, t3_posicao_preco: 3, t5_posicionamento: 4 }),
    );
    expect(r.t2.n).toBeNull();
    expect(r.t2.origem).toBeNull();
    expect(r).toMatchObject({
      semNota: true,
      total: null,
      max: null,
      faltam: 0,
      faixa: null,
      provisoria: false,
      totalTexto: "Nota disponível depois da assinatura",
      passos: [],
    });
    // Controle: com assinatura e as mesmas respostas, a nota existe e não é provisória.
    const ok = calcularNota(dados({ t3_posicao_preco: 3, t5_posicionamento: 4 }));
    expect(ok).toMatchObject({ semNota: false, provisoria: false, faltam: 0 });
  });

  it('passo "renovar" só acima de 180 dias', () => {
    const renovar = (p: string[]) => p.some((s) => s.includes("renovar com nova estratégia"));
    expect(
      renovar(calcularNota(dados({ dias_gestao: 180, prazo_contrato_dias: 365 })).passos),
    ).toBe(false);
    expect(
      renovar(calcularNota(dados({ dias_gestao: 181, prazo_contrato_dias: 365 })).passos),
    ).toBe(true);
  });
});

describe("T3 — posição do preço (16)", () => {
  const ESTUDO = { competitivo: 90000, ideal: 100000, teto: 120000 };
  const com = (preco: number): EstudoMercado => ({ ...ESTUDO, preco });
  // Borda monetária: ideal 100.002,00 → ±1% = 1.000,02 (101.002,02 e 99.001,98 inclusivos).
  const IDEAL_CENTAVOS = { competitivo: 90000, ideal: 100002, teto: 120000 };
  const comCentavos = (preco: number): EstudoMercado => ({ ...IDEAL_CENTAVOS, preco });
  const casosEstudo: [string, number, number, [number, number][]][] = [
    ["acima do teto", 120001, 1, []],
    ["igual ao teto", 120000, 2, []],
    // vizinho de 1 centavo acima da borda superior
    ["ideal × 1,0101", 101010, 2, [[101002.03, 2]]],
    // borda superior inclusiva
    ["ideal × 1,01", 101000, 3, [[101002.02, 3]]],
    ["igual ao ideal", 100000, 3, [[100002, 3]]],
    // borda inferior inclusiva
    ["ideal × 0,99", 99000, 3, [[99001.98, 3]]],
    // vizinho de 1 centavo abaixo da borda inferior
    ["ideal × 0,9899", 98990, 4, [[99001.97, 4]]],
    ["igual ao competitivo", 90000, 4, []],
    ["competitivo − 1", 89999, 5, []],
  ];
  it.each(casosEstudo)("com estudo, %s (%i) = %i", (_r, preco, n, bordas) => {
    const t3 = calcularNota(dados(), { estudo: com(preco) }).t3;
    expect(t3.n).toBe(n);
    expect(t3.origem).toBe("Estudo de Mercado MAX");
    for (const [p, esperado] of bordas) {
      expect({ preco: p, n: calcularNota(dados(), { estudo: comCentavos(p) }).t3.n }).toEqual({
        preco: p,
        n: esperado,
      });
    }
  });

  it.each([1, 2, 3, 4, 5])("escolha do corretor %i vale %i", (n) => {
    const t3 = calcularNota(dados({ t3_posicao_preco: n })).t3;
    expect(t3.n).toBe(n);
    expect(t3.texto).toBe(OPCOES_T3[n - 1].texto);
    expect(t3.origem).toBe("Resposta do corretor");
  });

  it('sem estudo e sem escolha = null "Falta responder"', () => {
    const t3 = calcularNota(dados()).t3;
    expect(t3.n).toBeNull();
    expect(t3.texto).toBe("Falta responder");
  });

  it("o estudo vence a escolha do corretor", () => {
    const t3 = calcularNota(dados({ t3_posicao_preco: 5 }), { estudo: com(130000) }).t3;
    expect(t3.n).toBe(1);
    expect(t3.origem).toBe("Estudo de Mercado MAX");
  });
});

describe("T4 — plano de marketing (14)", () => {
  // 200 pontos vencidos: cada ponto = 0,5%.
  const T = {
    1: "Até 20% — aumentar muito as ações",
    2: "Acima de 20% até 40% — aumentar as ações",
    3: "Acima de 40% até 60% — quase dentro do esperado",
    4: "Acima de 60% até 80% — dentro do esperado",
    5: "Acima de 80% — marketing completo",
  } as const;
  const casos: [string, number, 1 | 2 | 3 | 4 | 5, string][] = [
    ["0%", 0, 1, "0,0%"],
    ["20,0%", 40, 1, "20,0%"],
    ["20,5%", 41, 2, "20,5%"],
    ["40,0%", 80, 2, "40,0%"],
    ["40,5%", 81, 3, "40,5%"],
    ["60,0%", 120, 3, "60,0%"],
    ["60,5%", 121, 4, "60,5%"],
    ["80,0%", 160, 4, "80,0%"],
    ["80,5%", 161, 5, "80,5%"],
    ["100%", 200, 5, "100,0%"],
  ];
  it.each(casos)("%s (%i de 200 pontos) = nota %i", (_r, feitos, n, pctTexto) => {
    const t4 = calcularNota(
      dados({ plano_pontos_feitos_vencidos: feitos, plano_pontos_vencidos: 200 }),
    ).t4;
    expect({ n: t4.n, pctTexto: t4.pctTexto, texto: t4.texto }).toEqual({
      n,
      pctTexto,
      texto: T[n],
    });
  });

  it('nenhuma ação vencida = 5, "Nada venceu ainda — plano em dia", e não deixa provisória', () => {
    const r = calcularNota(dados({ t3_posicao_preco: 3, t5_posicionamento: 4 }));
    expect(r.t4.n).toBe(5);
    expect(r.t4.texto).toBe("Nada venceu ainda — plano em dia");
    expect(r.provisoria).toBe(false);
  });

  it("pesos essencial 3 / importante 2 / complementar 1 somados", () => {
    const vencidas = ["vital", "importante", "complementar", null];
    const feitas = ["vital", "importante"];
    const soma = (l: (string | null)[]) => l.reduce((a, w) => a + pesoAcao(w), 0);
    expect(soma(vencidas)).toBe(7);
    expect(soma(feitas)).toBe(5);
    const t4 = calcularNota(
      dados({ plano_pontos_feitos_vencidos: soma(feitas), plano_pontos_vencidos: soma(vencidas) }),
    ).t4;
    expect(t4.pctTexto).toBe("71,4%");
    expect(t4.n).toBe(4);
  });

  it("plano anômalo (100000 pontos) calcula sem erro", () => {
    const r = calcularNota(
      dados({ plano_pontos_feitos_vencidos: 20001, plano_pontos_vencidos: 100000 }),
    );
    expect(r.t4.n).toBe(2);
    expect(r.t4.pctTexto).toBe("20,0%");
    expect(percentualPlano(100000, 100000)).toBe(100);
  });

  it("entradas inválidas (negativo, feito > vencido, NaN) são normalizadas sem erro", () => {
    expect(() =>
      calcularNota(dados({ plano_pontos_feitos_vencidos: -5, plano_pontos_vencidos: -10 })),
    ).not.toThrow();
    expect(
      calcularNota(dados({ plano_pontos_feitos_vencidos: -5, plano_pontos_vencidos: -10 })).t4.n,
    ).toBe(5);
    expect(
      calcularNota(dados({ plano_pontos_feitos_vencidos: 50, plano_pontos_vencidos: 10 })).t4,
    ).toMatchObject({
      n: 5,
      pct: 100,
    });
    expect(
      calcularNota(dados({ plano_pontos_feitos_vencidos: Number.NaN, plano_pontos_vencidos: 10 }))
        .t4,
    ).toMatchObject({
      n: 1,
      pct: 0,
    });
    const r = calcularNota(
      dados({
        plano_pontos_feitos_vencidos: 3,
        plano_pontos_vencidos: Number.NaN,
        visitas30: Number.NaN,
      }),
    );
    expect(r.t4.n).toBe(5);
    expect(r.t1.n).toBe(1);
    expect(Number.isFinite(r.total)).toBe(true);
  });
});

describe("T5 — posicionamento (6)", () => {
  it.each([4, 3, 2, 1])("resposta %i", (n) => {
    const t5 = calcularNota(dados({ t5_posicionamento: n })).t5;
    expect(t5.n).toBe(n);
    expect(t5.texto).toBe(OPCOES_T5.find((o) => o.n === n)?.texto);
  });

  it('vazio = null "Falta responder"', () => {
    expect(calcularNota(dados({ t5_posicionamento: null })).t5).toMatchObject({
      n: null,
      texto: "Falta responder",
    });
  });

  it("valor inválido = null", () => {
    expect(calcularNota(dados({ t5_posicionamento: 5 })).t5.n).toBeNull();
  });
});

describe("Faixas (9)", () => {
  const casos: [number, string][] = [
    [5, "baixissima"],
    [6, "baixa"],
    [10, "baixa"],
    [11, "media"],
    [15, "media"],
    [16, "boa"],
    [20, "boa"],
    [21, "alta"],
    [24, "alta"],
  ];
  it.each(casos)("total %i = %s", (total, id) => {
    expect(faixaDoTotal(total).id).toBe(id);
  });
});

describe("Faixa provisória (4)", () => {
  // Caso A da maquete: 2 visitas, 94 dias, plano 0 de 164 pontos, sem T3 e sem T5.
  const A = dados({
    contatos_portal30: 15,
    visitas30: 2,
    dias_gestao: 94,
    plano_pontos_vencidos: 164,
    plano_essenciais_atrasadas: 52,
  });

  it('faltam T3 e T5 (caso A da maquete) = "9 a 16"', () => {
    const r = calcularNota(A);
    expect([r.t1.n, r.t2.n, r.t4.n]).toEqual([3, 3, 1]);
    expect(r).toMatchObject({
      total: 9,
      max: 16,
      faltam: 2,
      provisoria: true,
      totalTexto: "9 a 16",
    });
    expect(r.faixa?.id).toBe("baixa");
  });

  it("falta só T3: min = soma + 1, max = soma + 5", () => {
    const r = calcularNota({ ...A, t5_posicionamento: 4 });
    expect(r).toMatchObject({
      total: 12,
      max: 16,
      faltam: 1,
      provisoria: true,
      totalTexto: "12 a 16",
    });
  });

  it("falta só T5: min = soma + 1, max = soma + 4", () => {
    const r = calcularNota({ ...A, t3_posicao_preco: 2 });
    expect(r).toMatchObject({
      total: 10,
      max: 13,
      faltam: 1,
      provisoria: true,
      totalTexto: "10 a 13",
    });
  });

  it("nada falta: min = max, sem faixa provisória", () => {
    const r = calcularNota({ ...A, t3_posicao_preco: 2, t5_posicionamento: 4 });
    expect(r).toMatchObject({ total: 13, max: 13, faltam: 0, provisoria: false, totalTexto: "13" });
    expect(r.faixa?.id).toBe("media");
  });
});

describe("Próximos passos (9)", () => {
  const RESPONDIDO = { t3_posicao_preco: 3, t5_posicionamento: 4 };

  it("mais de 180 dias: renovar vem primeiro, plano atrasado depois, no máximo 3", () => {
    const r = calcularNota(
      dados({
        dias_gestao: 200,
        visitas30: 1,
        plano_pontos_vencidos: 10,
        plano_essenciais_atrasadas: 4,
      }),
    );
    expect(r.passos).toHaveLength(3);
    expect(r.passos[0]).toBe(
      "Gestão com mais de 180 dias: renovar com nova estratégia (preço, fotos, anúncio).",
    );
    expect(r.passos[1]).toBe("Colocar o plano em dia: 4 ações essenciais atrasadas.");
  });

  it("até 30 dias para vencer a exclusividade: preparar a renovação", () => {
    const r = calcularNota(
      dados({ ...RESPONDIDO, dias_gestao: 156, prazo_contrato_dias: 180, propostas30: 1 }),
    );
    expect(r.passos[0]).toBe(
      "A exclusividade vence em 24 dias: preparar a renovação com o proprietário.",
    );
  });

  it("plano com nota até 3: colocar o plano em dia", () => {
    const r = calcularNota(
      dados({
        ...RESPONDIDO,
        propostas30: 1,
        plano_pontos_feitos_vencidos: 6,
        plano_pontos_vencidos: 10,
        plano_essenciais_atrasadas: 2,
      }),
    );
    expect(r.t4.n).toBe(3);
    expect(r.passos).toEqual(["Colocar o plano em dia: 2 ações essenciais atrasadas."]);
  });

  it("plano em dia e sem visitas: rever o preço", () => {
    const r = calcularNota(dados({ ...RESPONDIDO, contatos_portal30: 2 }));
    expect(r.passos).toEqual(["Plano em dia e sem visitas: rever o preço com o proprietário."]);
  });

  it("visita sem proposta: levar o retorno das visitas", () => {
    const r = calcularNota(dados({ ...RESPONDIDO, visitas30: 2 }));
    expect(r.passos).toEqual([
      "Teve visita e nenhuma proposta: levar ao proprietário o retorno das visitas sobre o preço.",
    ]);
  });

  it("preço com nota até 2: apresentar o Estudo de Mercado", () => {
    const r = calcularNota(dados({ t3_posicao_preco: 2, t5_posicionamento: 4, propostas30: 1 }));
    expect(r.passos).toEqual([
      "Preço acima do mercado: apresentar o Estudo de Mercado MAX ao proprietário.",
    ]);
  });

  it("T3 sem resposta: responder a posição do preço", () => {
    const r = calcularNota(dados({ t5_posicionamento: 4, propostas30: 1 }));
    expect(r.passos).toEqual([
      "Responda a posição do preço (ou ligue o Estudo de Mercado) para fechar a nota.",
    ]);
  });

  it("T5 sem resposta: responder onde fica o imóvel", () => {
    const r = calcularNota(dados({ t3_posicao_preco: 3, propostas30: 1 }));
    expect(r.passos).toEqual([
      "Responda onde fica o imóvel em relação à sua área para fechar a nota.",
    ]);
  });

  it("nada a corrigir: gestão no caminho certo", () => {
    const r = calcularNota(dados({ ...RESPONDIDO, propostas30: 1 }));
    expect(r.passos).toEqual([
      "Gestão no caminho certo: manter o plano e acompanhar as propostas.",
    ]);
  });
});

describe("Isolamento (1)", () => {
  it("o módulo não importa react nem @/integrations/supabase e não usa document", () => {
    const fonte = readFileSync(path.resolve(__dirname, "nota-imovel.ts"), "utf8");
    expect(fonte).not.toMatch(/from\s+["']react["']|require\(\s*["']react["']\s*\)/);
    expect(fonte).not.toMatch(/@\/integrations\/supabase|integrations\/supabase/);
    expect(fonte).not.toMatch(/\bdocument\b/);
    expect(fonte).not.toMatch(/^\s*import\s/m);
  });
});
